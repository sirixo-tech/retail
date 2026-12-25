package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func resetTestState(t *testing.T) string {
	t.Helper()
	tmpDir := t.TempDir()
	cfgPath := filepath.Join(tmpDir, "config.json")
	spoolDir := filepath.Join(tmpDir, "spool")

	t.Setenv("SELFX_CONFIG_PATH", cfgPath)
	t.Setenv("SELFX_SPOOL", spoolDir)
	t.Setenv("SELFX_DRY_RUN", "")
	t.Setenv("CLOUD_API_URL", "")
	t.Setenv("PRINTER_DEVICE_TOKEN", "")
	t.Setenv("AGENT_SCOPE", "")
	t.Setenv("AGENT_ID", "")
	t.Setenv("SELFX_CUPS_SOCKET", "")
	t.Setenv("SELFX_ALLOW_DEV_TOKEN", "")
	t.Setenv("SELFX_ALLOWED_ORIGINS", "")

	state = newAgentState()
	t.Cleanup(func() {
		state.StopPoller()
	})
	return cfgPath
}

func newLocalBridgeReq(method, target string, body io.Reader) *http.Request {
	req := httptest.NewRequest(method, target, body)
	req.Host = "127.0.0.1:27182"
	req.RemoteAddr = "127.0.0.1:54321"
	return req
}

func seedTestDeviceToken(t *testing.T, token string) string {
	t.Helper()
	if token == "" {
		token = "tok_test_paired_device_secret_001"
	}
	state.mu.Lock()
	state.deviceToken = token
	state.authorizedTokens[token] = true
	state.mu.Unlock()
	return token
}

func allowTestDevicePath(t *testing.T, exactPath string) {
	t.Helper()
	prev := testAllowedDevicePathOverride
	testAllowedDevicePathOverride = func(p string) bool {
		return p == exactPath
	}
	t.Cleanup(func() {
		testAllowedDevicePathOverride = prev
	})
}

func startMockTCPPrinter(t *testing.T) (host string, port string, received <-chan []byte) {
	t.Helper()
	prevLoopback := allowLoopbackTCPForTesting
	allowLoopbackTCPForTesting = true
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		allowLoopbackTCPForTesting = prevLoopback
		t.Fatalf("failed to start mock TCP printer: %v", err)
	}
	ch := make(chan []byte, 16)

	go func() {
		for {
			conn, acceptErr := ln.Accept()
			if acceptErr != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				_ = c.SetReadDeadline(time.Now().Add(2 * time.Second))
				data, _ := io.ReadAll(c)
				ch <- data
			}(conn)
		}
	}()

	t.Cleanup(func() {
		_ = ln.Close()
		allowLoopbackTCPForTesting = prevLoopback
	})

	h, p, err := net.SplitHostPort(ln.Addr().String())
	if err != nil {
		t.Fatalf("failed to split listener addr: %v", err)
	}
	return h, p, ch
}

func getClosedTCPPort(t *testing.T) (string, string) {
	t.Helper()
	prevLoopback := allowLoopbackTCPForTesting
	allowLoopbackTCPForTesting = true
	t.Cleanup(func() {
		allowLoopbackTCPForTesting = prevLoopback
	})
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to reserve ephemeral port: %v", err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	h, p, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatalf("failed to split closed addr: %v", err)
	}
	return h, p
}

func TestFinalizeEscPosPayload(t *testing.T) {
	base := []byte("SELFX RETAIL\nTOTAL: 100.00\n")

	t.Run("partial cut appended when missing", func(t *testing.T) {
		got := finalizeEscPosPayload(base, "escpos", "partial", false)
		want := append(append([]byte(nil), base...), 0x1B, 0x64, 0x03, 0x1D, 0x56, 0x42, 0x03)
		if !bytes.Equal(got, want) {
			t.Fatalf("unexpected partial cut bytes:\n got: %x\nwant: %x", got, want)
		}
	})

	t.Run("full cut appended when missing", func(t *testing.T) {
		got := finalizeEscPosPayload(base, "raw", "full", false)
		want := append(append([]byte(nil), base...), 0x1B, 0x64, 0x03, 0x1D, 0x56, 0x41, 0x03)
		if !bytes.Equal(got, want) {
			t.Fatalf("unexpected full cut bytes:\n got: %x\nwant: %x", got, want)
		}
	})

	t.Run("no double cut when payload already ends with GS V", func(t *testing.T) {
		alreadyCut := append(append([]byte(nil), base...), 0x1D, 0x56, 0x42, 0x03)
		got := finalizeEscPosPayload(alreadyCut, "escpos", "partial", false)
		if !bytes.Equal(got, alreadyCut) {
			t.Fatalf("expected no double cut:\n got: %x\nwant: %x", got, alreadyCut)
		}
		if count := bytes.Count(got, []byte{0x1D, 0x56}); count != 1 {
			t.Fatalf("expected exactly 1 GS V cut command, got %d", count)
		}

		// Also verify 3-byte GS V m form and full cut request
		shortCut := append(append([]byte(nil), base...), 0x1D, 0x56, 0x01)
		got2 := finalizeEscPosPayload(shortCut, "", "full", false)
		if !bytes.Equal(got2, shortCut) {
			t.Fatalf("expected no double cut for 3-byte GS V:\n got: %x\nwant: %x", got2, shortCut)
		}
	})

	t.Run("single drawer kick appended when missing", func(t *testing.T) {
		got := finalizeEscPosPayload(base, "escpos", "none", true)
		want := append(append([]byte(nil), base...), 0x1B, 0x70, 0x00, 0x19, 0xFA)
		if !bytes.Equal(got, want) {
			t.Fatalf("unexpected drawer kick bytes:\n got: %x\nwant: %x", got, want)
		}
		if count := bytes.Count(got, []byte{0x1B, 0x70}); count != 1 {
			t.Fatalf("expected 1 ESC p pulse, got %d", count)
		}
	})

	t.Run("no double drawer kick when payload already contains ESC p", func(t *testing.T) {
		existingKick := []byte{0x1B, 0x70, 0x00, 0x19, 0xFA}
		got := finalizeEscPosPayload(existingKick, "escpos", "none", true)
		if !bytes.Equal(got, existingKick) {
			t.Fatalf("expected no double drawer kick:\n got: %x\nwant: %x", got, existingKick)
		}
		if count := bytes.Count(got, []byte{0x1B, 0x70}); count != 1 {
			t.Fatalf("expected exactly 1 ESC p pulse, got %d", count)
		}
	})

	t.Run("idempotent when called twice with cut and drawer", func(t *testing.T) {
		once := finalizeEscPosPayload(base, "escpos", "partial", true)
		twice := finalizeEscPosPayload(once, "escpos", "partial", true)
		if !bytes.Equal(once, twice) {
			t.Fatalf("finalizeEscPosPayload is not idempotent:\n once: %x\ntwice: %x", once, twice)
		}
		if count := bytes.Count(twice, []byte{0x1D, 0x56}); count != 1 {
			t.Fatalf("expected 1 cut marker, got %d", count)
		}
		if count := bytes.Count(twice, []byte{0x1B, 0x70}); count != 1 {
			t.Fatalf("expected 1 drawer kick marker, got %d", count)
		}
	})

	t.Run("HTML and ZPL formats left completely untouched", func(t *testing.T) {
		html := []byte("<html><body><h1>Receipt</h1></body></html>")
		gotHTML := finalizeEscPosPayload(html, "html", "partial", true)
		if !bytes.Equal(gotHTML, html) {
			t.Fatalf("HTML payload must not be modified:\n got: %q\nwant: %q", gotHTML, html)
		}

		zpl := []byte("^XA^FO50,50^FDTest^FS^XZ")
		gotZPL := finalizeEscPosPayload(zpl, "zpl", "full", true)
		if !bytes.Equal(gotZPL, zpl) {
			t.Fatalf("ZPL payload must not be modified:\n got: %q\nwant: %q", gotZPL, zpl)
		}
	})
}

func TestPNACORSHeaders(t *testing.T) {
	resetTestState(t)
	router := newRouter()

	for _, path := range []string{"/status", "/print", "/wake", "/pair", "/authorize", "/discover"} {
		t.Run("OPTIONS preflight PNA on "+path, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := newLocalBridgeReq(http.MethodOptions, path, nil)
			req.Header.Set("Origin", "https://retail.sirixo.com")
			req.Header.Set("Access-Control-Request-Method", http.MethodPost)
			req.Header.Set("Access-Control-Request-Private-Network", "true")
			router.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("expected HTTP 200 on OPTIONS %s, got %d", path, rec.Code)
			}
			if got := rec.Header().Get("Access-Control-Allow-Private-Network"); got != "true" {
				t.Fatalf("expected Access-Control-Allow-Private-Network: true on %s, got %q", path, got)
			}
			if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "https://retail.sirixo.com" {
				t.Fatalf("expected echoed Access-Control-Allow-Origin: https://retail.sirixo.com, got %q", got)
			}
			if !strings.Contains(strings.Join(rec.Header().Values("Vary"), ","), "Origin") {
				t.Fatalf("expected Vary header to include Origin, got %v", rec.Header().Values("Vary"))
			}
			if !strings.Contains(strings.Join(rec.Header().Values("Vary"), ","), "Access-Control-Request-Private-Network") {
				t.Fatalf("expected Vary header to include Access-Control-Request-Private-Network, got %v", rec.Header().Values("Vary"))
			}
		})
	}

	t.Run("GET /status always sets PNA header without wildcard ACAO", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := newLocalBridgeReq(http.MethodGet, "/status", nil)
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected HTTP 200, got %d", rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Private-Network"); got != "true" {
			t.Fatalf("expected Access-Control-Allow-Private-Network: true on GET /status, got %q", got)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got == "*" {
			t.Fatalf("must never return wildcard Access-Control-Allow-Origin: *")
		}
	})
}

