# SelfX Retail Print Agent v2.2 — OS Auto-Start Installers

Production background service installers for **macOS**, **Linux**, and **Windows** with zero-browser CLI pairing, Chrome/Edge Private Network Access (PNA) support, instant HTTP long-polling (`?wait=20`), persistent disk idempotency (`processed_jobs.json`), offline ACK retries (`pending_acks.json`), and Warehouse Hub printer probing.

---

## 1. Zero-Browser CLI Setup (Works on Safari, Headless Linux, macOS, Windows)

Copy the printer's **Device Token** from **SelfX Console → Printers** and run a single command:

```bash
selfx-print-agent configure \
  --cloud https://retail.sirixo.com \
  --token <device_token> \
  --scope store
```

What `configure` does:
1. Saves credentials atomically to `~/.selfx-print-agent/config.json`.
2. Verifies live cloud connectivity via `POST /api/v1/agent/heartbeat`.
3. Hot-reloads a running local daemon on `127.0.0.1:27182` automatically (if already running).

Other useful CLI subcommands:

```bash
# Check config, local daemon health, pending ACKs, and cloud reachability
selfx-print-agent status

# Pair with a 4-digit pairing code (or start pairing)
selfx-print-agent pair --cloud https://retail.sirixo.com --code 4829 --scope store
```

---

## 2. macOS (LaunchAgent)

Installs the binary to `~/.selfx-print-agent/selfx-print-agent`, registers `~/Library/LaunchAgents/com.selfx.printagent.plist` (`RunAtLoad` + `KeepAlive`), and writes logs to `~/Library/Logs/selfx-print-agent.log`.

```bash
chmod +x installers/install-macos.sh
./installers/install-macos.sh \
  --cloud https://retail.sirixo.com \
  --token <device_token> \
  --scope store
```

Useful commands:
- View logs: `tail -f ~/Library/Logs/selfx-print-agent.log`
- Restart: `launchctl kickstart -k gui/$(id -u)/com.selfx.printagent`
- Uninstall: `launchctl bootout gui/$(id -u)/com.selfx.printagent && rm ~/Library/LaunchAgents/com.selfx.printagent.plist`

---

## 3. Linux (systemd — User or System Mode)

Installs `selfx-print-agent.service` with `Restart=always` and `RestartSec=2`.

**User service (default, no sudo required):**
```bash
chmod +x installers/install-linux.sh
./installers/install-linux.sh \
  --user \
  --cloud https://retail.sirixo.com \
  --token <device_token> \
  --scope store
```

**System-wide service (headless POS server / Warehouse Hub):**
```bash
sudo ./installers/install-linux.sh \
  --system \
  --cloud https://retail.sirixo.com \
  --token <device_token> \
  --scope store
```

Useful commands:
- View logs (user): `journalctl --user -u selfx-print-agent.service -f`
- View logs (system): `journalctl -u selfx-print-agent.service -f`
- Status: `systemctl --user status selfx-print-agent.service` (or `sudo systemctl status selfx-print-agent.service`)

---

## 4. Windows (Background Scheduled Task)

Run PowerShell (Administrator recommended for `AtStartup` background execution; falls back cleanly to `AtLogOn` for standard user sessions):

```powershell
powershell -ExecutionPolicy Bypass -File .\installers\install-windows.ps1 `
  -Cloud https://retail.sirixo.com `
  -Token <device_token> `
  -Scope store
```

What it creates:
- Directory & binary: `%USERPROFILE%\.selfx-print-agent\selfx-print-agent.exe`
- Config & state files: `%USERPROFILE%\.selfx-print-agent\{config.json, processed_jobs.json, pending_acks.json}`
- Scheduled Task: `SelfXPrintAgent` (auto-starts on boot, restarts automatically on crash, runs in background)

Useful commands:
- Check status: `Get-ScheduledTask -TaskName SelfXPrintAgent`
- Restart: `Stop-ScheduledTask -TaskName SelfXPrintAgent; Start-ScheduledTask -TaskName SelfXPrintAgent`
- Remove: `Unregister-ScheduledTask -TaskName SelfXPrintAgent -Confirm:$false`

---

## 5. Building Cross-Platform Binaries

The Print Agent has **zero external Go dependencies** (standard library only):

```bash
cd print-agent
# macOS (Apple Silicon)
GOOS=darwin GOARCH=arm64 go build -o selfx-print-agent-darwin-arm64 .
# Linux (x86_64)
GOOS=linux GOARCH=amd64 go build -o selfx-print-agent-linux-amd64 .
# Windows (x86_64)
GOOS=windows GOARCH=amd64 go build -o selfx-print-agent-windows-amd64.exe .
```
