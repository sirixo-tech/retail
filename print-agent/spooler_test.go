package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"
)

type recordingChunkWriter struct {
	buf          bytes.Buffer
	writeSizes   []int
	writeTimes   []time.Time
	maxPerWrite  int
	failAfter    int
	writesSoFar  int
}

func (w *recordingChunkWriter) Write(p []byte) (int, error) {
	if w.failAfter > 0 && w.writesSoFar >= w.failAfter {
		return 0, errors.New("simulated usb write error")
	}
	w.writesSoFar++
	n := len(p)
	if w.maxPerWrite > 0 && n > w.maxPerWrite {
		n = w.maxPerWrite
	}
	w.writeSizes = append(w.writeSizes, n)
	w.writeTimes = append(w.writeTimes, time.Now())
	_, _ = w.buf.Write(p[:n])
	return n, nil
}

func makeDeterministicEscposPayload(size int) []byte {
	payload := make([]byte, size)
	// Prefix with realistic ESC @ + ESC * 33 header bytes, then deterministic full-byte-range data
	header := []byte{0x1B, 0x40, 0x1B, 0x74, 0x00, 0x1B, 0x61, 0x01, 0x1B, 0x33, 0x18, 0x1B, 0x2A, 0x21, 0x00, 0x01}
	copy(payload, header)
	for i := len(header); i < size; i++ {
		payload[i] = byte((i*31 + 17) & 0xFF)
	}
	if size >= 4 {
		copy(payload[size-4:], []byte{0x1D, 0x56, 0x42, 0x03})
	}
	return payload
}

func TestWritePacedChunks6000ByteFidelity(t *testing.T) {
	payload := makeDeterministicEscposPayload(6000)

	t.Run("exact 512-byte chunking and pacing on 6000-byte payload", func(t *testing.T) {
		w := &recordingChunkWriter{}
		pause := 4 * time.Millisecond
		start := time.Now()

		if err := writePacedChunks(w, payload, 512, pause); err != nil {
			t.Fatalf("writePacedChunks failed: %v", err)
		}
		elapsed := time.Since(start)

		if !bytes.Equal(w.buf.Bytes(), payload) {
			t.Fatalf("6000-byte payload fidelity mismatch: got %d bytes, want %d bytes", w.buf.Len(), len(payload))
		}
		// 6000 / 512 = 11 full chunks (5632B) + 1 tail chunk (368B) = 12 chunks
		if len(w.writeSizes) != 12 {
			t.Fatalf("expected 12 chunk writes for 6000 bytes @ 512B, got %d (%v)", len(w.writeSizes), w.writeSizes)
		}
		for i, sz := range w.writeSizes {
			if sz > 512 {
				t.Fatalf("chunk %d exceeded 512 bytes: got %d", i, sz)
			}
			if i < 11 && sz != 512 {
				t.Fatalf("chunk %d expected 512 bytes, got %d", i, sz)
			}
			if i == 11 && sz != 368 {
				t.Fatalf("final chunk expected 368 bytes, got %d", sz)
			}
		}
		// 11 inter-chunk pauses of 4ms => at least ~35ms (allowing minor timer jitter)
		if elapsed < 35*time.Millisecond {
			t.Fatalf("expected >= 35ms paced duration across 11 pauses, took %v", elapsed)
		}
	})

	t.Run("handles partial short writes cleanly with 100% fidelity", func(t *testing.T) {
		w := &recordingChunkWriter{maxPerWrite: 199}
		if err := writePacedChunks(w, payload, 512, 1*time.Millisecond); err != nil {
			t.Fatalf("writePacedChunks with short writes failed: %v", err)
		}
		if !bytes.Equal(w.buf.Bytes(), payload) {
			t.Fatalf("short-write fidelity mismatch: got %d bytes, want %d", w.buf.Len(), len(payload))
		}
	})

	t.Run("small payload <= 512 bytes writes in 1 chunk with zero sleep", func(t *testing.T) {
		small := makeDeterministicEscposPayload(512)
		w := &recordingChunkWriter{}
		start := time.Now()
		if err := writePacedChunks(w, small, 512, 50*time.Millisecond); err != nil {
			t.Fatalf("writePacedChunks small failed: %v", err)
		}
		if elapsed := time.Since(start); elapsed >= 40*time.Millisecond {
			t.Fatalf("expected zero pause for <=512B payload, took %v", elapsed)
		}
		if !bytes.Equal(w.buf.Bytes(), small) || len(w.writeSizes) != 1 {
			t.Fatalf("unexpected small payload result: len=%d writes=%d", w.buf.Len(), len(w.writeSizes))
		}
	})

	t.Run("empty payload is no-op and writer errors propagate", func(t *testing.T) {
		w := &recordingChunkWriter{}
		if err := writePacedChunks(w, nil, 512, 12*time.Millisecond); err != nil {
			t.Fatalf("expected nil error on empty payload, got %v", err)
		}
		if len(w.writeSizes) != 0 {
			t.Fatalf("expected 0 writes on empty payload, got %d", len(w.writeSizes))
		}

		failW := &recordingChunkWriter{failAfter: 2}
		if err := writePacedChunks(failW, payload, 512, 1*time.Millisecond); err == nil {
			t.Fatal("expected error from failing writer, got nil")
		}
	})
}