func TestPrintHTTPCommandPlanAndRawBase64ToMockTCP9100(t *testing.T) {
	resetTestState(t)
	tok := seedTestDeviceToken(t, "")
	host, port, received := startMockTCPPrinter(t)
	portNum, _ := strconv.Atoi(port)

	router := newRouter()

	t.Run("Web Console command_plan.data payload with cut and drawer", func(t *testing.T) {
		receipt := []byte("\x1B@SELFX SUPERMARKET\nITEM A   100.00\n")
		reqBody := map[string]interface{}{
			"job_id": "job-web-001",
			"cut":    "partial",
			"drawer": true,
			"command_plan": map[string]interface{}{
				"format": "escpos",
				"data":   base64.StdEncoding.EncodeToString(receipt),
				"metadata": map[string]interface{}{
					"printer_ip":   host,
					"printer_port": port,
				},
			},
		}
		rawJSON, _ := json.Marshal(reqBody)

		rec := httptest.NewRecorder()
		req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(rawJSON))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Device-Token", tok)
		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected HTTP 200, got %d: %s", rec.Code, rec.Body.String())
		}

		select {
		case got := <-received:
			want := append(append([]byte(nil), receipt...),
				0x1B, 0x64, 0x03, 0x1D, 0x56, 0x42, 0x03,
				0x1B, 0x70, 0x00, 0x19, 0xFA,
			)
			if !bytes.Equal(got, want) {
				t.Fatalf("TCP bytes mismatch:\n got: %x\nwant: %x", got, want)
			}
			if bytes.Count(got, []byte{0x1D, 0x56}) != 1 {
				t.Fatalf("expected exactly 1 GS V cut in TCP bytes")
			}
			if bytes.Count(got, []byte{0x1B, 0x70}) != 1 {
				t.Fatalf("expected exactly 1 ESC p pulse in TCP bytes")
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for mock TCP 9100 printer to receive bytes")
		}
	})

	t.Run("Flutter raw_base64 payload with numeric port and no double drawer kick", func(t *testing.T) {
		rawReceipt := append([]byte("\x1B@FLUTTER POS RECEIPT\n"), 0x1B, 0x70, 0x00, 0x19, 0xFA)
		reqBody := map[string]interface{}{
			"job_id":     "job-flutter-001",
			"printer":    "Front Counter",
			"ip":         host,
			"port":       portNum,
			"raw_base64": base64.StdEncoding.EncodeToString(rawReceipt),
			"cut":        "full",
			"drawer":     true,
		}
		rawJSON, _ := json.Marshal(reqBody)

		rec := httptest.NewRecorder()
		req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(rawJSON))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Device-Token", tok)
		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected HTTP 200, got %d: %s", rec.Code, rec.Body.String())
		}

		select {
		case got := <-received:
			want := append(append([]byte(nil), rawReceipt...),
				0x1B, 0x64, 0x03, 0x1D, 0x56, 0x41, 0x03,
			)
			if !bytes.Equal(got, want) {
				t.Fatalf("TCP bytes mismatch for raw_base64:\n got: %x\nwant: %x", got, want)
			}
			if bytes.Count(got, []byte{0x1D, 0x56}) != 1 {
				t.Fatalf("expected exactly 1 GS V full cut in TCP bytes")
			}
			if bytes.Count(got, []byte{0x1B, 0x70}) != 1 {
				t.Fatalf("expected exactly 1 ESC p drawer pulse (no double kick), got %d", bytes.Count(got, []byte{0x1B, 0x70}))
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for mock TCP 9100 printer to receive Flutter raw_base64 bytes")
		}
	})
}

func TestPrintHTTPTCPConnectionRefusedReturns502(t *testing.T) {
	resetTestState(t)
	tok := seedTestDeviceToken(t, "")
	host, closedPort := getClosedTCPPort(t)
	router := newRouter()

	reqBody := map[string]interface{}{
		"job_id": "job-fail-502",
		"cut":    "partial",
		"command_plan": map[string]interface{}{
			"format": "escpos",
			"data":   base64.StdEncoding.EncodeToString([]byte("OFFLINE TEST\n")),
			"metadata": map[string]interface{}{
				"printer_ip":   host,
				"printer_port": closedPort,
			},
		},
	}
	rawJSON, _ := json.Marshal(reqBody)

	rec := httptest.NewRecorder()
	req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(rawJSON))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadGateway {
		t.Fatalf("expected HTTP 502 on refused TCP target, got %d: %s", rec.Code, rec.Body.String())
	}

	var resp map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("failed to parse 502 JSON response: %v", err)
	}
	if resp["status"] != "failed" {
		t.Fatalf("expected status=failed, got %v", resp["status"])
	}
	errMsg, _ := resp["error"].(string)
	if strings.TrimSpace(errMsg) == "" {
		t.Fatalf("expected non-empty error message in 502 response, got %v", resp)
	}

	// Verify failed job_id was NOT cached as processed (retriable!)
	rec2 := httptest.NewRecorder()
	req2 := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(rawJSON))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusBadGateway {
		t.Fatalf("expected retry of failed job to still attempt print and return 502, got %d: %s", rec2.Code, rec2.Body.String())
	}
}

func TestPrintHTTPNoTargetErrorVsDryRun(t *testing.T) {
	resetTestState(t)
	tok := seedTestDeviceToken(t, "")
	router := newRouter()

	payload := map[string]interface{}{
		"job_id":     "job-no-target",
		"raw_base64": base64.StdEncoding.EncodeToString([]byte("NO TARGET\n")),
		"cut":        "partial",
	}
	rawJSON, _ := json.Marshal(payload)

	// 1. Default (SELFX_DRY_RUN unset) must return HTTP 502 error instead of lying "printed"
	rec := httptest.NewRecorder()
	req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(rawJSON))
	req.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("expected HTTP 502 when no printer target configured, got %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "No target printer_ip, device_path, or spooler_name configured") {
		t.Fatalf("unexpected error body: %s", rec.Body.String())
	}

	// 2. With SELFX_DRY_RUN=true, writes .bin to spoolDir and returns 200
	t.Setenv("SELFX_DRY_RUN", "true")
	rec2 := httptest.NewRecorder()
	req2 := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(rawJSON))
	req2.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 in dry-run mode, got %d: %s", rec2.Code, rec2.Body.String())
	}
	spoolFile := filepath.Join(state.getSpoolDir(), "job_job-no-target.bin")
	written, err := os.ReadFile(spoolFile)
	if err != nil {
		t.Fatalf("expected dry-run spool file %s: %v", spoolFile, err)
	}
	want := append([]byte("NO TARGET\n"), 0x1B, 0x64, 0x03, 0x1D, 0x56, 0x42, 0x03)
	if !bytes.Equal(written, want) {
		t.Fatalf("dry-run spool bytes mismatch:\n got: %x\nwant: %x", written, want)
	}
}

