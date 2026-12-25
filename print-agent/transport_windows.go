//go:build windows

package main

import (
	"fmt"
	"os"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

const (
	printerEnumLocal       = 0x00000002
	printerEnumConnections = 0x00000004
)

var (
	modWinspool          = syscall.NewLazyDLL("winspool.drv")
	procOpenPrinterW     = modWinspool.NewProc("OpenPrinterW")
	procClosePrinter     = modWinspool.NewProc("ClosePrinter")
	procStartDocPrinterW = modWinspool.NewProc("StartDocPrinterW")
	procEndDocPrinter    = modWinspool.NewProc("EndDocPrinter")
	procStartPagePrinter = modWinspool.NewProc("StartPagePrinter")
	procEndPagePrinter   = modWinspool.NewProc("EndPagePrinter")
	procWritePrinter     = modWinspool.NewProc("WritePrinter")
	procEnumPrintersW    = modWinspool.NewProc("EnumPrintersW")
)

type docInfo1W struct {
	pDocName    *uint16
	pOutputFile *uint16
	pDatatype   *uint16
}

type printerInfo4W struct {
	pPrinterName *uint16
	pServerName  *uint16
	attributes   uint32
}

func validatePlatformDevicePath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if testAllowedDevicePathOverride != nil && testAllowedDevicePathOverride(trimmed) {
		return trimmed, nil
	}
	return validateWindowsDevicePathString(trimmed)
}

func dispatchLocalPlatform(payload []byte, target PrintTarget) (string, error) {
	spoolerName := strings.TrimSpace(target.SpoolerName)
	devicePath := strings.TrimSpace(target.DevicePath)

	if spoolerName != "" {
		brandPrefix := strings.TrimSpace(os.Getenv("SELFX_BRAND_NAME"))
		if brandPrefix == "" {
			brandPrefix = "POS Receipt"
		}
		docName := brandPrefix + " Job"
		if id := strings.TrimSpace(target.JobID); id != "" {
			docName = brandPrefix + " Job " + id
		}
		if err := writeWindowsRawPrinter(spoolerName, docName, payload); err != nil {
			return "", err
		}
		return "os_spooler", nil
	}

	if devicePath != "" {
		safePath, valErr := validatePlatformDevicePath(devicePath)
		if valErr != nil {
			return "", valErr
		}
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

	return "", errNoLocalTarget
}

type winPrinterWriter struct {
	handle      uintptr
	printerName string
}

func (w winPrinterWriter) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	var written uint32
	r1, _, callErr := procWritePrinter.Call(
		w.handle,
		uintptr(unsafe.Pointer(&p[0])),
		uintptr(len(p)),
		uintptr(unsafe.Pointer(&written)),
	)
	runtime.KeepAlive(p)
	if r1 == 0 {
		return 0, fmt.Errorf("WritePrinter(%q) failed: %w", w.printerName, callErr)
	}
	if written == 0 {
		return 0, fmt.Errorf("WritePrinter(%q) wrote 0 bytes", w.printerName)
	}
	return int(written), nil
}

func writeWindowsRawPrinter(printerName, docName string, payload []byte) error {
	namePtr, err := syscall.UTF16PtrFromString(printerName)
	if err != nil {
		return fmt.Errorf("invalid printer name %q: %w", printerName, err)
	}
	docNamePtr, err := syscall.UTF16PtrFromString(docName)
	if err != nil {
		return fmt.Errorf("invalid document name %q: %w", docName, err)
	}
	datatypePtr, err := syscall.UTF16PtrFromString("RAW")
	if err != nil {
		return fmt.Errorf("failed to encode RAW datatype: %w", err)
	}

	var handle uintptr
	r1, _, callErr := procOpenPrinterW.Call(
		uintptr(unsafe.Pointer(namePtr)),
		uintptr(unsafe.Pointer(&handle)),
		0,
	)
	runtime.KeepAlive(namePtr)
	if r1 == 0 {
		return fmt.Errorf("OpenPrinterW(%q) failed: %w", printerName, callErr)
	}
	defer procClosePrinter.Call(handle)

	docInfo := docInfo1W{
		pDocName:    docNamePtr,
		pOutputFile: nil,
		pDatatype:   datatypePtr,
	}
	r1, _, callErr = procStartDocPrinterW.Call(
		handle,
		1,
		uintptr(unsafe.Pointer(&docInfo)),
	)
	runtime.KeepAlive(docNamePtr)
	runtime.KeepAlive(datatypePtr)
	runtime.KeepAlive(&docInfo)
	if r1 == 0 {
		return fmt.Errorf("StartDocPrinterW(%q) failed: %w", printerName, callErr)
	}
	defer procEndDocPrinter.Call(handle)

	r1, _, callErr = procStartPagePrinter.Call(handle)
	if r1 == 0 {
		return fmt.Errorf("StartPagePrinter(%q) failed: %w", printerName, callErr)
	}
	defer procEndPagePrinter.Call(handle)

	writer := winPrinterWriter{
		handle:      handle,
		printerName: printerName,
	}
	if err := writePacedChunks(writer, payload, defaultPacedChunkSize, defaultPacedPause); err != nil {
		return err
	}

	return nil
}

