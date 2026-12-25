package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestLanRelayStatusAndDashboard(t *testing.T) {
	resetTestState(t)

	state.mu.Lock()
	state.deviceToken = "selfx_dev_relay_secret_123"
	state.authorizedTokens[state.deviceToken] = true
	state.managedPrinters = []ManagedPrinter{
		{
			ID:        "prn-counter-1",
			Name:      "Counter 1 Thermal",
			Transport: "agent",
			ConnectionParams: map[string]interface{}{
				"ip":   "192.168.1.55",
				"port": "9100",
			},
		},
	}
	state.mu.Unlock()
	state.jobsPrinted.Store(4)
	state.jobsFailed.Store(1)
	nowNs := time.Now().UTC().UnixNano()
	state.lastPollAt.Store(nowNs)

	srv := httptest.NewServer(newLanRelayHandler(state))
	defer srv.Close()

	// 1. GET / -> single-file HTML dashboard
	dashResp, err := http.Get(srv.URL + "/")
	if err != nil {
		t.Fatalf("GET / failed: %v", err)
	}
	defer dashResp.Body.Close()
	if dashResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for GET /, got %d", dashResp.StatusCode)
	}
	if ct := dashResp.Header.Get("Content-Type"); !strings.Contains(ct, "text/html") {
		t.Fatalf("expected text/html content-type, got %q", ct)
	}

	// 2. GET /status -> JSON telemetry payload
	statusResp, err := http.Get(srv.URL + "/status")
	if err != nil {
		t.Fatalf("GET /status failed: %v", err)
	}
	defer statusResp.Body.Close()
	if statusResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for GET /status, got %d", statusResp.StatusCode)
	}

	var body struct {
		Status         string             `json:"status"`
		Version        string             `json:"version"`
		Paused         bool               `json:"paused"`
		UptimeSec      int                `json:"uptime_sec"`
		ActivePrinters []RelayPrinterInfo `json:"active_printers"`
		JobsPrinted    int64              `json:"jobs_printed"`
		JobsFailed     int64              `json:"jobs_failed"`
		LastPollAt     *string            `json:"last_poll_at"`
	}
	if err := json.NewDecoder(statusResp.Body).Decode(&body); err != nil {
		t.Fatalf("failed to decode /status JSON: %v", err)
	}

	if body.Status != "online" {
		t.Fatalf("expected status=online, got %q", body.Status)
	}
	if body.Version != AgentVersion {
		t.Fatalf("expected version=%s, got %q", AgentVersion, body.Version)
	}
	if body.Paused {
		t.Fatalf("expected paused=false initially")
	}
	if body.JobsPrinted != 4 || body.JobsFailed != 1 {
		t.Fatalf("expected jobs_printed=4 jobs_failed=1, got %d/%d", body.JobsPrinted, body.JobsFailed)
	}
	if len(body.ActivePrinters) != 1 || body.ActivePrinters[0].Name != "Counter 1 Thermal" {
		t.Fatalf("unexpected active_printers: %+v", body.ActivePrinters)
	}
	if body.LastPollAt == nil || *body.LastPollAt == "" {
		t.Fatalf("expected non-empty last_poll_at")
	}
}

