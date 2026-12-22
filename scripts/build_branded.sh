#!/usr/bin/env bash
# ==============================================================================
# SelfX Retail POS — White-Label Branded Flutter Build Script (F-14, F-56)
# ==============================================================================
# USAGE:
#   bash pos_app/scripts/build_branded.sh \
#     --brand-name="Acme Mart POS" \
#     --api-url="https://retail.acmemart.in" \
#     --primary-color="#1D4ED8" \
#     --support-email="support@acmemart.in" \
#     --flavor=prod \
#     --target=appbundle
# ==============================================================================
set -euo pipefail

BRAND_NAME="SelfX POS"
API_URL="https://retail.sirixo.com"
PRIMARY_COLOR="#7C3AED"
SUPPORT_EMAIL="support@selfx.in"
TARGET="apk"
FLAVOR="prod"
SYMBOLS_DIR="build/symbols"

for arg in "$@"; do
  case "${arg}" in
    --brand-name=*) BRAND_NAME="${arg#*=}" ;;
    --api-url=*) API_URL="${arg#*=}" ;;
    --primary-color=*) PRIMARY_COLOR="${arg#*=}" ;;
    --support-email=*) SUPPORT_EMAIL="${arg#*=}" ;;
    --flavor=*) FLAVOR="${arg#*=}" ;;
    --target=*) TARGET="${arg#*=}" ;;
    *)
      echo "Unknown option: ${arg}" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "==> Building branded Flutter POS (${TARGET}, flavor=${FLAVOR})"
echo "    App Name:      ${BRAND_NAME}"
echo "    API URL:       ${API_URL}"
echo "    Primary Color: ${PRIMARY_COLOR}"
echo "    Support Email: ${SUPPORT_EMAIL}"

cd "${APP_DIR}"
flutter pub get

FLAVOR_ARGS=()
if [[ "${TARGET}" == "apk" || "${TARGET}" == "appbundle" ]]; then
  FLAVOR_ARGS+=(--flavor "${FLAVOR}")
fi

OBFUSCATE_ARGS=()
if [[ "${TARGET}" != "web" ]]; then
  mkdir -p "${SYMBOLS_DIR}/${TARGET}"
  OBFUSCATE_ARGS+=(--obfuscate "--split-debug-info=${SYMBOLS_DIR}/${TARGET}")
fi

flutter build "${TARGET}" --release \
  "${FLAVOR_ARGS[@]}" \
  "${OBFUSCATE_ARGS[@]}" \
  --dart-define="APP_NAME=${BRAND_NAME}" \
  --dart-define="BRAND_NAME=${BRAND_NAME}" \
  --dart-define="API_BASE_URL=${API_URL}" \
  --dart-define="PRIMARY_COLOR=${PRIMARY_COLOR}" \
  --dart-define="SUPPORT_EMAIL=${SUPPORT_EMAIL}"

echo "==> Branded Flutter build completed."
