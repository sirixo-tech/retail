#!/usr/bin/env bash
set -euo pipefail

# SelfX Retail Print Agent v2.2 — macOS .pkg Installer Builder
# Bundles a zero-dependency Go binary (universal arm64+amd64 by default),
# a system-wide LaunchAgent plist (/Library/LaunchAgents/com.selfx.printagent.plist),
# and a postinstall script that bootstraps launchd immediately without a reboot.
#
# Usage:
#   ./installers/build-macos-pkg.sh [--version 2.2.0] [--arch universal|arm64|amd64] \
#       [--relay-addr 127.0.0.1:19100] [--output dist/SelfX-Print-Agent-2.2.0.pkg] \
#       [--sign "Developer ID Installer: ..."]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

VERSION="2.2.0"
ARCH="universal"
RELAY_ADDR="127.0.0.1:19100"
IDENTIFIER="com.selfx.printagent"
OUTPUT_PKG=""
SIGN_IDENTITY=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) VERSION="${2:-2.2.0}"; shift 2 ;;
    --arch) ARCH="${2:-universal}"; shift 2 ;;
    --relay-addr) RELAY_ADDR="${2:-127.0.0.1:19100}"; shift 2 ;;
    --output) OUTPUT_PKG="${2:-}"; shift 2 ;;
    --sign) SIGN_IDENTITY="${2:-}"; shift 2 ;;
    -h|--help)
      echo "Usage: $0 [--version 2.2.0] [--arch universal|arm64|amd64] [--relay-addr 127.0.0.1:19100] [--output path.pkg] [--sign identity]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if ! command -v pkgbuild >/dev/null 2>&1; then
  echo "Error: pkgbuild not found (this script must be run on macOS with Xcode Command Line Tools)." >&2
  exit 1
fi

if ! command -v go >/dev/null 2>&1; then
  echo "Error: Go toolchain not found in PATH." >&2
  exit 1
fi

if [[ -z "$OUTPUT_PKG" ]]; then
  mkdir -p "$AGENT_ROOT/dist"
  OUTPUT_PKG="$AGENT_ROOT/dist/SelfX-Print-Agent-${VERSION}-${ARCH}.pkg"
else
  mkdir -p "$(dirname "$OUTPUT_PKG")"
fi

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/selfx-pkg-build.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

PAYLOAD_ROOT="$WORK_DIR/root"
SCRIPTS_DIR="$WORK_DIR/scripts"
mkdir -p "$PAYLOAD_ROOT/usr/local/bin" "$PAYLOAD_ROOT/Library/LaunchAgents" "$SCRIPTS_DIR"

# 1. Build pure-stdlib Go binary (universal arm64+amd64 or single arch)
TARGET_BIN="$PAYLOAD_ROOT/usr/local/bin/selfx-print-agent"
echo "Building selfx-print-agent v${VERSION} (arch=${ARCH})..."
(
  cd "$AGENT_ROOT"
  case "$ARCH" in
    universal)
      GOOS=darwin GOARCH=arm64 CGO_ENABLED=0 go build -ldflags "-s -w" -o "$WORK_DIR/selfx-print-agent-arm64" .
      GOOS=darwin GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "-s -w" -o "$WORK_DIR/selfx-print-agent-amd64" .
      lipo -create -output "$TARGET_BIN" "$WORK_DIR/selfx-print-agent-arm64" "$WORK_DIR/selfx-print-agent-amd64"
      ;;
    arm64|amd64)
      GOOS=darwin GOARCH="$ARCH" CGO_ENABLED=0 go build -ldflags "-s -w" -o "$TARGET_BIN" .
      ;;
    *)
      echo "Error: unsupported --arch '$ARCH' (expected universal, arm64, or amd64)" >&2
      exit 1
      ;;
  esac
)
chmod 0755 "$TARGET_BIN"

# 2. Bundle LaunchAgent plist (auto-starts at login with KeepAlive + Local LAN Relay)
cat > "$PAYLOAD_ROOT/Library/LaunchAgents/${IDENTIFIER}.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${IDENTIFIER}</string>

    <key>ProgramArguments</key>
    <array>
        <string>/usr/local/bin/selfx-print-agent</string>
        <string>--relay-addr</string>
        <string>${RELAY_ADDR}</string>
    </array>

    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
        <key>PORT</key>
        <string>27182</string>
    </dict>

    <key>RunAtLoad</key>
    <true/>

    <key>KeepAlive</key>
    <true/>

    <key>ThrottleInterval</key>
    <integer>2</integer>

    <key>StandardOutPath</key>
    <string>/tmp/selfx-print-agent.log</string>

    <key>StandardErrorPath</key>
    <string>/tmp/selfx-print-agent.log</string>
</dict>
</plist>
EOF
chmod 0644 "$PAYLOAD_ROOT/Library/LaunchAgents/${IDENTIFIER}.plist"

# 3. Create postinstall script to bootstrap the LaunchAgent for the active desktop user
cat > "$SCRIPTS_DIR/postinstall" <<'POSTINSTALL'
#!/usr/bin/env bash
set -euo pipefail

LABEL="com.selfx.printagent"
PLIST="/Library/LaunchAgents/${LABEL}.plist"

# Resolve active GUI console user (handles sudo / Installer.app context cleanly)
CONSOLE_USER="$(stat -f '%Su' /dev/console 2>/dev/null || true)"
if [[ -z "$CONSOLE_USER" || "$CONSOLE_USER" == "root" || "$CONSOLE_USER" == "loginwindow" ]]; then
  exit 0
fi

CONSOLE_UID="$(id -u "$CONSOLE_USER" 2>/dev/null || true)"
CONSOLE_HOME="$(dscl . -read "/Users/${CONSOLE_USER}" NFSHomeDirectory 2>/dev/null | awk '{print $2}' || echo "/Users/${CONSOLE_USER}")"

mkdir -p "${CONSOLE_HOME}/.selfx-print-agent"
chown -R "${CONSOLE_USER}:staff" "${CONSOLE_HOME}/.selfx-print-agent" || true

if [[ -n "$CONSOLE_UID" ]]; then
  GUI_DOMAIN="gui/${CONSOLE_UID}"
  launchctl bootout "${GUI_DOMAIN}/${LABEL}" >/dev/null 2>&1 || true
  if launchctl bootstrap "${GUI_DOMAIN}" "${PLIST}" >/dev/null 2>&1; then
    launchctl kickstart -k "${GUI_DOMAIN}/${LABEL}" >/dev/null 2>&1 || true
  else
    su - "$CONSOLE_USER" -c "launchctl load -w '${PLIST}'" >/dev/null 2>&1 || true
  fi
fi

exit 0
POSTINSTALL
chmod 0755 "$SCRIPTS_DIR/postinstall"

# 4. Build .pkg via pkgbuild (optionally code-signed)
PKGBUILD_ARGS=(
  --root "$PAYLOAD_ROOT"
  --scripts "$SCRIPTS_DIR"
  --identifier "$IDENTIFIER"
  --version "$VERSION"
  --install-location "/"
)
if [[ -n "$SIGN_IDENTITY" ]]; then
  PKGBUILD_ARGS+=(--sign "$SIGN_IDENTITY")
fi

pkgbuild "${PKGBUILD_ARGS[@]}" "$OUTPUT_PKG"

echo "Built macOS installer package -> $OUTPUT_PKG"
echo "Includes:"
echo "  - /usr/local/bin/selfx-print-agent (${ARCH})"
echo "  - /Library/LaunchAgents/${IDENTIFIER}.plist (relay=${RELAY_ADDR})"
echo "  - postinstall (auto-loads LaunchAgent immediately)"