func TestLanRelayPauseAndResume(t *testing.T) {
	resetTestState(t)

	const secret = "selfx_dev_pause_token_999"
	state.mu.Lock()
	state.deviceToken = secret
	state.authorizedTokens[secret] = true
	state.mu.Unlock()

	handler := newLanRelayHandler(state)

	// 1. Non-loopback without token -> 401 Unauthorized
	unauthReq := httptest.NewRequest(http.MethodPost, "/pause", nil)
	unauthReq.RemoteAddr = "192.168.1.44:51000"
	unauthRec := httptest.NewRecorder()
	handler.ServeHTTP(unauthRec, unauthReq)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated LAN /pause, got %d", unauthRec.Code)
	}
	if state.paused.Load() {
		t.Fatalf("state should remain unpaused after 401")
	}

	// 2. Non-loopback WITH valid X-Agent-Token -> 200 OK & paused=true
	tokenPauseReq := httptest.NewRequest(http.MethodPost, "/pause", nil)
	tokenPauseReq.RemoteAddr = "192.168.1.44:51001"
	tokenPauseReq.Header.Set("X-Agent-Token", secret)
	tokenPauseRec := httptest.NewRecorder()
	handler.ServeHTTP(tokenPauseRec, tokenPauseReq)
	if tokenPauseRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for tokenized /pause, got %d: %s", tokenPauseRec.Code, tokenPauseRec.Body.String())
	}
	if !state.paused.Load() {
		t.Fatalf("expected state.paused to be true after /pause")
	}

	// Verify /status reflects paused state
	stReq := httptest.NewRequest(http.MethodGet, "/status", nil)
	stRec := httptest.NewRecorder()
	handler.ServeHTTP(stRec, stReq)
	var st map[string]interface{}
	if err := json.Unmarshal(stRec.Body.Bytes(), &st); err != nil {
		t.Fatalf("decode /status failed: %v", err)
	}
	if st["paused"] != true || st["status"] != "paused" {
		t.Fatalf("expected status=paused paused=true, got %+v", st)
	}

	// 3. Loopback POST /resume (no token needed on localhost) -> 200 OK & paused=false
	resumeReq := httptest.NewRequest(http.MethodPost, "/resume", nil)
	resumeReq.RemoteAddr = "127.0.0.1:52000"
	resumeRec := httptest.NewRecorder()
	handler.ServeHTTP(resumeRec, resumeReq)
	if resumeRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for localhost /resume, got %d: %s", resumeRec.Code, resumeRec.Body.String())
	}
	if state.paused.Load() {
		t.Fatalf("expected state.paused to be false after /resume")
	}
}

func TestLanRelayPauseStopsCloudPolling(t *testing.T) {
	resetTestState(t)

	origWait := cloudPollWaitSeconds
	origSuccess := cloudPollSuccessInterval
	origHb := cloudHeartbeatInterval
	cloudPollWaitSeconds = 0
	cloudPollSuccessInterval = 25 * time.Millisecond
	cloudHeartbeatInterval = 10 * time.Second
	t.Cleanup(func() {
		state.StopPoller()
		cloudPollWaitSeconds = origWait
		cloudPollSuccessInterval = origSuccess
		cloudHeartbeatInterval = origHb
	})

	var pollCalls atomic.Int32
	cloudSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/heartbeat"):
			writeJSON(w, http.StatusOK, map[string]interface{}{"data": map[string]interface{}{"printer_id": "p1", "status": "online"}})
		case strings.HasSuffix(r.URL.Path, "/poll"):
			pollCalls.Add(1)
			writeJSON(w, http.StatusOK, map[string]interface{}{"data": map[string]interface{}{"printer_id": "p1", "jobs": []interface{}{}}})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer cloudSrv.Close()

	state.paused.Store(true)
	state.mu.Lock()
	state.cloudAPIURL = cloudSrv.URL
	state.deviceToken = "selfx_dev_cloud_pause_test"
	state.authorizedTokens[state.deviceToken] = true
	state.mu.Unlock()

	if !state.EnsureCloudPoller() {
		t.Fatalf("expected EnsureCloudPoller to start")
	}

	// While paused, zero poll requests should hit the cloud server.
	time.Sleep(120 * time.Millisecond)
	if got := pollCalls.Load(); got != 0 {
		t.Fatalf("expected 0 cloud polls while paused, got %d", got)
	}

	// Resume via handler -> poller should wake and poll promptly.
	resumeReq := httptest.NewRequest(http.MethodPost, "/resume", nil)
	resumeReq.RemoteAddr = "127.0.0.1:49999"
	resumeRec := httptest.NewRecorder()
	newLanRelayHandler(state).ServeHTTP(resumeRec, resumeReq)
	if resumeRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /resume, got %d", resumeRec.Code)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if pollCalls.Load() > 0 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("expected cloud poller to resume polling after /resume")
}