func TestAuthorizePersistsConfigAndAutoStartsStoreCloudPoller(t *testing.T) {
	cfgPath := resetTestState(t)
	tcpHost, tcpPort, received := startMockTCPPrinter(t)

	var (
		mu             sync.Mutex
		pollScopeHdr   string
		pollWaitQuery  string
		pollBody       map[string]interface{}
		ackStatus      string
		ackErrMsg      string
		pollServedOnce bool
		ackDone        = make(chan struct{}, 1)
	)

	receiptBytes := []byte("\x1B@CLOUD STORE HUB TICKET\n")
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/api/v1/agent/heartbeat":
			_, _ = w.Write([]byte(`{"data":{"status":"online"}}`))
		case r.URL.Path == "/api/v1/agent/print-jobs/poll":
			var body map[string]interface{}
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			pollScopeHdr = r.Header.Get("X-Agent-Scope")
			pollWaitQuery = r.URL.Query().Get("wait")
			pollBody = body
			shouldServe := !pollServedOnce
			pollServedOnce = true
			mu.Unlock()

			if shouldServe {
				resp := map[string]interface{}{
					"data": map[string]interface{}{
						"printer_id": "printer-hub-1",
						"jobs": []map[string]interface{}{
							{
								"id":     "cloud-job-101",
								"cut":    "partial",
								"drawer": true,
								"command_plan": map[string]interface{}{
									"format": "escpos",
									"data":   base64.StdEncoding.EncodeToString(receiptBytes),
									"metadata": map[string]interface{}{
										"printer_ip":   tcpHost,
										"printer_port": tcpPort,
									},
								},
							},
						},
					},
				}
				_ = json.NewEncoder(w).Encode(resp)
				return
			}
			_, _ = w.Write([]byte(`{"data":{"printer_id":"printer-hub-1","jobs":[]}}`))
		case r.URL.Path == "/api/v1/agent/print-jobs/cloud-job-101/ack":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			ackStatus = body["status"]
			ackErrMsg = body["error_message"]
			mu.Unlock()
			select {
			case ackDone <- struct{}{}:
			default:
			}
			_, _ = w.Write([]byte(`{"data":{"id":"cloud-job-101","status":"printed"}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer cloudSrv.Close()

	router := newRouter()
	authBody, _ := json.Marshal(map[string]string{
		"device_token":  "selfx_dev_store_hub_token",
		"cloud_api_url": cloudSrv.URL,
		"agent_scope":   "store",
		"agent_id":      "hub-warehouse-1",
	})

	rec := httptest.NewRecorder()
	req := newLocalBridgeReq(http.MethodPost, "/authorize", bytes.NewReader(authBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://retail.sirixo.com")
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 from /authorize, got %d: %s", rec.Code, rec.Body.String())
	}

	var authResp map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &authResp); err != nil {
		t.Fatalf("failed to decode /authorize response: %v", err)
	}
	if authResp["poller_started"] != true {
		t.Fatalf("expected poller_started=true, got %v", authResp["poller_started"])
	}

	// Verify persisted config on disk at SELFX_CONFIG_PATH
	savedBytes, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatalf("expected config file at %s: %v", cfgPath, err)
	}
	var savedCfg AgentConfig
	if err := json.Unmarshal(savedBytes, &savedCfg); err != nil {
		t.Fatalf("failed to parse saved config JSON: %v", err)
	}
	if savedCfg.DeviceToken != "selfx_dev_store_hub_token" ||
		savedCfg.CloudAPIURL != cloudSrv.URL ||
		savedCfg.AgentScope != "store" ||
		savedCfg.AgentID != "hub-warehouse-1" {
		t.Fatalf("persisted config mismatch: %+v", savedCfg)
	}

	// Wait for auto-started cloud poller to deliver TCP bytes and ACK job
	select {
	case gotTCP := <-received:
		wantTCP := append(append([]byte(nil), receiptBytes...),
			0x1B, 0x64, 0x03, 0x1D, 0x56, 0x42, 0x03,
			0x1B, 0x70, 0x00, 0x19, 0xFA,
		)
		if !bytes.Equal(gotTCP, wantTCP) {
			t.Fatalf("cloud fanned-out TCP bytes mismatch:\n got: %x\nwant: %x", gotTCP, wantTCP)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for auto-started cloud poller to dispatch TCP job")
	}

	select {
	case <-ackDone:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for cloud job ACK")
	}

	mu.Lock()
	gotScopeHdr := pollScopeHdr
	gotWaitQuery := pollWaitQuery
	gotPollBody := pollBody
	gotAckStatus := ackStatus
	gotAckErr := ackErrMsg
	mu.Unlock()

	if gotScopeHdr != "store" {
		t.Fatalf("expected X-Agent-Scope: store, got %q", gotScopeHdr)
	}
	if gotWaitQuery != "20" {
		t.Fatalf("expected ?wait=20 query param on poll, got %q", gotWaitQuery)
	}
	if gotPollBody["scope"] != "store" || gotPollBody["agent_id"] != "hub-warehouse-1" || gotPollBody["wait_seconds"] != float64(20) {
		t.Fatalf("unexpected poll payload: %+v", gotPollBody)
	}
	if gotAckStatus != "printed" || gotAckErr != "" {
		t.Fatalf("expected printed ACK with empty error, got status=%q err=%q", gotAckStatus, gotAckErr)
	}

	// Verify GET /status reflects v2.2.0, authorized, cloud_connected, scope, spool_dir
	statusRec := httptest.NewRecorder()
	router.ServeHTTP(statusRec, newLocalBridgeReq(http.MethodGet, "/status", nil))
	if statusRec.Code != http.StatusOK {
		t.Fatalf("expected 200 from /status, got %d", statusRec.Code)
	}
	var statusResp map[string]interface{}
	if err := json.Unmarshal(statusRec.Body.Bytes(), &statusResp); err != nil {
		t.Fatalf("failed to decode /status: %v", err)
	}
	if statusResp["status"] != "online" ||
		statusResp["version"] != AgentVersion ||
		statusResp["authorized"] != true ||
		statusResp["cloud_connected"] != true ||
		statusResp["scope"] != "store" ||
		statusResp["fingerprint"] == "" ||
		statusResp["spool_dir"] == "" {
		t.Fatalf("unexpected /status response: %+v", statusResp)
	}

	// Verify reload from disk + env var override
	reloaded := newAgentState()
	t.Cleanup(func() { reloaded.StopPoller() })
	if reloaded.deviceToken != "selfx_dev_store_hub_token" || reloaded.cloudAPIURL != cloudSrv.URL || reloaded.agentScope != "store" {
		t.Fatalf("expected startup load from config.json, got token=%q url=%q scope=%q", reloaded.deviceToken, reloaded.cloudAPIURL, reloaded.agentScope)
	}
	t.Setenv("AGENT_SCOPE", "printer")
	overridden := newAgentState()
	t.Cleanup(func() { overridden.StopPoller() })
	if overridden.agentScope != "printer" {
		t.Fatalf("expected AGENT_SCOPE env var to override config.json, got %q", overridden.agentScope)
	}
}

func TestCloudPollerAcksFailedOnTCPFailure(t *testing.T) {
	resetTestState(t)
	closedHost, closedPort := getClosedTCPPort(t)

	var (
		mu        sync.Mutex
		ackStatus string
		ackErr    string
		ackDone   = make(chan struct{}, 1)
	)

	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/agent/print-jobs/poll":
			resp := map[string]interface{}{
				"data": map[string]interface{}{
					"printer_id": "printer-2",
					"jobs": []map[string]interface{}{
						{
							"id":     "cloud-job-fail-1",
							"cut":    "partial",
							"drawer": false,
							"command_plan": map[string]interface{}{
								"format": "escpos",
								"data":   base64.StdEncoding.EncodeToString([]byte("OFFLINE\n")),
								"metadata": map[string]interface{}{
									"printer_ip":   closedHost,
									"printer_port": closedPort,
								},
							},
						},
					},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "/api/v1/agent/print-jobs/cloud-job-fail-1/ack":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			ackStatus = body["status"]
			ackErr = body["error_message"]
			mu.Unlock()
			select {
			case ackDone <- struct{}{}:
			default:
			}
			_, _ = w.Write([]byte(`{"data":{"id":"cloud-job-fail-1","status":"queued"}}`))
		}
	}))
	defer cloudSrv.Close()

	client := &http.Client{Timeout: 5 * time.Second}
	pollCloudOnce(context.Background(), client, state, cloudSrv.URL, "selfx_dev_tok", "hub-1", "store")

	select {
	case <-ackDone:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for async failed ACK")
	}

	mu.Lock()
	gotStatus := ackStatus
	gotErr := ackErr
	mu.Unlock()
	if gotStatus != "failed" || strings.TrimSpace(gotErr) == "" {
		t.Fatalf("expected failed ACK with error_message, got status=%q err=%q", gotStatus, gotErr)
	}
}

func TestPersistentDiskIdempotencyAcrossLocalAndCloud(t *testing.T) {
	cfgPath := resetTestState(t)
	tok := seedTestDeviceToken(t, "tok_idem_paired_secret_12345")
	state.mu.Lock()
	_ = state.persistConfigLocked()
	state.mu.Unlock()
	processedPath := filepath.Join(filepath.Dir(cfgPath), "processed_jobs.json")
	tcpHost, tcpPort, received := startMockTCPPrinter(t)
	router := newRouter()

	// 1. Local /print prints job-local-idem-1 and persists processed_jobs.json
	reqJSON, _ := json.Marshal(map[string]interface{}{
		"job_id":     "job-local-idem-1",
		"ip":         tcpHost,
		"port":       tcpPort,
		"raw_base64": base64.StdEncoding.EncodeToString([]byte("LOCAL RECEIPT\n")),
		"cut":        "partial",
	})
	rec := httptest.NewRecorder()
	reqFirst := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(reqJSON))
	reqFirst.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(rec, reqFirst)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on first /print, got %d: %s", rec.Code, rec.Body.String())
	}
	select {
	case <-received:
	case <-time.After(2 * time.Second):
		t.Fatal("expected TCP receipt bytes from first /print")
	}

	// Confirm processed_jobs.json exists on disk and contains job-local-idem-1
	diskBytes, err := os.ReadFile(processedPath)
	if err != nil {
		t.Fatalf("expected processed_jobs.json at %s: %v", processedPath, err)
	}
	var diskMap map[string]time.Time
	if err := json.Unmarshal(diskBytes, &diskMap); err != nil {
		t.Fatalf("invalid processed_jobs.json: %v", err)
	}
	if _, ok := diskMap["job-local-idem-1"]; !ok {
		t.Fatalf("expected job-local-idem-1 in processed_jobs.json, got %+v", diskMap)
	}

	// Also inject an expired (25h old) job entry to verify 24h TTL pruning on reload
	diskMap["job-expired-old"] = time.Now().UTC().Add(-25 * time.Hour)
	if err := atomicWriteJSON(processedPath, diskMap); err != nil {
		t.Fatalf("failed to write expired entry: %v", err)
	}

	// 2. Simulate agent restart by replacing global state with fresh newAgentState()
	state.StopPoller()
	state = newAgentState()

	if state.isJobProcessed("job-expired-old") {
		t.Fatal("expected 25h-old job entry to be pruned on load")
	}
	if !state.isJobProcessed("job-local-idem-1") {
		t.Fatal("expected job-local-idem-1 to survive restart via processed_jobs.json")
	}

	// 3. Duplicate local /print after restart must skip printing and return duplicate:true
	recDup := httptest.NewRecorder()
	reqDup := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(reqJSON))
	reqDup.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(recDup, reqDup)
	if recDup.Code != http.StatusOK {
		t.Fatalf("expected 200 on duplicate /print, got %d", recDup.Code)
	}
	var dupResp map[string]interface{}
	_ = json.Unmarshal(recDup.Body.Bytes(), &dupResp)
	if dupResp["duplicate"] != true {
		t.Fatalf("expected duplicate=true, got %+v", dupResp)
	}
	select {
	case extra := <-received:
		t.Fatalf("duplicate local /print must NOT print again, but received %x", extra)
	case <-time.After(150 * time.Millisecond):
	}

	// 4. Cloud poll returning the same job-local-idem-1 AND a new cloud-job-idem-2:
	//    - job-local-idem-1 must be skipped locally and ACKed "printed" immediately
	//    - cloud-job-idem-2 prints once, then on a second poll is skipped + ACKed "printed"
	var (
		ackMu   sync.Mutex
		ackHits = make(map[string]int)
		ackCh   = make(chan string, 8)
	)
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/api/v1/agent/print-jobs/poll":
			resp := map[string]interface{}{
				"data": map[string]interface{}{
					"printer_id": "printer-1",
					"jobs": []map[string]interface{}{
						{
							"id":  "job-local-idem-1",
							"cut": "partial",
							"command_plan": map[string]interface{}{
								"format": "escpos",
								"data":   base64.StdEncoding.EncodeToString([]byte("SHOULD NOT REPRINT\n")),
								"metadata": map[string]interface{}{
									"printer_ip":   tcpHost,
									"printer_port": tcpPort,
								},
							},
						},
						{
							"id":  "cloud-job-idem-2",
							"cut": "partial",
							"command_plan": map[string]interface{}{
								"format": "escpos",
								"data":   base64.StdEncoding.EncodeToString([]byte("CLOUD ONCE\n")),
								"metadata": map[string]interface{}{
									"printer_ip":   tcpHost,
									"printer_port": tcpPort,
								},
							},
						},
					},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case strings.HasSuffix(r.URL.Path, "/ack"):
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
			jobID := parts[len(parts)-2]
			if body["status"] == "printed" {
				ackMu.Lock()
				ackHits[jobID]++
				ackMu.Unlock()
				ackCh <- jobID
			}
			_, _ = w.Write([]byte(`{"data":{"status":"printed"}}`))
		}
	}))
	defer cloudSrv.Close()

	client := &http.Client{Timeout: 5 * time.Second}
	pollCloudOnce(context.Background(), client, state, cloudSrv.URL, "selfx_dev_tok", "hub-1", "store")
	state.workerPool.WaitIdle()

	// Exactly ONE receipt printed (cloud-job-idem-2), NOT job-local-idem-1!
	select {
	case got := <-received:
		if !bytes.Contains(got, []byte("CLOUD ONCE")) {
			t.Fatalf("unexpected TCP payload: %q", string(got))
		}
	case <-time.After(2 * time.Second):
		t.Fatal("expected TCP bytes for cloud-job-idem-2")
	}
	select {
	case extra := <-received:
		t.Fatalf("expected zero duplicate prints for job-local-idem-1, got %q", string(extra))
	case <-time.After(150 * time.Millisecond):
	}

	// Wait for both ACKs (skipped job-local-idem-1 + printed cloud-job-idem-2)
	for i := 0; i < 2; i++ {
		select {
		case <-ackCh:
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for printed ACK %d/2", i+1)
		}
	}

	// Second poll serving both jobs again -> ZERO physical prints, 2 idempotent ACKs!
	pollCloudOnce(context.Background(), client, state, cloudSrv.URL, "selfx_dev_tok", "hub-1", "store")
	state.workerPool.WaitIdle()

	select {
	case extra := <-received:
		t.Fatalf("second poll must NOT print duplicate jobs, got %q", string(extra))
	case <-time.After(150 * time.Millisecond):
	}

	for i := 0; i < 2; i++ {
		select {
		case <-ackCh:
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for idempotent skip ACK %d/2", i+1)
		}
	}

	ackMu.Lock()
	if ackHits["job-local-idem-1"] < 2 || ackHits["cloud-job-idem-2"] < 2 {
		t.Fatalf("expected >=2 printed ACKs for both jobs, got %+v", ackHits)
	}
	ackMu.Unlock()
}

func TestAsyncAckRetryQueueAndDiskPersistence(t *testing.T) {
	origBackoff := ackBackoffSchedule
	ackBackoffSchedule = []time.Duration{25 * time.Millisecond, 50 * time.Millisecond, 100 * time.Millisecond}
	t.Cleanup(func() { ackBackoffSchedule = origBackoff })

	cfgPath := resetTestState(t)
	pendingPath := filepath.Join(filepath.Dir(cfgPath), "pending_acks.json")

	var (
		attempts  int32
		goneCalls int32
		delivered = make(chan struct{}, 1)
		goneDone  = make(chan struct{}, 1)
	)
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/agent/print-jobs/job-retry-1/ack":
			n := atomic.AddInt32(&attempts, 1)
			if n < 3 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"data":{"status":"printed"}}`))
			select {
			case delivered <- struct{}{}:
			default:
			}
		case "/api/v1/agent/print-jobs/job-gone-410/ack":
			atomic.AddInt32(&goneCalls, 1)
			w.WriteHeader(http.StatusGone)
			select {
			case goneDone <- struct{}{}:
			default:
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer cloudSrv.Close()

	// 1. Enqueue ACK that fails twice with 503 then succeeds on 3rd attempt
	state.EnqueueAck(cloudSrv.URL, "selfx_dev_tok", "hub-1", "store", "job-retry-1", "printed", "")
	// Also enqueue an ACK that gets 410 Gone (must stop retrying and drop from pending_acks.json)
	state.EnqueueAck(cloudSrv.URL, "selfx_dev_tok", "hub-1", "store", "job-gone-410", "printed", "")

	select {
	case <-delivered:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for retried ACK delivery (attempts=%d)", atomic.LoadInt32(&attempts))
	}
	select {
	case <-goneDone:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for 410 ACK attempt")
	}

	// Wait briefly for pending_acks.json to flush to empty
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if state.acks.PendingCount() == 0 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if got := state.acks.PendingCount(); got != 0 {
		t.Fatalf("expected 0 pending ACKs after 200 & 410, got %d", got)
	}
	if atomic.LoadInt32(&attempts) != 3 {
		t.Fatalf("expected exactly 3 attempts for job-retry-1, got %d", atomic.LoadInt32(&attempts))
	}
	if atomic.LoadInt32(&goneCalls) != 1 {
		t.Fatalf("expected 410 Gone to stop after 1 attempt, got %d", atomic.LoadInt32(&goneCalls))
	}

	// 2. Verify pending_acks.json survives restart and flushes automatically on EnsureAckWorker()
	state.StopPoller()
	var restartDelivered = make(chan struct{}, 1)
	cloudSrv2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/agent/print-jobs/job-persisted-99/ack" {
			w.WriteHeader(http.StatusOK)
			select {
			case restartDelivered <- struct{}{}:
			default:
			}
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer cloudSrv2.Close()

	seeded := []PendingAck{
		{
			JobID:       "job-persisted-99",
			Status:      "printed",
			CloudAPIURL: cloudSrv2.URL,
			DeviceToken: "selfx_dev_tok",
			AgentID:     "hub-1",
			Scope:       "store",
			NextRetryAt: time.Now().UTC().Add(-time.Second),
			CreatedAt:   time.Now().UTC().Add(-time.Minute),
		},
	}
	if err := atomicWriteJSON(pendingPath, seeded); err != nil {
		t.Fatalf("failed to seed pending_acks.json: %v", err)
	}

	state = newAgentState()
	if state.acks.PendingCount() != 1 {
		t.Fatalf("expected 1 persisted pending ACK on reload, got %d", state.acks.PendingCount())
	}
	state.EnsureAckWorker()

	select {
	case <-restartDelivered:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for persisted pending ACK to flush after restart")
	}
}

func TestHubModeActiveProbingAndBatchHeartbeat(t *testing.T) {
	resetTestState(t)

	onlineHost, onlinePort, _ := startMockTCPPrinter(t)
	offlineHost, offlinePort := getClosedTCPPort(t)
	usbOnlineFile := filepath.Join(t.TempDir(), "usb-lp0")
	if err := os.WriteFile(usbOnlineFile, nil, 0o600); err != nil {
		t.Fatalf("failed to create mock usb file: %v", err)
	}
	allowTestDevicePath(t, usbOnlineFile)
	usbOfflineFile := filepath.Join(t.TempDir(), "usb-missing")

	var (
		mu             sync.Mutex
		hbCount        int
		secondPrinters []HeartbeatPrinterStatus
	)

	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/agent/heartbeat" {
			http.NotFound(w, r)
			return
		}
		var body struct {
			Status   string                   `json:"status"`
			Printers []HeartbeatPrinterStatus `json:"printers"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)

		mu.Lock()
		hbCount++
		callNum := hbCount
		if callNum == 2 {
			secondPrinters = body.Printers
		}
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		resp := map[string]interface{}{
			"data": map[string]interface{}{
				"printer_id": "hub-primary",
				"status":     "online",
				"managed_printers": []map[string]interface{}{
					{
						"id":        "p-tcp-online",
						"name":      "Kitchen LAN",
						"transport": "network",
						"connection_params": map[string]interface{}{
							"ip":   onlineHost,
							"port": onlinePort,
						},
					},
					{
						"id":        "p-tcp-offline",
						"name":      "Warehouse LAN",
						"transport": "network",
						"connection_params": map[string]interface{}{
							"ip":   offlineHost,
							"port": offlinePort,
						},
					},
					{
						"id":        "p-usb-online",
						"name":      "Counter USB",
						"transport": "usb",
						"connection_params": map[string]interface{}{
							"device_path": usbOnlineFile,
						},
					},
					{
						"id":        "p-usb-offline",
						"name":      "Unplugged USB",
						"transport": "usb",
						"connection_params": map[string]interface{}{
							"device_path": usbOfflineFile,
						},
					},
				},
			},
		}
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer cloudSrv.Close()

	client := &http.Client{Timeout: 5 * time.Second}

	// 1st heartbeat discovers managed_printers from cloud
	sendCloudHeartbeat(context.Background(), client, state, cloudSrv.URL, "selfx_dev_hub", "hub-1", "store")
	if len(state.getManagedPrinters()) != 4 {
		t.Fatalf("expected 4 managed printers stored, got %d", len(state.getManagedPrinters()))
	}

	// 2nd heartbeat actively probes every managed printer and sends batch printers array
	sendCloudHeartbeat(context.Background(), client, state, cloudSrv.URL, "selfx_dev_hub", "hub-1", "store")

	mu.Lock()
	got := make(map[string]string, len(secondPrinters))
	for _, p := range secondPrinters {
		got[p.PrinterID] = p.Status
	}
	mu.Unlock()

	want := map[string]string{
		"p-tcp-online":  "online",
		"p-tcp-offline": "offline",
		"p-usb-online":  "online",
		"p-usb-offline": "offline",
	}
	for id, wantStatus := range want {
		if got[id] != wantStatus {
			t.Fatalf("printer %s: expected status %q, got %q (all=%+v)", id, wantStatus, got[id], got)
		}
	}
}

func TestWakeEndpointTriggersImmediatePoll(t *testing.T) {
	origBackoffs := cloudPollErrorBackoffs
	origHbInterval := cloudHeartbeatInterval
	cloudPollErrorBackoffs = []time.Duration{10 * time.Second}
	cloudHeartbeatInterval = 10 * time.Second
	t.Cleanup(func() {
		cloudPollErrorBackoffs = origBackoffs
		cloudHeartbeatInterval = origHbInterval
	})

	resetTestState(t)

	var (
		pollCount int32
		firstHit  = make(chan struct{}, 1)
		secondHit = make(chan struct{}, 1)
	)
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/agent/heartbeat":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":{"status":"online"}}`))
		case "/api/v1/agent/print-jobs/poll":
			n := atomic.AddInt32(&pollCount, 1)
			if n == 1 {
				// Trigger 10s error backoff
				w.WriteHeader(http.StatusServiceUnavailable)
				select {
				case firstHit <- struct{}{}:
				default:
				}
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":{"printer_id":"p1","jobs":[]}}`))
			if n == 2 {
				select {
				case secondHit <- struct{}{}:
				default:
				}
			}
		}
	}))
	defer cloudSrv.Close()

	state.mu.Lock()
	state.cloudAPIURL = cloudSrv.URL
	state.deviceToken = "selfx_dev_wake"
	state.agentScope = "store"
	state.mu.Unlock()

	if !state.EnsureCloudPoller() {
		t.Fatal("expected EnsureCloudPoller to start poller")
	}

	// Wait for initial 503 poll so poller enters 10-second backoff sleep
	select {
	case <-firstHit:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for first poll")
	}
	time.Sleep(30 * time.Millisecond)

	// Hit POST /wake -> must immediately break out of 10s sleep and poll within <500ms!
	router := newRouter()
	wakeStart := time.Now()
	rec := httptest.NewRecorder()
	req := newLocalBridgeReq(http.MethodPost, "/wake", nil)
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 from POST /wake, got %d: %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Access-Control-Allow-Private-Network"); got != "true" {
		t.Fatalf("expected PNA header on /wake, got %q", got)
	}

	select {
	case <-secondHit:
		if elapsed := time.Since(wakeStart); elapsed > 1*time.Second {
			t.Fatalf("expected /wake to trigger immediate poll (<1s), took %v", elapsed)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for /wake to trigger immediate cloud poll")
	}
}