func TestPacedChunkReader6000ByteFidelity(t *testing.T) {
	payload := makeDeterministicEscposPayload(6000)
	r := newPacedChunkReader(payload, 512, 2*time.Millisecond)

	start := time.Now()
	got, err := io.ReadAll(r)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("pacedChunkReader ReadAll failed: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("pacedChunkReader fidelity mismatch: got %d bytes, want %d", len(got), len(payload))
	}
	if elapsed < 18*time.Millisecond {
		t.Fatalf("expected paced reads to take >=18ms across 11 pauses, took %v", elapsed)
	}
}

func TestDispatch6000BytePacedTransportsFidelity(t *testing.T) {
	payload := makeDeterministicEscposPayload(6000)

	t.Run("TCP 9100 paced write preserves 6000 bytes", func(t *testing.T) {
		host, port, received := startMockTCPPrinter(t)
		if err := dispatchTCP(payload, host, port); err != nil {
			t.Fatalf("dispatchTCP 6000B failed: %v", err)
		}
		select {
		case got := <-received:
			if !bytes.Equal(got, payload) {
				t.Fatalf("TCP 6000B mismatch: got %d bytes, want %d", len(got), len(payload))
			}
		case <-time.After(4 * time.Second):
			t.Fatal("timed out waiting for 6000B TCP payload")
		}
	})

	if runtime.GOOS == "windows" {
		return
	}

	t.Run("Unix device_path paced write preserves 6000 bytes", func(t *testing.T) {
		devFile := filepath.Join(t.TempDir(), "mock-usb-lp0")
		if err := os.WriteFile(devFile, nil, 0o600); err != nil {
			t.Fatalf("failed to create mock device file: %v", err)
		}
		allowTestDevicePath(t, devFile)
		transport, err := dispatchLocalPlatform(payload, PrintTarget{DevicePath: devFile})
		if err != nil {
			t.Fatalf("dispatchLocalPlatform usb failed: %v", err)
		}
		if transport != "usb" {
			t.Fatalf("expected transport usb, got %q", transport)
		}
		got, err := os.ReadFile(devFile)
		if err != nil {
			t.Fatalf("failed reading mock device file: %v", err)
		}
		if !bytes.Equal(got, payload) {
			t.Fatalf("device_path 6000B mismatch: got %d bytes, want %d", len(got), len(payload))
		}
	})

	t.Run("Unix CUPS IPP paced body preserves 6000 bytes", func(t *testing.T) {
		resetTestState(t)
		sockDir, err := os.MkdirTemp("/tmp", "selfx-cups-6k-")
		if err != nil {
			t.Fatalf("failed to create temp dir: %v", err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
		sockPath := filepath.Join(sockDir, "cups.sock")

		ln, err := net.Listen("unix", sockPath)
		if err != nil {
			t.Fatalf("failed to listen on mock CUPS socket: %v", err)
		}
		t.Cleanup(func() { _ = ln.Close() })

		var (
			mu      sync.Mutex
			gotBody []byte
		)
		srv := &http.Server{
			Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				raw, _ := io.ReadAll(r.Body)
				mu.Lock()
				gotBody = raw
				mu.Unlock()

				var resp [9]byte
				resp[0] = 0x01
				resp[1] = 0x01
				binary.BigEndian.PutUint16(resp[2:4], 0x0000)
				if len(raw) >= 8 {
					copy(resp[4:8], raw[4:8])
				}
				resp[8] = 0x03
				w.Header().Set("Content-Type", "application/ipp")
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write(resp[:])
			}),
		}
		go func() { _ = srv.Serve(ln) }()
		t.Cleanup(func() { _ = srv.Close() })

		t.Setenv("SELFX_CUPS_SOCKET", sockPath)
		transport, err := dispatchLocalPlatform(payload, PrintTarget{
			SpoolerName: "TVS_RP3200",
			JobID:       "job-ipp-6000",
		})
		if err != nil {
			t.Fatalf("CUPS IPP 6000B dispatch failed: %v", err)
		}
		if transport != "os_spooler" {
			t.Fatalf("expected os_spooler, got %q", transport)
		}
		mu.Lock()
		body := gotBody
		mu.Unlock()
		if !bytes.HasSuffix(body, payload) {
			t.Fatalf("CUPS IPP 6000B payload suffix mismatch (body len=%d)", len(body))
		}
	})
}

