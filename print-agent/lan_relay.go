package main

import (
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	defaultRelayAddr = "127.0.0.1:19100"
	maxRecentJobs    = 25
)

// RecentJobEntry captures a lightweight audit record of recent print executions
// shown on the embedded HTML status dashboard (`GET /`).
type RecentJobEntry struct {
	JobID      string `json:"job_id,omitempty"`
	Source     string `json:"source"`
	Target     string `json:"target"`
	Transport  string `json:"transport,omitempty"`
	Status     string `json:"status"`
	Bytes      int    `json:"bytes"`
	DurationMs int    `json:"duration_ms"`
	Error      string `json:"error,omitempty"`
	Timestamp  string `json:"timestamp"`
}

// RelayPrinterInfo represents a printer surfaced on the Local LAN Relay `/status` endpoint.
type RelayPrinterInfo struct {
	ID        string `json:"id,omitempty"`
	Name      string `json:"name"`
	Transport string `json:"transport"`
	Target    string `json:"target,omitempty"`
	Status    string `json:"status"`
}

type lanRelayPrintRequest struct {
	JobID       string      `json:"job_id,omitempty"`
	PrinterName string      `json:"printer_name,omitempty"`
	SpoolerName string      `json:"spooler_name,omitempty"`
	DevicePath  string      `json:"device_path,omitempty"`
	Host        string      `json:"host,omitempty"`
	IP          string      `json:"ip,omitempty"`
	Port        interface{} `json:"port,omitempty"`
	Format      string      `json:"format,omitempty"`
	DataBase64  string      `json:"data_base64"`
	Cut         string      `json:"cut,omitempty"`
	Drawer      bool        `json:"drawer,omitempty"`
}

func resolveDefaultRelayAddr() string {
	if envAddr := strings.TrimSpace(os.Getenv("SELFX_RELAY_ADDR")); envAddr != "" {
		return envAddr
	}
	return defaultRelayAddr
}

func isRelayDisabled(addr string) bool {
	trimmed := strings.ToLower(strings.TrimSpace(addr))
	return trimmed == "" || trimmed == "off" || trimmed == "none" || trimmed == "false" || trimmed == "disabled"
}

// extractRelayToken extracts the caller token from `Authorization: Bearer <token>`,
// `X-Agent-Token`, or `X-Device-Token`.
func extractRelayToken(r *http.Request) string {
	if auth := strings.TrimSpace(r.Header.Get("Authorization")); auth != "" {
		if len(auth) >= 7 && strings.EqualFold(auth[:7], "Bearer ") {
			if tok := strings.TrimSpace(auth[7:]); tok != "" {
				return tok
			}
		}
	}
	if tok := strings.TrimSpace(r.Header.Get("X-Agent-Token")); tok != "" {
		return tok
	}
	if tok := strings.TrimSpace(r.Header.Get("X-Device-Token")); tok != "" {
		return tok
	}
	return ""
}

// constantTimeTokenMatch checks candidate against all configured agent tokens using
// crypto/subtle.ConstantTimeCompare to prevent timing side-channels.
func (s *AgentState) constantTimeTokenMatch(candidate string) bool {
	candidate = strings.TrimSpace(candidate)
	if candidate == "" {
		return false
	}

	s.mu.RLock()
	tokens := make([]string, 0, len(s.authorizedTokens)+1)
	if dt := strings.TrimSpace(s.deviceToken); dt != "" {
		tokens = append(tokens, dt)
	}
	for tok, ok := range s.authorizedTokens {
		if ok {
			if t := strings.TrimSpace(tok); t != "" {
				tokens = append(tokens, t)
			}
		}
	}
	s.mu.RUnlock()

	if len(tokens) == 0 {
		return false
	}

	candBytes := []byte(candidate)
	matched := 0
	for _, valid := range tokens {
		validBytes := []byte(valid)
		if len(candBytes) == len(validBytes) && subtle.ConstantTimeCompare(candBytes, validBytes) == 1 {
			matched = 1
		}
	}
	return matched == 1
}

func isLoopbackRemoteAddr(remoteAddr string) bool {
	addr := strings.TrimSpace(remoteAddr)
	if addr == "" {
		return false
	}
	host := addr
	if h, _, err := net.SplitHostPort(addr); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func relayCorsMiddlewareForState(s *AgentState, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if applyStrictCORS(
			w,
			r,
			s,
			"GET, POST, OPTIONS",
			"Content-Type, Authorization, X-Agent-Token, X-Device-Token, Accept",
			false,
		) {
			return
		}
		next(w, r)
	}
}