func TestPerPrinterParallelDispatchAndSerialization(t *testing.T) {
	pool := newPrinterWorkerPool()
	defer pool.Close()

	// Verify Printer A and Printer B run in parallel using a rendezvous barrier,
	// while Job A1 and Job A2 on Printer A remain strictly ordered.
	aStarted := make(chan struct{})
	bStarted := make(chan struct{})
	release := make(chan struct{})

	var (
		orderMu sync.Mutex
		orderA  []string
	)

	pool.Submit("tcp:10.0.0.1:9100", func() {
		orderMu.Lock()
		orderA = append(orderA, "A1-start")
		orderMu.Unlock()
		close(aStarted)
		<-release
		orderMu.Lock()
		orderA = append(orderA, "A1-end")
		orderMu.Unlock()
	})
	pool.Submit("tcp:10.0.0.1:9100", func() {
		orderMu.Lock()
		orderA = append(orderA, "A2-start")
		orderA = append(orderA, "A2-end")
		orderMu.Unlock()
	})
	pool.Submit("tcp:10.0.0.2:9100", func() {
		close(bStarted)
	})

	// Printer B must start WHILE Printer A Job 1 is still blocked!
	select {
	case <-aStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("Printer A job 1 did not start")
	}
	select {
	case <-bStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("Printer B was blocked by Printer A (expected parallel dispatch)")
	}

	close(release)
	pool.WaitIdle()

	orderMu.Lock()
	gotOrder := strings.Join(orderA, ",")
	orderMu.Unlock()
	if gotOrder != "A1-start,A1-end,A2-start,A2-end" {
		t.Fatalf("expected strict FIFO serialization on Printer A, got %q", gotOrder)
	}
}

