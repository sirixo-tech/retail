package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultPacedChunkSize = 512
	defaultPacedPause     = 12 * time.Millisecond
)

var (
	escposPartialCut = []byte{0x1B, 0x64, 0x03, 0x1D, 0x56, 0x42, 0x03}
	escposFullCut    = []byte{0x1B, 0x64, 0x03, 0x1D, 0x56, 0x41, 0x03}
	escposDrawerKick = []byte{0x1B, 0x70, 0x00, 0x19, 0xFA}
	escposCutMarker  = []byte{0x1D, 0x56}
	escposKickMarker = []byte{0x1B, 0x70}
)

var errNoLocalTarget = errors.New("no local printer target configured")

// PrintTarget describes the physical destination for a print payload.
type PrintTarget struct {
	PrinterIP   string
	PrinterPort string
	DevicePath  string
	SpoolerName string
	Transport   string
	JobID       string
	SpoolDir    string
	DryRun      bool
}

// ManagedPrinter describes a store/hub printer returned by cloud heartbeat or poll responses.
type ManagedPrinter struct {
	ID               string                 `json:"id"`
	Name             string                 `json:"name,omitempty"`
	Transport        string                 `json:"transport,omitempty"`
	ConnectionParams map[string]interface{} `json:"connection_params,omitempty"`
}

// HeartbeatPrinterStatus represents the active hardware probe status for a managed printer.
type HeartbeatPrinterStatus struct {
	PrinterID string `json:"printer_id"`
	Status    string `json:"status"`
}

func resolveTCPHostPort(ip, port string) string {
	host := strings.TrimSpace(ip)
	resolvedPort := strings.TrimSpace(port)
	if h, p, err := net.SplitHostPort(host); err == nil {
		host = h
		if resolvedPort == "" {
			resolvedPort = p
		}
	}
	if resolvedPort == "" {
		resolvedPort = "9100"
	}
	return net.JoinHostPort(host, resolvedPort)
}

// targetWorkerKey maps a physical printer target to a deterministic worker queue key so
// jobs for different physical printers execute in parallel while jobs for the same printer
// remain strictly serialized in FIFO order.
func targetWorkerKey(target PrintTarget) string {
	if ip := strings.TrimSpace(target.PrinterIP); ip != "" {
		return "tcp:" + resolveTCPHostPort(ip, target.PrinterPort)
	}
	if dev := strings.TrimSpace(target.DevicePath); dev != "" {
		return "usb:" + dev
	}
	if sp := strings.TrimSpace(target.SpoolerName); sp != "" {
		return "spooler:" + sp
	}
	return "default"
}

// probeManagedPrinter actively checks physical reachability of a hub-managed printer.
func probeManagedPrinter(p ManagedPrinter) string {
	params := p.ConnectionParams
	ip := metaString(params, "ip", "printer_ip", "host")
	port := metaPort(params, "port", "printer_port")
	devicePath := metaString(params, "device_path", "usb_path", "serial_port")
	spoolerName := metaString(params, "spooler_name", "printer_name", "queue_name", "os_printer")

	if ip != "" {
		hostPort := resolveTCPHostPort(ip, port)
		conn, err := net.DialTimeout("tcp", hostPort, 800*time.Millisecond)
		if err != nil {
			return "offline"
		}
		_ = conn.Close()
		return "online"
	}

	if devicePath != "" {
		info, err := os.Stat(devicePath)
		if err != nil || info.IsDir() {
			return "offline"
		}
		return "online"
	}

	if spoolerName != "" {
		resolved := resolveSpoolerQueueName(spoolerName)
		if resolved != "" && probeSpoolerPrinter(resolved) {
			return "online"
		}
		if probeSpoolerPrinter(spoolerName) {
			return "online"
		}
		return "offline"
	}

	transport := strings.ToLower(strings.TrimSpace(p.Transport))
	if transport == "" || transport == "agent" || transport == "cloud" {
		return "online"
	}
	if transport == "spooler" || transport == "usb" {
		if best := pickBestPhysicalPrinter(discoverPlatformPrinters()); best != nil {
			return "online"
		}
	}
	return "offline"
}

func isVirtualPrinterName(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	if lower == "" {
		return true
	}
	virtualTokens := []string{
		"microsoft print to pdf",
		"microsoft xps",
		"onenote",
		"fax",
		"save as pdf",
		"cups-pdf",
		"pdfwriter",
		"adobe pdf",
		"foxit",
		"nitro pdf",
	}
	for _, tok := range virtualTokens {
		if strings.Contains(lower, tok) {
			return true
		}
	}
	return false
}

