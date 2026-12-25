package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const (
	AgentVersion     = "2.4.0"
	processedJobsTTL = 24 * time.Hour
)

// Tunable intervals (production defaults; overrideable in unit tests).
var (
	cloudPollWaitSeconds     = 20
	cloudPollClientTimeout   = 30 * time.Second
	cloudPollSuccessInterval = 150 * time.Millisecond
	cloudHeartbeatInterval   = 20 * time.Second
	cloudDiagLogInterval     = 30 * time.Second
	cloudPollErrorBackoffs   = []time.Duration{
		1 * time.Second,
		2 * time.Second,
		5 * time.Second,
		10 * time.Second,
	}
	ackBackoffSchedule = []time.Duration{
		1 * time.Second,
		2 * time.Second,
		5 * time.Second,
		10 * time.Second,
		30 * time.Second,
	}
)

type CommandPlan struct {
	Format   string                 `json:"format"`
	Data     string                 `json:"data"` // Base64 encoded ESC/POS, ZPL, TSPL, or HTML
	Metadata map[string]interface{} `json:"metadata,omitempty"`
}

type PrintRequest struct {
	JobID       string       `json:"job_id,omitempty"`
	CommandPlan *CommandPlan `json:"command_plan,omitempty"`
	// Legacy / Flutter pos_app compatibility fields
	RawBase64   string      `json:"raw_base64,omitempty"`
	Format      string      `json:"format,omitempty"`
	Text        string      `json:"text,omitempty"`
	Printer     string      `json:"printer,omitempty"`
	PrinterName string      `json:"printer_name,omitempty"`
	SpoolerName string      `json:"spooler_name,omitempty"`
	DevicePath  string      `json:"device_path,omitempty"`
	IP          string      `json:"ip,omitempty"`
	PrinterIP   string      `json:"printer_ip,omitempty"`
	Port        interface{} `json:"port,omitempty"`
	PrinterPort interface{} `json:"printer_port,omitempty"`
	Transport   string      `json:"transport,omitempty"`
	PaperMM     int         `json:"paper_mm,omitempty"`
	Cut         string      `json:"cut,omitempty"`
	Drawer      bool        `json:"drawer,omitempty"`
}

type DiscoveredPrinter struct {
	Name             string                 `json:"name"`
	Transport        string                 `json:"transport"` // usb, serial, bluetooth, tcp, os_spooler
	ConnectionParams map[string]interface{} `json:"connection_params"`
	Status           string                 `json:"status"`
}

type AgentConfig struct {
	DeviceToken    string   `json:"device_token,omitempty"`
	CloudAPIURL    string   `json:"cloud_api_url,omitempty"`
	AgentScope     string   `json:"agent_scope,omitempty"`
	AgentID        string   `json:"agent_id,omitempty"`
	AllowedOrigins []string `json:"allowed_origins,omitempty"`
}

type PendingAck struct {
	JobID        string    `json:"job_id"`
	Status       string    `json:"status"`
	ErrorMessage string    `json:"error_message,omitempty"`
	CloudAPIURL  string    `json:"cloud_api_url"`
	DeviceToken  string    `json:"device_token"`
	AgentID      string    `json:"agent_id"`
	Scope        string    `json:"scope"`
	Attempts     int       `json:"attempts"`
	NextRetryAt  time.Time `json:"next_retry_at"`
	CreatedAt    time.Time `json:"created_at"`
}

// printerWorkerPool maintains one dedicated FIFO worker goroutine per physical printer target
// (ip:port, device_path, or spooler_name) so different printers print in parallel while jobs
// targeting the same physical printer stay strictly serialized in order.
type printerWorkerPool struct {
	mu       sync.Mutex
	workers  map[string]*printerWorker
	closed   bool
	workerWg sync.WaitGroup
	taskWg   sync.WaitGroup
}

type printerWorker struct {
	key string
	ch  chan func()
}

func newPrinterWorkerPool() *printerWorkerPool {
	return &printerWorkerPool{
		workers: make(map[string]*printerWorker),
	}
}

func (p *printerWorkerPool) getOrCreateWorkerLocked(key string) *printerWorker {
	if w, ok := p.workers[key]; ok {
		return w
	}
	w := &printerWorker{
		key: key,
		ch:  make(chan func(), 64),
	}
	p.workers[key] = w
	p.workerWg.Add(1)
	go func(worker *printerWorker) {
		defer p.workerWg.Done()
		for fn := range worker.ch {
			fn()
		}
	}(w)
	return w
}

func (p *printerWorkerPool) Submit(key string, fn func()) bool {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return false
	}
	w := p.getOrCreateWorkerLocked(key)
	p.taskWg.Add(1)
	p.mu.Unlock()

	w.ch <- func() {
		defer p.taskWg.Done()
		fn()
	}
	return true
}

func (p *printerWorkerPool) SubmitAndWait(key string, fn func()) {
	done := make(chan struct{})
	submitted := p.Submit(key, func() {
		defer close(done)
		fn()
	})
	if !submitted {
		fn()
		return
	}
	<-done
}

func (p *printerWorkerPool) WaitIdle() {
	p.taskWg.Wait()
}

func (p *printerWorkerPool) Close() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	workers := make([]*printerWorker, 0, len(p.workers))
	for _, w := range p.workers {
		workers = append(workers, w)
	}
	p.mu.Unlock()

	p.taskWg.Wait()
	for _, w := range workers {
		close(w.ch)
	}
	p.workerWg.Wait()
}

// ackQueue persists cloud job ACKs to disk (pending_acks.json) and delivers them
// asynchronously with exponential backoff (1s -> 2s -> 5s -> 10s -> 30s) until
// the cloud returns 2xx, 404, or 410.
type ackQueue struct {
	path     string
	mu       sync.Mutex
	items    []PendingAck
	notifyCh chan struct{}
	running  bool
	cancel   context.CancelFunc
	wg       sync.WaitGroup
	client   *http.Client
}

func newAckQueue(path string) *ackQueue {
	q := &ackQueue{
		path:     path,
		items:    loadPendingAcksFromDisk(path),
		notifyCh: make(chan struct{}, 1),
		client:   &http.Client{Timeout: 10 * time.Second},
	}
	return q
}

func loadPendingAcksFromDisk(path string) []PendingAck {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var items []PendingAck
	if err := json.Unmarshal(data, &items); err != nil {
		log.Printf("[PrintAgent] Warning: failed to parse pending ACKs %s: %v", path, err)
		return nil
	}
	clean := make([]PendingAck, 0, len(items))
	for _, item := range items {
		if strings.TrimSpace(item.JobID) == "" || strings.TrimSpace(item.CloudAPIURL) == "" {
			continue
		}
		clean = append(clean, item)
	}
	return clean
}

func (q *ackQueue) persistLocked() {
	snapshot := make([]PendingAck, len(q.items))
	copy(snapshot, q.items)
	if err := atomicWriteJSON(q.path, snapshot); err != nil {
		log.Printf("[PrintAgent] Warning: failed to persist %s: %v", q.path, err)
	}
}

func (q *ackQueue) Start() {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.startLocked()
}