func TestCLIConfigurePairAndStatus(t *testing.T) {
	cfgPath := resetTestState(t)
	// Use an unused port so notifyLocalDaemonAuthorize doesn't touch any live daemon on 27182
	t.Setenv("PORT", "1")

	var (
		mu             sync.Mutex
		lastHBToken    string
		lastHandoff    string
		unexpectedHits []string
	)
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/agent/heartbeat":
			mu.Lock()
			lastHBToken = r.Header.Get("X-Device-Token")
			mu.Unlock()
			_, _ = w.Write([]byte(`{"data":{"printer_id":"printer-cli-1","status":"online","managed_printers":[]}}`))
		case "/api/v1/agent/claim-handoff":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			lastHandoff = body["handoff_code"]
			mu.Unlock()
			_, _ = w.Write([]byte(`{"data":{"device_token":"selfx_dev_paired_4829","scope":"store","store_id":"store-1"}}`))
		default:
			mu.Lock()
			unexpectedHits = append(unexpectedHits, r.URL.Path)
			mu.Unlock()
			http.NotFound(w, r)
		}
	}))
	defer cloudSrv.Close()

	// 1. Test `configure --cloud ... --token ... --scope store`
	var stdout, stderr bytes.Buffer
	err := runCLI([]string{"configure", "--cloud", cloudSrv.URL, "--token", "selfx_dev_cli_token_1234", "--scope", "store"}, &stdout, &stderr)
	if err != nil {
		t.Fatalf("configure CLI failed: %v (stderr=%s)", err, stderr.String())
	}
	if !strings.Contains(stdout.String(), "OK: Verified cloud connection") {
		t.Fatalf("expected verification OK output, got: %s", stdout.String())
	}
	saved := loadConfigFromDisk(cfgPath)
	if saved.DeviceToken != "selfx_dev_cli_token_1234" || saved.CloudAPIURL != cloudSrv.URL || saved.AgentScope != "store" {
		t.Fatalf("unexpected saved config: %+v", saved)
	}
	mu.Lock()
	gotHBToken := lastHBToken
	mu.Unlock()
	if gotHBToken != "selfx_dev_cli_token_1234" {
		t.Fatalf("expected heartbeat with configured token, got %q", gotHBToken)
	}

	// 2. Test `pair --cloud ... --code handoff_tok_4829 --scope store` -> POST /api/v1/agent/claim-handoff
	stdout.Reset()
	stderr.Reset()
	err = runCLI([]string{"pair", "--cloud", cloudSrv.URL, "--code", "handoff_tok_4829", "--scope", "store"}, &stdout, &stderr)
	if err != nil {
		t.Fatalf("pair --code CLI failed: %v (stderr=%s)", err, stderr.String())
	}
	mu.Lock()
	gotCode := lastHandoff
	mu.Unlock()
	if gotCode != "handoff_tok_4829" {
		t.Fatalf("expected handoff_code handoff_tok_4829, got %q", gotCode)
	}
	savedAfterPair := loadConfigFromDisk(cfgPath)
	if savedAfterPair.DeviceToken != "selfx_dev_paired_4829" {
		t.Fatalf("expected paired token persisted, got %+v", savedAfterPair)
	}

	// 2b. Test `pair --cloud ...` without --code prints clear guidance and never hits dead /pair/start
	stdout.Reset()
	stderr.Reset()
	err = runCLI([]string{"pair", "--cloud", cloudSrv.URL}, &stdout, &stderr)
	if err != nil {
		t.Fatalf("pair without --code failed: %v (stderr=%s)", err, stderr.String())
	}
	if !strings.Contains(stdout.String(), "--code <handoff_code>") || !strings.Contains(stdout.String(), "configure --cloud") {
		t.Fatalf("expected clear handoff & configure guidance, got:\n%s", stdout.String())
	}
	mu.Lock()
	gotUnexpected := append([]string(nil), unexpectedHits...)
	mu.Unlock()
	if len(gotUnexpected) > 0 {
		t.Fatalf("unexpected cloud endpoint hits: %v", gotUnexpected)
	}

	// 3. Test `status`
	stdout.Reset()
	stderr.Reset()
	err = runCLI([]string{"status"}, &stdout, &stderr)
	if err != nil {
		t.Fatalf("status CLI failed: %v", err)
	}
	statusOut := stdout.String()
	if !strings.Contains(statusOut, "v"+AgentVersion) || !strings.Contains(statusOut, cloudSrv.URL) || !strings.Contains(statusOut, "selfx_...4829") {
		t.Fatalf("unexpected status CLI output:\n%s", statusOut)
	}
}

func TestThermalPrinterSelectionAndNormalization(t *testing.T) {
	if !isVirtualPrinterName("Microsoft Print to PDF") {
		t.Fatalf("expected Microsoft Print to PDF to be detected as virtual")
	}
	if isVirtualPrinterName("TVS_RP_3200_LITE") {
		t.Fatalf("expected TVS_RP_3200_LITE to be detected as physical")
	}
	if !isThermalPrinterHint("TVS_RP_3200_LITE") || !isThermalPrinterHint("Epson TM-T82") {
		t.Fatalf("expected TVS and Epson thermal printers to match thermal hint")
	}
	if normalizePrinterQueueKey("TVS RP 3200 LITE") != normalizePrinterQueueKey("TVS_RP_3200_LITE") {
		t.Fatalf("expected space and underscore queue names to normalize identically")
	}

	picked := pickBestPhysicalPrinter([]DiscoveredPrinter{
		{Name: "Microsoft Print to PDF", Transport: "os_spooler", Status: "online", ConnectionParams: map[string]interface{}{"virtual": true}},
		{Name: "Office HP LaserJet", Transport: "os_spooler", Status: "online", ConnectionParams: map[string]interface{}{"spooler_name": "Office HP LaserJet"}},
		{Name: "TVS_RP_3200_LITE", Transport: "os_spooler", Status: "online", ConnectionParams: map[string]interface{}{"spooler_name": "TVS_RP_3200_LITE", "device_uri": "usb://TVS/RP%203200%20LITE"}},
	})
	if picked == nil || picked.Name != "TVS_RP_3200_LITE" {
		t.Fatalf("expected TVS_RP_3200_LITE to be preferred over PDF and office printers, got %+v", picked)
	}
}

func TestUnixCUPSIPPOverUnixSocket(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("CUPS unix socket test skipped on windows")
	}
	resetTestState(t)

	// macOS has a ~104-byte Unix socket sun_path limit, so keep socket path short.
	sockDir, err := os.MkdirTemp("/tmp", "selfx-cups-")
	if err != nil {
		t.Fatalf("failed to create temp dir for unix socket: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
	sockPath := filepath.Join(sockDir, "cups.sock")

	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("failed to listen on mock CUPS unix socket %s: %v", sockPath, err)
	}
	t.Cleanup(func() { _ = ln.Close() })

	var (
		mu          sync.Mutex
		gotPath     string
		gotCT       string
		gotBody     []byte
	)

	srv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			gotPath = r.URL.Path
			gotCT = r.Header.Get("Content-Type")
			gotBody = raw
			mu.Unlock()

			// Return valid RFC 8011 IPP/1.1 successful-ok (0x0000) response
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

	rawEscPos := []byte("\x1B@RAW IPP RECEIPT\n\x1D\x56\x42\x03")
	usedTransport, err := dispatchLocalPlatform(rawEscPos, PrintTarget{
		SpoolerName: "TVS_RP3200",
		JobID:       "job-ipp-1",
	})
	if err != nil {
		t.Fatalf("expected CUPS IPP dispatch to succeed, got error: %v", err)
	}
	if usedTransport != "os_spooler" {
		t.Fatalf("expected transport os_spooler, got %q", usedTransport)
	}

	mu.Lock()
	path := gotPath
	ct := gotCT
	body := gotBody
	mu.Unlock()

	if path != "/printers/TVS_RP3200" {
		t.Fatalf("expected IPP path /printers/TVS_RP3200, got %q", path)
	}
	if ct != "application/ipp" {
		t.Fatalf("expected Content-Type application/ipp, got %q", ct)
	}
	if len(body) < 8 || body[0] != 0x01 || body[1] != 0x01 || binary.BigEndian.Uint16(body[2:4]) != 0x0002 {
		t.Fatalf("invalid IPP Print-Job header: %x", body[:min(len(body), 8)])
	}
	if !bytes.Contains(body, []byte("application/octet-stream")) ||
		!bytes.Contains(body, []byte("requesting-user-name")) ||
		!bytes.Contains(body, []byte("selfx")) {
		t.Fatalf("expected required IPP attributes in body")
	}
	if !bytes.HasSuffix(body, rawEscPos) {
		t.Fatalf("expected IPP body to end with exact ESC/POS bytes")
	}
}

func TestPairPersistsConfig(t *testing.T) {
	cfgPath := resetTestState(t)
	router := newRouter()

	rec := httptest.NewRecorder()
	req := newLocalBridgeReq(http.MethodPost, "/pair", nil)
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 from /pair, got %d: %s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(cfgPath); err != nil {
		t.Fatalf("expected /pair to persist config to %s: %v", cfgPath, err)
	}
}

func TestUnixDevicePathDirectWrite(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix device_path write test skipped on windows")
	}
	resetTestState(t)
	tok := seedTestDeviceToken(t, "")
	router := newRouter()

	devFile := filepath.Join(t.TempDir(), "mock-usb-lp0")
	if err := os.WriteFile(devFile, nil, 0o600); err != nil {
		t.Fatalf("failed to create mock device file: %v", err)
	}
	allowTestDevicePath(t, devFile)

	payload := []byte("USB DIRECT ESC/POS\n")
	body, _ := json.Marshal(map[string]interface{}{
		"job_id":      "job-usb-1",
		"device_path": devFile,
		"raw_base64":  base64.StdEncoding.EncodeToString(payload),
		"cut":         "partial",
	})

	rec := httptest.NewRecorder()
	req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(body))
	req.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 for device_path write, got %d: %s", rec.Code, rec.Body.String())
	}
	got, err := os.ReadFile(devFile)
	if err != nil {
		t.Fatalf("failed reading mock device file: %v", err)
	}
	want := append(append([]byte(nil), payload...), 0x1B, 0x64, 0x03, 0x1D, 0x56, 0x42, 0x03)
	if !bytes.Equal(got, want) {
		t.Fatalf("device_path bytes mismatch:\n got: %x\nwant: %x", got, want)
	}
}

