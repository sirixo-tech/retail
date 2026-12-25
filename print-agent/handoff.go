package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"time"
)

var handoffNonceRe = regexp.MustCompile(`^[A-Za-z0-9._~-]{8,512}$`)

type handoffClaimResult struct {
	DeviceToken string
	Scope       string
	StoreID     string
	StoreName   string
	AgentID     string
}

func isCGNATIP(ip net.IP) bool {
	ip4 := ip.To4()
	if ip4 == nil {
		return false
	}
	return ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127
}

// validateHandoffCloudURL validates a cloud base URL against the default global AgentState.
func validateHandoffCloudURL(raw string) (string, error) {
	return validateHandoffCloudURLForState(raw, state)
}

// validateHandoffCloudURLForState strictly validates a cloud base URL for zero-browser handoff,
// /authorize, and /connect-local flows, preventing SSRF against link-local metadata endpoints,
// private LAN hosts, and untrusted external domains while allowing retail.sirixo.com,
// configured custom tenant origins, and local dev loopback URLs.
func validateHandoffCloudURLForState(raw string, s *AgentState) (string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", errors.New("missing cloud URL")
	}

	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid cloud URL: %w", err)
	}
	if u.User != nil {
		return "", errors.New("cloud URL must not contain user credentials")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("cloud URL must not contain query parameters or fragments")
	}
	if u.Path != "" && u.Path != "/" {
		return "", errors.New("cloud URL must be a bare origin without path segments")
	}

	scheme := strings.ToLower(strings.TrimSpace(u.Scheme))
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" || strings.ContainsAny(host, " \t\r\n") {
		return "", errors.New("cloud URL must include a valid host")
	}

	switch scheme {
	case "http":
		if host != "127.0.0.1" && host != "localhost" && host != "::1" {
			return "", errors.New("http:// cloud URL is only permitted for localhost or 127.0.0.1; use https://")
		}
	case "https":
		switch host {
		case "metadata.google.internal", "metadata.goog", "instance-data":
			return "", errors.New("cloud URL host is not allowed")
		}
		if ip := net.ParseIP(host); ip != nil && !ip.IsLoopback() {
			if ip.IsPrivate() ||
				ip.IsLinkLocalUnicast() ||
				ip.IsLinkLocalMulticast() ||
				ip.IsMulticast() ||
				ip.IsUnspecified() ||
				isCGNATIP(ip) {
				return "", errors.New("cloud URL must not target private, link-local, or unspecified IP addresses")
			}
		}
	default:
		return "", errors.New("cloud URL must start with https:// (or http://127.0.0.1 / http://localhost)")
	}

	if !isOriginAllowed(trimmed, s) {
		return "", errors.New("cloud URL origin is not in the trusted allowlist (configure --allowed-origins for custom domains)")
	}

	return trimmed, nil
}

func isBlockedHandoffRemoteIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip4 := ip.To4(); ip4 != nil {
		ip = ip4
	}
	return ip.IsLoopback() ||
		ip.IsPrivate() ||
		ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() ||
		ip.IsMulticast() ||
		ip.IsUnspecified() ||
		isCGNATIP(ip)
}

func newSafeHandoffTransport(cloudURL string) *http.Transport {
	u, _ := url.Parse(cloudURL)
	targetHost := ""
	if u != nil {
		targetHost = strings.ToLower(strings.TrimSpace(u.Hostname()))
	}
	isExplicitLoopback := targetHost == "127.0.0.1" || targetHost == "localhost" || targetHost == "::1"

	dialer := &net.Dialer{
		Timeout:   5 * time.Second,
		KeepAlive: 15 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			if isExplicitLoopback {
				return nil
			}
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return errors.New("invalid cloud dial address")
			}
			ip := net.ParseIP(strings.Trim(host, "[]"))
			if isBlockedHandoffRemoteIP(ip) {
				return fmt.Errorf("blocked DNS-rebinding or private IP target %s", host)
			}
			return nil
		},
	}

	return &http.Transport{
		DialContext:           dialer.DialContext,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 10 * time.Second,
	}
}