func (q *ackQueue) startLocked() {
	if q.running {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	q.running = true
	q.cancel = cancel
	q.wg.Add(1)
	go q.run(ctx)
}

func (q *ackQueue) Stop() {
	q.mu.Lock()
	cancel := q.cancel
	q.running = false
	q.cancel = nil
	q.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	q.wg.Wait()
}

func (q *ackQueue) PendingCount() int {
	q.mu.Lock()
	defer q.mu.Unlock()
	return len(q.items)
}

func (q *ackQueue) Enqueue(ack PendingAck) {
	ack.JobID = strings.TrimSpace(ack.JobID)
	ack.CloudAPIURL = strings.TrimRight(strings.TrimSpace(ack.CloudAPIURL), "/")
	if ack.JobID == "" || ack.CloudAPIURL == "" {
		return
	}
	if len(ack.ErrorMessage) > 500 {
		ack.ErrorMessage = ack.ErrorMessage[:500]
	}
	now := time.Now().UTC()
	if ack.CreatedAt.IsZero() {
		ack.CreatedAt = now
	}
	ack.NextRetryAt = now
	ack.Attempts = 0

	q.mu.Lock()
	replaced := false
	for i := range q.items {
		if q.items[i].JobID == ack.JobID {
			// Do not downgrade a pending "printed" ACK to "failed".
			if q.items[i].Status == "printed" && ack.Status != "printed" {
				replaced = true
				break
			}
			q.items[i] = ack
			replaced = true
			break
		}
	}
	if !replaced {
		q.items = append(q.items, ack)
	}
	q.persistLocked()
	q.startLocked()
	q.mu.Unlock()

	select {
	case q.notifyCh <- struct{}{}:
	default:
	}
}

func ackBackoffForAttempt(attempt int) time.Duration {
	if len(ackBackoffSchedule) == 0 {
		return time.Second
	}
	if attempt < 0 {
		attempt = 0
	}
	if attempt >= len(ackBackoffSchedule) {
		return ackBackoffSchedule[len(ackBackoffSchedule)-1]
	}
	return ackBackoffSchedule[attempt]
}

func (q *ackQueue) run(ctx context.Context) {
	defer q.wg.Done()

	for {
		due, nextWait := q.collectDue()
		for _, item := range due {
			if ctx.Err() != nil {
				return
			}
			done := sendAckHTTP(ctx, q.client, item)
			if done {
				q.markCompleted(item.JobID, item.Status)
			} else if ctx.Err() == nil {
				q.markRetry(item.JobID, item.Status)
			}
		}

		// Recompute wait after processing batch.
		_, nextWait = q.collectDue()
		if nextWait == 0 {
			continue
		}

		if nextWait < 0 {
			select {
			case <-ctx.Done():
				return
			case <-q.notifyCh:
			}
			continue
		}

		timer := time.NewTimer(nextWait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-q.notifyCh:
			timer.Stop()
		case <-timer.C:
		}
	}
}

func (q *ackQueue) collectDue() ([]PendingAck, time.Duration) {
	q.mu.Lock()
	defer q.mu.Unlock()

	if len(q.items) == 0 {
		return nil, -1
	}

	now := time.Now().UTC()
	var due []PendingAck
	var minWait time.Duration = -1

	for _, item := range q.items {
		if item.NextRetryAt.IsZero() || !item.NextRetryAt.After(now) {
			due = append(due, item)
			continue
		}
		wait := item.NextRetryAt.Sub(now)
		if minWait < 0 || wait < minWait {
			minWait = wait
		}
	}

	if len(due) > 0 {
		return due, 0
	}
	return nil, minWait
}

func (q *ackQueue) markCompleted(jobID, status string) {
	q.mu.Lock()
	defer q.mu.Unlock()

	kept := q.items[:0]
	removed := false
	for _, item := range q.items {
		if !removed && item.JobID == jobID && item.Status == status {
			removed = true
			continue
		}
		kept = append(kept, item)
	}
	q.items = kept
	if removed {
		q.persistLocked()
	}
}

func (q *ackQueue) markRetry(jobID, status string) {
	q.mu.Lock()
	defer q.mu.Unlock()

	now := time.Now().UTC()
	for i := range q.items {
		if q.items[i].JobID == jobID && q.items[i].Status == status {
			delay := ackBackoffForAttempt(q.items[i].Attempts)
			q.items[i].Attempts++
			q.items[i].NextRetryAt = now.Add(delay)
			q.persistLocked()
			return
		}
	}
}

// sendAckHTTP returns true when the ACK is terminally handled (2xx, 404, or 410)
// and should be removed from pending_acks.json.
func sendAckHTTP(ctx context.Context, client *http.Client, item PendingAck) bool {
	errMsg := item.ErrorMessage
	if len(errMsg) > 500 {
		errMsg = errMsg[:500]
	}
	body, _ := json.Marshal(map[string]string{
		"status":        item.Status,
		"error_message": errMsg,
	})
	endpoint := fmt.Sprintf("%s/api/v1/agent/print-jobs/%s/ack", item.CloudAPIURL, item.JobID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return true // malformed URL/request; cannot succeed on retry
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Device-Token", item.DeviceToken)
	req.Header.Set("X-Agent-Id", item.AgentID)
	req.Header.Set("X-Agent-Scope", item.Scope)

	resp, err := client.Do(req)
	if err != nil || resp == nil {
		return false
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()

	return (resp.StatusCode >= 200 && resp.StatusCode < 300) ||
		resp.StatusCode == http.StatusNotFound ||
		resp.StatusCode == http.StatusGone
}

type diagLogLimiter struct {
	mu       sync.Mutex
	lastSent map[string]time.Time
}

func newDiagLogLimiter() *diagLogLimiter {
	return &diagLogLimiter{
		lastSent: make(map[string]time.Time),
	}
}

func (l *diagLogLimiter) Allow(key string, interval time.Duration) bool {
	if l == nil {
		return true
	}
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.lastSent == nil {
		l.lastSent = make(map[string]time.Time)
	}
	if prev, ok := l.lastSent[key]; ok && now.Sub(prev) < interval {
		return false
	}
	l.lastSent[key] = now
	return true
}

type AgentState struct {
	mu                sync.RWMutex
	processedDiskMu   sync.Mutex
	startTime         time.Time
	fingerprint       string
	activePairCode    string
	pairExpiresAt     time.Time
	authorizedTokens  map[string]bool
	processedJobs     map[string]time.Time
	inFlightJobs      map[string]bool
	managedPrinters   []ManagedPrinter
	recentJobs        []RecentJobEntry
	spoolDir          string
	configPath        string
	processedJobsPath string
	pendingAcksPath   string
	deviceToken       string
	cloudAPIURL       string
	agentScope        string
	agentID           string
	allowedOrigins    []string
	cloudConnected    bool
	pollerRunning     bool
	pollerKey         string
	pollerCancel      context.CancelFunc
	pollerWg          sync.WaitGroup
	wakeCh            chan struct{}
	acks              *ackQueue
	workerPool        *printerWorkerPool
	diagLog           *diagLogLimiter
	paused            atomic.Bool
	jobsPrinted       atomic.Int64
	jobsFailed        atomic.Int64
	lastPollAt        atomic.Int64
}

var state *AgentState

func init() {
	state = newAgentState()
}

func resolveConfigPath(spoolDir string) string {
	if custom := strings.TrimSpace(os.Getenv("SELFX_CONFIG_PATH")); custom != "" {
		return custom
	}
	if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
		return filepath.Join(home, ".selfx-print-agent", "config.json")
	}
	return filepath.Join(spoolDir, "config.json")
}

func atomicWriteJSON(path string, v interface{}) error {
	if strings.TrimSpace(path) == "" {
		return errors.New("empty file path")
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create directory %s: %w", dir, err)
	}
	encoded, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal JSON: %w", err)
	}
	encoded = append(encoded, '\n')

	tmpPath := fmt.Sprintf("%s.tmp.%d.%d", path, os.Getpid(), time.Now().UnixNano())
	if err := os.WriteFile(tmpPath, encoded, 0o600); err != nil {
		return fmt.Errorf("write temp file %s: %w", tmpPath, err)
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("commit file %s: %w", path, err)
	}
	return nil
}

func loadConfigFromDisk(path string) AgentConfig {
	var cfg AgentConfig
	data, err := os.ReadFile(path)
	if err != nil {
		return cfg
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		log.Printf("[PrintAgent] Warning: failed to parse config %s: %v", path, err)
		return AgentConfig{}
	}
	cfg.DeviceToken = strings.TrimSpace(cfg.DeviceToken)
	cfg.CloudAPIURL = strings.TrimRight(strings.TrimSpace(cfg.CloudAPIURL), "/")
	cfg.AgentScope = strings.TrimSpace(cfg.AgentScope)
	cfg.AgentID = strings.TrimSpace(cfg.AgentID)
	cfg.AllowedOrigins = parseOriginList(cfg.AllowedOrigins)
	return cfg
}

func saveConfigToDisk(path string, cfg AgentConfig) error {
	return atomicWriteJSON(path, cfg)
}

func pruneProcessedJobsLocked(jobs map[string]time.Time, now time.Time) int {
	pruned := 0
	for id, ts := range jobs {
		if now.Sub(ts) > processedJobsTTL {
			delete(jobs, id)
			pruned++
		}
	}
	return pruned
}

func loadProcessedJobsFromDisk(path string) map[string]time.Time {
	jobs := make(map[string]time.Time)
	data, err := os.ReadFile(path)
	if err != nil {
		return jobs
	}
	if err := json.Unmarshal(data, &jobs); err != nil {
		log.Printf("[PrintAgent] Warning: failed to parse processed jobs %s: %v", path, err)
		return make(map[string]time.Time)
	}
	if jobs == nil {
		jobs = make(map[string]time.Time)
	}
	if pruned := pruneProcessedJobsLocked(jobs, time.Now().UTC()); pruned > 0 {
		_ = atomicWriteJSON(path, jobs)
	}
	return jobs
}

func newAgentState() *AgentState {
	hostname, _ := os.Hostname()
	if hostname == "" {
		hostname = "cashier-station"
	}

	spool := strings.TrimSpace(os.Getenv("SELFX_SPOOL"))
	if spool == "" {
		spool = "spool"
	}
	_ = os.MkdirAll(spool, 0o755)

	fingerprint := fmt.Sprintf("%s-%s-%s", runtime.GOOS, runtime.GOARCH, hostname)
	cfgPath := resolveConfigPath(spool)
	cfgDir := filepath.Dir(cfgPath)
	processedPath := filepath.Join(cfgDir, "processed_jobs.json")
	pendingAcksPath := filepath.Join(cfgDir, "pending_acks.json")

	cfg := loadConfigFromDisk(cfgPath)

	// Environment variables always override persisted config values.
	if envURL := strings.TrimRight(strings.TrimSpace(os.Getenv("CLOUD_API_URL")), "/"); envURL != "" {
		cfg.CloudAPIURL = envURL
	}
	if envToken := strings.TrimSpace(os.Getenv("PRINTER_DEVICE_TOKEN")); envToken != "" {
		cfg.DeviceToken = envToken
	}
	if envScope := strings.TrimSpace(os.Getenv("AGENT_SCOPE")); envScope != "" {
		cfg.AgentScope = envScope
	}
	if envAgentID := strings.TrimSpace(os.Getenv("AGENT_ID")); envAgentID != "" {
		cfg.AgentID = envAgentID
	}
	if envOrigins := strings.TrimSpace(os.Getenv("SELFX_ALLOWED_ORIGINS")); envOrigins != "" {
		cfg.AllowedOrigins = parseOriginList(append(cfg.AllowedOrigins, strings.Split(envOrigins, ",")...))
	}

	if cfg.AgentScope == "" {
		cfg.AgentScope = "store"
	}
	if cfg.AgentID == "" {
		cfg.AgentID = fmt.Sprintf("agent-%s-%s", runtime.GOOS, fingerprint)
	}

	tokens := make(map[string]bool)
	if cfg.DeviceToken != "" {
		tokens[cfg.DeviceToken] = true
	}

	return &AgentState{
		startTime:         time.Now(),
		fingerprint:       fingerprint,
		authorizedTokens:  tokens,
		processedJobs:     loadProcessedJobsFromDisk(processedPath),
		inFlightJobs:      make(map[string]bool),
		spoolDir:          spool,
		configPath:        cfgPath,
		processedJobsPath: processedPath,
		pendingAcksPath:   pendingAcksPath,
		deviceToken:       cfg.DeviceToken,
		cloudAPIURL:       cfg.CloudAPIURL,
		agentScope:        cfg.AgentScope,
		agentID:           cfg.AgentID,
		allowedOrigins:    cfg.AllowedOrigins,
		wakeCh:            make(chan struct{}, 1),
		acks:              newAckQueue(pendingAcksPath),
		workerPool:        newPrinterWorkerPool(),
		diagLog:           newDiagLogLimiter(),
	}
}

func (s *AgentState) currentConfigLocked() AgentConfig {
	scope := strings.TrimSpace(s.agentScope)
	if scope == "" {
		scope = "store"
	}
	agentID := strings.TrimSpace(s.agentID)
	if agentID == "" {
		agentID = fmt.Sprintf("agent-%s-%s", runtime.GOOS, s.fingerprint)
	}
	return AgentConfig{
		DeviceToken:    strings.TrimSpace(s.deviceToken),
		CloudAPIURL:    strings.TrimRight(strings.TrimSpace(s.cloudAPIURL), "/"),
		AgentScope:     scope,
		AgentID:        agentID,
		AllowedOrigins: append([]string(nil), s.allowedOrigins...),
	}
}

func (s *AgentState) persistConfigLocked() error {
	return saveConfigToDisk(s.configPath, s.currentConfigLocked())
}

func (s *AgentState) isJobProcessed(jobID string) bool {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ts, exists := s.processedJobs[jobID]
	if !exists {
		return false
	}
	if time.Since(ts) > processedJobsTTL {
		delete(s.processedJobs, jobID)
		return false
	}
	return true
}

func (s *AgentState) tryStartJob(jobID string) (alreadyProcessed bool, alreadyInFlight bool) {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return false, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	if ts, exists := s.processedJobs[jobID]; exists {
		if time.Since(ts) <= processedJobsTTL {
			return true, false
		}
		delete(s.processedJobs, jobID)
	}
	if s.inFlightJobs[jobID] {
		return false, true
	}
	s.inFlightJobs[jobID] = true
	return false, false
}

func (s *AgentState) finishJob(jobID string, succeeded bool) {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return
	}
	if succeeded {
		s.markJobProcessed(jobID)
	}
	s.mu.Lock()
	delete(s.inFlightJobs, jobID)
	s.mu.Unlock()
}