func TestUnixCUPSIPPFallbackSafety(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("CUPS unix socket fallback test skipped on windows")
	}

	origTimeout := cupsIPPTimeout
	origLP := cupsLPDispatcher
	t.Cleanup(func() {
		cupsIPPTimeout = origTimeout
		cupsLPDispatcher = origLP
	})

	rawEscPos := []byte("\x1B@NO DUPLICATE TEST\n\x1D\x56\x42\x03")

	t.Run("post-write read timeout must NOT fall back to lp", func(t *testing.T) {
		resetTestState(t)
		cupsIPPTimeout = 150 * time.Millisecond

		sockDir, err := os.MkdirTemp("/tmp", "selfx-cups-to-")
		if err != nil {
			t.Fatalf("failed to create temp dir: %v", err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
		sockPath := filepath.Join(sockDir, "cups.sock")

		ln, err := net.Listen("unix", sockPath)
		if err != nil {
			t.Fatalf("failed to listen on unix socket: %v", err)
		}
		t.Cleanup(func() { _ = ln.Close() })

		var bodyReceived atomic.Bool
		release := make(chan struct{})
		srv := &http.Server{
			Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.ReadAll(r.Body)
				bodyReceived.Store(true)
				// Simulate slow CUPS response AFTER CUPS already accepted the job body
				select {
				case <-release:
				case <-r.Context().Done():
				case <-time.After(2 * time.Second):
				}
			}),
		}
		go func() { _ = srv.Serve(ln) }()
		t.Cleanup(func() {
			close(release)
			_ = srv.Close()
		})

		var lpCalls atomic.Int32
		cupsLPDispatcher = func(_ []byte, _ string) error {
			lpCalls.Add(1)
			return nil
		}

		t.Setenv("SELFX_CUPS_SOCKET", sockPath)

		_, err = dispatchLocalPlatform(rawEscPos, PrintTarget{
			SpoolerName: "TVS_RP3200",
			JobID:       "job-ipp-timeout-no-dup",
		})
		if err == nil {
			t.Fatal("expected post-write IPP read timeout to return error, got nil")
		}
		if !bodyReceived.Load() {
			t.Fatal("expected mock CUPS server to receive full IPP body before timeout")
		}
		if got := lpCalls.Load(); got != 0 {
			t.Fatalf("expected 0 lp fallback calls after post-write timeout (preventing duplicate print), got %d", got)
		}
	})

	t.Run("missing socket falls back to lp", func(t *testing.T) {
		resetTestState(t)
		cupsIPPTimeout = 1 * time.Second

		var lpCalls atomic.Int32
		cupsLPDispatcher = func(payload []byte, spoolerName string) error {
			lpCalls.Add(1)
			if spoolerName != "TVS_RP3200" || !bytes.Equal(payload, rawEscPos) {
				t.Errorf("unexpected lp args: spooler=%q payload=%x", spoolerName, payload)
			}
			return nil
		}

		t.Setenv("SELFX_CUPS_SOCKET", filepath.Join(t.TempDir(), "nonexistent.sock"))

		usedTransport, err := dispatchLocalPlatform(rawEscPos, PrintTarget{
			SpoolerName: "TVS_RP3200",
			JobID:       "job-ipp-nosock",
		})
		if err != nil {
			t.Fatalf("expected fallback to lp on missing socket, got error: %v", err)
		}
		if usedTransport != "os_spooler" {
			t.Fatalf("expected transport os_spooler, got %q", usedTransport)
		}
		if got := lpCalls.Load(); got != 1 {
			t.Fatalf("expected exactly 1 lp fallback call, got %d", got)
		}
	})

	t.Run("pre-acceptance HTTP 401 falls back to lp", func(t *testing.T) {
		resetTestState(t)
		cupsIPPTimeout = 1 * time.Second

		sockDir, err := os.MkdirTemp("/tmp", "selfx-cups-401-")
		if err != nil {
			t.Fatalf("failed to create temp dir: %v", err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
		sockPath := filepath.Join(sockDir, "cups.sock")

		ln, err := net.Listen("unix", sockPath)
		if err != nil {
			t.Fatalf("failed to listen on unix socket: %v", err)
		}
		t.Cleanup(func() { _ = ln.Close() })

		srv := &http.Server{
			Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.Copy(io.Discard, r.Body)
				w.WriteHeader(http.StatusUnauthorized)
			}),
		}
		go func() { _ = srv.Serve(ln) }()
		t.Cleanup(func() { _ = srv.Close() })

		var lpCalls atomic.Int32
		cupsLPDispatcher = func(_ []byte, _ string) error {
			lpCalls.Add(1)
			return nil
		}

		t.Setenv("SELFX_CUPS_SOCKET", sockPath)

		usedTransport, err := dispatchLocalPlatform(rawEscPos, PrintTarget{
			SpoolerName: "TVS_RP3200",
			JobID:       "job-ipp-401",
		})
		if err != nil {
			t.Fatalf("expected fallback to lp on HTTP 401, got error: %v", err)
		}
		if usedTransport != "os_spooler" {
			t.Fatalf("expected transport os_spooler, got %q", usedTransport)
		}
		if got := lpCalls.Load(); got != 1 {
			t.Fatalf("expected exactly 1 lp fallback call on HTTP 401, got %d", got)
		}
	})
}

