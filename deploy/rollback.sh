#!/usr/bin/env bash
# ==============================================================================
# SelfX Retail — 60-Second Instant Release Rollback Script (W6.2)
# ==============================================================================
# USAGE:
#   bash deploy/rollback.sh                # rolls back to immediately previous release
#   bash deploy/rollback.sh 20261210-1830  # rolls back to specific release folder name
# ==============================================================================
set -euo pipefail

BASE_DIR="${BASE_DIR:-/var/www/retail}"
RELEASES_DIR="${BASE_DIR}/releases"
CURRENT_LINK="${BASE_DIR}/current"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1/health/ready}"

TARGET_NAME="${1:-}"
CURRENT_TARGET="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"

if [[ -n "${TARGET_NAME}" ]]; then
  TARGET_DIR="${RELEASES_DIR}/${TARGET_NAME}"
else
  TARGET_DIR="$(ls -1dt "${RELEASES_DIR}"/* | grep -v "^${CURRENT_TARGET}$" | head -n 1 || true)"
fi

if [[ -z "${TARGET_DIR}" || ! -d "${TARGET_DIR}" ]]; then
  echo "ERROR: No valid rollback release directory found under ${RELEASES_DIR}." >&2
  exit 1
fi

echo "==> Rolling back ${CURRENT_LINK} -> ${TARGET_DIR}"
ln -sfn "${TARGET_DIR}" "${CURRENT_LINK}"

if command -v systemctl >/dev/null 2>&1; then
  sudo systemctl reload php8.3-fpm || sudo systemctl reload php-fpm || true
  sudo systemctl reload nginx || true
  sudo systemctl restart selfx-horizon || true
fi

php "${CURRENT_LINK}/backend/artisan" queue:restart || true

if command -v pm2 >/dev/null 2>&1; then
  RELEASE_ROOT="${CURRENT_LINK}" pm2 reload "${CURRENT_LINK}/deploy/ecosystem.config.cjs" --update-env || true
fi

echo "==> Checking readiness health endpoint (${HEALTH_URL})..."
curl -fsS --max-time 10 "${HEALTH_URL}" >/dev/null
echo "==> Rollback completed successfully to ${TARGET_DIR}"