func extractCloudErrorDetail(raw []byte) string {
	var parsed struct {
		Error   string `json:"error"`
		Message string `json:"message"`
		Data    struct {
			Error   string `json:"error"`
			Message string `json:"message"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &parsed) == nil {
		if msg := firstNonEmpty(parsed.Message, parsed.Error, parsed.Data.Message, parsed.Data.Error); msg != "" {
			return msg
		}
	}
	snippet := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(string(raw), "\n", " "), "\r", " "))
	if len(snippet) > 160 {
		snippet = snippet[:160] + "..."
	}
	return snippet
}

func claimHandoffFromCloud(ctx context.Context, cloudURL, nonce, fingerprint string) (*handoffClaimResult, int, error) {
	payload, _ := json.Marshal(map[string]string{
		"handoff_code": nonce,
		"fingerprint":  fingerprint,
		"version":      AgentVersion,
		"platform":     runtime.GOOS,
		"arch":         runtime.GOARCH,
	})

	endpoint := cloudURL + "/api/v1/agent/claim-handoff"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, http.StatusBadRequest, fmt.Errorf("failed to create handoff request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	client := &http.Client{
		Timeout:   10 * time.Second,
		Transport: newSafeHandoffTransport(cloudURL),
		CheckRedirect: func(nextReq *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			targetBase := nextReq.URL.Scheme + "://" + nextReq.URL.Host
			if _, vErr := validateHandoffCloudURL(targetBase); vErr != nil {
				return fmt.Errorf("blocked redirect: %w", vErr)
			}
			return nil
		},
	}

	resp, err := client.Do(req)
	if err != nil || resp == nil {
		return nil, http.StatusBadGateway, fmt.Errorf("unable to reach SelfX Cloud (%s): %v", cloudURL, err)
	}
	rawBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		detail := extractCloudErrorDetail(rawBody)
		if detail == "" {
			detail = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		if resp.StatusCode >= 400 && resp.StatusCode < 500 {
			return nil, http.StatusBadRequest, fmt.Errorf("handoff code rejected by cloud (%s)", detail)
		}
		return nil, http.StatusBadGateway, fmt.Errorf("cloud server error (%s)", detail)
	}

	type handoffClaimFields struct {
		DeviceToken string `json:"device_token"`
		Scope       string `json:"scope"`
		AgentScope  string `json:"agent_scope"`
		StoreID     string `json:"store_id"`
		StoreName   string `json:"store_name"`
		AgentID     string `json:"agent_id"`
	}
	var env struct {
		handoffClaimFields
		Data handoffClaimFields `json:"data"`
	}
	if err := json.Unmarshal(rawBody, &env); err != nil {
		return nil, http.StatusBadGateway, fmt.Errorf("invalid JSON response from cloud: %w", err)
	}

	token := firstNonEmpty(env.Data.DeviceToken, env.DeviceToken)
	if token == "" {
		return nil, http.StatusBadGateway, errors.New("cloud response did not include a device_token")
	}

	scope := firstNonEmpty(env.Data.Scope, env.Data.AgentScope, env.Scope, env.AgentScope, "store")
	return &handoffClaimResult{
		DeviceToken: token,
		Scope:       scope,
		StoreID:     firstNonEmpty(env.Data.StoreID, env.StoreID),
		StoreName:   firstNonEmpty(env.Data.StoreName, env.StoreName),
		AgentID:     firstNonEmpty(env.Data.AgentID, env.AgentID),
	}, http.StatusOK, nil
}

func applyCloudCredentialsAndRestartPoller(s *AgentState, cloudURL, deviceToken, scope, agentID string) (AgentConfig, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.deviceToken = deviceToken
	if s.authorizedTokens == nil {
		s.authorizedTokens = make(map[string]bool)
	}
	s.authorizedTokens[deviceToken] = true
	s.cloudAPIURL = cloudURL
	if cleanScope := strings.TrimSpace(scope); cleanScope != "" {
		s.agentScope = cleanScope
	} else if strings.TrimSpace(s.agentScope) == "" {
		s.agentScope = "store"
	}
	if cleanAgentID := strings.TrimSpace(agentID); cleanAgentID != "" {
		s.agentID = cleanAgentID
	}

	if err := s.persistConfigLocked(); err != nil {
		return AgentConfig{}, false, err
	}

	// Clear pollerKey so ensureCloudPollerLocked always starts a fresh poller loop
	// and immediately dispatches a heartbeat with all discovered physical printers.
	s.pollerKey = ""
	pollerStarted := s.ensureCloudPollerLocked()
	cfg := s.currentConfigLocked()
	return cfg, pollerStarted, nil
}

func countDetectedPhysicalPrinters() (int, []string) {
	discovered := discoverPlatformPrinters()
	names := make([]string, 0, len(discovered))
	for _, p := range discovered {
		if metaBool(p.ConnectionParams, "virtual") || isVirtualPrinterName(p.Name) {
			continue
		}
		names = append(names, p.Name)
	}
	return len(names), names
}

func wantsJSONResponse(r *http.Request) bool {
	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if strings.Contains(ct, "application/json") {
		return true
	}
	accept := strings.ToLower(strings.TrimSpace(r.Header.Get("Accept")))
	return strings.Contains(accept, "application/json") && !strings.Contains(accept, "text/html")
}

func handleHandoff(w http.ResponseWriter, r *http.Request, s *AgentState) {
	asJSON := wantsJSONResponse(r)

	if !isLoopbackRemoteAddr(r.RemoteAddr) {
		if asJSON {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: localhost access required"})
		} else {
			writeHandoffErrorHTML(w, http.StatusForbidden, "Access Denied", "Handoff pairing is only permitted from localhost on this computer.")
		}
		return
	}

	// Reject cross-site handoff triggers from untrusted Origin or Referer headers.
	if rawOrigin := strings.TrimSpace(r.Header.Get("Origin")); rawOrigin != "" && !isOriginAllowed(rawOrigin, s) {
		if asJSON {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: untrusted handoff origin"})
		} else {
			writeHandoffErrorHTML(w, http.StatusForbidden, "Access Denied", "Handoff request originated from an untrusted origin.")
		}
		return
	}
	if rawRef := strings.TrimSpace(r.Header.Get("Referer")); rawRef != "" {
		if refURL, refErr := url.Parse(rawRef); refErr == nil && refURL.Scheme != "" && refURL.Host != "" {
			refOrigin := refURL.Scheme + "://" + refURL.Host
			if !isOriginAllowed(refOrigin, s) {
				if asJSON {
					writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: untrusted handoff referer"})
				} else {
					writeHandoffErrorHTML(w, http.StatusForbidden, "Access Denied", "Handoff request originated from an untrusted page.")
				}
				return
			}
		}
	}

	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		if asJSON {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		} else {
			writeHandoffErrorHTML(w, http.StatusMethodNotAllowed, "Method Not Allowed", "Use GET or POST for handoff pairing.")
		}
		return
	}

	var rawCloud, nonce string
	if r.Method == http.MethodGet {
		q := r.URL.Query()
		rawCloud = firstNonEmpty(q.Get("cloud"), q.Get("cloud_api_url"))
		nonce = firstNonEmpty(q.Get("handoff"), q.Get("handoff_code"), q.Get("nonce"), q.Get("state"), q.Get("code"))
	} else {
		ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
		if strings.Contains(ct, "application/json") {
			var body struct {
				Cloud       string `json:"cloud"`
				CloudAPIURL string `json:"cloud_api_url"`
				Handoff     string `json:"handoff"`
				HandoffCode string `json:"handoff_code"`
				Nonce       string `json:"nonce"`
				State       string `json:"state"`
				Code        string `json:"code"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON body"})
				return
			}
			rawCloud = firstNonEmpty(body.Cloud, body.CloudAPIURL)
			nonce = firstNonEmpty(body.Handoff, body.HandoffCode, body.Nonce, body.State, body.Code)
		} else {
			r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
			if err := r.ParseForm(); err != nil {
				if asJSON {
					writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid form submission"})
				} else {
					writeHandoffErrorHTML(w, http.StatusBadRequest, "Invalid Request", "Unable to parse handoff parameters.")
				}
				return
			}
			q := r.URL.Query()
			rawCloud = firstNonEmpty(r.FormValue("cloud"), r.FormValue("cloud_api_url"), q.Get("cloud"), q.Get("cloud_api_url"))
			nonce = firstNonEmpty(
				r.FormValue("handoff"),
				r.FormValue("handoff_code"),
				r.FormValue("nonce"),
				r.FormValue("state"),
				r.FormValue("code"),
				q.Get("handoff"),
				q.Get("handoff_code"),
				q.Get("nonce"),
				q.Get("state"),
				q.Get("code"),
			)
		}
	}

	cloudURL, err := validateHandoffCloudURLForState(rawCloud, s)
	if err != nil {
		if asJSON {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		} else {
			writeHandoffErrorHTML(w, http.StatusBadRequest, "Invalid Cloud URL", err.Error())
		}
		return
	}

	nonce = strings.TrimSpace(nonce)
	if !handoffNonceRe.MatchString(nonce) {
		msg := "Missing or invalid cryptographic handoff nonce."
		if asJSON {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": msg})
		} else {
			writeHandoffErrorHTML(w, http.StatusBadRequest, "Invalid Handoff Code", msg)
		}
		return
	}

	s.mu.RLock()
	fingerprint := s.fingerprint
	s.mu.RUnlock()

	claim, statusCode, claimErr := claimHandoffFromCloud(r.Context(), cloudURL, nonce, fingerprint)
	if claimErr != nil {
		log.Printf("[PrintAgent] Handoff claim failed -> cloud=%s status=%d err=%v", cloudURL, statusCode, claimErr)
		if asJSON {
			writeJSON(w, statusCode, map[string]string{"error": claimErr.Error()})
		} else {
			writeHandoffErrorHTML(w, statusCode, "Cloud Pairing Failed", claimErr.Error())
		}
		return
	}

	cfg, pollerStarted, persistErr := applyCloudCredentialsAndRestartPoller(s, cloudURL, claim.DeviceToken, claim.Scope, claim.AgentID)
	if persistErr != nil {
		log.Printf("[PrintAgent] Failed to persist config on /handoff -> cloud=%s err=%v", cloudURL, persistErr)
		if asJSON {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Failed to save agent configuration"})
		} else {
			writeHandoffErrorHTML(w, http.StatusInternalServerError, "Save Failed", "Paired with cloud, but failed to write local config.json.")
		}
		return
	}

	log.Printf("[PrintAgent] Paired via /handoff -> cloud=%s scope=%s store_id=%s poller_started=%v",
		cfg.CloudAPIURL, cfg.AgentScope, claim.StoreID, pollerStarted)

	printerCount, printerNames := countDetectedPhysicalPrinters()

	if asJSON {
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"status":         "connected",
			"cloud_api_url":  cfg.CloudAPIURL,
			"scope":          cfg.AgentScope,
			"store_id":       claim.StoreID,
			"store_name":     claim.StoreName,
			"printers_count": printerCount,
			"printers":       printerNames,
			"poller_started": pollerStarted,
		})
		return
	}

	writeHandoffSuccessHTML(w, cfg.CloudAPIURL, cfg.AgentScope, claim.StoreName, printerCount, printerNames)
}

