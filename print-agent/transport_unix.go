//go:build !windows

package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

const (
	ippVersionMajor          = 0x01
	ippVersionMinor          = 0x01
	ippOpPrintJob            = 0x0002
	ippTagOperationAttrs     = 0x01
	ippTagEndOfAttrs         = 0x03
	ippTagNameWithoutLang    = 0x42
	ippTagURI                = 0x45
	ippTagCharset            = 0x47
	ippTagNaturalLanguage    = 0x48
	ippTagMimeMediaType      = 0x49
	ippMaxSuccessfulStatus   = 0x00FF
)

var (
	ippRequestSeq    uint32
	cupsIPPTimeout   = 10 * time.Second
	cupsLPDispatcher = dispatchCUPSLP
)

type ippDispatchError struct {
	err            error
	safeToFallback bool
}

func (e *ippDispatchError) Error() string { return e.err.Error() }
func (e *ippDispatchError) Unwrap() error { return e.err }

func isIPPSafeToFallback(err error) bool {
	if err == nil {
		return false
	}
	var ippErr *ippDispatchError
	if errors.As(err, &ippErr) {
		return ippErr.safeToFallback
	}
	return false
}

// validatePlatformDevicePath enforces the strict Unix printer device allowlist,
// rejects symlinks escaping /dev/ or pointing to non-printer devices, and requires a real character device.
func validatePlatformDevicePath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if testAllowedDevicePathOverride != nil && testAllowedDevicePathOverride(trimmed) {
		return trimmed, nil
	}

	cleaned, err := validateUnixDevicePathString(trimmed)
	if err != nil {
		return "", err
	}

	resolved, err := filepath.EvalSymlinks(cleaned)
	if err != nil {
		return "", fmt.Errorf("device_path %q not available: %w", cleaned, err)
	}
	resolvedSlash := filepath.ToSlash(filepath.Clean(resolved))
	if !strings.HasPrefix(resolvedSlash, "/dev/") || !unixDevicePathRe.MatchString(resolvedSlash) {
		return "", fmt.Errorf("%w: device_path %q resolves outside allowed /dev printer devices (%q)", errBlockedTarget, raw, resolvedSlash)
	}

	info, statErr := os.Stat(resolvedSlash)
	if statErr != nil {
		return "", fmt.Errorf("device_path %q not available: %w", resolvedSlash, statErr)
	}
	if info.IsDir() || info.Mode()&os.ModeCharDevice == 0 {
		return "", fmt.Errorf("%w: device_path %q is not a character printer device", errBlockedTarget, resolvedSlash)
	}

	return resolvedSlash, nil
}

func dispatchLocalPlatform(payload []byte, target PrintTarget) (string, error) {
	devicePath := strings.TrimSpace(target.DevicePath)
	spoolerName := strings.TrimSpace(target.SpoolerName)

	if devicePath != "" {
		safePath, valErr := validatePlatformDevicePath(devicePath)
		if valErr != nil {
			if errors.Is(valErr, errBlockedTarget) || spoolerName == "" {
				return "", valErr
			}
		} else {
			f, err := os.OpenFile(safePath, os.O_WRONLY, 0)
			if err != nil {
				return "", fmt.Errorf("open device_path %q failed: %w", safePath, err)
			}
			defer f.Close()

			if err := writePacedChunks(f, payload, defaultPacedChunkSize, defaultPacedPause); err != nil {
				return "", fmt.Errorf("write device_path %q failed: %w", safePath, err)
			}
			return "usb", nil
		}
	}

	if spoolerName != "" {
		// Fast path: raw IPP Print-Job directly over local CUPS Unix socket (zero fork/exec).
		if err := dispatchCUPSIPP(payload, spoolerName, target.JobID); err == nil {
			return "os_spooler", nil
		} else if !isIPPSafeToFallback(err) {
			log.Printf("[PrintAgent] CUPS IPP dispatch failed after connect for %q (%v); skipping lp fallback to prevent duplicate print", spoolerName, err)
			return "", err
		} else {
			log.Printf("[PrintAgent] CUPS IPP pre-acceptance failure for %q (%v); falling back to lp -o raw", spoolerName, err)
		}

		// Seamless fallback to lp -d <spoolerName> -o raw ONLY on dial/connection-refused or pre-acceptance auth errors.
		if err := cupsLPDispatcher(payload, spoolerName); err != nil {
			return "", err
		}
		return "os_spooler", nil
	}

	return "", errNoLocalTarget
}