// newLanRelayHandler constructs the HTTP mux for the embedded Local LAN Relay & Status Dashboard.
func newLanRelayHandler(s *AgentState) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		handleRelayDashboard(w, r)
	}))
	mux.HandleFunc("/status", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		handleRelayStatus(w, r, s)
	}))
	mux.HandleFunc("/health", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		handleRelayStatus(w, r, s)
	}))
	mux.HandleFunc("/pause", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		handleRelayPauseResume(w, r, s, true)
	}))
	mux.HandleFunc("/resume", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		handleRelayPauseResume(w, r, s, false)
	}))
	mux.HandleFunc("/handoff", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		handleHandoff(w, r, s)
	}))
	mux.HandleFunc("/connect-local", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		handleRelayConnectLocal(w, r, s)
	}))
	mux.HandleFunc("/print", relayCorsMiddlewareForState(s, func(w http.ResponseWriter, r *http.Request) {
		handleRelayPrint(w, r, s)
	}))
	return mux
}

func handleRelayStatus(w http.ResponseWriter, r *http.Request, s *AgentState) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}

	paused := s.paused.Load()
	statusLabel := "online"
	if paused {
		statusLabel = "paused"
	}

	s.mu.RLock()
	uptimeSec := int(time.Since(s.startTime).Seconds())
	cloudConnected := s.cloudConnected
	cloudAPIURL := s.cloudAPIURL
	scope := firstNonEmpty(s.agentScope, "store")
	managed := make([]ManagedPrinter, len(s.managedPrinters))
	copy(managed, s.managedPrinters)
	recent := make([]RecentJobEntry, len(s.recentJobs))
	copy(recent, s.recentJobs)
	s.mu.RUnlock()

	activePrinters := make([]RelayPrinterInfo, 0, len(managed))
	for _, mp := range managed {
		target := ""
		if ip := metaString(mp.ConnectionParams, "ip", "printer_ip", "host"); ip != "" {
			port := firstNonEmpty(metaPort(mp.ConnectionParams, "port", "printer_port"), "9100")
			target = net.JoinHostPort(ip, port)
		} else if dev := metaString(mp.ConnectionParams, "device_path", "usb_path", "serial_port"); dev != "" {
			target = dev
		} else if sp := metaString(mp.ConnectionParams, "spooler_name", "printer_name", "queue_name", "os_printer"); sp != "" {
			target = sp
		}
		activePrinters = append(activePrinters, RelayPrinterInfo{
			ID:        mp.ID,
			Name:      firstNonEmpty(mp.Name, mp.ID),
			Transport: firstNonEmpty(mp.Transport, "agent"),
			Target:    target,
			Status:    "online",
		})
	}

	var lastPollAt *string
	if ns := s.lastPollAt.Load(); ns > 0 {
		formatted := time.Unix(0, ns).UTC().Format(time.RFC3339)
		lastPollAt = &formatted
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":          statusLabel,
		"version":         AgentVersion,
		"paused":          paused,
		"uptime_sec":      uptimeSec,
		"active_printers": activePrinters,
		"jobs_printed":    s.jobsPrinted.Load(),
		"jobs_failed":     s.jobsFailed.Load(),
		"last_poll_at":    lastPollAt,
		"cloud_connected": cloudConnected,
		"cloud_api_url":   cloudAPIURL,
		"scope":           scope,
		"recent_jobs":     recent,
	})
}

func handleRelayPauseResume(w http.ResponseWriter, r *http.Request, s *AgentState, pause bool) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}

	token := extractRelayToken(r)
	if !isLoopbackRemoteAddr(r.RemoteAddr) && !s.constantTimeTokenMatch(token) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized: X-Agent-Token or localhost required"})
		return
	}

	s.paused.Store(pause)
	if !pause {
		s.WakePoller()
	}

	statusLabel := "online"
	if pause {
		statusLabel = "paused"
		log.Printf("[LANRelay] Cloud polling PAUSED via control endpoint")
	} else {
		log.Printf("[LANRelay] Cloud polling RESUMED via control endpoint")
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status": statusLabel,
		"paused": pause,
	})
}

