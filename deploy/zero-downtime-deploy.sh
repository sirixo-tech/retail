#!/usr/bin/env bash
# ==============================================================================
# SelfX Retail — Atomic Zero-Downtime Release Deployment Script (W6.2)
# ==============================================================================
# Replaces in-place `php artisan down` builds with atomic release directories:
#   /var/www/retail/shared/(.env, storage)
#   /var/www/retail/releases/<YYYYMMDD-HHMMSS>/
#   /var/www/retail/current -> releases/<YYYYMMDD-HHMMSS>
#
# USAGE:
#   DEPLOY_REF=v2.0.0 HEALTH_URL=http://127.0.0.1/health/ready bash deploy/zero-downtime-deploy.sh
# ==============================================================================
set -euo pipefail

BASE_DIR="${BASE_DIR:-/var/www/retail}"
RELEASES_DIR="${BASE_DIR}/releases"
SHARED_DIR="${BASE_DIR}/shared"
CURRENT_LINK="${BASE_DIR}/current"
REPO_URL="${REPO_URL:-}"
DEPLOY_REF="${DEPLOY_REF:-main}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1/health/ready}"

TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
RELEASE_DIR="${RELEASES_DIR}/${TIMESTAMP}"

mkdir -p "${RELEASES_DIR}" "${SHARED_DIR}/storage/app/backups" "${SHARED_DIR}/storage/app/public" \
  "${SHARED_DIR}/storage/framework/cache" "${SHARED_DIR}/storage/framework/sessions" \
  "${SHARED_DIR}/storage/framework/views" "${SHARED_DIR}/logs"

echo "==> [1/6] Preparing release directory: ${RELEASE_DIR}"
if [[ -n "${REPO_URL}" ]]; then
  git clone --depth 1 --branch "${DEPLOY_REF}" "${REPO_URL}" "${RELEASE_DIR}"
else
  SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  rsync -a --exclude='.git' --exclude='node_modules' --exclude='backend/vendor' --exclude='.next*' "${SRC_DIR}/" "${RELEASE_DIR}/"
fi

# Link shared .env and writable storage BEFORE compiling caches
if [[ -f "${SHARED_DIR}/.env" ]]; then
  ln -sfn "${SHARED_DIR}/.env" "${RELEASE_DIR}/backend/.env"
fi
rm -rf "${RELEASE_DIR}/backend/storage"
ln -sfn "${SHARED_DIR}/storage" "${RELEASE_DIR}/backend/storage"

echo "==> [2/6] Building Laravel backend offline in release directory..."
cd "${RELEASE_DIR}/backend"
composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction
php artisan storage:link || true
php artisan config:cache
php artisan route:cache
php artisan view:cache
php artisan event:cache

echo "==> [3/6] Building Next.js monorepo offline in release directory..."
cd "${RELEASE_DIR}"
pnpm install --frozen-lockfile
pnpm run -r build

echo "==> [4/6] Running backward-compatible expand migrations (no artisan down)..."
cd "${RELEASE_DIR}/backend"
php artisan migrate --force

PREV_RELEASE=""
if [[ -L "${CURRENT_LINK}" ]]; then
  PREV_RELEASE="$(readlink -f "${CURRENT_LINK}")"
fi

echo "==> [5/6] Atomically switching current symlink -> ${RELEASE_DIR}"
ln -sfn "${RELEASE_DIR}" "${CURRENT_LINK}"

# Graceful reloads (zero dropped in-flight requests)
if command -v systemctl >/dev/null 2>&1; then
  sudo systemctl reload php8.3-fpm || sudo systemctl reload php-fpm || true
  sudo systemctl reload nginx || true
  sudo systemctl restart selfx-horizon || true
fi

php "${CURRENT_LINK}/backend/artisan" queue:restart || true

if command -v pm2 >/dev/null 2>&1; then
  RELEASE_ROOT="${CURRENT_LINK}" pm2 reload "${CURRENT_LINK}/deploy/ecosystem.config.cjs" --update-env \
    || RELEASE_ROOT="${CURRENT_LINK}" pm2 start "${CURRENT_LINK}/deploy/ecosystem.config.cjs"
  pm2 save || true
fi

echo "==> [6/6] Verifying readiness health gate (${HEALTH_URL})..."
if ! curl -fsS --max-time 10 "${HEALTH_URL}" >/dev/null; then
  echo "ERROR: Readiness health gate failed after switch! Initiating automatic rollback..." >&2
  if [[ -n "${PREV_RELEASE}" && -d "${PREV_RELEASE}" ]]; then
    ln -sfn "${PREV_RELEASE}" "${CURRENT_LINK}"
    if command -v systemctl >/dev/null 2>&1; then
      sudo systemctl reload php8.3-fpm || sudo systemctl reload php-fpm || true
      sudo systemctl reload nginx || true
      sudo systemctl restart selfx-horizon || true
    fi
    php "${CURRENT_LINK}/backend/artisan" queue:restart || true
    if command -v pm2 >/dev/null 2>&1; then
      RELEASE_ROOT="${CURRENT_LINK}" pm2 reload "${CURRENT_LINK}/deploy/ecosystem.config.cjs" --update-env || true
    fi
  fi
  exit 1
fi

# Prune old releases beyond KEEP_RELEASES
ls -1dt "${RELEASES_DIR}"/* | tail -n +"$((KEEP_RELEASES + 1))" | xargs -r rm -rf

echo "==> Zero-downtime deployment succeeded: ${RELEASE_DIR}"