func isThermalPrinterHint(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	if lower == "" {
		return false
	}
	hints := []string{
		"tvs", "rp3", "rp_", "rp-", "rp ", "lp46", "epson", "tm-", "tm_",
		"pos", "thermal", "receipt", "xprinter", "xp-", "xp_", "rongta",
		"star ", "tsp", "citizen", "bixolon", "tsc", "zebra", "zd2", "godex",
		"ruggtek", "essae", "everycom", "hprt", "munbyn", "sewoo", "gprinter",
	}
	for _, h := range hints {
		if strings.Contains(lower, h) {
			return true
		}
	}
	return false
}

func normalizePrinterQueueKey(name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(name)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// resolveSpoolerQueueName resolves exact, case-insensitive, or space/underscore-normalized
// OS queue names (e.g. "TVS RP 3200 LITE" -> "TVS_RP_3200_LITE").
func resolveSpoolerQueueName(requested string) string {
	req := strings.TrimSpace(requested)
	if req == "" {
		return ""
	}
	if probeSpoolerPrinter(req) {
		return req
	}
	wantKey := normalizePrinterQueueKey(req)
	if wantKey == "" {
		return ""
	}
	for _, p := range discoverPlatformPrinters() {
		if p.Transport != "os_spooler" {
			continue
		}
		candidate := metaString(p.ConnectionParams, "spooler_name", "printer_name")
		if candidate == "" {
			candidate = strings.TrimSpace(p.Name)
		}
		if candidate == "" {
			continue
		}
		if strings.EqualFold(candidate, req) || normalizePrinterQueueKey(candidate) == wantKey {
			return candidate
		}
	}
	return ""
}

// pickBestPhysicalPrinter chooses the best online physical thermal/USB/OS printer,
// strictly skipping virtual PDF/XPS/Fax drivers.
func pickBestPhysicalPrinter(printers []DiscoveredPrinter) *DiscoveredPrinter {
	var thermalOnline *DiscoveredPrinter
	var defaultOnline *DiscoveredPrinter
	var anyPhysicalOnline *DiscoveredPrinter

	for i := range printers {
		p := &printers[i]
		if strings.EqualFold(p.Status, "offline") {
			continue
		}
		if isVirtualPrinterName(p.Name) {
			continue
		}
		if metaBool(p.ConnectionParams, "virtual") {
			continue
		}
		if isThermalPrinterHint(p.Name) || isThermalPrinterHint(metaString(p.ConnectionParams, "device_uri")) {
			if thermalOnline == nil || metaBool(p.ConnectionParams, "is_default") {
				thermalOnline = p
			}
		}
		if metaBool(p.ConnectionParams, "is_default") && defaultOnline == nil {
			defaultOnline = p
		}
		if anyPhysicalOnline == nil {
			anyPhysicalOnline = p
		}
	}
	if thermalOnline != nil {
		return thermalOnline
	}
	if defaultOnline != nil {
		return defaultOnline
	}
	return anyPhysicalOnline
}

// probeManagedPrinters probes all managed printers concurrently so offline LAN printers
// do not compound heartbeat latency.
func probeManagedPrinters(printers []ManagedPrinter) []HeartbeatPrinterStatus {
	if len(printers) == 0 {
		return nil
	}
	results := make([]HeartbeatPrinterStatus, len(printers))
	var wg sync.WaitGroup
	for i, p := range printers {
		id := strings.TrimSpace(p.ID)
		if id == "" {
			continue
		}
		wg.Add(1)
		go func(idx int, mp ManagedPrinter, pid string) {
			defer wg.Done()
			results[idx] = HeartbeatPrinterStatus{
				PrinterID: pid,
				Status:    probeManagedPrinter(mp),
			}
		}(i, p, id)
	}
	wg.Wait()

	out := make([]HeartbeatPrinterStatus, 0, len(results))
	for _, r := range results {
		if r.PrinterID != "" {
			out = append(out, r)
		}
	}
	return out
}

func isDryRunEnabled() bool {
	return strings.EqualFold(strings.TrimSpace(os.Getenv("SELFX_DRY_RUN")), "true")
}

// finalizeEscPosPayload appends ESC/POS feed+cut and cash drawer pulse commands
// only for ESC/POS or raw payloads, guarding against duplicate cuts and double drawer kicks.
func finalizeEscPosPayload(raw []byte, format string, cut string, drawer bool) []byte {
	out := make([]byte, len(raw))
	copy(out, raw)

	normalizedFormat := strings.ToLower(strings.TrimSpace(format))
	if normalizedFormat != "" && normalizedFormat != "escpos" && normalizedFormat != "raw" {
		return out
	}

	normalizedCut := strings.ToLower(strings.TrimSpace(cut))
	if !hasTrailingEscPosCut(out) {
		switch normalizedCut {
		case "partial":
			out = append(out, escposPartialCut...)
		case "full":
			out = append(out, escposFullCut...)
		}
	}

	if drawer && !bytes.Contains(out, escposKickMarker) {
		out = append(out, escposDrawerKick...)
	}

	return out
}

func hasTrailingEscPosCut(data []byte) bool {
	if len(data) < 2 {
		return false
	}
	// Standard ESC/POS cut sequences are GS V m (3 bytes) or GS V m n (4 bytes),
	// optionally followed by a 5-byte ESC p drawer kick at the very end of the payload.
	tail := data
	if len(tail) > 10 {
		tail = tail[len(tail)-10:]
	}
	return bytes.Contains(tail, escposCutMarker)
}

// dispatchPayload routes raw bytes to the configured physical transport (LAN TCP 9100,
// local USB/serial device_path, or OS spooler) and returns real errors on hardware failure.
// Disk spooling only occurs when no physical target is configured AND SELFX_DRY_RUN=true.
func dispatchPayload(payload []byte, target PrintTarget) (string, error) {
	ip := strings.TrimSpace(target.PrinterIP)
	port := strings.TrimSpace(target.PrinterPort)
	devicePath := strings.TrimSpace(target.DevicePath)
	spoolerName := strings.TrimSpace(target.SpoolerName)

	if ip != "" {
		if err := dispatchTCP(payload, ip, port); err != nil {
			return "", err
		}
		return "tcp", nil
	}

	if devicePath != "" || spoolerName != "" {
		target.DevicePath = devicePath
		target.SpoolerName = spoolerName
		if spoolerName != "" && !strings.EqualFold(spoolerName, "Store Hub Printer") {
			if resolved := resolveSpoolerQueueName(spoolerName); resolved != "" {
				target.SpoolerName = resolved
			}
		}
		if strings.EqualFold(spoolerName, "Store Hub Printer") && devicePath == "" {
			if best := pickBestPhysicalPrinter(discoverPlatformPrinters()); best != nil {
				if bestQueue := metaString(best.ConnectionParams, "spooler_name", "printer_name"); bestQueue != "" {
					target.SpoolerName = bestQueue
				} else if bestDev := metaString(best.ConnectionParams, "device_path"); bestDev != "" {
					target.SpoolerName = ""
					target.DevicePath = bestDev
				}
			}
		}
		transport, err := dispatchLocalPlatform(payload, target)
		if err != nil {
			return "", err
		}
		return transport, nil
	}

	// Zero-config fallback ONLY when explicitly routed to a local spooler/USB hub printer
	// without a specific queue name yet (preserves explicit 502 error when no target/transport is sent).
	normTransport := strings.ToLower(strings.TrimSpace(target.Transport))
	if normTransport == "spooler" || normTransport == "usb" {
		if best := pickBestPhysicalPrinter(discoverPlatformPrinters()); best != nil {
			autoTarget := target
			autoTarget.SpoolerName = metaString(best.ConnectionParams, "spooler_name", "printer_name")
			autoTarget.DevicePath = metaString(best.ConnectionParams, "device_path")
			if autoTarget.SpoolerName != "" || autoTarget.DevicePath != "" {
				transport, err := dispatchLocalPlatform(payload, autoTarget)
				if err != nil {
					return "", err
				}
				return transport, nil
			}
		}
	}

	if target.DryRun {
		spoolDir := strings.TrimSpace(target.SpoolDir)
		if spoolDir == "" {
			spoolDir = "spool"
		}
		if err := os.MkdirAll(spoolDir, 0o755); err != nil {
			return "", fmt.Errorf("dry-run spool mkdir failed: %w", err)
		}
		fileName := fmt.Sprintf("receipt_%d.bin", time.Now().UnixNano())
		if id := sanitizeJobFilename(target.JobID); id != "" {
			fileName = fmt.Sprintf("job_%s.bin", id)
		}
		spoolPath := filepath.Join(spoolDir, fileName)
		if err := os.WriteFile(spoolPath, payload, 0o600); err != nil {
			return "", fmt.Errorf("dry-run spool write failed: %w", err)
		}
		return "dry_run_spool", nil
	}

	return "", errors.New("No target printer_ip, device_path, or spooler_name configured")
}

func dispatchTCP(payload []byte, ip, port string) error {
	hostPort := resolveTCPHostPort(ip, port)
	conn, err := net.DialTimeout("tcp", hostPort, 5*time.Second)
	if err != nil {
		return fmt.Errorf("tcp dial %s failed: %w", hostPort, err)
	}
	defer conn.Close()

	pacingAllowance := time.Duration((len(payload)/defaultPacedChunkSize)+1) * defaultPacedPause
	if err := conn.SetWriteDeadline(time.Now().Add(10*time.Second + pacingAllowance)); err != nil {
		return fmt.Errorf("tcp set deadline %s failed: %w", hostPort, err)
	}

	if err := writePacedChunks(conn, payload, defaultPacedChunkSize, defaultPacedPause); err != nil {
		return fmt.Errorf("tcp write %s failed: %w", hostPort, err)
	}
	return nil
}

// writePacedChunks streams data to w in bounded chunks with an inter-chunk pause
// whenever len(data) > chunkSize so 4 KB thermal printer receive buffers never overrun.
func writePacedChunks(w io.Writer, data []byte, chunkSize int, pause time.Duration) error {
	if len(data) == 0 {
		return nil
	}
	if chunkSize <= 0 {
		chunkSize = defaultPacedChunkSize
	}
	if pause < 0 {
		pause = 0
	}
	shouldPace := len(data) > chunkSize && pause > 0
	for offset := 0; offset < len(data); offset += chunkSize {
		end := offset + chunkSize
		if end > len(data) {
			end = len(data)
		}
		if err := writeAll(w, data[offset:end]); err != nil {
			return err
		}
		if shouldPace && end < len(data) {
			time.Sleep(pause)
		}
	}
	return nil
}

type pacedChunkReader struct {
	data       []byte
	offset     int
	chunkSize  int
	pause      time.Duration
	shouldPace bool
}

func newPacedChunkReader(data []byte, chunkSize int, pause time.Duration) *pacedChunkReader {
	if chunkSize <= 0 {
		chunkSize = defaultPacedChunkSize
	}
	if pause < 0 {
		pause = 0
	}
	return &pacedChunkReader{
		data:       data,
		chunkSize:  chunkSize,
		pause:      pause,
		shouldPace: len(data) > chunkSize && pause > 0,
	}
}

func (r *pacedChunkReader) Read(p []byte) (int, error) {
	if r.offset >= len(r.data) {
		return 0, io.EOF
	}
	if r.offset > 0 && r.shouldPace {
		time.Sleep(r.pause)
	}
	remain := len(r.data) - r.offset
	n := r.chunkSize
	if len(p) < n {
		n = len(p)
	}
	if remain < n {
		n = remain
	}
	copy(p[:n], r.data[r.offset:r.offset+n])
	r.offset += n
	return n, nil
}

func writeAll(w interface{ Write([]byte) (int, error) }, data []byte) error {
	total := 0
	for total < len(data) {
		n, err := w.Write(data[total:])
		if err != nil {
			return err
		}
		if n == 0 {
			return errors.New("short write: 0 bytes written")
		}
		total += n
	}
	return nil
}

func sanitizeJobFilename(id string) string {
	id = strings.TrimSpace(id)
	if id == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func metaString(meta map[string]interface{}, keys ...string) string {
	if meta == nil {
		return ""
	}
	for _, k := range keys {
		if raw, ok := meta[k]; ok && raw != nil {
			if s, ok := raw.(string); ok {
				if trimmed := strings.TrimSpace(s); trimmed != "" {
					return trimmed
				}
			}
		}
	}
	return ""
}

func metaPort(meta map[string]interface{}, keys ...string) string {
	if meta == nil {
		return ""
	}
	for _, k := range keys {
		if raw, ok := meta[k]; ok && raw != nil {
			if p := anyToPort(raw); p != "" {
				return p
			}
		}
	}
	return ""
}

func metaBool(meta map[string]interface{}, keys ...string) bool {
	if meta == nil {
		return false
	}
	for _, k := range keys {
		if raw, ok := meta[k]; ok && raw != nil {
			switch v := raw.(type) {
			case bool:
				return v
			case string:
				if strings.EqualFold(strings.TrimSpace(v), "true") || strings.TrimSpace(v) == "1" {
					return true
				}
			case float64:
				return v != 0
			}
		}
	}
	return false
}

func anyToPort(v interface{}) string {
	if v == nil {
		return ""
	}
	switch val := v.(type) {
	case string:
		return strings.TrimSpace(val)
	case float64:
		if val > 0 {
			return strconv.Itoa(int(val))
		}
	case int:
		if val > 0 {
			return strconv.Itoa(val)
		}
	case int64:
		if val > 0 {
			return strconv.FormatInt(val, 10)
		}
	}
	return ""
}
