#!/usr/bin/env bash
set -euo pipefail

# SelfX Retail Print Agent v2.3 — macOS LaunchAgent Installer
# Usage:
#   ./install-macos.sh [--binary /path/to/selfx-print-agent] [--cloud https://retail.sirixo.com --token <token> --scope store]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT_DIR="$HOME/.selfx-print-agent"
INSTALL_BIN="$AGENT_DIR/selfx-print-agent"
PLIST_TEMPLATE="$SCRIPT_DIR/com.selfx.printagent.plist"
PLIST_DEST="$HOME/Library/LaunchAgents/com.selfx.printagent.plist"
LOG_FILE="$HOME/Library/Logs/selfx-print-agent.log"
LABEL="com.selfx.printagent"

BINARY_PATH=""
CLOUD_URL=""
DEVICE_TOKEN=""
AGENT_SCOPE="store"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --binary) BINARY_PATH="${2:-}"; shift 2 ;;
    --cloud) CLOUD_URL="${2:-}"; shift 2 ;;
    --token) DEVICE_TOKEN="${2:-}"; shift 2 ;;
    --scope) AGENT_SCOPE="${2:-store}"; shift 2 ;;
    -h|--help)
      echo "Usage: $0 [--binary /path/to/selfx-print-agent] [--cloud <url> --token <token> [--scope store]]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

mkdir -p "$AGENT_DIR" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"

# 1. Locate or build binary (prefer fresh source build when Go toolchain is present)
TMP_BIN="$AGENT_DIR/selfx-print-agent.new.$$"
if [[ -n "$BINARY_PATH" ]]; then
  if [[ ! -f "$BINARY_PATH" ]]; then
    echo "Error: binary not found at $BINARY_PATH" >&2
    exit 1
  fi
  cp "$BINARY_PATH" "$TMP_BIN"
elif command -v go >/dev/null 2>&1 && [[ -f "$SCRIPT_DIR/../go.mod" ]]; then
  echo "Building selfx-print-agent from source..."
  (cd "$SCRIPT_DIR/.." && go build -o "$TMP_BIN" .)
elif [[ -f "$SCRIPT_DIR/../selfx-print-agent" ]]; then
  cp "$SCRIPT_DIR/../selfx-print-agent" "$TMP_BIN"
else
  echo "Error: no binary provided (--binary) and Go toolchain/source not found." >&2
  exit 1
fi

chmod 0755 "$TMP_BIN"
mv -f "$TMP_BIN" "$INSTALL_BIN"
echo "Installed binary -> $INSTALL_BIN"

# Expose `selfx-print-agent` on PATH when /usr/local/bin or /opt/homebrew/bin is writable
for BIN_DIR in "/opt/homebrew/bin" "/usr/local/bin"; do
  if [[ -d "$BIN_DIR" && -w "$BIN_DIR" ]]; then
    ln -sf "$INSTALL_BIN" "$BIN_DIR/selfx-print-agent"
    echo "Linked CLI -> $BIN_DIR/selfx-print-agent"
    break
  fi
done

# 2. Optional zero-browser CLI configuration
if [[ -n "$CLOUD_URL" && -n "$DEVICE_TOKEN" ]]; then
  echo "Configuring cloud connection ($CLOUD_URL, scope=$AGENT_SCOPE)..."
  "$INSTALL_BIN" configure --cloud "$CLOUD_URL" --token "$DEVICE_TOKEN" --scope "$AGENT_SCOPE"
fi

# 3. Render LaunchAgent plist
if [[ ! -f "$PLIST_TEMPLATE" ]]; then
  echo "Error: plist template missing at $PLIST_TEMPLATE" >&2
  exit 1
fi
ESCAPED_HOME="$(printf '%s\n' "$HOME" | sed 's/[&/\]/\\&/g')"
sed "s|__HOME__|${ESCAPED_HOME}|g" "$PLIST_TEMPLATE" > "$PLIST_DEST"
chmod 0644 "$PLIST_DEST"

# 4. Reload LaunchAgent cleanly
GUI_DOMAIN="gui/$(id -u)"
launchctl bootout "$GUI_DOMAIN/$LABEL" >/dev/null 2>&1 || launchctl unload -w "$PLIST_DEST" >/dev/null 2>&1 || true

if launchctl bootstrap "$GUI_DOMAIN" "$PLIST_DEST" >/dev/null 2>&1; then
  launchctl kickstart -k "$GUI_DOMAIN/$LABEL" >/dev/null 2>&1 || true
else
  launchctl load -w "$PLIST_DEST"
fi

echo "LaunchAgent installed & started: $PLIST_DEST"
echo "Logs: $LOG_FILE"

# 5. Verify local endpoint (wait up to 5s for launchd startup)
if command -v curl >/dev/null 2>&1; then
  READY=0
  for _ in 1 2 3 4 5; do
    if STATUS="$(curl -fsS --max-time 2 http://127.0.0.1:27182/status 2>/dev/null)"; then
      echo "Agent health OK: $STATUS"
      READY=1
      break
    fi
    sleep 1
  done
  if [[ "$READY" -ne 1 ]]; then
    echo "Warning: agent not yet responding on http://127.0.0.1:27182/status — inspect $LOG_FILE"
  fi
fi