func resolveCUPSSocketPath() (string, error) {
	if override := strings.TrimSpace(os.Getenv("SELFX_CUPS_SOCKET")); override != "" {
		if info, err := os.Stat(override); err == nil && !info.IsDir() {
			return override, nil
		}
		return "", fmt.Errorf("configured SELFX_CUPS_SOCKET %q not available", override)
	}

	var candidates []string
	if runtime.GOOS == "darwin" {
		candidates = []string{
			"/private/var/run/cupsd",
			"/var/run/cups/cups.sock",
		}
	} else {
		candidates = []string{
			"/run/cups/cups.sock",
			"/var/run/cups/cups.sock",
			"/private/var/run/cupsd",
		}
	}

	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}
	return "", errors.New("no local CUPS unix domain socket found")
}

func buildIPPPrintJobBody(spoolerName, jobID string, payload []byte) []byte {
	reqID := atomic.AddUint32(&ippRequestSeq, 1)
	if reqID == 0 {
		reqID = atomic.AddUint32(&ippRequestSeq, 1)
	}

	escapedQueue := url.PathEscape(spoolerName)
	printerURI := fmt.Sprintf("ipp://localhost/printers/%s", escapedQueue)
	brandPrefix := strings.TrimSpace(os.Getenv("SELFX_BRAND_NAME"))
	if brandPrefix == "" {
		brandPrefix = "POS Receipt"
	}
	jobName := brandPrefix + " Job"
	if cleanID := strings.TrimSpace(jobID); cleanID != "" {
		jobName = brandPrefix + " Job " + cleanID
	}
	if len(jobName) > 128 {
		jobName = jobName[:128]
	}

	buf := bytes.NewBuffer(make([]byte, 0, 256+len(payload)))
	// IPP/1.1 header: version (2B), operation-id Print-Job (2B), request-id (4B)
	buf.WriteByte(ippVersionMajor)
	buf.WriteByte(ippVersionMinor)
	var u16 [2]byte
	binary.BigEndian.PutUint16(u16[:], ippOpPrintJob)
	buf.Write(u16[:])
	var u32 [4]byte
	binary.BigEndian.PutUint32(u32[:], reqID)
	buf.Write(u32[:])

	// Operation attributes group (RFC 8011 §3.2.1.1 required ordering)
	buf.WriteByte(ippTagOperationAttrs)
	writeIPPAttr(buf, ippTagCharset, "attributes-charset", "utf-8")
	writeIPPAttr(buf, ippTagNaturalLanguage, "attributes-natural-language", "en")
	writeIPPAttr(buf, ippTagURI, "printer-uri", printerURI)
	writeIPPAttr(buf, ippTagNameWithoutLang, "requesting-user-name", "selfx")
	writeIPPAttr(buf, ippTagNameWithoutLang, "job-name", jobName)
	writeIPPAttr(buf, ippTagMimeMediaType, "document-format", "application/octet-stream")

	// End of attributes + raw document bytes
	buf.WriteByte(ippTagEndOfAttrs)
	buf.Write(payload)
	return buf.Bytes()
}

func writeIPPAttr(buf *bytes.Buffer, tag byte, name, value string) {
	var lenBuf [2]byte
	buf.WriteByte(tag)
	binary.BigEndian.PutUint16(lenBuf[:], uint16(len(name)))
	buf.Write(lenBuf[:])
	buf.WriteString(name)
	binary.BigEndian.PutUint16(lenBuf[:], uint16(len(value)))
	buf.Write(lenBuf[:])
	buf.WriteString(value)
}