func handleRelayPrint(w http.ResponseWriter, r *http.Request, s *AgentState) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}

	start := time.Now()

	// Strict constant-time token verification for Local LAN Relay printing.
	token := extractRelayToken(r)
	if !s.constantTimeTokenMatch(token) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized: valid Bearer or X-Agent-Token required"})
		return
	}

	body, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read request body"})
		return
	}

	var req lanRelayPrintRequest
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
		return
	}

	format := strings.ToLower(strings.TrimSpace(req.Format))
	if format == "" {
		format = "escpos"
	}
	if format != "escpos" && format != "raw" && format != "zpl" && format != "tspl" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Unsupported format; expected escpos, raw, zpl, or tspl"})
		return
	}

	var rawBytes []byte
	encoded := strings.TrimSpace(req.DataBase64)
	if encoded != "" {
		decoded, decErr := base64.StdEncoding.DecodeString(encoded)
		if decErr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid data_base64 payload"})
			return
		}
		rawBytes = decoded
	} else if !req.Drawer {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "data_base64 is required"})
		return
	}

	finalBytes := finalizeEscPosPayload(rawBytes, format, req.Cut, req.Drawer)

	target := PrintTarget{
		PrinterIP:   firstNonEmpty(req.Host, req.IP),
		PrinterPort: anyToPort(req.Port),
		DevicePath:  strings.TrimSpace(req.DevicePath),
		SpoolerName: firstNonEmpty(req.SpoolerName, req.PrinterName),
		JobID:       strings.TrimSpace(req.JobID),
		SpoolDir:    s.getSpoolDir(),
		DryRun:      isDryRunEnabled(),
	}

	// If only printer_name was provided, resolve connection details from managed printers when available.
	if target.PrinterIP == "" && target.DevicePath == "" && target.SpoolerName != "" {
		for _, mp := range s.getManagedPrinters() {
			if strings.EqualFold(strings.TrimSpace(mp.Name), target.SpoolerName) || strings.EqualFold(strings.TrimSpace(mp.ID), target.SpoolerName) {
				target.PrinterIP = metaString(mp.ConnectionParams, "ip", "printer_ip", "host")
				target.PrinterPort = metaPort(mp.ConnectionParams, "port", "printer_port")
				target.DevicePath = metaString(mp.ConnectionParams, "device_path", "usb_path", "serial_port")
				if sp := metaString(mp.ConnectionParams, "spooler_name", "printer_name", "queue_name", "os_printer"); sp != "" {
					target.SpoolerName = sp
				}
				break
			}
		}
	}

	targetSummary := targetWorkerKey(target)
	var usedTransport string
	var dispatchErr error
	s.workerPool.SubmitAndWait(targetSummary, func() {
		usedTransport, dispatchErr = dispatchPayload(finalBytes, target)
		if dispatchErr == nil {
			settleAfterRasterDispatch(finalBytes, target.DryRun)
		}
	})

	durationMs := int(time.Since(start).Milliseconds())
	if dispatchErr != nil {
		s.recordPrintOutcome("lan_relay", target.JobID, targetSummary, "", false, len(finalBytes), durationMs, dispatchErr.Error())
		log.Printf("[LANRelay] Print failed (target=%s, %dms): %v", targetSummary, durationMs, dispatchErr)
		statusCode := http.StatusBadGateway
		if errors.Is(dispatchErr, errBlockedTarget) {
			statusCode = http.StatusForbidden
		}
		writeJSON(w, statusCode, map[string]interface{}{
			"status":      "failed",
			"error":       dispatchErr.Error(),
			"duration_ms": durationMs,
		})
		return
	}

	s.recordPrintOutcome("lan_relay", target.JobID, targetSummary, usedTransport, true, len(finalBytes), durationMs, "")
	log.Printf("[LANRelay] Printed direct LAN job via %s (%d bytes, %dms)", usedTransport, len(finalBytes), durationMs)

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":      "printed",
		"job_id":      target.JobID,
		"transport":   usedTransport,
		"bytes":       len(finalBytes),
		"duration_ms": durationMs,
	})
}

