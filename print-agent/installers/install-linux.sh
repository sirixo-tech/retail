#!/usr/bin/env bash
set -euo pipefail

# SelfX Retail Print Agent v2.2 — Linux systemd Installer (user or system mode)
# Usage:
#   ./install-linux.sh [--user | --system] [--binary /path/to/selfx-print-agent] [--cloud <url> --token <token> [--scope store]]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UNIT_TEMPLATE="$SCRIPT_DIR/selfx-print-agent.service"
SERVICE_NAME="selfx-print-agent.service"

MODE="user"
BINARY_PATH=""
CLOUD_URL=""
DEVICE_TOKEN=""
AGENT_SCOPE="store"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --user) MODE="user"; shift ;;
    --system) MODE="system"; shift ;;
    --binary) BINARY_PATH="${2:-}"; shift 2 ;;
    --cloud) CLOUD_URL="${2:-}"; shift 2 ;;
    --token) DEVICE_TOKEN="${2:-}"; shift 2 ;;
    --scope) AGENT_SCOPE="${2:-store}"; shift 2 ;;
    -h|--help)
      echo "Usage: $0 [--user | --system] [--binary /path/to/selfx-print-agent] [--cloud <url> --token <token> [--scope store]]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "$MODE" == "system" ]]; then
  if [[ "$(id -u)" -ne 0 ]]; then
    echo "Error: --system install must be run as root (e.g. sudo $0 --system ...)" >&2
    exit 1
  fi
  INSTALL_BIN="/usr/local/bin/selfx-print-agent"
  WORK_DIR="/var/lib/selfx-print-agent"
  UNIT_DEST="/etc/systemd/system/$SERVICE_NAME"
  WANTED_BY="multi-user.target"
else
  WORK_DIR="$HOME/.selfx-print-agent"
  INSTALL_BIN="$WORK_DIR/selfx-print-agent"
  UNIT_DEST="$HOME/.config/systemd/user/$SERVICE_NAME"
  WANTED_BY="default.target"
fi

mkdir -p "$WORK_DIR" "$(dirname "$INSTALL_BIN")" "$(dirname "$UNIT_DEST")"

# 1. Locate or build binary
TMP_BIN="${INSTALL_BIN}.new.$$"
if [[ -n "$BINARY_PATH" ]]; then
  if [[ ! -f "$BINARY_PATH" ]]; then
    echo "Error: binary not found at $BINARY_PATH" >&2
    exit 1
  fi
  cp "$BINARY_PATH" "$TMP_BIN"
elif [[ -f "$SCRIPT_DIR/../selfx-print-agent" ]]; then
  cp "$SCRIPT_DIR/../selfx-print-agent" "$TMP_BIN"
elif command -v go >/dev/null 2>&1 && [[ -f "$SCRIPT_DIR/../go.mod" ]]; then
  echo "Building selfx-print-agent from source..."
  (cd "$SCRIPT_DIR/.." && go build -o "$TMP_BIN" .)
else
  echo "Error: no binary provided (--binary) and Go toolchain/source not found." >&2
  exit 1
fi

chmod 0755 "$TMP_BIN"
mv -f "$TMP_BIN" "$INSTALL_BIN"
echo "Installed binary -> $INSTALL_BIN"

# 2. Optional zero-browser CLI configuration
if [[ -n "$CLOUD_URL" && -n "$DEVICE_TOKEN" ]]; then
  echo "Configuring cloud connection ($CLOUD_URL, scope=$AGENT_SCOPE)..."
  if [[ "$MODE" == "system" ]]; then
    SELFX_CONFIG_PATH="$WORK_DIR/config.json" "$INSTALL_BIN" configure --cloud "$CLOUD_URL" --token "$DEVICE_TOKEN" --scope "$AGENT_SCOPE"
  else
    "$INSTALL_BIN" configure --cloud "$CLOUD_URL" --token "$DEVICE_TOKEN" --scope "$AGENT_SCOPE"
  fi
fi

# 3. Render systemd unit file
if [[ ! -f "$UNIT_TEMPLATE" ]]; then
  echo "Error: systemd unit template missing at $UNIT_TEMPLATE" >&2
  exit 1
fi

sed \
  -e "s|__BIN_PATH__|${INSTALL_BIN}|g" \
  -e "s|__WORK_DIR__|${WORK_DIR}|g" \
  -e "s|__WANTED_BY__|${WANTED_BY}|g" \
  "$UNIT_TEMPLATE" > "$UNIT_DEST"

if [[ "$MODE" == "system" ]]; then
  # Persist config under /var/lib/selfx-print-agent/config.json in system mode
  sed -i "/^Environment=PORT=27182/a Environment=SELFX_CONFIG_PATH=${WORK_DIR}/config.json" "$UNIT_DEST"
fi

chmod 0644 "$UNIT_DEST"

# 4. Enable and restart systemd service
if [[ "$MODE" == "system" ]]; then
  systemctl daemon-reload
  systemctl enable --now "$SERVICE_NAME"
  systemctl restart "$SERVICE_NAME"
  echo "System service installed & started: $UNIT_DEST"
  echo "Logs: journalctl -u $SERVICE_NAME -f"
else
  systemctl --user daemon-reload
  systemctl --user enable --now "$SERVICE_NAME"
  systemctl --user restart "$SERVICE_NAME"
  if command -v loginctl >/dev/null 2>&1; then
    loginctl enable-linger "$USER" >/dev/null 2>&1 || true
  fi
  echo "User service installed & started: $UNIT_DEST"
  echo "Logs: journalctl --user -u $SERVICE_NAME -f"
fi

# 5. Verify local endpoint
sleep 1
if command -v curl >/dev/null 2>&1; then
  if STATUS="$(curl -fsS --max-time 3 http://127.0.0.1:27182/status 2>/dev/null)"; then
    echo "Agent health OK: $STATUS"
  else
    echo "Warning: agent not yet responding on http://127.0.0.1:27182/status"
  fi
fi