func TestLanRelayPrintAuthAndMockTCPDispatch(t *testing.T) {
	resetTestState(t)

	const secret = "selfx_dev_lan_relay_token_abc123"
	state.mu.Lock()
	state.deviceToken = secret
	state.authorizedTokens[secret] = true
	state.mu.Unlock()

	host, port, received := startMockTCPPrinter(t)
	srv := httptest.NewServer(newLanRelayHandler(state))
	defer srv.Close()

	rawSlip := []byte("\x1b@SELFX LAN RELAY RECEIPT\nItem: Coffee x1  Rs.120.00\n\x1dV\x42\x03")
	payloadBytes, _ := json.Marshal(map[string]interface{}{
		"job_id":      "lan-job-001",
		"host":        host,
		"port":        port,
		"format":      "escpos",
		"data_base64": base64.StdEncoding.EncodeToString(rawSlip),
	})

	// 1. Missing Authorization header -> 401 Unauthorized
	respNoAuth, err := http.Post(srv.URL+"/print", "application/json", bytes.NewReader(payloadBytes))
	if err != nil {
		t.Fatalf("POST /print (no auth) error: %v", err)
	}
	_ = respNoAuth.Body.Close()
	if respNoAuth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without auth token, got %d", respNoAuth.StatusCode)
	}

	// 2. Wrong Bearer token -> 401 Unauthorized
	reqBadAuth, _ := http.NewRequest(http.MethodPost, srv.URL+"/print", bytes.NewReader(payloadBytes))
	reqBadAuth.Header.Set("Content-Type", "application/json")
	reqBadAuth.Header.Set("Authorization", "Bearer wrong_token_value")
	respBadAuth, err := http.DefaultClient.Do(reqBadAuth)
	if err != nil {
		t.Fatalf("POST /print (wrong auth) error: %v", err)
	}
	_ = respBadAuth.Body.Close()
	if respBadAuth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 with wrong token, got %d", respBadAuth.StatusCode)
	}

	// 3. Valid Bearer token -> 200 OK & exact ESC/POS bytes received on mock TCP printer
	reqOK, _ := http.NewRequest(http.MethodPost, srv.URL+"/print", bytes.NewReader(payloadBytes))
	reqOK.Header.Set("Content-Type", "application/json")
	reqOK.Header.Set("Authorization", "Bearer "+secret)

	start := time.Now()
	respOK, err := http.DefaultClient.Do(reqOK)
	if err != nil {
		t.Fatalf("POST /print (authorized) error: %v", err)
	}
	defer respOK.Body.Close()
	elapsed := time.Since(start)

	if respOK.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK on authorized LAN /print, got %d", respOK.StatusCode)
	}

	var printRes struct {
		Status     string `json:"status"`
		JobID      string `json:"job_id"`
		Transport  string `json:"transport"`
		Bytes      int    `json:"bytes"`
		DurationMs int    `json:"duration_ms"`
	}
	if err := json.NewDecoder(respOK.Body).Decode(&printRes); err != nil {
		t.Fatalf("failed to decode /print response: %v", err)
	}
	if printRes.Status != "printed" || printRes.Transport != "tcp" || printRes.Bytes != len(rawSlip) {
		t.Fatalf("unexpected print response: %+v", printRes)
	}
	if elapsed > 2*time.Second {
		t.Fatalf("expected fast LAN relay dispatch, took %v", elapsed)
	}

	select {
	case got := <-received:
		if !bytes.Equal(got, rawSlip) {
			t.Fatalf("mock TCP printer received mismatched bytes:\n got: %x\nwant: %x", got, rawSlip)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for mock TCP printer bytes")
	}

	// 4. Valid X-Agent-Token header also accepted
	reqAgentTok, _ := http.NewRequest(http.MethodPost, srv.URL+"/print", bytes.NewReader(payloadBytes))
	reqAgentTok.Header.Set("Content-Type", "application/json")
	reqAgentTok.Header.Set("X-Agent-Token", secret)
	respAgentTok, err := http.DefaultClient.Do(reqAgentTok)
	if err != nil {
		t.Fatalf("POST /print (X-Agent-Token) error: %v", err)
	}
	_ = respAgentTok.Body.Close()
	if respAgentTok.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK with X-Agent-Token, got %d", respAgentTok.StatusCode)
	}
	select {
	case got := <-received:
		if !bytes.Equal(got, rawSlip) {
			t.Fatalf("second mock TCP printer payload mismatch")
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for second mock TCP printer bytes")
	}

	if got := state.jobsPrinted.Load(); got != 2 {
		t.Fatalf("expected jobsPrinted=2, got %d", got)
	}
}

func TestIsDaemonInvocationFlags(t *testing.T) {
	cases := []struct {
		args       []string
		wantDaemon bool
	}{
		{nil, true},
		{[]string{"serve"}, true},
		{[]string{"serve", "--relay-addr", "0.0.0.0:19100"}, true},
		{[]string{"--service"}, true},
		{[]string{"--service", "--relay-addr", "127.0.0.1:19100"}, true},
		{[]string{"--relay-addr=off"}, true},
		{[]string{"configure", "--cloud", "https://example.com"}, false},
		{[]string{"status"}, false},
		{[]string{"--version"}, false},
		{[]string{"--help"}, false},
	}

	for _, tc := range cases {
		_, got := isDaemonInvocation(tc.args)
		if got != tc.wantDaemon {
			t.Fatalf("isDaemonInvocation(%v) = %v, want %v", tc.args, got, tc.wantDaemon)
		}
	}
}