func (s *AgentState) markJobProcessed(jobID string) {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return
	}

	s.processedDiskMu.Lock()
	defer s.processedDiskMu.Unlock()

	now := time.Now().UTC()
	s.mu.Lock()
	pruneProcessedJobsLocked(s.processedJobs, now)
	s.processedJobs[jobID] = now
	snapshot := make(map[string]time.Time, len(s.processedJobs))
	for k, v := range s.processedJobs {
		snapshot[k] = v
	}
	path := s.processedJobsPath
	s.mu.Unlock()

	if err := atomicWriteJSON(path, snapshot); err != nil {
		log.Printf("[PrintAgent] Warning: failed to persist %s: %v", path, err)
	}
}

func (s *AgentState) setManagedPrinters(printers []ManagedPrinter) {
	if printers == nil {
		return
	}
	copied := make([]ManagedPrinter, len(printers))
	copy(copied, printers)
	s.mu.Lock()
	s.managedPrinters = copied
	s.mu.Unlock()
}

func (s *AgentState) getManagedPrinters() []ManagedPrinter {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if len(s.managedPrinters) == 0 {
		return nil
	}
	out := make([]ManagedPrinter, len(s.managedPrinters))
	copy(out, s.managedPrinters)
	return out
}

func (s *AgentState) EnqueueAck(cloudURL, deviceToken, agentID, scope, jobID, status, errMsg string) {
	s.acks.Enqueue(PendingAck{
		JobID:        jobID,
		Status:       status,
		ErrorMessage: errMsg,
		CloudAPIURL:  cloudURL,
		DeviceToken:  deviceToken,
		AgentID:      agentID,
		Scope:        scope,
	})
}

func (s *AgentState) EnsureAckWorker() {
	if s.acks.PendingCount() > 0 {
		s.acks.Start()
	}
}

func (s *AgentState) WakePoller() {
	select {
	case s.wakeCh <- struct{}{}:
	default:
	}
}

func (s *AgentState) EnsureCloudPoller() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ensureCloudPollerLocked()
}

func (s *AgentState) ensureCloudPollerLocked() bool {
	cfg := s.currentConfigLocked()
	if cfg.CloudAPIURL == "" || cfg.DeviceToken == "" {
		return false
	}

	s.acks.Start()

	key := strings.Join([]string{cfg.CloudAPIURL, cfg.DeviceToken, cfg.AgentScope, cfg.AgentID}, "\x00")
	if s.pollerRunning && s.pollerKey == key {
		return true
	}

	if s.pollerRunning && s.pollerCancel != nil {
		s.pollerCancel()
	}

	ctx, cancel := context.WithCancel(context.Background())
	s.pollerRunning = true
	s.pollerKey = key
	s.pollerCancel = cancel
	s.pollerWg.Add(1)

	go func() {
		defer s.pollerWg.Done()
		startAutonomousCloudPoller(ctx, s, cfg.CloudAPIURL, cfg.DeviceToken, cfg.AgentID, cfg.AgentScope)
	}()
	return true
}

func (s *AgentState) StopPoller() {
	s.mu.Lock()
	cancel := s.pollerCancel
	s.pollerRunning = false
	s.pollerKey = ""
	s.pollerCancel = nil
	s.cloudConnected = false
	s.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	s.pollerWg.Wait()
	s.workerPool.Close()
	s.acks.Stop()
}

func (s *AgentState) setCloudConnected(connected bool) {
	s.mu.Lock()
	s.cloudConnected = connected
	s.mu.Unlock()
}

func (s *AgentState) getSpoolDir() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.spoolDir
}

func (s *AgentState) getCloudAPIURL() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.cloudAPIURL
}

func (s *AgentState) getAllowedOrigins() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if len(s.allowedOrigins) == 0 {
		return nil
	}
	out := make([]string, len(s.allowedOrigins))
	copy(out, s.allowedOrigins)
	return out
}

func (s *AgentState) addAllowedOrigins(entries []string) {
	parsed := parseOriginList(entries)
	if len(parsed) == 0 {
		return
	}
	s.mu.Lock()
	s.allowedOrigins = parseOriginList(append(s.allowedOrigins, parsed...))
	s.mu.Unlock()
}

func parseOriginList(entries []string) []string {
	seen := make(map[string]bool, len(entries))
	out := make([]string, 0, len(entries))
	for _, raw := range entries {
		cleaned := strings.TrimRight(strings.TrimSpace(raw), "/")
		if cleaned == "" {
			continue
		}
		key := strings.ToLower(cleaned)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, cleaned)
	}
	return out
}

func isDevTokenBypassAllowed() bool {
	v := strings.TrimSpace(os.Getenv("SELFX_ALLOW_DEV_TOKEN"))
	return v == "1" || strings.EqualFold(v, "true")
}

func normalizeOrigin(raw string) (scheme string, host string, canonical string, ok bool) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" || strings.ContainsAny(trimmed, " \t\r\n") {
		return "", "", "", false
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", "", "", false
	}
	if u.Path != "" && u.Path != "/" {
		return "", "", "", false
	}
	scheme = strings.ToLower(strings.TrimSpace(u.Scheme))
	if scheme != "http" && scheme != "https" {
		return "", "", "", false
	}
	host = strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" {
		return "", "", "", false
	}
	port := strings.TrimSpace(u.Port())
	hostPort := host
	if strings.Contains(host, ":") {
		hostPort = "[" + host + "]"
	}
	if port != "" {
		hostPort = hostPort + ":" + port
	}
	return scheme, host, scheme + "://" + hostPort, true
}

func isValidSubdomainOf(host, baseDomain string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	baseDomain = strings.ToLower(strings.TrimSpace(baseDomain))
	suffix := "." + baseDomain
	if !strings.HasSuffix(host, suffix) || len(host) <= len(suffix) {
		return false
	}
	prefix := strings.TrimSuffix(host, suffix)
	labels := strings.Split(prefix, ".")
	for _, label := range labels {
		if len(label) == 0 || len(label) > 63 {
			return false
		}
		if label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for i := 0; i < len(label); i++ {
			c := label[i]
			if !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-') {
				return false
			}
		}
	}
	return true
}

// isOriginAllowed validates an HTTP Origin or Cloud origin against the strict allowlist:
//   - https://retail.sirixo.com and https://*.retail.sirixo.com
//   - Local dev loopback origins (http(s)://localhost[:port], 127.0.0.1[:port], [::1][:port])
//   - Configured cloud_api_url origin
//   - Verified custom origins configured via --allowed-origins / SELFX_ALLOWED_ORIGINS / config.json
func isOriginAllowed(rawOrigin string, s *AgentState) bool {
	scheme, host, canonical, ok := normalizeOrigin(rawOrigin)
	if !ok {
		return false
	}

	// 1. Canonical SelfX / Sirixo Retail production origin & tenant subdomains
	if scheme == "https" && (host == "retail.sirixo.com" || isValidSubdomainOf(host, "retail.sirixo.com")) {
		return true
	}

	// 2. Local development / local dashboard origins
	if (scheme == "http" || scheme == "https") && (host == "localhost" || host == "127.0.0.1" || host == "::1") {
		return true
	}

	if s != nil {
		// 3. Configured cloud_api_url origin
		if cloudURL := s.getCloudAPIURL(); cloudURL != "" {
			if _, _, cloudCanon, cOK := normalizeOrigin(cloudURL); cOK && canonical == cloudCanon {
				return true
			}
		}

		// 4. Explicitly configured custom allowed origins (--allowed-origins / SELFX_ALLOWED_ORIGINS / config.json)
		for _, entry := range s.getAllowedOrigins() {
			lowerEntry := strings.ToLower(strings.TrimRight(strings.TrimSpace(entry), "/"))
			if strings.HasPrefix(lowerEntry, "https://*.") {
				base := strings.TrimPrefix(lowerEntry, "https://*.")
				if scheme == "https" && base != "" && (host == base || isValidSubdomainOf(host, base)) {
					return true
				}
				continue
			}
			if _, _, entryCanon, eOK := normalizeOrigin(entry); eOK && canonical == entryCanon {
				return true
			}
		}
	}

	return false
}

func isValidBridgeHostHeader(rawHost string) bool {
	h := strings.TrimSpace(rawHost)
	if h == "" {
		return true
	}
	if splitHost, _, err := net.SplitHostPort(h); err == nil {
		h = splitHost
	}
	h = strings.ToLower(strings.Trim(h, "[]"))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func applyStrictCORS(w http.ResponseWriter, r *http.Request, s *AgentState, methods, headers string, enforceLoopbackHost bool) bool {
	if enforceLoopbackHost && !isValidBridgeHostHeader(r.Host) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: invalid Host header"})
		return true
	}

	w.Header().Add("Vary", "Origin")
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin != "" {
		if !isOriginAllowed(origin, s) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: origin not allowed"})
			return true
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Allow-Methods", methods)
		w.Header().Set("Access-Control-Allow-Headers", headers)
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.Header().Set("Access-Control-Max-Age", "86400")
		if r.Header.Get("Access-Control-Request-Private-Network") != "" {
			w.Header().Add("Vary", "Access-Control-Request-Private-Network")
		}
	} else {
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		if r.Header.Get("Access-Control-Request-Private-Network") != "" {
			w.Header().Add("Vary", "Access-Control-Request-Private-Network")
		}
	}

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return true
	}
	return false
}

func corsMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if applyStrictCORS(
			w,
			r,
			state,
			"GET, POST, PUT, DELETE, OPTIONS",
			"Content-Type, Authorization, X-Device-Token, X-Agent-Token, X-Agent-Scope, X-Agent-Id, Accept",
			true,
		) {
			return
		}
		next(w, r)
	}
}

func handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	state.mu.RLock()
	uptime := int(time.Since(state.startTime).Seconds())
	fingerprint := state.fingerprint
	authorized := len(state.authorizedTokens) > 0 || state.deviceToken != ""
	cloudConnected := state.cloudConnected
	pollerRunning := state.pollerRunning
	managedCount := len(state.managedPrinters)
	scope := state.agentScope
	if scope == "" {
		scope = "store"
	}
	spoolDir := state.spoolDir
	state.mu.RUnlock()

	res := map[string]interface{}{
		"status":              "online",
		"version":             AgentVersion,
		"platform":            runtime.GOOS,
		"arch":                runtime.GOARCH,
		"uptime_seconds":      uptime,
		"fingerprint":         fingerprint,
		"authorized":          authorized,
		"cloud_connected":     cloudConnected,
		"poller_running":      pollerRunning,
		"paused":              state.paused.Load(),
		"jobs_printed":        state.jobsPrinted.Load(),
		"jobs_failed":         state.jobsFailed.Load(),
		"scope":               scope,
		"spool_dir":           spoolDir,
		"pending_acks":        state.acks.PendingCount(),
		"managed_printers":    managedCount,
		"cloud_api_url":       state.getCloudAPIURL(),
	}

	writeJSON(w, http.StatusOK, res)
}

func handleWake(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	state.WakePoller()

	state.mu.RLock()
	pollerRunning := state.pollerRunning
	cloudConnected := state.cloudConnected
	state.mu.RUnlock()

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":          "woken",
		"poller_running":  pollerRunning,
		"cloud_connected": cloudConnected,
		"timestamp":       time.Now().UTC().Format(time.RFC3339Nano),
	})
}

func handlePair(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}
	if !isLoopbackRemoteAddr(r.RemoteAddr) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: localhost access required"})
		return
	}

	var req struct {
		DeviceToken string `json:"device_token"`
		CloudAPIURL string `json:"cloud_api_url"`
		AgentScope  string `json:"agent_scope"`
		Scope       string `json:"scope"`
		AgentID     string `json:"agent_id"`
	}
	if r.Body != nil {
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err == nil && len(bytes.TrimSpace(body)) > 0 {
			if err := json.Unmarshal(body, &req); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON format"})
				return
			}
		}
	}

	var validatedCloudURL string
	if rawCloud := strings.TrimSpace(req.CloudAPIURL); rawCloud != "" {
		validURL, err := validateHandoffCloudURLForState(rawCloud, state)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		validatedCloudURL = validURL
	}

	state.mu.Lock()
	defer state.mu.Unlock()

	code := generatePairingCode()
	state.activePairCode = code
	state.pairExpiresAt = time.Now().Add(5 * time.Minute)

	if token := strings.TrimSpace(req.DeviceToken); token != "" {
		state.deviceToken = token
		state.authorizedTokens[token] = true
	}
	if validatedCloudURL != "" {
		state.cloudAPIURL = validatedCloudURL
	}
	if scope := firstNonEmpty(req.AgentScope, req.Scope); scope != "" {
		state.agentScope = scope
	}
	if agentID := strings.TrimSpace(req.AgentID); agentID != "" {
		state.agentID = agentID
	}

	if err := state.persistConfigLocked(); err != nil {
		log.Printf("[PrintAgent] Failed to persist config on /pair: %v", err)
	}
	pollerStarted := state.ensureCloudPollerLocked()

	res := map[string]interface{}{
		"code":               code,
		"expires_in_seconds": 300,
		"agent_fingerprint":  state.fingerprint,
		"scope":              state.agentScope,
		"poller_started":     pollerStarted,
	}

	log.Printf("[PrintAgent] Pairing code generated: %s (expires in 5m)", code)
	writeJSON(w, http.StatusOK, res)
}

func generatePairingCode() string {
	n, _ := rand.Int(rand.Reader, big.NewInt(10000))
	return fmt.Sprintf("%04d", n.Int64())
}

func handleDiscover(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	start := time.Now()
	printers := discoverPlatformPrinters()

	// Fallback virtual spool printer is exposed ONLY when SELFX_DRY_RUN=true.
	if len(printers) == 0 && isDryRunEnabled() {
		printers = append(printers, DiscoveredPrinter{
			Name:      "Standard ESC/POS 80mm (Dry-Run Spooler)",
			Transport: "os_spooler",
			ConnectionParams: map[string]interface{}{
				"spool_dir": state.getSpoolDir(),
				"raw":       true,
				"dry_run":   true,
			},
			Status: "online",
		})
	}

	duration := int(time.Since(start).Milliseconds())
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"printers":    printers,
		"duration_ms": duration,
	})
}

func handlePrint(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	start := time.Now()

	// 1. Token validation (constant-time match; selfx_dev_ bypass disabled by default unless SELFX_ALLOW_DEV_TOKEN=1)
	token := strings.TrimSpace(r.Header.Get("X-Device-Token"))
	if token == "" {
		auth := r.Header.Get("Authorization")
		if strings.HasPrefix(auth, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
		}
	}

	isAuthed := state.constantTimeTokenMatch(token) ||
		(isDevTokenBypassAllowed() && token != "" && strings.HasPrefix(token, "selfx_dev_"))
	spoolDir := state.getSpoolDir()

	if !isAuthed {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized: invalid or missing device token"})
		return
	}

	body, err := io.ReadAll(io.LimitReader(r.Body, 10<<20)) // 10MB limit
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read body"})
		return
	}

	var req PrintRequest
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid JSON format"})
		return
	}

	// 2. Persistent idempotence verification (only previously SUCCEEDED jobs are skipped)
	if req.JobID != "" {
		alreadyProcessed, alreadyInFlight := state.tryStartJob(req.JobID)
		if alreadyProcessed || alreadyInFlight {
			log.Printf("[PrintAgent] Job %s already processed (idempotent skip)", req.JobID)
			writeJSON(w, http.StatusOK, map[string]interface{}{
				"job_id":      req.JobID,
				"status":      "printed",
				"duplicate":   true,
				"duration_ms": int(time.Since(start).Milliseconds()),
			})
			return
		}
	}

	jobFinalized := false
	defer func() {
		if req.JobID != "" && !jobFinalized {
			state.finishJob(req.JobID, false)
		}
	}()

	// 3. Extract payload bytes & format (Web Console command_plan + Flutter raw_base64 + legacy text)
	var meta map[string]interface{}
	if req.CommandPlan != nil {
		meta = req.CommandPlan.Metadata
	}
	cut := firstNonEmpty(req.Cut, metaString(meta, "cut"))
	drawer := req.Drawer || metaBool(meta, "drawer")

	var rawBytes []byte
	var format string
	switch {
	case req.CommandPlan != nil && strings.TrimSpace(req.CommandPlan.Data) != "":
		decoded, decErr := base64.StdEncoding.DecodeString(strings.TrimSpace(req.CommandPlan.Data))
		if decErr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid base64 payload in command_plan.data"})
			return
		}
		rawBytes = decoded
		format = firstNonEmpty(req.CommandPlan.Format, req.Format)
	case strings.TrimSpace(req.RawBase64) != "":
		decoded, decErr := base64.StdEncoding.DecodeString(strings.TrimSpace(req.RawBase64))
		if decErr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid base64 payload in raw_base64"})
			return
		}
		rawBytes = decoded
		format = firstNonEmpty(req.Format, "raw")
	case req.Text != "":
		rawBytes = []byte(req.Text)
		format = firstNonEmpty(req.Format, "raw")
	case drawer:
		rawBytes = []byte{}
		if req.CommandPlan != nil {
			format = firstNonEmpty(req.CommandPlan.Format, req.Format, "escpos")
		} else {
			format = firstNonEmpty(req.Format, "escpos")
		}
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No printable data provided"})
		return
	}

	// 4. Finalize ESC/POS cut & cash drawer commands (guarding against double cuts & double kicks)
	finalBytes := finalizeEscPosPayload(rawBytes, format, cut, drawer)

	// 5. Resolve hardware destination & dispatch via per-printer serialized worker
	target := PrintTarget{
		PrinterIP:   firstNonEmpty(metaString(meta, "printer_ip", "ip"), req.PrinterIP, req.IP),
		PrinterPort: firstNonEmpty(metaPort(meta, "printer_port", "port"), anyToPort(req.PrinterPort), anyToPort(req.Port)),
		DevicePath:  firstNonEmpty(metaString(meta, "device_path"), req.DevicePath),
		SpoolerName: firstNonEmpty(metaString(meta, "spooler_name", "printer_name"), req.SpoolerName, req.PrinterName, req.Printer),
		Transport:   firstNonEmpty(metaString(meta, "printer_transport", "transport"), req.Transport),
		JobID:       req.JobID,
		SpoolDir:    spoolDir,
		DryRun:      isDryRunEnabled(),
	}

	targetKey := targetWorkerKey(target)
	var usedTransport string
	var dispatchErr error
	state.workerPool.SubmitAndWait(targetKey, func() {
		usedTransport, dispatchErr = dispatchPayload(finalBytes, target)
	})
	if dispatchErr != nil {
		duration := int(time.Since(start).Milliseconds())
		state.recordPrintOutcome("bridge", req.JobID, targetKey, "", false, len(finalBytes), duration, dispatchErr.Error())
		log.Printf("[PrintAgent] Print dispatch failed (job=%s): %v", req.JobID, dispatchErr)
		res := map[string]interface{}{
			"status": "failed",
			"error":  dispatchErr.Error(),
		}
		if req.JobID != "" {
			res["job_id"] = req.JobID
		}
		statusCode := http.StatusBadGateway
		if errors.Is(dispatchErr, errBlockedTarget) {
			statusCode = http.StatusForbidden
		}
		writeJSON(w, statusCode, res)
		return
	}

	if req.JobID != "" {
		state.finishJob(req.JobID, true)
		jobFinalized = true

		// Also enqueue durable cloud ACK directly from the agent when paired to cloud,
		// so if the POS browser aborts/closes before acknowledging, no other agent or
		// lease-expiry retry can ever double-print this job.
		state.mu.RLock()
		cloudURL := state.cloudAPIURL
		deviceToken := state.deviceToken
		agentID := state.agentID
		scope := state.agentScope
		state.mu.RUnlock()
		if cloudURL != "" && deviceToken != "" {
			if scope == "" {
				scope = "store"
			}
			state.EnqueueAck(cloudURL, deviceToken, agentID, scope, req.JobID, "printed", "")
		}
	}
	duration := int(time.Since(start).Milliseconds())
	state.recordPrintOutcome("bridge", req.JobID, targetKey, usedTransport, true, len(finalBytes), duration, "")
	log.Printf("[PrintAgent] Printed job %s via %s (%d bytes, %dms)", req.JobID, usedTransport, len(finalBytes), duration)

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"job_id":      req.JobID,
		"status":      "printed",
		"transport":   usedTransport,
		"bytes":       len(finalBytes),
		"duration_ms": duration,
	})
}