func dispatchCUPSIPP(payload []byte, spoolerName, jobID string) error {
	sockPath, err := resolveCUPSSocketPath()
	if err != nil {
		return &ippDispatchError{err: err, safeToFallback: true}
	}

	var dialSucceeded atomic.Bool
	ippBody := buildIPPPrintJobBody(spoolerName, jobID, payload)
	dialer := &net.Dialer{Timeout: 2 * time.Second}
	tr := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			conn, dErr := dialer.DialContext(ctx, "unix", sockPath)
			if dErr != nil {
				return nil, dErr
			}
			dialSucceeded.Store(true)
			return conn, nil
		},
		DisableKeepAlives: true,
	}
	defer tr.CloseIdleConnections()

	clientTimeout := cupsIPPTimeout
	var bodyReader io.Reader
	if len(payload) > defaultPacedChunkSize {
		bodyReader = newPacedChunkReader(ippBody, defaultPacedChunkSize, defaultPacedPause)
		if clientTimeout >= time.Second {
			clientTimeout += time.Duration((len(ippBody)/defaultPacedChunkSize)+1) * defaultPacedPause
		}
	} else {
		bodyReader = bytes.NewReader(ippBody)
	}

	client := &http.Client{
		Transport: tr,
		Timeout:   clientTimeout,
	}

	endpoint := fmt.Sprintf("http://localhost/printers/%s", url.PathEscape(spoolerName))
	req, err := http.NewRequest(http.MethodPost, endpoint, bodyReader)
	if err != nil {
		return &ippDispatchError{
			err:            fmt.Errorf("build IPP request: %w", err),
			safeToFallback: true,
		}
	}
	req.Header.Set("Content-Type", "application/ipp")
	req.ContentLength = int64(len(ippBody))

	resp, err := client.Do(req)
	if err != nil {
		if !dialSucceeded.Load() {
			return &ippDispatchError{
				err:            fmt.Errorf("unix socket %s IPP dial failed: %w", sockPath, err),
				safeToFallback: true,
			}
		}
		return &ippDispatchError{
			err:            fmt.Errorf("unix socket %s IPP POST failed after connect: %w", sockPath, err),
			safeToFallback: false,
		}
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return &ippDispatchError{
			err:            fmt.Errorf("read IPP response: %w", err),
			safeToFallback: false,
		}
	}
	if resp.StatusCode != http.StatusOK {
		preAcceptanceHTTP := resp.StatusCode == http.StatusUnauthorized ||
			resp.StatusCode == http.StatusForbidden ||
			resp.StatusCode == http.StatusMethodNotAllowed ||
			resp.StatusCode == http.StatusUpgradeRequired
		return &ippDispatchError{
			err:            fmt.Errorf("CUPS IPP HTTP status %d", resp.StatusCode),
			safeToFallback: preAcceptanceHTTP,
		}
	}
	if len(respBytes) < 8 {
		return &ippDispatchError{
			err:            fmt.Errorf("truncated IPP response (%d bytes)", len(respBytes)),
			safeToFallback: false,
		}
	}
	statusCode := binary.BigEndian.Uint16(respBytes[2:4])
	if statusCode > ippMaxSuccessfulStatus {
		// Pre-acceptance IPP rejections (auth, unsupported raw MIME on PPD thermal queues like TVS/Epson,
		// or queue-not-found) are 100% safe to fall back to `lp -d <queue> -o raw` without duplicate print risk.
		preAcceptanceIPP := statusCode == 0x0401 ||
			statusCode == 0x0402 ||
			statusCode == 0x0403 ||
			statusCode == 0x0406 ||
			statusCode == 0x040a ||
			statusCode == 0x040b
		return &ippDispatchError{
			err:            fmt.Errorf("CUPS IPP error status 0x%04x", statusCode),
			safeToFallback: preAcceptanceIPP,
		}
	}
	return nil
}

func dispatchCUPSLP(payload []byte, spoolerName string) error {
	pacingAllowance := time.Duration((len(payload)/defaultPacedChunkSize)+1) * defaultPacedPause
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second+pacingAllowance)
	defer cancel()

	cmd := exec.CommandContext(ctx, "lp", "-d", spoolerName, "-o", "raw")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return fmt.Errorf("lp -d %q -o raw stdin pipe failed: %w", spoolerName, err)
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		return fmt.Errorf("lp -d %q -o raw start failed: %w", spoolerName, err)
	}

	writeErr := writePacedChunks(stdin, payload, defaultPacedChunkSize, defaultPacedPause)
	closeErr := stdin.Close()
	waitErr := cmd.Wait()

	finalErr := waitErr
	if finalErr == nil {
		if writeErr != nil {
			finalErr = writeErr
		} else if closeErr != nil {
			finalErr = closeErr
		}
	}
	if finalErr != nil {
		errDetail := strings.TrimSpace(stderr.String())
		if errDetail == "" {
			errDetail = strings.TrimSpace(stdout.String())
		}
		if errDetail != "" {
			return fmt.Errorf("lp -d %q -o raw failed: %w (%s)", spoolerName, finalErr, errDetail)
		}
		return fmt.Errorf("lp -d %q -o raw failed: %w", spoolerName, finalErr)
	}
	return nil
}