func setHandoffHTMLHeaders(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
	w.Header().Set("Referrer-Policy", "no-referrer")
}

func writeHandoffSuccessHTML(w http.ResponseWriter, cloudURL, scope, storeName string, printerCount int, printerNames []string) {
	setHandoffHTMLHeaders(w)
	w.WriteHeader(http.StatusOK)

	_, _, targetOrigin, ok := normalizeOrigin(cloudURL)
	if !ok {
		targetOrigin = "https://retail.sirixo.com"
	}
	targetOriginJSON, _ := json.Marshal(targetOrigin)

	storeRow := ""
	if strings.TrimSpace(storeName) != "" {
		storeRow = fmt.Sprintf(`<div class="meta-row"><span>Store</span><strong>%s</strong></div>`, html.EscapeString(storeName))
	}
	printerLabel := fmt.Sprintf("%d physical printer", printerCount)
	if printerCount != 1 {
		printerLabel += "s"
	}
	printerList := ""
	if len(printerNames) > 0 {
		shown := printerNames
		if len(shown) > 4 {
			shown = shown[:4]
		}
		escapedNames := make([]string, len(shown))
		for i, n := range shown {
			escapedNames[i] = html.EscapeString(n)
		}
		suffix := ""
		if len(printerNames) > len(shown) {
			suffix = fmt.Sprintf(" +%d more", len(printerNames)-len(shown))
		}
		printerList = fmt.Sprintf(`<div class="sub-list">%s%s</div>`, strings.Join(escapedNames, " · "), suffix)
	}

	page := fmt.Sprintf(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Connected to SelfX Cloud</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0b1120; color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 20px; }
  .card { width: 100%%; max-width: 400px; background: #111827; border: 1px solid #243047; border-radius: 16px; padding: 26px 24px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
  .icon { width: 56px; height: 56px; margin: 0 auto 14px; border-radius: 50%%; background: rgba(34,197,94,.16); border: 1px solid rgba(34,197,94,.45); display: flex; align-items: center; justify-content: center; color: #4ade80; }
  h1 { margin: 0 0 6px; font-size: 20px; font-weight: 700; }
  p { margin: 0 0 18px; font-size: 13px; color: #94a3b8; }
  .meta { background: #0b1120; border: 1px solid #1e293b; border-radius: 12px; padding: 12px 14px; text-align: left; display: grid; gap: 8px; margin-bottom: 18px; font-size: 12.5px; }
  .meta-row { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; }
  .meta-row span { color: #94a3b8; }
  .meta-row strong { color: #f8fafc; font-weight: 600; word-break: break-all; text-align: right; }
  .sub-list { font-size: 11.5px; color: #86efac; border-top: 1px solid #1e293b; padding-top: 6px; word-break: break-word; }
  button { cursor: pointer; width: 100%%; border: 1px solid #0369a1; background: #0284c7; color: #fff; border-radius: 10px; padding: 10px 16px; font-size: 13px; font-weight: 600; }
  button:hover { background: #0369a1; }
  .hint { margin-top: 10px; font-size: 11.5px; color: #64748b; }
</style>
</head>
<body>
  <div class="card">
    <div class="icon" aria-hidden="true">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
    </div>
    <h1>Connected to SelfX Cloud!</h1>
    <p>Print Agent v%s is now synced and streaming printers to your store.</p>
    <div class="meta">
      <div class="meta-row"><span>Cloud URL</span><strong>%s</strong></div>
      %s
      <div class="meta-row"><span>Scope</span><strong>%s</strong></div>
      <div class="meta-row"><span>Detected Printers</span><strong>%s</strong></div>
      %s
    </div>
    <button type="button" onclick="window.close()">Close Window</button>
    <div class="hint">This window will close automatically.</div>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage({ type: "selfx-print-agent-paired", ok: true }, %s);
      }
    } catch (_) {}
    window.setTimeout(() => window.close(), 1200);
  </script>
</body>
</html>`,
		html.EscapeString(AgentVersion),
		html.EscapeString(cloudURL),
		storeRow,
		html.EscapeString(scope),
		html.EscapeString(printerLabel),
		printerList,
		string(targetOriginJSON),
	)

	_, _ = io.WriteString(w, page)
}

func writeHandoffErrorHTML(w http.ResponseWriter, statusCode int, title, detail string) {
	setHandoffHTMLHeaders(w)
	w.WriteHeader(statusCode)

	page := fmt.Sprintf(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>%s — SelfX Print Agent</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0b1120; color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 20px; }
  .card { width: 100%%; max-width: 400px; background: #111827; border: 1px solid #243047; border-radius: 16px; padding: 26px 24px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
  .icon { width: 56px; height: 56px; margin: 0 auto 14px; border-radius: 50%%; background: rgba(239,68,68,.15); border: 1px solid rgba(239,68,68,.45); display: flex; align-items: center; justify-content: center; color: #f87171; }
  h1 { margin: 0 0 8px; font-size: 19px; font-weight: 700; }
  p { margin: 0 0 18px; font-size: 13px; color: #fca5a5; background: rgba(239,68,68,.08); border: 1px solid rgba(239,68,68,.25); border-radius: 10px; padding: 10px 12px; word-break: break-word; }
  button { cursor: pointer; width: 100%%; border: 1px solid #334155; background: #1e293b; color: #f1f5f9; border-radius: 10px; padding: 10px 16px; font-size: 13px; font-weight: 600; }
  button:hover { border-color: #38bdf8; }
</style>
</head>
<body>
  <div class="card">
    <div class="icon" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
    </div>
    <h1>%s</h1>
    <p>%s</p>
    <button type="button" onclick="window.close()">Close Window</button>
  </div>
</body>
</html>`,
		html.EscapeString(title),
		html.EscapeString(title),
		html.EscapeString(detail),
	)

	_, _ = io.WriteString(w, page)
}
