#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/backups}"
RESTORE_DB="${TEST_RESTORE_DB:-retail_restore_test}"
DB_USERNAME="${DB_USERNAME:-postgres}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-5432}"

# Safety guard: refuse to ever drop/overwrite a production or primary database
LOWER_DB="$(echo "${RESTORE_DB}" | tr '[:upper:]' '[:lower:]')"
if [[ "${LOWER_DB}" == *"prod"* || "${LOWER_DB}" == *"live"* || "${LOWER_DB}" == "retail" || "${LOWER_DB}" == "postgres" || "${LOWER_DB}" != *"test"* ]]; then
    echo "ABORTED: TEST_RESTORE_DB ('${RESTORE_DB}') must be a dedicated test database name containing 'test' and never a production DB." >&2
    exit 2
fi

echo "Locating latest backup file in ${BACKUP_DIR}..."
LATEST_BACKUP="$(ls -t "${BACKUP_DIR}"/*.dump "${BACKUP_DIR}"/*.dump.gz 2>/dev/null | head -n 1 || true)"

if [[ -z "${LATEST_BACKUP}" ]]; then
    echo "ERROR: No .dump or .dump.gz backup archive found in ${BACKUP_DIR}." >&2
    exit 1
fi

echo "Testing restore of: ${LATEST_BACKUP}"

TEMP_RESTORE_DIR="$(mktemp -d)"
cleanup() {
    echo "Cleaning up temporary test database and scratch directory..."
    PGPASSWORD="${DB_PASSWORD:-}" dropdb -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USERNAME}" --if-exists "${RESTORE_DB}" >/dev/null 2>&1 || true
    rm -rf "${TEMP_RESTORE_DIR}"
}
trap cleanup EXIT

DUMP_FILE="${LATEST_BACKUP}"
if [[ "${LATEST_BACKUP}" == *.gz ]]; then
    DUMP_FILE="${TEMP_RESTORE_DIR}/restore.dump"
    gunzip -c "${LATEST_BACKUP}" > "${DUMP_FILE}"
fi

# Verify optional SHA-256 sidecar
if [[ -f "${LATEST_BACKUP}.sha256" ]]; then
    echo "Verifying SHA-256 checksum..."
    EXPECTED_HASH="$(awk '{print $1}' "${LATEST_BACKUP}.sha256")"
    ACTUAL_HASH="$(sha256sum "${LATEST_BACKUP}" 2>/dev/null | awk '{print $1}' || shasum -a 256 "${LATEST_BACKUP}" | awk '{print $1}')"
    if [[ -n "${EXPECTED_HASH}" && "${EXPECTED_HASH}" != "${ACTUAL_HASH}" ]]; then
        echo "ERROR: Checksum mismatch for ${LATEST_BACKUP}!" >&2
        exit 1
    fi
fi

echo "Creating temporary restore database: ${RESTORE_DB}..."
PGPASSWORD="${DB_PASSWORD:-}" dropdb -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USERNAME}" --if-exists "${RESTORE_DB}"
PGPASSWORD="${DB_PASSWORD:-}" createdb -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USERNAME}" "${RESTORE_DB}"

echo "Restoring database (failing fast on errors)..."
PGPASSWORD="${DB_PASSWORD:-}" pg_restore \
    -h "${DB_HOST}" \
    -p "${DB_PORT}" \
    -U "${DB_USERNAME}" \
    -d "${RESTORE_DB}" \
    --no-owner \
    --no-acl \
    --exit-on-error \
    "${DUMP_FILE}"

echo "Verifying restored schemas and row counts..."
PUBLIC_TABLES="$(PGPASSWORD="${DB_PASSWORD:-}" psql -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USERNAME}" -d "${RESTORE_DB}" -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"
CATALOG_TABLES="$(PGPASSWORD="${DB_PASSWORD:-}" psql -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USERNAME}" -d "${RESTORE_DB}" -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'catalog' AND table_type = 'BASE TABLE';")"
MIGRATION_ROWS="$(PGPASSWORD="${DB_PASSWORD:-}" psql -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USERNAME}" -d "${RESTORE_DB}" -tAc "SELECT COUNT(*) FROM public.migrations;")"

echo "Restored public tables: ${PUBLIC_TABLES}, catalog tables: ${CATALOG_TABLES}, migrations rows: ${MIGRATION_ROWS}"

if [[ "${PUBLIC_TABLES:-0}" -le 0 ]]; then
    echo "ERROR: Restore verification failed — 0 tables found in public schema." >&2
    exit 1
fi
if [[ "${CATALOG_TABLES:-0}" -le 0 ]]; then
    echo "ERROR: Restore verification failed — 0 tables found in catalog schema." >&2
    exit 1
fi
if [[ "${MIGRATION_ROWS:-0}" -le 0 ]]; then
    echo "ERROR: Restore verification failed — 0 rows found in public.migrations." >&2
    exit 1
fi

echo "Disaster recovery restore test PASSED!"