func handleRelayConnectLocal(w http.ResponseWriter, r *http.Request, s *AgentState) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}

	if !isLoopbackRemoteAddr(r.RemoteAddr) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: localhost access required"})
		return
	}

	var rawCloud, deviceToken, handoffCode, scope string
	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if strings.Contains(ct, "application/json") || ct == "" {
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read request body"})
			return
		}
		var req struct {
			Cloud       string `json:"cloud"`
			CloudAPIURL string `json:"cloud_api_url"`
			DeviceToken string `json:"device_token"`
			Token       string `json:"token"`
			Handoff     string `json:"handoff"`
			HandoffCode string `json:"handoff_code"`
			Scope       string `json:"scope"`
			AgentScope  string `json:"agent_scope"`
		}
		if err := json.Unmarshal(body, &req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
			return
		}
		rawCloud = firstNonEmpty(req.CloudAPIURL, req.Cloud)
		deviceToken = firstNonEmpty(req.DeviceToken, req.Token)
		handoffCode = firstNonEmpty(req.HandoffCode, req.Handoff)
		scope = firstNonEmpty(req.AgentScope, req.Scope, "store")
	} else {
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		if err := r.ParseForm(); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid form submission"})
			return
		}
		rawCloud = firstNonEmpty(r.FormValue("cloud_api_url"), r.FormValue("cloud"))
		deviceToken = firstNonEmpty(r.FormValue("device_token"), r.FormValue("token"))
		handoffCode = firstNonEmpty(r.FormValue("handoff_code"), r.FormValue("handoff"))
		scope = firstNonEmpty(r.FormValue("agent_scope"), r.FormValue("scope"), "store")
	}

	cloudURL, err := validateHandoffCloudURLForState(rawCloud, s)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	deviceToken = strings.TrimSpace(deviceToken)
	handoffCode = strings.TrimSpace(handoffCode)
	if deviceToken == "" && handoffCode == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Provide either device_token or handoff_code"})
		return
	}

	if deviceToken == "" && handoffCode != "" {
		if len(handoffCode) > 512 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid handoff_code"})
			return
		}
		s.mu.RLock()
		fingerprint := s.fingerprint
		s.mu.RUnlock()

		claim, statusCode, claimErr := claimHandoffFromCloud(r.Context(), cloudURL, handoffCode, fingerprint)
		if claimErr != nil {
			log.Printf("[PrintAgent] Local connect handoff failed -> cloud=%s status=%d err=%v", cloudURL, statusCode, claimErr)
			writeJSON(w, statusCode, map[string]string{"error": claimErr.Error()})
			return
		}

		cfg, pollerStarted, persistErr := applyCloudCredentialsAndRestartPoller(s, cloudURL, claim.DeviceToken, claim.Scope, claim.AgentID)
		if persistErr != nil {
			log.Printf("[PrintAgent] Failed to persist config on /connect-local: %v", persistErr)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Failed to save agent config"})
			return
		}
		log.Printf("[PrintAgent] Connected via /connect-local (handoff) -> cloud=%s scope=%s store_id=%s poller_started=%v",
			cfg.CloudAPIURL, cfg.AgentScope, claim.StoreID, pollerStarted)

		printerCount, _ := countDetectedPhysicalPrinters()
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"status":         "connected",
			"mode":           "handoff",
			"cloud_api_url":  cfg.CloudAPIURL,
			"scope":          cfg.AgentScope,
			"store_id":       claim.StoreID,
			"store_name":     claim.StoreName,
			"printers_count": printerCount,
			"poller_started": pollerStarted,
		})
		return
	}

	cfg, pollerStarted, persistErr := applyCloudCredentialsAndRestartPoller(s, cloudURL, deviceToken, scope, "")
	if persistErr != nil {
		log.Printf("[PrintAgent] Failed to persist config on /connect-local: %v", persistErr)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Failed to save agent config"})
		return
	}
	log.Printf("[PrintAgent] Connected via /connect-local -> cloud=%s scope=%s poller_started=%v",
		cfg.CloudAPIURL, cfg.AgentScope, pollerStarted)

	printerCount, _ := countDetectedPhysicalPrinters()
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":         "connected",
		"mode":           "token",
		"cloud_api_url":  cfg.CloudAPIURL,
		"scope":          cfg.AgentScope,
		"printers_count": printerCount,
		"poller_started": pollerStarted,
	})
}

func handleRelayDashboard(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
	_, _ = io.WriteString(w, lanRelayDashboardHTML)
}