// probeSpoolerPrinter checks whether a CUPS queue exists and is enabled (not disabled).
func probeSpoolerPrinter(spoolerName string) bool {
	queue := strings.TrimSpace(spoolerName)
	if queue == "" {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	out, err := exec.CommandContext(ctx, "lpstat", "-p", queue).CombinedOutput()
	if err != nil {
		return false
	}
	lower := strings.ToLower(string(out))
	if strings.Contains(lower, "disabled") || strings.Contains(lower, "invalid destination") || strings.Contains(lower, "unknown") {
		return false
	}
	return true
}

func discoverPlatformPrinters() []DiscoveredPrinter {
	printers := make([]DiscoveredPrinter, 0)

	// Collect CUPS device URIs (`lpstat -v`) and system default queue (`lpstat -d`)
	deviceURIs := make(map[string]string)
	if vCtx, vCancel := context.WithTimeout(context.Background(), 3*time.Second); true {
		if vOut, vErr := exec.CommandContext(vCtx, "lpstat", "-v").Output(); vErr == nil {
			for _, line := range strings.Split(string(vOut), "\n") {
				// Format: "device for TVS_RP_3200_LITE: usb://TVS/RP%203200%20LITE?serial=..."
				trimmed := strings.TrimSpace(line)
				const prefix = "device for "
				if strings.HasPrefix(trimmed, prefix) {
					rest := trimmed[len(prefix):]
					if idx := strings.Index(rest, ":"); idx > 0 {
						qName := strings.TrimSpace(rest[:idx])
						uri := strings.TrimSpace(rest[idx+1:])
						if qName != "" && uri != "" {
							deviceURIs[qName] = uri
						}
					}
				}
			}
		}
		vCancel()
	}

	defaultQueue := ""
	if dCtx, dCancel := context.WithTimeout(context.Background(), 2*time.Second); true {
		if dOut, dErr := exec.CommandContext(dCtx, "lpstat", "-d").Output(); dErr == nil {
			trimmed := strings.TrimSpace(string(dOut))
			if idx := strings.LastIndex(trimmed, ":"); idx >= 0 {
				defaultQueue = strings.TrimSpace(trimmed[idx+1:])
			}
		}
		dCancel()
	}

	// 1. Discover CUPS queues via lpstat -a
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "lpstat", "-a").Output()
	if err == nil {
		for _, line := range strings.Split(string(out), "\n") {
			parts := strings.Fields(line)
			if len(parts) > 0 && parts[0] != "" {
				queue := parts[0]
				status := "online"
				if !probeSpoolerPrinter(queue) {
					status = "offline"
				}
				cp := map[string]interface{}{
					"spooler_name": queue,
					"printer_name": queue,
				}
				if uri, ok := deviceURIs[queue]; ok && uri != "" {
					cp["device_uri"] = uri
				}
				if defaultQueue != "" && strings.EqualFold(queue, defaultQueue) {
					cp["is_default"] = true
				}
				if isVirtualPrinterName(queue) {
					cp["virtual"] = true
				}
				printers = append(printers, DiscoveredPrinter{
					Name:             queue,
					Transport:        "os_spooler",
					ConnectionParams: cp,
					Status:           status,
				})
			}
		}
	}

	// 2. Discover raw USB/serial printer character devices (Linux + macOS)
	candidates := []string{
		"/dev/usb/lp0",
		"/dev/usb/lp1",
		"/dev/ttyUSB0",
		"/dev/ttyUSB1",
		"/dev/ttyACM0",
		"/dev/cu.usbserial",
	}
	for _, pattern := range []string{"/dev/usb/lp*", "/dev/ttyUSB*", "/dev/ttyACM*", "/dev/cu.usbserial*", "/dev/cu.usbmodem*"} {
		if matches, globErr := filepath.Glob(pattern); globErr == nil {
			candidates = append(candidates, matches...)
		}
	}

	seen := make(map[string]bool, len(candidates))
	for _, p := range candidates {
		if seen[p] {
			continue
		}
		seen[p] = true
		if info, statErr := os.Stat(p); statErr == nil && !info.IsDir() {
			printers = append(printers, DiscoveredPrinter{
				Name:      fmt.Sprintf("Raw POS Printer (%s)", filepath.Base(p)),
				Transport: "usb",
				ConnectionParams: map[string]interface{}{
					"device_path": p,
				},
				Status: "online",
			})
		}
	}

	return printers
}