func TestContainsRasterEscPos(t *testing.T) {
	cases := []struct {
		name string
		data []byte
		want bool
	}{
		{
			name: "GS v 0 compact raster bitmap",
			data: []byte{0x1B, 0x40, 0x1D, 0x76, 0x30, 0x00, 0x08, 0x00, 0x02, 0x00, 0xFF, 0xFF},
			want: true,
		},
		{
			name: "ESC star 24-dot bit-image",
			data: []byte{0x1B, 0x40, 0x1B, 0x33, 0x18, 0x1B, 0x2A, 0x21, 0x10, 0x00, 0xAA},
			want: true,
		},
		{
			name: "NV stored logo FS p 1 0 (not raster)",
			data: []byte{0x1B, 0x40, 0x1C, 0x70, 0x01, 0x00, 'H', 'I', '\n'},
			want: false,
		},
		{
			name: "plain text receipt",
			data: []byte("\x1B@SELFX RETAIL\nTOTAL Rs.100.00\n\x1DV\x42\x03"),
			want: false,
		},
		{
			name: "empty bytes",
			data: nil,
			want: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := containsRasterEscPos(tc.data); got != tc.want {
				t.Fatalf("containsRasterEscPos(%s) = %v, want %v", tc.name, got, tc.want)
			}
		})
	}
}