func probeSpoolerPrinter(spoolerName string) bool {
	name := strings.TrimSpace(spoolerName)
	if name == "" {
		return false
	}
	namePtr, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return false
	}
	var handle uintptr
	r1, _, _ := procOpenPrinterW.Call(
		uintptr(unsafe.Pointer(namePtr)),
		uintptr(unsafe.Pointer(&handle)),
		0,
	)
	runtime.KeepAlive(namePtr)
	if r1 == 0 {
		return false
	}
	_, _, _ = procClosePrinter.Call(handle)
	return true
}

func discoverPlatformPrinters() []DiscoveredPrinter {
	printers := make([]DiscoveredPrinter, 0)
	flags := uintptr(printerEnumLocal | printerEnumConnections)

	var needed, returned uint32
	_, _, _ = procEnumPrintersW.Call(
		flags,
		0,
		4, // Level 4: PRINTER_INFO_4W (fast local/registry enumeration)
		0,
		0,
		uintptr(unsafe.Pointer(&needed)),
		uintptr(unsafe.Pointer(&returned)),
	)
	if needed == 0 {
		return printers
	}

	wordSize := int(unsafe.Sizeof(uintptr(0)))
	wordCount := (int(needed) + wordSize - 1) / wordSize
	words := make([]uintptr, wordCount)
	bufBytes := uintptr(len(words) * wordSize)

	r1, _, _ := procEnumPrintersW.Call(
		flags,
		0,
		4,
		uintptr(unsafe.Pointer(&words[0])),
		bufBytes,
		uintptr(unsafe.Pointer(&needed)),
		uintptr(unsafe.Pointer(&returned)),
	)
	if r1 == 0 || returned == 0 {
		runtime.KeepAlive(words)
		return printers
	}

	infos := unsafe.Slice((*printerInfo4W)(unsafe.Pointer(&words[0])), returned)
	thermal := make([]DiscoveredPrinter, 0)
	regular := make([]DiscoveredPrinter, 0)
	virtual := make([]DiscoveredPrinter, 0)
	for _, info := range infos {
		name := strings.TrimSpace(utf16PtrToString(info.pPrinterName))
		if name == "" {
			continue
		}
		isVirt := isVirtualPrinterName(name)
		cp := map[string]interface{}{
			"spooler_name": name,
			"printer_name": name,
		}
		if isVirt {
			cp["virtual"] = true
		}
		item := DiscoveredPrinter{
			Name:             name,
			Transport:        "os_spooler",
			ConnectionParams: cp,
			Status:           "online",
		}
		if isVirt {
			virtual = append(virtual, item)
		} else if isThermalPrinterHint(name) {
			thermal = append(thermal, item)
		} else {
			regular = append(regular, item)
		}
	}
	runtime.KeepAlive(words)

	printers = append(printers, thermal...)
	printers = append(printers, regular...)
	printers = append(printers, virtual...)
	return printers
}

func utf16PtrToString(p *uint16) string {
	if p == nil {
		return ""
	}
	s := unsafe.Slice(p, 4096)
	n := 0
	for n < len(s) && s[n] != 0 {
		n++
	}
	return syscall.UTF16ToString(s[:n])
}