func handleHeartbeat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":    "online",
		"version":   AgentVersion,
		"timestamp": time.Now().Format(time.RFC3339),
	})
}

func handleAuthorize(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}
	if !isLoopbackRemoteAddr(r.RemoteAddr) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: localhost access required"})
		return
	}

	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if !strings.Contains(ct, "application/json") {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": "Content-Type must be application/json"})
		return
	}

	var req struct {
		Code        string `json:"code"`
		Nonce       string `json:"nonce"`
		State       string `json:"state"`
		DeviceToken string `json:"device_token"`
		CloudAPIURL string `json:"cloud_api_url"`
		AgentScope  string `json:"agent_scope"`
		Scope       string `json:"scope"`
		AgentID     string `json:"agent_id"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request body"})
		return
	}

	token := strings.TrimSpace(req.DeviceToken)
	if token == "" || (len(token) < 12 && !isDevTokenBypassAllowed()) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Missing or invalid device_token"})
		return
	}

	var validatedCloudURL string
	if rawCloud := strings.TrimSpace(req.CloudAPIURL); rawCloud != "" {
		validURL, err := validateHandoffCloudURLForState(rawCloud, state)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		validatedCloudURL = validURL
	}

	// CSRF / pairing protection: require either a trusted browser Origin (already validated by corsMiddleware)
	// OR a non-empty cryptographic nonce/state/code OR a direct local CLI call carrying a valid cloud_api_url.
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	nonce := firstNonEmpty(req.Nonce, req.State, req.Code)
	if origin == "" && nonce == "" && validatedCloudURL == "" {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Forbidden: trusted origin, pairing nonce/state, or cloud_api_url required"})
		return
	}

	state.mu.Lock()
	defer state.mu.Unlock()

	if reqCode := strings.TrimSpace(req.Code); reqCode != "" && state.activePairCode != "" {
		if time.Now().After(state.pairExpiresAt) || reqCode != state.activePairCode {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Invalid or expired pairing code"})
			return
		}
		state.activePairCode = ""
	}

	state.authorizedTokens[token] = true
	state.deviceToken = token

	if validatedCloudURL != "" {
		state.cloudAPIURL = validatedCloudURL
	}
	if scope := firstNonEmpty(req.AgentScope, req.Scope); scope != "" {
		state.agentScope = scope
	}
	if agentID := strings.TrimSpace(req.AgentID); agentID != "" {
		state.agentID = agentID
	}

	if err := state.persistConfigLocked(); err != nil {
		log.Printf("[PrintAgent] Failed to persist config on /authorize: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{
			"error": fmt.Sprintf("Failed to persist config: %v", err),
		})
		return
	}

	pollerStarted := state.ensureCloudPollerLocked()
	cfg := state.currentConfigLocked()
	log.Printf("[PrintAgent] Authorized via /authorize -> cloud=%s scope=%s poller_started=%v", cfg.CloudAPIURL, cfg.AgentScope, pollerStarted)

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":         "authorized",
		"device_token":   cfg.DeviceToken,
		"cloud_api_url":  cfg.CloudAPIURL,
		"agent_scope":    cfg.AgentScope,
		"agent_id":       cfg.AgentID,
		"poller_started": pollerStarted,
	})
}

func newRouter() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("/status", corsMiddleware(handleStatus))
	mux.HandleFunc("/health", corsMiddleware(handleStatus))
	mux.HandleFunc("/wake", corsMiddleware(handleWake))
	mux.HandleFunc("/pair", corsMiddleware(handlePair))
	mux.HandleFunc("/authorize", corsMiddleware(handleAuthorize))
	mux.HandleFunc("/handoff", corsMiddleware(func(w http.ResponseWriter, r *http.Request) {
		handleHandoff(w, r, state)
	}))
	mux.HandleFunc("/discover", corsMiddleware(handleDiscover))
	mux.HandleFunc("/print", corsMiddleware(handlePrint))
	mux.HandleFunc("/heartbeat", corsMiddleware(handleHeartbeat))
	return mux
}

func writeJSON(w http.ResponseWriter, status int, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func resolveListenPort() string {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "27182"
	}
	return port
}

func isDaemonInvocation(args []string) ([]string, bool) {
	if len(args) == 0 {
		return nil, true
	}
	first := strings.ToLower(strings.TrimSpace(args[0]))
	if first == "serve" {
		return args[1:], true
	}
	if strings.HasPrefix(first, "-") {
		switch first {
		case "-h", "--help", "-v", "--version":
			return nil, false
		default:
			return args, true
		}
	}
	return nil, false
}

func runDaemon(ctx context.Context, port string, relayAddr string) error {
	addr := fmt.Sprintf("127.0.0.1:%s", port)
	mux := newRouter()

	primaryLn, err := net.Listen("tcp4", addr)
	if err != nil {
		return fmt.Errorf("print agent listener failed: %w", err)
	}
	actualPort := port
	if _, p, splitErr := net.SplitHostPort(primaryLn.Addr().String()); splitErr == nil && p != "" {
		actualPort = p
	}

	ipv6Addr := net.JoinHostPort("::1", actualPort)
	var srv6 *http.Server
	var ln6 net.Listener
	if l6, err6 := net.Listen("tcp6", ipv6Addr); err6 != nil {
		log.Printf("[PrintAgent] Info: IPv6 loopback listener %s unavailable (%v); continuing on IPv4 %s", ipv6Addr, err6, addr)
	} else {
		ln6 = l6
		srv6 = &http.Server{
			Addr:    ipv6Addr,
			Handler: mux,
		}
	}

	var relaySrv *http.Server
	var relayLn net.Listener
	var relaySrv6 *http.Server
	var relayLn6 net.Listener
	if !isRelayDisabled(relayAddr) {
		relayHandler := newLanRelayHandler(state)
		if l, errR := net.Listen("tcp", relayAddr); errR != nil {
			log.Printf("[LANRelay] Warning: listener on %s failed: %v", relayAddr, errR)
		} else {
			relayLn = l
			relaySrv = &http.Server{
				Addr:    relayAddr,
				Handler: relayHandler,
			}
			if host, rPort, splitErr := net.SplitHostPort(strings.TrimSpace(relayAddr)); splitErr == nil && host == "127.0.0.1" {
				actualRelayPort := rPort
				if _, boundPort, bErr := net.SplitHostPort(relayLn.Addr().String()); bErr == nil && boundPort != "" {
					actualRelayPort = boundPort
				}
				if actualRelayPort != "" {
					relayIPv6Addr := net.JoinHostPort("::1", actualRelayPort)
					if l6, errR6 := net.Listen("tcp6", relayIPv6Addr); errR6 != nil {
						log.Printf("[LANRelay] Info: IPv6 loopback listener %s unavailable (%v); continuing on %s", relayIPv6Addr, errR6, relayAddr)
					} else {
						relayLn6 = l6
						relaySrv6 = &http.Server{
							Addr:    relayIPv6Addr,
							Handler: relayHandler,
						}
					}
				}
			}
		}
	}

	log.Printf("==================================================")
	if srv6 != nil {
		log.Printf(" SelfX Retail Print Agent v%s running on %s and %s", AgentVersion, primaryLn.Addr().String(), ln6.Addr().String())
	} else {
		log.Printf(" SelfX Retail Print Agent v%s running on %s", AgentVersion, primaryLn.Addr().String())
	}
	log.Printf(" Modes: Local Bridge + Store/Warehouse Hub Long-Poller (scope=%s)", state.agentScope)
	if isRelayDisabled(relayAddr) {
		log.Printf(" LAN Relay & Control UI: disabled")
	} else if relaySrv6 != nil {
		log.Printf(" LAN Relay & Control UI: http://%s and http://%s (GET /, /status, /handoff, POST /connect-local, /pause, /resume, /print)", relayLn.Addr().String(), relayLn6.Addr().String())
	} else {
		log.Printf(" LAN Relay & Control UI: http://%s (GET /, /status, /handoff, POST /connect-local, /pause, /resume, /print)", relayAddr)
	}
	log.Printf(" Config: %s | DryRun=%v", state.configPath, isDryRunEnabled())
	log.Printf("==================================================")

	// Flush any pending ACKs left over from a prior offline session.
	state.EnsureAckWorker()

	// Start autonomous cloud long-polling immediately if cloud_api_url + device_token were loaded
	// from persisted config (~/.selfx-print-agent/config.json) or environment variables.
	if state.EnsureCloudPoller() {
		log.Printf("[CLOUD] Autonomous long-poller started at boot (scope=%s)", state.agentScope)
	}

	srv := &http.Server{
		Addr:    primaryLn.Addr().String(),
		Handler: mux,
	}

	var srvWg sync.WaitGroup
	if srv6 != nil && ln6 != nil {
		srvWg.Add(1)
		go func() {
			defer srvWg.Done()
			if err := srv6.Serve(ln6); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("[PrintAgent] Info: IPv6 listener %s stopped: %v", srv6.Addr, err)
			}
		}()
	}

	if relaySrv != nil && relayLn != nil {
		srvWg.Add(1)
		go func() {
			defer srvWg.Done()
			if err := relaySrv.Serve(relayLn); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("[LANRelay] Warning: listener on %s failed: %v", relaySrv.Addr, err)
			}
		}()
	}

	if relaySrv6 != nil && relayLn6 != nil {
		srvWg.Add(1)
		go func() {
			defer srvWg.Done()
			if err := relaySrv6.Serve(relayLn6); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("[LANRelay] Info: IPv6 listener %s stopped: %v", relaySrv6.Addr, err)
			}
		}()
	}

	errCh := make(chan error, 1)
	srvWg.Add(1)
	go func() {
		defer srvWg.Done()
		if err := srv.Serve(primaryLn); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
			return
		}
		errCh <- nil
	}()

	var runErr error
	select {
	case <-ctx.Done():
		log.Printf("[PrintAgent] Shutdown signal received; draining active jobs...")
	case err := <-errCh:
		if err != nil {
			runErr = fmt.Errorf("print agent listener failed: %w", err)
		}
	}

	shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutCtx)
	if srv6 != nil {
		_ = srv6.Shutdown(shutCtx)
	}
	if relaySrv != nil {
		_ = relaySrv.Shutdown(shutCtx)
	}
	if relaySrv6 != nil {
		_ = relaySrv6.Shutdown(shutCtx)
	}
	srvWg.Wait()
	state.StopPoller()
	return runErr
}

func main() {
	daemonArgs, isDaemon := isDaemonInvocation(os.Args[1:])
	if !isDaemon {
		if err := runCLI(os.Args[1:], os.Stdout, os.Stderr); err != nil {
			fmt.Fprintf(os.Stderr, "Error: %v\n", err)
			os.Exit(1)
		}
		return
	}

	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	var serviceMode bool
	var serviceName string
	var relayAddr string
	var port string
	var configPath string
	var allowedOriginsFlag string
	fs.BoolVar(&serviceMode, "service", false, "Run as a native Windows Service under SCM")
	fs.StringVar(&serviceName, "service-name", "SelfXPrintAgent", "Windows SCM service name")
	fs.StringVar(&relayAddr, "relay-addr", resolveDefaultRelayAddr(), `Local LAN Relay & status dashboard address (e.g. "127.0.0.1:19100", "0.0.0.0:19100", or "off")`)
	fs.StringVar(&port, "port", resolveListenPort(), "Local bridge listen port (default 27182)")
	fs.StringVar(&configPath, "config", "", "Explicit path to config.json (overrides SELFX_CONFIG_PATH)")
	fs.StringVar(&allowedOriginsFlag, "allowed-origins", "", "Comma-separated extra allowed browser/cloud origins (e.g. https://pos.mybrand.com)")
	if err := fs.Parse(daemonArgs); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			printCLIUsage(os.Stdout)
			return
		}
		os.Exit(2)
	}

	if strings.TrimSpace(configPath) != "" {
		_ = os.Setenv("SELFX_CONFIG_PATH", strings.TrimSpace(configPath))
		state = newAgentState()
	}
	if strings.TrimSpace(allowedOriginsFlag) != "" {
		state.addAllowedOrigins(strings.Split(allowedOriginsFlag, ","))
	}

	handled, svcErr := runAsWindowsService(serviceName, serviceMode, func(ctx context.Context) error {
		return runDaemon(ctx, port, relayAddr)
	})
	if handled {
		if svcErr != nil {
			log.Fatalf("[WinService] %v", svcErr)
		}
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := runDaemon(ctx, port, relayAddr); err != nil {
		log.Fatalf("%v", err)
	}
}

// --- Zero-Browser CLI Subcommands (`configure`, `pair`, `status`) ---

func runCLI(args []string, stdout, stderr io.Writer) error {
	if len(args) == 0 {
		printCLIUsage(stdout)
		return nil
	}
	sub := strings.ToLower(strings.TrimSpace(args[0]))
	rest := args[1:]

	switch sub {
	case "configure":
		return runConfigureCLI(rest, stdout, stderr)
	case "pair":
		return runPairCLI(rest, stdout, stderr)
	case "status":
		return runStatusCLI(rest, stdout, stderr)
	case "version", "--version", "-v":
		fmt.Fprintf(stdout, "selfx-print-agent v%s (%s/%s)\n", AgentVersion, runtime.GOOS, runtime.GOARCH)
		return nil
	case "help", "--help", "-h":
		printCLIUsage(stdout)
		return nil
	default:
		printCLIUsage(stderr)
		return fmt.Errorf("unknown subcommand %q", args[0])
	}
}

func printCLIUsage(w io.Writer) {
	fmt.Fprintf(w, `SelfX Retail Print Agent v%s

Usage:
  selfx-print-agent [daemon opts]                                  Run local bridge + autonomous cloud poller + LAN relay daemon
  selfx-print-agent configure --cloud <url> --token <token> [opts] Save cloud config & verify connectivity (zero-browser)
  selfx-print-agent pair --cloud <url> [--code <code>] [opts]      Pair with cloud via 4-digit code or token
  selfx-print-agent status                                         Show persisted config, local daemon & cloud status
  selfx-print-agent version                                        Print version

Daemon Options:
  --service                 Run as a native Windows Service under SCM (starts before user login)
  --relay-addr <host:port>  Local LAN Relay & status UI address (default "127.0.0.1:19100"; "0.0.0.0:19100" for LAN; "off" to disable)
  --port <port>             Local bridge listen port (default "27182")
  --config <path>           Explicit path to config.json (overrides SELFX_CONFIG_PATH)

Options (configure / pair):
  --cloud <url>      Cloud API base URL (e.g. https://retail.sirixo.com)
  --token <token>    Printer device token (from Console /printers)
  --code <4-digit>   4-digit pairing code (for pair subcommand)
  --scope <scope>    Agent scope: "store" (default, Warehouse Hub) or "printer"
  --agent-id <id>    Optional custom agent ID
  --no-verify        Save config without calling cloud heartbeat check (configure only)
`, AgentVersion)
}

func runConfigureCLI(args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("configure", flag.ContinueOnError)
	fs.SetOutput(stderr)

	var cloudURL, token, scope, agentID string
	var noVerify bool
	fs.StringVar(&cloudURL, "cloud", "", "Cloud API URL (e.g. https://retail.sirixo.com)")
	fs.StringVar(&token, "token", "", "Printer device token")
	fs.StringVar(&scope, "scope", "store", "Agent scope (store or printer)")
	fs.StringVar(&agentID, "agent-id", "", "Optional custom agent ID")
	fs.BoolVar(&noVerify, "no-verify", false, "Skip live heartbeat verification")

	if err := fs.Parse(args); err != nil {
		return err
	}

	return applyAndVerifyConfig(cloudURL, token, scope, agentID, !noVerify, stdout)
}

func runPairCLI(args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("pair", flag.ContinueOnError)
	fs.SetOutput(stderr)

	var cloudURL, code, token, scope, storeID, agentID string
	fs.StringVar(&cloudURL, "cloud", "", "Cloud API URL (e.g. https://retail.sirixo.com)")
	fs.StringVar(&code, "code", "", "4-digit pairing code")
	fs.StringVar(&token, "token", "", "Printer device token (direct zero-browser pairing)")
	fs.StringVar(&scope, "scope", "store", "Agent scope (store or printer)")
	fs.StringVar(&storeID, "store-id", "", "Optional store ID for pairing")
	fs.StringVar(&agentID, "agent-id", "", "Optional custom agent ID")

	if err := fs.Parse(args); err != nil {
		return err
	}

	cloudURL = strings.TrimRight(strings.TrimSpace(cloudURL), "/")
	token = strings.TrimSpace(token)
	code = strings.TrimSpace(code)
	scope = firstNonEmpty(scope, "store")

	// Direct zero-browser token path: `pair --cloud <url> --token <token>`
	if token != "" {
		return applyAndVerifyConfig(cloudURL, token, scope, agentID, true, stdout)
	}

	localState := newAgentState()
	resolvedAgentID := firstNonEmpty(agentID, localState.agentID)

	// Code exchange path: `pair --cloud <url> --code 4829`
	if code != "" {
		if cloudURL == "" {
			return errors.New("--cloud is required when using --code")
		}
		if !isValidHTTPURL(cloudURL) {
			return fmt.Errorf("invalid --cloud URL %q (must start with http:// or https://)", cloudURL)
		}

		payload := map[string]string{
			"code":              code,
			"agent_fingerprint": localState.fingerprint,
			"agent_id":          resolvedAgentID,
			"scope":             scope,
		}
		if strings.TrimSpace(storeID) != "" {
			payload["store_id"] = strings.TrimSpace(storeID)
		}
		bodyBytes, _ := json.Marshal(payload)

		client := &http.Client{Timeout: 10 * time.Second}
		req, err := http.NewRequest(http.MethodPost, cloudURL+"/api/v1/agent/pair/complete", bytes.NewReader(bodyBytes))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json")

		resp, err := client.Do(req)
		if err != nil {
			return fmt.Errorf("pairing request to %s failed: %w", cloudURL, err)
		}
		rawResp, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()

		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return fmt.Errorf(
				"cloud pairing failed (HTTP %d): %s\nTip: copy the device token from Console /printers and run:\n  selfx-print-agent configure --cloud %s --token <device_token> --scope %s",
				resp.StatusCode, strings.TrimSpace(string(rawResp)), cloudURL, scope,
			)
		}

		pairedToken, pairedScope := extractPairTokenResponse(rawResp)
		if pairedToken == "" {
			return fmt.Errorf("cloud pairing response did not include a device_token: %s", strings.TrimSpace(string(rawResp)))
		}
		if pairedScope != "" {
			scope = pairedScope
		}
		return applyAndVerifyConfig(cloudURL, pairedToken, scope, resolvedAgentID, true, stdout)
	}

	// Start pairing flow: `pair --cloud <url>`
	if cloudURL != "" && isValidHTTPURL(cloudURL) {
		payload := map[string]string{
			"agent_fingerprint": localState.fingerprint,
			"agent_id":          resolvedAgentID,
			"scope":             scope,
		}
		if strings.TrimSpace(storeID) != "" {
			payload["store_id"] = strings.TrimSpace(storeID)
		}
		bodyBytes, _ := json.Marshal(payload)

		client := &http.Client{Timeout: 10 * time.Second}
		if req, err := http.NewRequest(http.MethodPost, cloudURL+"/api/v1/agent/pair/start", bytes.NewReader(bodyBytes)); err == nil {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Accept", "application/json")
			if resp, doErr := client.Do(req); doErr == nil && resp != nil {
				rawResp, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
				_ = resp.Body.Close()
				if resp.StatusCode >= 200 && resp.StatusCode < 300 {
					if serverCode := extractPairCodeResponse(rawResp); serverCode != "" {
						fmt.Fprintf(stdout, "Pairing Code: %s\n", serverCode)
						fmt.Fprintf(stdout, "Enter this 4-digit code in %s -> Printers -> Pair Agent.\n", cloudURL)
						fmt.Fprintf(stdout, "Or complete directly with a device token:\n  selfx-print-agent configure --cloud %s --token <device_token> --scope %s\n", cloudURL, scope)
						return nil
					}
				}
			}
		}
	}

	// Fallback: generate local 4-digit pairing code + clear instructions
	localCode := generatePairingCode()
	cfg := loadConfigFromDisk(localState.configPath)
	if cloudURL != "" {
		cfg.CloudAPIURL = cloudURL
	}
	cfg.AgentScope = scope
	cfg.AgentID = resolvedAgentID
	_ = saveConfigToDisk(localState.configPath, cfg)

	displayCloud := firstNonEmpty(cloudURL, cfg.CloudAPIURL, "https://retail.sirixo.com")
	fmt.Fprintf(stdout, "Local Pairing Code: %s (agent_id=%s, scope=%s)\n", localCode, resolvedAgentID, scope)
	fmt.Fprintf(stdout, "For zero-browser pairing (Safari, Linux headless, Windows, macOS), copy the printer device token from Console /printers and run:\n")
	fmt.Fprintf(stdout, "  selfx-print-agent configure --cloud %s --token <device_token> --scope %s\n", displayCloud, scope)
	return nil
}

func extractPairTokenResponse(raw []byte) (token string, scope string) {
	var envelope struct {
		DeviceToken string `json:"device_token"`
		AgentScope  string `json:"agent_scope"`
		Scope       string `json:"scope"`
		Data        struct {
			DeviceToken string `json:"device_token"`
			AgentScope  string `json:"agent_scope"`
			Scope       string `json:"scope"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return "", ""
	}
	token = firstNonEmpty(envelope.Data.DeviceToken, envelope.DeviceToken)
	scope = firstNonEmpty(envelope.Data.AgentScope, envelope.Data.Scope, envelope.AgentScope, envelope.Scope)
	return token, scope
}