func TestLanRelaySecurityCORSAndSSRFAndDevicePath(t *testing.T) {
	resetTestState(t)
	prevLoopback := allowLoopbackTCPForTesting
	allowLoopbackTCPForTesting = false
	t.Cleanup(func() { allowLoopbackTCPForTesting = prevLoopback })

	const secret = "prn_lan_relay_prod_secret_abc999"
	state.mu.Lock()
	state.deviceToken = secret
	state.authorizedTokens[secret] = true
	state.mu.Unlock()

	handler := newLanRelayHandler(state)

	// 1. Unallowed cross-origin POST /pause -> 403 & no wildcard ACAO
	evilPause := httptest.NewRequest(http.MethodPost, "/pause", nil)
	evilPause.RemoteAddr = "127.0.0.1:53001"
	evilPause.Header.Set("Origin", "https://evil.example")
	evilRec := httptest.NewRecorder()
	handler.ServeHTTP(evilRec, evilPause)
	if evilRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on cross-origin LAN relay /pause from evil.example, got %d", evilRec.Code)
	}
	if evilRec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("must not emit ACAO for blocked origin, got %q", evilRec.Header().Get("Access-Control-Allow-Origin"))
	}
	if state.paused.Load() {
		t.Fatalf("evil origin must not pause agent")
	}

	// 2. Allowed origin https://retail.sirixo.com echoes exact origin + Vary: Origin
	goodStatus := httptest.NewRequest(http.MethodGet, "/status", nil)
	goodStatus.Header.Set("Origin", "https://retail.sirixo.com")
	goodRec := httptest.NewRecorder()
	handler.ServeHTTP(goodRec, goodStatus)
	if goodRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for allowed origin GET /status, got %d", goodRec.Code)
	}
	if got := goodRec.Header().Get("Access-Control-Allow-Origin"); got != "https://retail.sirixo.com" {
		t.Fatalf("expected echoed ACAO, got %q", got)
	}

	// 3. LAN Relay POST /print targeting loopback or metadata IP -> 403 Forbidden
	ssrfBody, _ := json.Marshal(map[string]interface{}{
		"host":        "127.0.0.1",
		"port":        "9100",
		"format":      "escpos",
		"data_base64": base64.StdEncoding.EncodeToString([]byte("SSRF")),
	})
	ssrfReq := httptest.NewRequest(http.MethodPost, "/print", bytes.NewReader(ssrfBody))
	ssrfReq.Header.Set("Content-Type", "application/json")
	ssrfReq.Header.Set("Authorization", "Bearer "+secret)
	ssrfRec := httptest.NewRecorder()
	handler.ServeHTTP(ssrfRec, ssrfReq)
	if ssrfRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for LAN relay TCP SSRF to 127.0.0.1, got %d: %s", ssrfRec.Code, ssrfRec.Body.String())
	}

	// 4. LAN Relay POST /print targeting arbitrary device_path -> 403 Forbidden
	fileBody, _ := json.Marshal(map[string]interface{}{
		"device_path": "/etc/passwd",
		"format":      "raw",
		"data_base64": base64.StdEncoding.EncodeToString([]byte("OVERWRITE")),
	})
	fileReq := httptest.NewRequest(http.MethodPost, "/print", bytes.NewReader(fileBody))
	fileReq.Header.Set("Content-Type", "application/json")
	fileReq.Header.Set("Authorization", "Bearer "+secret)
	fileRec := httptest.NewRecorder()
	handler.ServeHTTP(fileRec, fileReq)
	if fileRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for LAN relay arbitrary device_path, got %d: %s", fileRec.Code, fileRec.Body.String())
	}

	// 5. LAN Relay dashboard sets anti-clickjacking headers
	dashReq := httptest.NewRequest(http.MethodGet, "/", nil)
	dashRec := httptest.NewRecorder()
	handler.ServeHTTP(dashRec, dashReq)
	if dashRec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("expected X-Frame-Options: DENY on relay dashboard, got %q", dashRec.Header().Get("X-Frame-Options"))
	}
}