func TestHandoffClaimsTokenPersistsConfigAndRejectsSSRF(t *testing.T) {
	cfgPath := resetTestState(t)

	var (
		mu          sync.Mutex
		claimBodies []map[string]string
		hbReceived  = make(chan struct{}, 4)
	)

	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/agent/claim-handoff":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			claimBodies = append(claimBodies, body)
			mu.Unlock()

			switch body["handoff_code"] {
			case "nonce-123":
				_ = json.NewEncoder(w).Encode(map[string]interface{}{
					"data": map[string]interface{}{
						"device_token": "selfx_dev_handoff_token_abc",
						"scope":        "store",
						"store_id":     "store-hyd-01",
						"store_name":   "Hyderabad Flagship",
					},
				})
			case "nonce-flat-456":
				_ = json.NewEncoder(w).Encode(map[string]interface{}{
					"device_token": "selfx_dev_handoff_flat_xyz",
					"scope":        "printer",
					"store_id":     "store-blr-02",
					"store_name":   "Bangalore Darkstore",
				})
			default:
				w.WriteHeader(http.StatusNotFound)
				_, _ = w.Write([]byte(`{"message":"Handoff code expired or already used"}`))
			}
		case "/api/v1/agent/heartbeat":
			select {
			case hbReceived <- struct{}{}:
			default:
			}
			_, _ = w.Write([]byte(`{"data":{"printer_id":"p-handoff","status":"online","managed_printers":[]}}`))
		case "/api/v1/agent/print-jobs/poll":
			_, _ = w.Write([]byte(`{"data":{"printer_id":"p-handoff","jobs":[]}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer cloudSrv.Close()

	bridgeRouter := newRouter()
	relayRouter := newLanRelayHandler(state)

	// 1. GET /handoff on :27182 router from IPv4 loopback
	targetURL := "/handoff?cloud=" + url.QueryEscape(cloudSrv.URL) + "&handoff=nonce-123"
	req := newLocalBridgeReq(http.MethodGet, targetURL, nil)
	rec := httptest.NewRecorder()
	bridgeRouter.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 on GET /handoff, got %d: %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
		t.Fatalf("expected text/html response, got %q", ct)
	}
	htmlBody := rec.Body.String()
	if !strings.Contains(htmlBody, "Connected to SelfX Cloud!") ||
		!strings.Contains(htmlBody, "window.close()") ||
		!strings.Contains(htmlBody, cloudSrv.URL) ||
		!strings.Contains(htmlBody, "Hyderabad Flagship") {
		t.Fatalf("unexpected handoff confirmation HTML:\n%s", htmlBody)
	}

	// Verify claim request fields sent to cloud
	mu.Lock()
	if len(claimBodies) != 1 {
		mu.Unlock()
		t.Fatalf("expected 1 claim-handoff call, got %d", len(claimBodies))
	}
	gotClaim := claimBodies[0]
	mu.Unlock()
	if gotClaim["handoff_code"] != "nonce-123" ||
		gotClaim["fingerprint"] != state.fingerprint ||
		gotClaim["version"] != AgentVersion ||
		gotClaim["platform"] != runtime.GOOS ||
		gotClaim["arch"] != runtime.GOARCH {
		t.Fatalf("unexpected claim-handoff payload: %+v", gotClaim)
	}

	// Verify state and persisted config.json updated
	state.mu.RLock()
	gotToken := state.deviceToken
	gotCloud := state.cloudAPIURL
	gotScope := state.agentScope
	state.mu.RUnlock()
	if gotToken != "selfx_dev_handoff_token_abc" || gotCloud != cloudSrv.URL || gotScope != "store" {
		t.Fatalf("state not updated after handoff: token=%q cloud=%q scope=%q", gotToken, gotCloud, gotScope)
	}

	saved := loadConfigFromDisk(cfgPath)
	if saved.DeviceToken != "selfx_dev_handoff_token_abc" || saved.CloudAPIURL != cloudSrv.URL || saved.AgentScope != "store" {
		t.Fatalf("config.json not persisted correctly after handoff: %+v", saved)
	}

	// Verify restarted cloud poller immediately fires heartbeat
	select {
	case <-hbReceived:
	case <-time.After(4 * time.Second):
		t.Fatal("timed out waiting for immediate heartbeat after /handoff")
	}

	// 2. POST /handoff JSON on :19100 relay router from IPv6 loopback (flat response envelope)
	postPayload, _ := json.Marshal(map[string]string{
		"cloud":   cloudSrv.URL,
		"handoff": "nonce-flat-456",
	})
	postReq := httptest.NewRequest(http.MethodPost, "/handoff", bytes.NewReader(postPayload))
	postReq.RemoteAddr = "[::1]:54322"
	postReq.Header.Set("Content-Type", "application/json")
	postRec := httptest.NewRecorder()
	relayRouter.ServeHTTP(postRec, postReq)
	if postRec.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 on POST /handoff JSON, got %d: %s", postRec.Code, postRec.Body.String())
	}
	saved2 := loadConfigFromDisk(cfgPath)
	if saved2.DeviceToken != "selfx_dev_handoff_flat_xyz" || saved2.AgentScope != "printer" {
		t.Fatalf("expected flat-envelope handoff to persist new token & scope, got %+v", saved2)
	}

	// 3. Invalid/expired handoff code returns HTTP 400 error HTML
	badCodeReq := httptest.NewRequest(http.MethodGet, "/handoff?cloud="+url.QueryEscape(cloudSrv.URL)+"&handoff=expired-code", nil)
	badCodeReq.RemoteAddr = "127.0.0.1:54323"
	badCodeRec := httptest.NewRecorder()
	relayRouter.ServeHTTP(badCodeRec, badCodeReq)
	if badCodeRec.Code != http.StatusBadRequest {
		t.Fatalf("expected HTTP 400 on rejected handoff code, got %d: %s", badCodeRec.Code, badCodeRec.Body.String())
	}

	// 4. SSRF URLs must be rejected with HTTP 400 before any outbound call
	ssrfTargets := []string{
		"http://169.254.169.254",
		"http://169.254.169.254/latest/meta-data",
		"https://169.254.169.254",
		"http://10.0.0.5",
		"https://10.0.0.5:8443",
		"http://192.168.1.10",
		"https://192.168.1.10",
		"http://172.16.0.1",
		"https://172.16.0.1",
		"http://evil.example.com",
		"http://127.0.0.1.evil.com",
		"file:///etc/passwd",
		"https://metadata.google.internal",
	}
	for _, badCloud := range ssrfTargets {
		u := "/handoff?cloud=" + url.QueryEscape(badCloud) + "&handoff=nonce-123"
		for name, h := range map[string]http.Handler{"bridge": bridgeRouter, "relay": relayRouter} {
			r := newLocalBridgeReq(http.MethodGet, u, nil)
			r.RemoteAddr = "127.0.0.1:54324"
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("%s router: expected HTTP 400 for SSRF cloud=%q, got %d: %s", name, badCloud, w.Code, w.Body.String())
			}
		}
	}
}

func TestLoopbackHandoffRejectsNonLoopbackRemoteAddr(t *testing.T) {
	resetTestState(t)

	bridgeRouter := newRouter()
	relayRouter := newLanRelayHandler(state)

	cases := []struct {
		name    string
		handler http.Handler
		method  string
		path    string
		remote  string
	}{
		{"bridge GET /handoff LAN IP", bridgeRouter, http.MethodGet, "/handoff?cloud=https://retail.sirixo.com&handoff=nonce-valid-123", "192.168.1.50:51234"},
		{"bridge POST /handoff LAN IP", bridgeRouter, http.MethodPost, "/handoff", "10.0.0.15:51235"},
		{"relay GET /handoff LAN IP", relayRouter, http.MethodGet, "/handoff?cloud=https://retail.sirixo.com&handoff=nonce-valid-123", "192.168.1.50:51236"},
		{"relay POST /handoff public IP", relayRouter, http.MethodPost, "/handoff", "203.0.113.9:51237"},
		{"relay POST /connect-local LAN IP", relayRouter, http.MethodPost, "/connect-local", "192.168.1.99:51238"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := newLocalBridgeReq(tc.method, tc.path, strings.NewReader(`{"cloud":"https://retail.sirixo.com","handoff":"nonce-valid-123"}`))
			req.RemoteAddr = tc.remote
			if tc.method == http.MethodPost {
				req.Header.Set("Content-Type", "application/json")
			}
			rec := httptest.NewRecorder()
			tc.handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusForbidden {
				t.Fatalf("expected HTTP 403 for non-loopback %s, got %d: %s", tc.remote, rec.Code, rec.Body.String())
			}
		})
	}
}

func TestConnectLocalDashboardEndpoint(t *testing.T) {
	cfgPath := resetTestState(t)

	hbDone := make(chan struct{}, 2)
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/agent/claim-handoff":
			_, _ = w.Write([]byte(`{"data":{"device_token":"selfx_dev_local_handoff_99","scope":"store","store_id":"s-1","store_name":"Local Store"}}`))
		case "/api/v1/agent/heartbeat":
			select {
			case hbDone <- struct{}{}:
			default:
			}
			_, _ = w.Write([]byte(`{"data":{"status":"online","managed_printers":[]}}`))
		case "/api/v1/agent/print-jobs/poll":
			_, _ = w.Write([]byte(`{"data":{"jobs":[]}}`))
		}
	}))
	defer cloudSrv.Close()

	relayHandler := newLanRelayHandler(state)

	// 1. Dashboard GET / renders Connect to SelfX Cloud card
	dashReq := httptest.NewRequest(http.MethodGet, "/", nil)
	dashReq.RemoteAddr = "127.0.0.1:50001"
	dashRec := httptest.NewRecorder()
	relayHandler.ServeHTTP(dashRec, dashReq)
	if dashRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /, got %d", dashRec.Code)
	}
	if !strings.Contains(dashRec.Body.String(), "Connect to SelfX Cloud") || !strings.Contains(dashRec.Body.String(), "/connect-local") {
		t.Fatalf("expected dashboard HTML to contain Connect to SelfX Cloud card posting to /connect-local")
	}

	// 2. Direct device_token connect from loopback
	body, _ := json.Marshal(map[string]string{
		"cloud_api_url": cloudSrv.URL,
		"device_token":  "selfx_dev_direct_connect_1",
		"scope":         "store",
	})
	req := httptest.NewRequest(http.MethodPost, "/connect-local", bytes.NewReader(body))
	req.RemoteAddr = "[::1]:50002"
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	relayHandler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on POST /connect-local with token, got %d: %s", rec.Code, rec.Body.String())
	}
	saved := loadConfigFromDisk(cfgPath)
	if saved.DeviceToken != "selfx_dev_direct_connect_1" || saved.CloudAPIURL != cloudSrv.URL {
		t.Fatalf("expected persisted config from /connect-local, got %+v", saved)
	}
	select {
	case <-hbDone:
	case <-time.After(4 * time.Second):
		t.Fatal("timed out waiting for heartbeat after /connect-local")
	}

	// 3. Handoff code connect from loopback
	handoffBody, _ := json.Marshal(map[string]string{
		"cloud_api_url": cloudSrv.URL,
		"handoff_code":  "nonce-local-77",
	})
	req2 := httptest.NewRequest(http.MethodPost, "/connect-local", bytes.NewReader(handoffBody))
	req2.RemoteAddr = "127.0.0.1:50003"
	req2.Header.Set("Content-Type", "application/json")
	rec2 := httptest.NewRecorder()
	relayHandler.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 on POST /connect-local with handoff_code, got %d: %s", rec2.Code, rec2.Body.String())
	}
	saved2 := loadConfigFromDisk(cfgPath)
	if saved2.DeviceToken != "selfx_dev_local_handoff_99" {
		t.Fatalf("expected persisted handoff token from /connect-local, got %+v", saved2)
	}

	// 4. SSRF blocked on /connect-local
	ssrfBody, _ := json.Marshal(map[string]string{
		"cloud_api_url": "http://169.254.169.254",
		"device_token":  "selfx_dev_tok",
	})
	req3 := httptest.NewRequest(http.MethodPost, "/connect-local", bytes.NewReader(ssrfBody))
	req3.RemoteAddr = "127.0.0.1:50004"
	req3.Header.Set("Content-Type", "application/json")
	rec3 := httptest.NewRecorder()
	relayHandler.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on SSRF /connect-local, got %d: %s", rec3.Code, rec3.Body.String())
	}
}

func TestDiagnosticRateLimitedLogging(t *testing.T) {
	limiter := newDiagLogLimiter()
	if !limiter.Allow("heartbeat", 100*time.Millisecond) {
		t.Fatal("first heartbeat diagnostic log should be allowed")
	}
	if limiter.Allow("heartbeat", 100*time.Millisecond) {
		t.Fatal("immediate second heartbeat diagnostic log should be rate-limited")
	}
	if !limiter.Allow("poll", 100*time.Millisecond) {
		t.Fatal("distinct endpoint key 'poll' should be allowed independently")
	}
	time.Sleep(110 * time.Millisecond)
	if !limiter.Allow("heartbeat", 100*time.Millisecond) {
		t.Fatal("heartbeat diagnostic log should be allowed again after interval elapses")
	}
}

func TestDualStackLoopbackRunDaemon(t *testing.T) {
	resetTestState(t)

	_, bridgePort := getClosedTCPPort(t)
	_, relayPort := getClosedTCPPort(t)

	ctx, cancel := context.WithCancel(context.Background())
	doneCh := make(chan error, 1)
	go func() {
		doneCh <- runDaemon(ctx, bridgePort, "127.0.0.1:"+relayPort)
	}()

	client := &http.Client{Timeout: 2 * time.Second}
	waitForOK := func(target string) {
		t.Helper()
		deadline := time.Now().Add(3 * time.Second)
		var lastErr error
		for time.Now().Before(deadline) {
			resp, err := client.Get(target)
			if err == nil && resp != nil {
				_, _ = io.Copy(io.Discard, resp.Body)
				_ = resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					return
				}
				lastErr = nil
			} else {
				lastErr = err
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("endpoint %s did not become ready: lastErr=%v", target, lastErr)
	}

	waitForOK("http://127.0.0.1:" + bridgePort + "/status")
	waitForOK("http://127.0.0.1:" + relayPort + "/status")

	// If IPv6 loopback is supported on this host, verify both [::1] listeners serve identically
	if probeLn, err := net.Listen("tcp6", "[::1]:0"); err == nil {
		_ = probeLn.Close()
		waitForOK("http://[::1]:" + bridgePort + "/status")
		waitForOK("http://[::1]:" + relayPort + "/status")
	}

	cancel()
	select {
	case err := <-doneCh:
		if err != nil {
			t.Fatalf("runDaemon returned unexpected error on shutdown: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for runDaemon clean shutdown")
	}
}

func TestSecurityStrictCORSOriginAllowlistAndDNSRebinding(t *testing.T) {
	resetTestState(t)
	state.addAllowedOrigins([]string{"https://pos.customtenant.com", "https://*.custombrand.in"})
	router := newRouter()

	allowedOrigins := []string{
		"https://retail.sirixo.com",
		"https://freshmart.retail.sirixo.com",
		"http://localhost:3002",
		"http://127.0.0.1:3002",
		"https://pos.customtenant.com",
		"https://store1.custombrand.in",
	}
	for _, orig := range allowedOrigins {
		rec := httptest.NewRecorder()
		req := newLocalBridgeReq(http.MethodOptions, "/print", nil)
		req.Header.Set("Origin", orig)
		req.Header.Set("Access-Control-Request-Private-Network", "true")
		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("allowed origin %q: expected 200, got %d (%s)", orig, rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != orig {
			t.Fatalf("allowed origin %q: expected echoed ACAO=%q, got %q", orig, orig, got)
		}
		if got := rec.Header().Get("Access-Control-Allow-Private-Network"); got != "true" {
			t.Fatalf("allowed origin %q: expected PNA true, got %q", orig, got)
		}
	}

	blockedOrigins := []string{
		"https://evil.example",
		"http://retail.sirixo.com",
		"https://retail.sirixo.com.evil.com",
		"https://evil-retail.sirixo.com.attacker.test",
		"null",
	}
	for _, bad := range blockedOrigins {
		for _, method := range []string{http.MethodOptions, http.MethodGet, http.MethodPost} {
			rec := httptest.NewRecorder()
			req := newLocalBridgeReq(method, "/print", strings.NewReader(`{}`))
			req.Header.Set("Origin", bad)
			router.ServeHTTP(rec, req)

			if rec.Code != http.StatusForbidden {
				t.Fatalf("blocked origin %q (%s): expected 403, got %d", bad, method, rec.Code)
			}
			if acao := rec.Header().Get("Access-Control-Allow-Origin"); acao != "" {
				t.Fatalf("blocked origin %q (%s): must NOT emit ACAO header, got %q", bad, method, acao)
			}
			if pna := rec.Header().Get("Access-Control-Allow-Private-Network"); pna != "" {
				t.Fatalf("blocked origin %q (%s): must NOT emit PNA header, got %q", bad, method, pna)
			}
		}
	}

	// DNS rebinding Host header rejection on local bridge :27182
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/status", nil)
	req.Host = "rebind.evil.example:27182"
	req.RemoteAddr = "127.0.0.1:54000"
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for DNS-rebinding Host header, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestSecurityDevTokenBypassDisabledByDefault(t *testing.T) {
	resetTestState(t)
	t.Setenv("SELFX_DRY_RUN", "true")
	router := newRouter()

	payload, _ := json.Marshal(map[string]interface{}{
		"job_id":     "job-dev-auth-1",
		"raw_base64": base64.StdEncoding.EncodeToString([]byte("AUTH CHECK\n")),
	})

	// 1. Unpaired agent: empty token & selfx_dev_* token MUST be rejected with 401
	for _, tok := range []string{"", "selfx_dev_bypass_attempt", "Bearer selfx_dev_bypass"} {
		rec := httptest.NewRecorder()
		req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(payload))
		if tok != "" {
			req.Header.Set("X-Device-Token", tok)
		}
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("unpaired agent with token=%q: expected 401, got %d: %s", tok, rec.Code, rec.Body.String())
		}
	}

	// 2. Paired agent: selfx_dev_* MUST STILL be rejected with 401 when SELFX_ALLOW_DEV_TOKEN is unset
	validTok := seedTestDeviceToken(t, "prn_real_production_secret_987654")
	recBypass := httptest.NewRecorder()
	reqBypass := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(payload))
	reqBypass.Header.Set("X-Device-Token", "selfx_dev_forged_token")
	router.ServeHTTP(recBypass, reqBypass)
	if recBypass.Code != http.StatusUnauthorized {
		t.Fatalf("paired agent must reject selfx_dev_ token by default, got %d: %s", recBypass.Code, recBypass.Body.String())
	}

	// 3. Paired agent accepts exact valid token
	recValid := httptest.NewRecorder()
	reqValid := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(payload))
	reqValid.Header.Set("X-Device-Token", validTok)
	router.ServeHTTP(recValid, reqValid)
	if recValid.Code != http.StatusOK {
		t.Fatalf("paired agent must accept valid device token, got %d: %s", recValid.Code, recValid.Body.String())
	}

	// 4. Explicit opt-in SELFX_ALLOW_DEV_TOKEN=1 enables selfx_dev_ in local dev
	t.Setenv("SELFX_ALLOW_DEV_TOKEN", "1")
	payload2, _ := json.Marshal(map[string]interface{}{
		"job_id":     "job-dev-auth-2",
		"raw_base64": base64.StdEncoding.EncodeToString([]byte("DEV OPT-IN\n")),
	})
	recDev := httptest.NewRecorder()
	reqDev := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(payload2))
	reqDev.Header.Set("X-Device-Token", "selfx_dev_local_testing")
	router.ServeHTTP(recDev, reqDev)
	if recDev.Code != http.StatusOK {
		t.Fatalf("expected 200 with SELFX_ALLOW_DEV_TOKEN=1, got %d: %s", recDev.Code, recDev.Body.String())
	}
}

func TestSecurityHandoffAndAuthorizeCSRFAndUntrustedCloudProtection(t *testing.T) {
	resetTestState(t)
	router := newRouter()

	// 1. POST /authorize from untrusted Origin -> 403
	authPayload := `{"device_token":"prn_valid_token_123456","cloud_api_url":"https://retail.sirixo.com"}`
	recEvilOrigin := httptest.NewRecorder()
	reqEvilOrigin := newLocalBridgeReq(http.MethodPost, "/authorize", strings.NewReader(authPayload))
	reqEvilOrigin.Header.Set("Content-Type", "application/json")
	reqEvilOrigin.Header.Set("Origin", "https://evil.example")
	router.ServeHTTP(recEvilOrigin, reqEvilOrigin)
	if recEvilOrigin.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on /authorize from untrusted origin, got %d", recEvilOrigin.Code)
	}

	// 2. POST /authorize with non-JSON simple-POST Content-Type -> 415
	recTextPlain := httptest.NewRecorder()
	reqTextPlain := newLocalBridgeReq(http.MethodPost, "/authorize", strings.NewReader(authPayload))
	reqTextPlain.Header.Set("Content-Type", "text/plain")
	router.ServeHTTP(recTextPlain, reqTextPlain)
	if recTextPlain.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 on text/plain /authorize, got %d", recTextPlain.Code)
	}

	// 3. POST /authorize targeting untrusted cloud_api_url -> 400
	badCloudPayload := `{"device_token":"prn_valid_token_123456","cloud_api_url":"https://evil.example"}`
	recBadCloud := httptest.NewRecorder()
	reqBadCloud := newLocalBridgeReq(http.MethodPost, "/authorize", strings.NewReader(badCloudPayload))
	reqBadCloud.Header.Set("Content-Type", "application/json")
	reqBadCloud.Header.Set("Origin", "https://retail.sirixo.com")
	router.ServeHTTP(recBadCloud, reqBadCloud)
	if recBadCloud.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for untrusted cloud_api_url on /authorize, got %d: %s", recBadCloud.Code, recBadCloud.Body.String())
	}

	// 4. GET /handoff with untrusted Referer -> 403
	recEvilRef := httptest.NewRecorder()
	reqEvilRef := newLocalBridgeReq(http.MethodGet, "/handoff?cloud=https%3A%2F%2Fretail.sirixo.com&handoff=validnonce12345", nil)
	reqEvilRef.Header.Set("Referer", "https://evil.example/hijack")
	router.ServeHTTP(recEvilRef, reqEvilRef)
	if recEvilRef.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on /handoff with untrusted Referer, got %d", recEvilRef.Code)
	}

	// 5. GET /handoff with untrusted cloud domain -> 400
	recEvilCloud := httptest.NewRecorder()
	reqEvilCloud := newLocalBridgeReq(http.MethodGet, "/handoff?cloud=https%3A%2F%2Fevil.example&handoff=validnonce12345", nil)
	router.ServeHTTP(recEvilCloud, reqEvilCloud)
	if recEvilCloud.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on /handoff with untrusted cloud domain, got %d", recEvilCloud.Code)
	}

	// 6. GET /handoff with missing or short weak nonce -> 400
	for _, badNonce := range []string{"", "abc", "bad space nonce", "../../etc"} {
		recNonce := httptest.NewRecorder()
		reqNonce := newLocalBridgeReq(http.MethodGet, "/handoff?cloud=https%3A%2F%2Fretail.sirixo.com&handoff="+url.QueryEscape(badNonce), nil)
		router.ServeHTTP(recNonce, reqNonce)
		if recNonce.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 on /handoff with weak nonce %q, got %d", badNonce, recNonce.Code)
		}
	}

	// 7. Verify writeHandoffSuccessHTML uses X-Frame-Options: DENY, frame-ancestors 'none', and exact targetOrigin (never "*")
	htmlRec := httptest.NewRecorder()
	writeHandoffSuccessHTML(htmlRec, "https://retail.sirixo.com", "store", "Demo Store", 1, []string{"Epson TM-T82"})
	if htmlRec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("expected X-Frame-Options: DENY, got %q", htmlRec.Header().Get("X-Frame-Options"))
	}
	if !strings.Contains(htmlRec.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
		t.Fatalf("expected frame-ancestors 'none', got %q", htmlRec.Header().Get("Content-Security-Policy"))
	}
	htmlStr := htmlRec.Body.String()
	if strings.Contains(htmlStr, `postMessage({ type: "selfx-print-agent-paired", ok: true }, "*")`) {
		t.Fatalf("handoff HTML must NEVER call postMessage with wildcard '*'")
	}
	if !strings.Contains(htmlStr, `"https://retail.sirixo.com"`) {
		t.Fatalf("handoff HTML must pin postMessage targetOrigin to validated cloud origin")
	}
}

func TestSecurityDevicePathAllowlistUnixAndWindows(t *testing.T) {
	// Unix string allowlist validation
	for _, good := range []string{"/dev/usb/lp0", "/dev/usb/lp12", "/dev/lp0", "/dev/ttyUSB0", "/dev/ttyACM1"} {
		if _, err := validateUnixDevicePathString(good); err != nil {
			t.Fatalf("expected unix device_path %q to be allowed, got error: %v", good, err)
		}
	}
	for _, bad := range []string{
		"/tmp/regular-file",
		"/etc/passwd",
		"/etc/cron.d/backdoor",
		"/dev/null",
		"/dev/sda",
		"/dev/usb/lp0/../../etc/passwd",
		"/dev/usb/../tty",
		"/dev/usb/lp0\x00evil",
		"C:\\Windows\\win.ini",
	} {
		if _, err := validateUnixDevicePathString(bad); err == nil {
			t.Fatalf("expected unix device_path %q to be REJECTED", bad)
		}
	}

	// Windows string allowlist validation
	for _, good := range []string{"COM1", "COM12", "LPT1", `\\.\COM3`, `\\.\LPT1`, `\\.\USB001`} {
		if _, err := validateWindowsDevicePathString(good); err != nil {
			t.Fatalf("expected windows device_path %q to be allowed, got error: %v", good, err)
		}
	}
	for _, bad := range []string{
		`C:\Windows\System32\drivers\etc\hosts`,
		`\\.\C:\Windows\win.ini`,
		`\\evil\share\payload.exe`,
		`COM1\..\evil`,
		`/etc/passwd`,
		`CON`,
	} {
		if _, err := validateWindowsDevicePathString(bad); err == nil {
			t.Fatalf("expected windows device_path %q to be REJECTED", bad)
		}
	}

	// End-to-end HTTP POST /print attempt to overwrite a real regular file in /tmp -> 403 & file untouched!
	if runtime.GOOS != "windows" {
		resetTestState(t)
		tok := seedTestDeviceToken(t, "")
		router := newRouter()

		victimFile := filepath.Join(t.TempDir(), "victim.txt")
		originalContent := []byte("DO_NOT_OVERWRITE")
		if err := os.WriteFile(victimFile, originalContent, 0o600); err != nil {
			t.Fatalf("failed creating victim file: %v", err)
		}

		body, _ := json.Marshal(map[string]interface{}{
			"job_id":      "job-rce-attempt",
			"device_path": victimFile,
			"raw_base64":  base64.StdEncoding.EncodeToString([]byte("PWNED")),
		})
		rec := httptest.NewRecorder()
		req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(body))
		req.Header.Set("X-Device-Token", tok)
		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 when attempting arbitrary file write via device_path, got %d: %s", rec.Code, rec.Body.String())
		}
		after, _ := os.ReadFile(victimFile)
		if !bytes.Equal(after, originalContent) {
			t.Fatalf("victim file was modified! got=%q want=%q", string(after), string(originalContent))
		}
	}
}

func TestSecurityTCPPrinterTargetSSRFGuard(t *testing.T) {
	resetTestState(t)
	prev := allowLoopbackTCPForTesting
	allowLoopbackTCPForTesting = false
	t.Cleanup(func() { allowLoopbackTCPForTesting = prev })

	// Legitimate store LAN thermal printers MUST be allowed
	for _, okTarget := range []struct{ ip, port string }{
		{"192.168.1.50", "9100"},
		{"10.0.1.25", "9100"},
		{"172.16.0.10", "515"},
		{"192.168.10.20", "631"},
	} {
		if _, err := validateTCPPrinterTarget(okTarget.ip, okTarget.port); err != nil {
			t.Fatalf("expected valid LAN printer %s:%s to be allowed, got: %v", okTarget.ip, okTarget.port, err)
		}
	}

	// SSRF targets & disallowed ports MUST be blocked before DialTimeout
	blockedTargets := []struct{ ip, port string }{
		{"127.0.0.1", "9100"},
		{"127.0.0.2", "9100"},
		{"::1", "9100"},
		{"localhost", "9100"},
		{"169.254.169.254", "9100"},
		{"169.254.1.1", "9100"},
		{"0.0.0.0", "9100"},
		{"::", "9100"},
		{"fe80::1", "9100"},
		{"::ffff:127.0.0.1", "9100"},
		{"::ffff:169.254.169.254", "9100"},
		{"metadata.google.internal", "9100"},
		{"192.168.1.50", "22"},
		{"192.168.1.50", "80"},
		{"192.168.1.50", "443"},
	}
	for _, bad := range blockedTargets {
		if _, err := validateTCPPrinterTarget(bad.ip, bad.port); err == nil {
			t.Fatalf("expected SSRF TCP target %s:%s to be BLOCKED", bad.ip, bad.port)
		}
	}

	// End-to-end HTTP /print with cloud metadata IP -> 403 Forbidden
	tok := seedTestDeviceToken(t, "")
	router := newRouter()
	body, _ := json.Marshal(map[string]interface{}{
		"job_id":     "job-ssrf-meta",
		"ip":         "169.254.169.254",
		"port":       "9100",
		"raw_base64": base64.StdEncoding.EncodeToString([]byte("GET / HTTP/1.0\r\n\r\n")),
	})
	rec := httptest.NewRecorder()
	req := newLocalBridgeReq(http.MethodPost, "/print", bytes.NewReader(body))
	req.Header.Set("X-Device-Token", tok)
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on TCP SSRF /print, got %d: %s", rec.Code, rec.Body.String())
	}
}