func (s *AgentState) recordPrintOutcome(source, jobID, target, transport string, succeeded bool, byteCount, durationMs int, errMsg string) {
	if succeeded {
		s.jobsPrinted.Add(1)
	} else {
		s.jobsFailed.Add(1)
	}

	entry := RecentJobEntry{
		JobID:      jobID,
		Source:     source,
		Target:     target,
		Transport:  transport,
		Status:     "printed",
		Bytes:      byteCount,
		DurationMs: durationMs,
		Error:      errMsg,
		Timestamp:  time.Now().UTC().Format(time.RFC3339),
	}
	if !succeeded {
		entry.Status = "failed"
	}

	s.mu.Lock()
	s.recentJobs = append([]RecentJobEntry{entry}, s.recentJobs...)
	if len(s.recentJobs) > maxRecentJobs {
		s.recentJobs = s.recentJobs[:maxRecentJobs]
	}
	s.mu.Unlock()
}

const lanRelayDashboardHTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>SelfX Print Agent — Local Control &amp; LAN Relay</title>
<style>
  :root {
    --bg: #0b1120; --surface: #111827; --card: #172033; --border: #243047;
    --ink: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8;
    --ok: #22c55e; --warn: #f59e0b; --err: #ef4444;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); padding: 24px; }
  .wrap { max-width: 960px; margin: 0 auto; display: grid; gap: 16px; }
  .header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 20px; }
  .title { font-size: 18px; font-weight: 700; display: flex; align-items: center; gap: 10px; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid var(--border); }
  .pill.online { background: rgba(34,197,94,.14); color: #86efac; border-color: rgba(34,197,94,.35); }
  .pill.paused { background: rgba(245,158,11,.15); color: #fcd34d; border-color: rgba(245,158,11,.4); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  button { cursor: pointer; border-radius: 10px; border: 1px solid var(--border); background: var(--card); color: var(--ink); padding: 8px 14px; font-size: 12.5px; font-weight: 600; }
  button:hover { border-color: var(--accent); }
  button.primary { background: #0284c7; border-color: #0369a1; color: #fff; }
  button.warn { background: #b45309; border-color: #d97706; color: #fff; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
  .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
  .kpi .lbl { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
  .kpi .val { font-size: 22px; font-weight: 700; margin-top: 4px; }
  .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 20px; }
  .panel h2 { margin: 0 0 12px; font-size: 14px; font-weight: 700; color: var(--ink); }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .05em; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; }
  .row-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  input, select { background: var(--bg); color: var(--ink); border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; font-size: 12.5px; }
  .msg { font-size: 12px; color: var(--muted); margin-top: 8px; }
  .msg.ok { color: #86efac; }
  .msg.err { color: #fca5a5; }
  .badge-ok { color: #86efac; font-weight: 600; }
  .badge-err { color: #fca5a5; font-weight: 600; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <div class="title">
        <span>SelfX Print Agent</span>
        <span id="status-pill" class="pill online"><span class="dot"></span><span id="status-text">Loading...</span></span>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-top:4px;">Local Control Dashboard &amp; Zero-Latency LAN Relay · <code id="version-tag">v—</code></div>
    </div>
    <div class="actions">
      <button id="toggle-pause-btn" class="warn" onclick="togglePause()">Pause Polling</button>
      <button onclick="refreshStatus()">Refresh</button>
    </div>
  </div>

  <div class="grid">
    <div class="kpi"><div class="lbl">Uptime</div><div id="kpi-uptime" class="val">—</div></div>
    <div class="kpi"><div class="lbl">Active Printers</div><div id="kpi-printers" class="val">0</div></div>
    <div class="kpi"><div class="lbl">Jobs Printed</div><div id="kpi-printed" class="val">0</div></div>
    <div class="kpi"><div class="lbl">Jobs Failed</div><div id="kpi-failed" class="val">0</div></div>
    <div class="kpi"><div class="lbl">Last Cloud Poll</div><div id="kpi-poll" class="val" style="font-size:13px;margin-top:9px;">—</div></div>
  </div>

  <div class="panel">
    <h2>Connect to SelfX Cloud</h2>
    <form class="row-form" onsubmit="event.preventDefault(); connectLocalCloud();">
      <input id="cc-cloud" placeholder="Cloud URL (e.g. https://retail.sirixo.com)" style="flex:1.2;min-width:220px;" />
      <input id="cc-token" type="password" placeholder="Device Token (selfx_dev_...)" style="flex:1;min-width:180px;" />
      <input id="cc-handoff" placeholder="Or Handoff Code" style="width:165px;" />
      <select id="cc-scope" aria-label="Agent Scope">
        <option value="store">Store Hub</option>
        <option value="printer">Single Printer</option>
      </select>
      <button id="cc-btn" type="submit" class="primary">Connect</button>
    </form>
    <div id="cc-msg" class="msg">Paste your Cloud URL and either a Device Token or 1-Click Handoff Code from Console <code>/printers</code> (localhost only).</div>
  </div>

  <div class="panel">
    <h2>Quick LAN Relay Test Print</h2>
    <div class="row-form">
      <input id="tp-token" type="password" placeholder="Device Token (Bearer)" style="flex:1;min-width:180px;" />
      <input id="tp-host" placeholder="LAN IP (e.g. 192.168.1.50)" style="width:170px;" />
      <input id="tp-port" value="9100" placeholder="Port" style="width:76px;" />
      <input id="tp-name" placeholder="Or OS Printer Name" style="width:170px;" />
      <button class="primary" onclick="sendTestPrint()">Test Print</button>
    </div>
    <div id="tp-msg" class="msg">POST <code>/print</code> authenticates with constant-time Bearer / X-Agent-Token and dispatches with 512B pacing.</div>
  </div>

  <div class="panel">
    <h2>Managed Printers</h2>
    <table>
      <thead><tr><th>Name</th><th>Transport</th><th>Target</th><th>Status</th></tr></thead>
      <tbody id="printers-body"><tr><td colspan="4" style="color:var(--muted);">No managed printers synced yet.</td></tr></tbody>
    </table>
  </div>

  <div class="panel">
    <h2>Recent Print Jobs</h2>
    <table>
      <thead><tr><th>Time</th><th>Source</th><th>Target</th><th>Transport</th><th>Size</th><th>Latency</th><th>Status</th></tr></thead>
      <tbody id="jobs-body"><tr><td colspan="7" style="color:var(--muted);">No jobs printed yet in this session.</td></tr></tbody>
    </table>
  </div>
</div>
<script>
let currentPaused = false;
let cloudInputPrefilled = false;
function fmtUptime(s){
  if (s < 60) return s + "s";
  const m = Math.floor(s/60), h = Math.floor(m/60);
  if (h > 0) return h + "h " + (m%60) + "m";
  return m + "m " + (s%60) + "s";
}
function esc(v){ return String(v ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
async function refreshStatus(){
  try {
    const res = await fetch("/status");
    const d = await res.json();
    currentPaused = Boolean(d.paused);
    document.getElementById("version-tag").textContent = "v" + (d.version || "2.5.0") + " · scope=" + (d.scope || "store");
    const pill = document.getElementById("status-pill");
    pill.className = "pill " + (currentPaused ? "paused" : "online");
    document.getElementById("status-text").textContent = currentPaused ? "Paused" : (d.cloud_connected ? "Online · Cloud Connected" : "Online");
    const btn = document.getElementById("toggle-pause-btn");
    btn.textContent = currentPaused ? "Resume Polling" : "Pause Polling";
    btn.className = currentPaused ? "primary" : "warn";
    if (!cloudInputPrefilled && d.cloud_api_url) {
      const cloudEl = document.getElementById("cc-cloud");
      if (cloudEl && !cloudEl.value) {
        cloudEl.value = d.cloud_api_url;
        cloudInputPrefilled = true;
      }
    }
    document.getElementById("kpi-uptime").textContent = fmtUptime(d.uptime_sec || 0);
    document.getElementById("kpi-printers").textContent = String((d.active_printers || []).length);
    document.getElementById("kpi-printed").textContent = String(d.jobs_printed || 0);
    document.getElementById("kpi-failed").textContent = String(d.jobs_failed || 0);
    document.getElementById("kpi-poll").textContent = d.last_poll_at ? new Date(d.last_poll_at).toLocaleTimeString() : "Waiting...";
    const pb = document.getElementById("printers-body");
    if (!d.active_printers || d.active_printers.length === 0) {
      pb.innerHTML = '<tr><td colspan="4" style="color:var(--muted);">No managed printers synced yet.</td></tr>';
    } else {
      pb.innerHTML = d.active_printers.map(p =>
        '<tr><td>' + esc(p.name) + '</td><td><code>' + esc(p.transport) + '</code></td><td><code>' + esc(p.target || "-") + '</code></td><td class="badge-ok">' + esc(p.status) + '</td></tr>'
      ).join("");
    }
    const jb = document.getElementById("jobs-body");
    if (!d.recent_jobs || d.recent_jobs.length === 0) {
      jb.innerHTML = '<tr><td colspan="7" style="color:var(--muted);">No jobs printed yet in this session.</td></tr>';
    } else {
      jb.innerHTML = d.recent_jobs.map(j =>
        '<tr><td>' + esc(new Date(j.timestamp).toLocaleTimeString()) + '</td><td><code>' + esc(j.source) + '</code></td><td><code>' + esc(j.target) + '</code></td><td>' + esc(j.transport || "-") + '</td><td>' + esc(j.bytes) + ' B</td><td>' + esc(j.duration_ms) + ' ms</td><td class="' + (j.status === "printed" ? "badge-ok" : "badge-err") + '">' + esc(j.status) + (j.error ? " (" + esc(j.error) + ")" : "") + '</td></tr>'
      ).join("");
    }
  } catch (e) {
    document.getElementById("status-text").textContent = "Disconnected";
  }
}
async function connectLocalCloud(){
  const cloud = document.getElementById("cc-cloud").value.trim();
  const token = document.getElementById("cc-token").value.trim();
  const handoff = document.getElementById("cc-handoff").value.trim();
  const scope = document.getElementById("cc-scope").value || "store";
  const msg = document.getElementById("cc-msg");
  const btn = document.getElementById("cc-btn");
  msg.className = "msg";
  if (!cloud) {
    msg.className = "msg err";
    msg.textContent = "Enter your Cloud URL (e.g. https://retail.sirixo.com).";
    return;
  }
  if (!token && !handoff) {
    msg.className = "msg err";
    msg.textContent = "Enter either a Device Token or a 1-Click Handoff Code.";
    return;
  }
  btn.disabled = true;
  msg.textContent = "Connecting to SelfX Cloud...";
  try {
    const res = await fetch("/connect-local", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ cloud_api_url: cloud, device_token: token, handoff_code: handoff, scope })
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      msg.className = "msg ok";
      msg.textContent = "Connected to " + (body.cloud_api_url || cloud) + " (scope=" + (body.scope || scope) + ", physical printers detected: " + (body.printers_count ?? 0) + ").";
      document.getElementById("cc-token").value = "";
      document.getElementById("cc-handoff").value = "";
      cloudInputPrefilled = true;
    } else {
      msg.className = "msg err";
      msg.textContent = "Error HTTP " + res.status + ": " + (body.error || "connection failed");
    }
  } catch (e) {
    msg.className = "msg err";
    msg.textContent = "Request failed: " + String(e);
  } finally {
    btn.disabled = false;
    await refreshStatus();
  }
}
async function togglePause(){
  await fetch(currentPaused ? "/resume" : "/pause", { method: "POST" });
  await refreshStatus();
}
async function sendTestPrint(){
  const token = document.getElementById("tp-token").value.trim();
  const host = document.getElementById("tp-host").value.trim();
  const port = document.getElementById("tp-port").value.trim() || "9100";
  const printerName = document.getElementById("tp-name").value.trim();
  const msg = document.getElementById("tp-msg");
  const slip = "\x1b@SELFX LOCAL LAN RELAY TEST\n----------------------------\nTime: " + new Date().toLocaleString() + "\nStatus: OK (512B paced)\n\n\n";
  const res = await fetch("/print", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { "Authorization": "Bearer " + token } : {}) },
    body: JSON.stringify({ host, port, printer_name: printerName, format: "escpos", cut: "partial", data_base64: btoa(slip) })
  });
  const body = await res.json().catch(() => ({}));
  msg.textContent = res.ok ? ("Printed via " + body.transport + " (" + body.bytes + "B in " + body.duration_ms + "ms)") : ("Error HTTP " + res.status + ": " + (body.error || "failed"));
  await refreshStatus();
}
refreshStatus();
setInterval(refreshStatus, 3000);
</script>
</body>
</html>`