func extractPairCodeResponse(raw []byte) string {
	var envelope struct {
		Code string `json:"code"`
		Data struct {
			Code string `json:"code"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return ""
	}
	return firstNonEmpty(envelope.Data.Code, envelope.Code)
}

func isValidHTTPURL(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.User != nil {
		return false
	}
	scheme := strings.ToLower(strings.TrimSpace(u.Scheme))
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" {
		return false
	}
	if scheme == "https" {
		return true
	}
	if scheme == "http" {
		return host == "127.0.0.1" || host == "localhost" || host == "::1"
	}
	return false
}

func applyAndVerifyConfig(cloudURL, token, scope, agentID string, verify bool, stdout io.Writer) error {
	cloudURL = strings.TrimRight(strings.TrimSpace(cloudURL), "/")
	token = strings.TrimSpace(token)
	scope = firstNonEmpty(scope, "store")

	if cloudURL == "" {
		return errors.New("--cloud is required (e.g. --cloud https://retail.sirixo.com)")
	}
	if !isValidHTTPURL(cloudURL) {
		return fmt.Errorf("invalid --cloud URL %q (must start with http:// or https://)", cloudURL)
	}
	if token == "" {
		return errors.New("--token is required")
	}

	localState := newAgentState()
	existing := loadConfigFromDisk(localState.configPath)
	resolvedAgentID := firstNonEmpty(agentID, existing.AgentID, localState.agentID)

	cfg := AgentConfig{
		DeviceToken: token,
		CloudAPIURL: cloudURL,
		AgentScope:  scope,
		AgentID:     resolvedAgentID,
	}
	if err := saveConfigToDisk(localState.configPath, cfg); err != nil {
		return fmt.Errorf("failed to save config to %s: %w", localState.configPath, err)
	}
	fmt.Fprintf(stdout, "Saved config to %s (cloud=%s, scope=%s, agent_id=%s)\n", localState.configPath, cfg.CloudAPIURL, cfg.AgentScope, cfg.AgentID)

	if verify {
		client := &http.Client{Timeout: 10 * time.Second}
		hbResp, statusCode, err := executeCloudHeartbeatRequest(context.Background(), client, cfg.CloudAPIURL, cfg.DeviceToken, cfg.AgentID, cfg.AgentScope, nil)
		if err != nil {
			return fmt.Errorf("cloud connectivity check failed: %w", err)
		}
		if statusCode < 200 || statusCode >= 300 {
			return fmt.Errorf("cloud heartbeat rejected with HTTP %d (verify --token and --cloud)", statusCode)
		}
		if hbResp != nil && hbResp.Data.PrinterID != "" {
			fmt.Fprintf(stdout, "OK: Verified cloud connection (printer_id=%s, managed_printers=%d)\n", hbResp.Data.PrinterID, len(hbResp.Data.ManagedPrinters))
		} else {
			fmt.Fprintf(stdout, "OK: Verified cloud connection (HTTP %d)\n", statusCode)
		}
	}

	// Best-effort hot-reload of an already running local daemon.
	if notifyLocalDaemonAuthorize(cfg) {
		fmt.Fprintf(stdout, "OK: Live daemon on 127.0.0.1:%s reloaded with new credentials.\n", resolveListenPort())
	} else {
		fmt.Fprintf(stdout, "Note: Start the print agent daemon (or OS service) to begin autonomous printing.\n")
	}
	return nil
}

func notifyLocalDaemonAuthorize(cfg AgentConfig) bool {
	body, _ := json.Marshal(map[string]string{
		"device_token":  cfg.DeviceToken,
		"cloud_api_url": cfg.CloudAPIURL,
		"agent_scope":   cfg.AgentScope,
		"agent_id":      cfg.AgentID,
	})
	url := fmt.Sprintf("http://127.0.0.1:%s/authorize", resolveListenPort())
	client := &http.Client{Timeout: 1500 * time.Millisecond}
	resp, err := client.Post(url, "application/json", bytes.NewReader(body))
	if err != nil || resp == nil {
		return false
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 300
}

func runStatusCLI(_ []string, stdout, _ io.Writer) error {
	localState := newAgentState()
	cfg := localState.currentConfigLocked()
	port := resolveListenPort()

	fmt.Fprintf(stdout, "SelfX Print Agent v%s (%s/%s)\n", AgentVersion, runtime.GOOS, runtime.GOARCH)
	fmt.Fprintf(stdout, "Config File:    %s\n", localState.configPath)
	fmt.Fprintf(stdout, "Cloud API URL:  %s\n", firstNonEmpty(cfg.CloudAPIURL, "(not configured)"))
	fmt.Fprintf(stdout, "Device Token:   %s\n", maskToken(cfg.DeviceToken))
	fmt.Fprintf(stdout, "Agent Scope:    %s\n", cfg.AgentScope)
	fmt.Fprintf(stdout, "Agent ID:       %s\n", cfg.AgentID)
	fmt.Fprintf(stdout, "Processed Jobs: %d (last 24h)\n", len(localState.processedJobs))
	fmt.Fprintf(stdout, "Pending ACKs:   %d\n", localState.acks.PendingCount())

	// Check local daemon status
	daemonRunning := false
	client := &http.Client{Timeout: 1500 * time.Millisecond}
	if resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%s/status", port)); err == nil && resp != nil {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			daemonRunning = true
			var ds map[string]interface{}
			if json.Unmarshal(raw, &ds) == nil {
				fmt.Fprintf(stdout, "Local Daemon:   running on 127.0.0.1:%s (v%v, cloud_connected=%v, uptime=%vs)\n",
					port, ds["version"], ds["cloud_connected"], ds["uptime_seconds"])
			} else {
				fmt.Fprintf(stdout, "Local Daemon:   running on 127.0.0.1:%s\n", port)
			}
		}
	}
	if !daemonRunning {
		fmt.Fprintf(stdout, "Local Daemon:   not running on 127.0.0.1:%s\n", port)
	}

	if cfg.CloudAPIURL != "" && cfg.DeviceToken != "" && !daemonRunning {
		checkClient := &http.Client{Timeout: 4 * time.Second}
		hbResp, statusCode, err := executeCloudHeartbeatRequest(context.Background(), checkClient, cfg.CloudAPIURL, cfg.DeviceToken, cfg.AgentID, cfg.AgentScope, nil)
		if err != nil {
			fmt.Fprintf(stdout, "Cloud Check:    unreachable (%v)\n", err)
		} else if statusCode >= 200 && statusCode < 300 {
			managedCount := 0
			if hbResp != nil {
				managedCount = len(hbResp.Data.ManagedPrinters)
			}
			fmt.Fprintf(stdout, "Cloud Check:    connected (HTTP %d, managed_printers=%d)\n", statusCode, managedCount)
		} else {
			fmt.Fprintf(stdout, "Cloud Check:    rejected (HTTP %d)\n", statusCode)
		}
	}

	return nil
}

func maskToken(tok string) string {
	tok = strings.TrimSpace(tok)
	if tok == "" {
		return "(not configured)"
	}
	if len(tok) <= 10 {
		return "****"
	}
	return tok[:6] + "..." + tok[len(tok)-4:]
}

// --- Autonomous Cloud Long-Poller, Hub Probing & Batch Heartbeat ---

type cloudHeartbeatResponse struct {
	Data struct {
		PrinterID       string           `json:"printer_id"`
		Status          string           `json:"status"`
		UpdatedPrinters int              `json:"updated_printers"`
		ManagedPrinters []ManagedPrinter `json:"managed_printers"`
	} `json:"data"`
}

type cloudPrintJob struct {
	ID          string      `json:"id"`
	Cut         string      `json:"cut"`
	Drawer      bool        `json:"drawer"`
	CommandPlan CommandPlan `json:"command_plan"`
}

type cloudPollResponse struct {
	Data struct {
		PrinterID       string           `json:"printer_id"`
		Scope           string           `json:"scope"`
		PollIntervalMs  int              `json:"poll_interval_ms"`
		ManagedPrinters []ManagedPrinter `json:"managed_printers"`
		Jobs            []cloudPrintJob  `json:"jobs"`
	} `json:"data"`
}

func startAutonomousCloudPoller(ctx context.Context, s *AgentState, cloudURL, deviceToken, agentID, scope string) {
	if scope == "" {
		scope = "store"
	}
	pollClient := &http.Client{Timeout: cloudPollClientTimeout}
	hbClient := &http.Client{Timeout: 10 * time.Second}

	log.Printf("[CLOUD] Autonomous Print Agent v%s long-polling %s/api/v1/agent/print-jobs/poll?wait=%d (agent_id=%s scope=%s)",
		AgentVersion, cloudURL, cloudPollWaitSeconds, agentID, scope)

	// Send initial heartbeat immediately and run periodic 20s hub-probed heartbeats
	// in a dedicated goroutine so 20s long-polls never delay heartbeats.
	sendCloudHeartbeat(ctx, hbClient, s, cloudURL, deviceToken, agentID, scope)

	hbInterval := cloudHeartbeatInterval
	var hbWg sync.WaitGroup
	hbWg.Add(1)
	go func() {
		defer hbWg.Done()
		hbTicker := time.NewTicker(hbInterval)
		defer hbTicker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-hbTicker.C:
				sendCloudHeartbeat(ctx, hbClient, s, cloudURL, deviceToken, agentID, scope)
			}
		}
	}()
	defer hbWg.Wait()

	backoffIdx := 0
	for {
		if ctx.Err() != nil {
			log.Printf("[CLOUD] Autonomous poller stopped (agent_id=%s)", agentID)
			return
		}

		if s.paused.Load() {
			pauseTimer := time.NewTimer(500 * time.Millisecond)
			select {
			case <-ctx.Done():
				pauseTimer.Stop()
				log.Printf("[CLOUD] Autonomous poller stopped (agent_id=%s)", agentID)
				return
			case <-s.wakeCh:
				pauseTimer.Stop()
			case <-pauseTimer.C:
			}
			continue
		}

		ok, jobCount, nextInterval := pollCloudOnce(ctx, pollClient, s, cloudURL, deviceToken, agentID, scope)
		if ctx.Err() != nil {
			log.Printf("[CLOUD] Autonomous poller stopped (agent_id=%s)", agentID)
			return
		}

		var waitDur time.Duration
		if ok {
			backoffIdx = 0
			if jobCount > 0 {
				waitDur = cloudPollSuccessInterval
			} else if nextInterval > 0 {
				waitDur = nextInterval
			} else {
				waitDur = cloudPollSuccessInterval
			}
		} else {
			if len(cloudPollErrorBackoffs) > 0 {
				waitDur = cloudPollErrorBackoffs[backoffIdx]
				if backoffIdx < len(cloudPollErrorBackoffs)-1 {
					backoffIdx++
				}
			} else {
				waitDur = time.Second
			}
		}

		timer := time.NewTimer(waitDur)
		select {
		case <-ctx.Done():
			timer.Stop()
			log.Printf("[CLOUD] Autonomous poller stopped (agent_id=%s)", agentID)
			return
		case <-s.wakeCh:
			timer.Stop()
			backoffIdx = 0
		case <-timer.C:
		}
	}
}

func executeCloudHeartbeatRequest(
	ctx context.Context,
	client *http.Client,
	cloudURL, deviceToken, agentID, scope string,
	printers []HeartbeatPrinterStatus,
	discovered ...DiscoveredPrinter,
) (*cloudHeartbeatResponse, int, error) {
	payload := map[string]interface{}{
		"status":      "online",
		"agent_id":    agentID,
		"scope":       scope,
		"version":     AgentVersion,
		"platform":    runtime.GOOS,
		"arch":        runtime.GOARCH,
		"fingerprint": state.fingerprint,
	}
	if len(printers) > 0 {
		payload["printers"] = printers
	}
	if len(discovered) > 0 {
		payload["discovered_printers"] = discovered
	}
	body, _ := json.Marshal(payload)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cloudURL+"/api/v1/agent/heartbeat", bytes.NewReader(body))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Device-Token", deviceToken)
	req.Header.Set("X-Agent-Id", agentID)
	req.Header.Set("X-Agent-Scope", scope)

	resp, err := client.Do(req)
	if err != nil || resp == nil {
		return nil, 0, err
	}
	rawBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	_ = resp.Body.Close()

	var parsed cloudHeartbeatResponse
	if resp.StatusCode >= 200 && resp.StatusCode < 300 && len(rawBody) > 0 {
		if err := json.Unmarshal(rawBody, &parsed); err == nil {
			return &parsed, resp.StatusCode, nil
		}
	}
	return nil, resp.StatusCode, nil
}

func sendCloudHeartbeat(ctx context.Context, client *http.Client, s *AgentState, cloudURL, deviceToken, agentID, scope string) {
	managed := s.getManagedPrinters()
	probed := probeManagedPrinters(managed)
	discovered := discoverPlatformPrinters()

	parsed, statusCode, err := executeCloudHeartbeatRequest(ctx, client, cloudURL, deviceToken, agentID, scope, probed, discovered...)
	if err != nil || statusCode < 200 || statusCode >= 300 {
		s.setCloudConnected(false)
		if ctx.Err() == nil && s.diagLog.Allow("heartbeat", cloudDiagLogInterval) {
			if err != nil {
				log.Printf("[CLOUD] Heartbeat failed (cloud=%s): %v", cloudURL, err)
			} else {
				log.Printf("[CLOUD] Heartbeat rejected (cloud=%s): HTTP %d", cloudURL, statusCode)
			}
		}
		return
	}
	s.setCloudConnected(true)
	if parsed != nil && parsed.Data.ManagedPrinters != nil {
		s.setManagedPrinters(parsed.Data.ManagedPrinters)
	}
}

func pollCloudOnce(ctx context.Context, client *http.Client, s *AgentState, cloudURL, deviceToken, agentID, scope string) (bool, int, time.Duration) {
	if scope == "" {
		scope = "store"
	}
	payload, _ := json.Marshal(map[string]interface{}{
		"agent_id":     agentID,
		"scope":        scope,
		"wait_seconds": cloudPollWaitSeconds,
	})
	pollURL := fmt.Sprintf("%s/api/v1/agent/print-jobs/poll?wait=%d", cloudURL, cloudPollWaitSeconds)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, pollURL, bytes.NewReader(payload))
	if err != nil {
		if ctx.Err() == nil && s.diagLog.Allow("poll", cloudDiagLogInterval) {
			log.Printf("[CLOUD] Poll request error (cloud=%s): %v", cloudURL, err)
		}
		return false, 0, 0
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Device-Token", deviceToken)
	req.Header.Set("X-Agent-Id", agentID)
	req.Header.Set("X-Agent-Scope", scope)

	resp, err := client.Do(req)
	s.lastPollAt.Store(time.Now().UTC().UnixNano())
	if err != nil || resp == nil {
		s.setCloudConnected(false)
		if ctx.Err() == nil && s.diagLog.Allow("poll", cloudDiagLogInterval) {
			log.Printf("[CLOUD] Poll failed (cloud=%s): %v", cloudURL, err)
		}
		return false, 0, 0
	}
	rawBody, _ := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	_ = resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		s.setCloudConnected(false)
		if ctx.Err() == nil && s.diagLog.Allow("poll", cloudDiagLogInterval) {
			snippet := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(string(rawBody), "\n", " "), "\r", " "))
			if len(snippet) > 160 {
				snippet = snippet[:160] + "..."
			}
			if snippet != "" {
				log.Printf("[CLOUD] Poll rejected (cloud=%s): HTTP %d (%s)", cloudURL, resp.StatusCode, snippet)
			} else {
				log.Printf("[CLOUD] Poll rejected (cloud=%s): HTTP %d", cloudURL, resp.StatusCode)
			}
		}
		return false, 0, 0
	}
	s.setCloudConnected(true)

	var parsed cloudPollResponse
	if err := json.Unmarshal(rawBody, &parsed); err != nil {
		log.Printf("[CLOUD] Failed to decode poll response: %v", err)
		return false, 0, 0
	}

	if parsed.Data.ManagedPrinters != nil {
		s.setManagedPrinters(parsed.Data.ManagedPrinters)
	}

	var nextInterval time.Duration
	if parsed.Data.PollIntervalMs > 0 {
		ms := parsed.Data.PollIntervalMs
		if ms < 150 {
			ms = 150
		} else if ms > 5000 {
			ms = 5000
		}
		nextInterval = time.Duration(ms) * time.Millisecond
	}

	spoolDir := s.getSpoolDir()
	dryRun := isDryRunEnabled()

	for _, job := range parsed.Data.Jobs {
		job := job

		// Persistent disk idempotency check BEFORE decoding or printing.
		alreadyProcessed, alreadyInFlight := s.tryStartJob(job.ID)
		if alreadyProcessed {
			log.Printf("[CLOUD] Job %s already printed locally (idempotent skip)", job.ID)
			s.EnqueueAck(cloudURL, deviceToken, agentID, scope, job.ID, "printed", "")
			continue
		}
		if alreadyInFlight {
			continue
		}

		rawBytes, decErr := base64.StdEncoding.DecodeString(strings.TrimSpace(job.CommandPlan.Data))
		if decErr != nil {
			s.finishJob(job.ID, false)
			s.EnqueueAck(cloudURL, deviceToken, agentID, scope, job.ID, "failed", "Invalid base64 print payload")
			continue
		}

		finalBytes := finalizeEscPosPayload(rawBytes, job.CommandPlan.Format, job.Cut, job.Drawer)
		meta := job.CommandPlan.Metadata
		target := PrintTarget{
			PrinterIP:   metaString(meta, "printer_ip", "ip"),
			PrinterPort: metaPort(meta, "printer_port", "port"),
			DevicePath:  metaString(meta, "device_path"),
			SpoolerName: metaString(meta, "spooler_name", "printer_name"),
			Transport:   metaString(meta, "printer_transport", "transport"),
			JobID:       job.ID,
			SpoolDir:    spoolDir,
			DryRun:      dryRun,
		}

		targetKey := targetWorkerKey(target)
		submitted := s.workerPool.Submit(targetKey, func() {
			// Guard against concurrent completion while queued in worker channel.
			if job.ID != "" && s.isJobProcessed(job.ID) {
				s.finishJob(job.ID, false)
				log.Printf("[CLOUD] Job %s already printed locally (idempotent skip)", job.ID)
				s.EnqueueAck(cloudURL, deviceToken, agentID, scope, job.ID, "printed", "")
				return
			}

			jobStart := time.Now()
			usedTransport, dispatchErr := dispatchPayload(finalBytes, target)
			durationMs := int(time.Since(jobStart).Milliseconds())
			if dispatchErr != nil {
				s.finishJob(job.ID, false)
				s.recordPrintOutcome("cloud", job.ID, targetKey, "", false, len(finalBytes), durationMs, dispatchErr.Error())
				log.Printf("[CLOUD] Job %s print failed: %v", job.ID, dispatchErr)
				s.EnqueueAck(cloudURL, deviceToken, agentID, scope, job.ID, "failed", dispatchErr.Error())
				return
			}

			s.finishJob(job.ID, true)
			s.recordPrintOutcome("cloud", job.ID, targetKey, usedTransport, true, len(finalBytes), durationMs, "")
			log.Printf("[CLOUD] Job %s printed via %s (%d bytes)", job.ID, usedTransport, len(finalBytes))
			s.EnqueueAck(cloudURL, deviceToken, agentID, scope, job.ID, "printed", "")
		})
		if !submitted {
			s.finishJob(job.ID, false)
		}
	}

	return true, len(parsed.Data.Jobs), nextInterval
}