func TestRasterSettlePauseSerializedWorker(t *testing.T) {
	origPause := rasterSettlePause
	rasterSettlePause = 65 * time.Millisecond
	t.Cleanup(func() {
		rasterSettlePause = origPause
	})

	gsV0Payload := []byte{0x1B, 0x40, 0x1D, 0x76, 0x30, 0x00, 0x02, 0x00, 0x01, 0x00, 0xFF, 0xAA, 0x0A, 0x1D, 0x56, 0x42, 0x03}
	textPayload := []byte("\x1B@STORE COPY\n1 x Milk\n\x1DV\x41\x03")

	t.Run("settleAfterRasterDispatch sleeps only for non-dryrun raster payloads", func(t *testing.T) {
		start := time.Now()
		settleAfterRasterDispatch(gsV0Payload, false)
		if elapsed := time.Since(start); elapsed < 55*time.Millisecond {
			t.Fatalf("expected >=55ms settle pause for GS v 0 raster, got %v", elapsed)
		}

		startDry := time.Now()
		settleAfterRasterDispatch(gsV0Payload, true)
		if elapsed := time.Since(startDry); elapsed >= 40*time.Millisecond {
			t.Fatalf("expected no settle pause in dry-run mode, got %v", elapsed)
		}

		startText := time.Now()
		settleAfterRasterDispatch(textPayload, false)
		if elapsed := time.Since(startText); elapsed >= 40*time.Millisecond {
			t.Fatalf("expected no settle pause for text-only receipt, got %v", elapsed)
		}
	})

	t.Run("pollCloudOnce enforces raster settle pause between Copy 1 and Copy 2 on same printer", func(t *testing.T) {
		resetTestState(t)
		host, port, received := startMockTCPPrinter(t)

		type arrival struct {
			at   time.Time
			data []byte
		}
		arrivals := make(chan arrival, 2)
		go func() {
			for i := 0; i < 2; i++ {
				got := <-received
				arrivals <- arrival{at: time.Now(), data: got}
			}
		}()

		cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/v1/agent/print-jobs/poll" {
				writeJSON(w, http.StatusOK, map[string]interface{}{
					"data": map[string]interface{}{
						"printer_id": "prn-tvs",
						"scope":      "store",
						"jobs": []map[string]interface{}{
							{
								"id":     "job-raster-copy-1",
								"cut":    "partial",
								"drawer": false,
								"command_plan": map[string]interface{}{
									"format": "escpos",
									"data":   base64.StdEncoding.EncodeToString(gsV0Payload),
									"metadata": map[string]interface{}{
										"printer_ip":   host,
										"printer_port": port,
									},
								},
							},
							{
								"id":     "job-text-copy-2",
								"cut":    "full",
								"drawer": false,
								"command_plan": map[string]interface{}{
									"format": "escpos",
									"data":   base64.StdEncoding.EncodeToString(textPayload),
									"metadata": map[string]interface{}{
										"printer_ip":   host,
										"printer_port": port,
									},
								},
							},
						},
					},
				})
				return
			}
			writeJSON(w, http.StatusOK, map[string]interface{}{"data": map[string]string{"status": "printed"}})
		}))
		t.Cleanup(cloudSrv.Close)

		ok, count, _ := pollCloudOnce(context.Background(), cloudSrv.Client(), state, cloudSrv.URL, "tok-settle-test", "agent-test", "store")
		if !ok || count != 2 {
			t.Fatalf("pollCloudOnce failed: ok=%v count=%d", ok, count)
		}
		state.workerPool.WaitIdle()

		first := <-arrivals
		second := <-arrivals
		gap := second.at.Sub(first.at)
		if gap < 50*time.Millisecond {
			t.Fatalf("expected Copy 2 to wait >=50ms after raster Copy 1, got gap=%v", gap)
		}
		if !bytes.Equal(first.data, gsV0Payload) {
			t.Fatalf("Copy 1 bytes mismatch: got %d bytes, want %d", len(first.data), len(gsV0Payload))
		}
		if !bytes.Equal(second.data, textPayload) {
			t.Fatalf("Copy 2 bytes mismatch: got %d bytes, want %d", len(second.data), len(textPayload))
		}
	})

	t.Run("handlePrint enforces raster settle pause for non-dryrun raster job", func(t *testing.T) {
		resetTestState(t)
		host, port, received := startMockTCPPrinter(t)
		token := "tok-bridge-raster-123456"
		state.mu.Lock()
		state.authorizedTokens[token] = true
		state.mu.Unlock()

		payloadBody, _ := json.Marshal(map[string]interface{}{
			"job_id":       "bridge-raster-job-1",
			"printer_ip":   host,
			"printer_port": port,
			"command_plan": map[string]interface{}{
				"format": "escpos",
				"data":   base64.StdEncoding.EncodeToString(gsV0Payload),
			},
		})
		req := httptest.NewRequest(http.MethodPost, "/print", bytes.NewReader(payloadBody))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Device-Token", token)
		rec := httptest.NewRecorder()

		start := time.Now()
		handlePrint(rec, req)
		elapsed := time.Since(start)

		if rec.Code != http.StatusOK {
			t.Fatalf("handlePrint expected 200, got %d: %s", rec.Code, rec.Body.String())
		}
		if elapsed < 55*time.Millisecond {
			t.Fatalf("expected handlePrint raster settle pause >=55ms, got %v", elapsed)
		}
		select {
		case got := <-received:
			if !bytes.Equal(got, gsV0Payload) {
				t.Fatalf("handlePrint bytes mismatch")
			}
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for mock TCP printer bytes")
		}
	})
}
