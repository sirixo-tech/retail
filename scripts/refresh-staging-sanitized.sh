#!/usr/bin/env bash
# ==============================================================================
# SelfX Retail — Sanitized Production-Snapshot -> Staging DB Anonymizer (W6.2)
# ==============================================================================
# USAGE:
#   CONFIRM_STAGING_SCRUB=YES STAGING_DATABASE_URL="postgres://user:pass@staging-rds:5432/selfx_staging" \
#     bash scripts/refresh-staging-sanitized.sh
#
# SAFETY INTERLOCKS:
#   1. NEVER runs against any database hostname containing "prod", "live", or "retail.sirixo.com".
#   2. Requires explicit CONFIRM_STAGING_SCRUB=YES.
#   3. Sets app.bypass_rls = 'on' so PostgreSQL FORCE ROW LEVEL SECURITY does not skip tenant rows.
#   4. Scrubs ALL PII (emails, phones, customer addresses, bank accounts, KYC IDs), wipes ALL live
#      payment gateway / SMTP / SMS / AI / Push / Integration / Webhook secrets, clears sessions &
#      tokens, and forces all payment gateways into disabled/test mode.
# ==============================================================================
set -euo pipefail

if [[ "${CONFIRM_STAGING_SCRUB:-}" != "YES" ]]; then
  echo "ERROR: Set CONFIRM_STAGING_SCRUB=YES to execute staging data anonymization." >&2
  exit 1
fi

if [[ -z "${STAGING_DATABASE_URL:-}" ]]; then
  echo "ERROR: STAGING_DATABASE_URL is required." >&2
  exit 1
fi

LOWER_URL="$(echo "${STAGING_DATABASE_URL}" | tr '[:upper:]' '[:lower:]')"
if [[ "${LOWER_URL}" == *"prod"* || "${LOWER_URL}" == *"live"* || "${LOWER_URL}" == *"retail.sirixo.com"* ]]; then
  echo "ABORTED: Refusing to run sanitizer against a production-like database URL!" >&2
  exit 2
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "ERROR: psql CLI is required to execute SQL sanitization." >&2
  exit 1
fi

echo "==> Sanitizing staging database (anonymizing PII and wiping live credentials)..."

psql "${STAGING_DATABASE_URL}" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;

-- Bypass PostgreSQL FORCE ROW LEVEL SECURITY for cross-tenant staging scrub
SET LOCAL app.bypass_rls = 'on';

-- 1. Anonymize user identities with collision-free row_number() phones (preserve admin@selfx.test for staging QA)
DO $$
BEGIN
  IF to_regclass('public.users') IS NOT NULL THEN
    WITH numbered AS (
      SELECT id, row_number() OVER (ORDER BY id) AS rn
      FROM users
    )
    UPDATE users u
    SET
      email = CASE
        WHEN u.email = 'admin@selfx.test' THEN u.email
        ELSE 'user-' || substring(u.id::text, 1, 8) || '-' || n.rn::text || '@staging.selfx.invalid'
      END,
      phone_e164 = CASE
        WHEN u.phone_e164 IS NULL THEN NULL
        ELSE '+9199' || lpad(n.rn::text, 8, '0')
      END,
      remember_token = NULL
    FROM numbered n
    WHERE u.id = n.id;

    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'totp_secret') THEN
      UPDATE users SET totp_secret = NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'two_factor_secret') THEN
      UPDATE users SET two_factor_secret = NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'google_sub') THEN
      UPDATE users SET google_sub = NULL;
    END IF;
  END IF;
END $$;

-- 2. Anonymize customers & orders PII (collision-free row_number() phones)
DO $$
BEGIN
  IF to_regclass('public.customers') IS NOT NULL THEN
    WITH numbered AS (
      SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY id) AS rn
      FROM customers
    )
    UPDATE customers c
    SET
      name = 'Staging Customer ' || substring(c.id::text, 1, 6),
      email = CASE WHEN c.email IS NULL THEN NULL ELSE 'cust-' || substring(c.id::text, 1, 8) || '-' || n.rn::text || '@staging.selfx.invalid' END,
      phone_e164 = CASE WHEN c.phone_e164 IS NULL THEN NULL ELSE '+9188' || lpad(n.rn::text, 8, '0') END
    FROM numbered n
    WHERE c.id = n.id;

    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'addresses_json') THEN
      UPDATE customers SET addresses_json = '[]'::jsonb WHERE addresses_json IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'address') THEN
      UPDATE customers SET address = NULL WHERE address IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'gstin') THEN
      UPDATE customers SET gstin = NULL WHERE gstin IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'portal_password_hash') THEN
      UPDATE customers SET portal_password_hash = NULL WHERE portal_password_hash IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'google_sub') THEN
      UPDATE customers SET google_sub = NULL WHERE google_sub IS NOT NULL;
    END IF;
  END IF;

  IF to_regclass('public.orders') IS NOT NULL THEN
    UPDATE orders
    SET
      customer_name = 'Staging Buyer',
      customer_phone = '+918800000000';

    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'address_json') THEN
      UPDATE orders SET address_json = '{}'::jsonb WHERE address_json IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'address_snapshot') THEN
      UPDATE orders SET address_snapshot = '{}'::jsonb WHERE address_snapshot IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'delivery_staff_phone') THEN
      UPDATE orders SET delivery_staff_phone = NULL WHERE delivery_staff_phone IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'order_notes') THEN
      UPDATE orders SET order_notes = NULL WHERE order_notes IS NOT NULL;
    END IF;
  END IF;
END $$;

-- 3. Anonymize suppliers, HRM employees, staff profiles, and store/tenant secrets
DO $$
BEGIN
  IF to_regclass('public.suppliers') IS NOT NULL THEN
    WITH numbered AS (
      SELECT id, row_number() OVER (ORDER BY id) AS rn FROM suppliers
    )
    UPDATE suppliers s
    SET
      phone = CASE WHEN s.phone IS NULL THEN NULL ELSE '+9177' || lpad(n.rn::text, 8, '0') END,
      gstin = NULL
    FROM numbered n
    WHERE s.id = n.id;

    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'suppliers' AND column_name = 'email') THEN
      UPDATE suppliers SET email = 'supplier-' || substring(id::text, 1, 8) || '@staging.selfx.invalid' WHERE email IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'suppliers' AND column_name = 'bank_account_no') THEN
      UPDATE suppliers SET bank_account_no = NULL WHERE bank_account_no IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'suppliers' AND column_name = 'bank_ifsc') THEN
      UPDATE suppliers SET bank_ifsc = NULL WHERE bank_ifsc IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'suppliers' AND column_name = 'bank_details') THEN
      UPDATE suppliers SET bank_details = NULL WHERE bank_details IS NOT NULL;
    END IF;
  END IF;

  IF to_regclass('public.hrm_employees') IS NOT NULL THEN
    WITH numbered AS (
      SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY id) AS rn FROM hrm_employees
    )
    UPDATE hrm_employees e
    SET
      email = 'emp-' || substring(e.id::text, 1, 8) || '-' || n.rn::text || '@staging.selfx.invalid',
      phone = CASE WHEN e.phone IS NULL THEN NULL ELSE '+9166' || lpad(n.rn::text, 8, '0') END,
      address = NULL,
      emergency_contact_name = NULL,
      emergency_contact_phone = NULL,
      bank_name = NULL,
      bank_account_no = NULL,
      bank_ifsc = NULL,
      gov_id_number = NULL
    FROM numbered n
    WHERE e.id = n.id;
  END IF;

  IF to_regclass('public.stores') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stores' AND column_name = 'aadhaar_or_gov_id') THEN
      UPDATE stores SET aadhaar_or_gov_id = NULL WHERE aadhaar_or_gov_id IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stores' AND column_name = 'pan_number') THEN
      UPDATE stores SET pan_number = NULL WHERE pan_number IS NOT NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stores' AND column_name = 'settings') THEN
      UPDATE stores
      SET settings = (settings::jsonb - 'gateway_configs' - 'integrations')
      WHERE settings IS NOT NULL;
    END IF;
  END IF;

  IF to_regclass('public.tenants') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = 'settings') THEN
      UPDATE tenants
      SET settings = (settings::jsonb - 'integrations' - 'gateway_configs')
      WHERE settings IS NOT NULL;
    END IF;
  END IF;
END $$;

-- 4. Wipe ALL live payment gateway, SMS, SMTP, AI, webhook, integration, and license credentials
DO $$
BEGIN
  IF to_regclass('public.payment_gateways') IS NOT NULL THEN
    -- Remove live rows when a test row already exists for the same (store_id, provider) to satisfy unique constraint
    DELETE FROM payment_gateways pg_live
    WHERE pg_live.mode <> 'test'
      AND EXISTS (
        SELECT 1 FROM payment_gateways pg_test
        WHERE pg_test.store_id = pg_live.store_id
          AND pg_test.provider = pg_live.provider
          AND pg_test.mode = 'test'
      );

    UPDATE payment_gateways
    SET
      mode = 'test',
      status = 'disabled',
      credentials_ciphertext = NULL;
  END IF;

  IF to_regclass('public.tenant_integrations') IS NOT NULL THEN
    UPDATE tenant_integrations
    SET
      enabled = false,
      status = 'disconnected',
      secrets_encrypted = NULL;
  END IF;

  IF to_regclass('public.webhook_endpoints') IS NOT NULL THEN
    UPDATE webhook_endpoints
    SET status = 'disabled';
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'webhook_endpoints' AND column_name = 'signing_secret') THEN
      UPDATE webhook_endpoints SET signing_secret = NULL;
    END IF;
  END IF;

  IF to_regclass('public.platform_config_store') IS NOT NULL THEN
    DELETE FROM platform_config_store
    WHERE key ILIKE '%secret%'
       OR key ILIKE '%token%'
       OR key ILIKE '%key%'
       OR key ILIKE '%password%'
       OR key ILIKE '%smtp%'
       OR key ILIKE '%sms%'
       OR key ILIKE '%gateway%'
       OR key ILIKE '%firebase%'
       OR key ILIKE '%config%';
  END IF;

  IF to_regclass('public.product_license_keys') IS NOT NULL THEN
    UPDATE product_license_keys
    SET key_ciphertext = 'STAGING-SCRUBBED-KEY';
  END IF;
END $$;

-- 5. Clear transient tokens, sessions, OTPs, API keys, print agent tokens, webhook receipts, and request logs
DO $$
BEGIN
  IF to_regclass('public.sessions') IS NOT NULL THEN TRUNCATE TABLE sessions; END IF;
  IF to_regclass('public.personal_access_tokens') IS NOT NULL THEN TRUNCATE TABLE personal_access_tokens; END IF;
  IF to_regclass('public.customer_sessions') IS NOT NULL THEN TRUNCATE TABLE customer_sessions; END IF;
  IF to_regclass('public.revoked_portal_tokens') IS NOT NULL THEN TRUNCATE TABLE revoked_portal_tokens; END IF;
  IF to_regclass('public.otp_codes') IS NOT NULL THEN TRUNCATE TABLE otp_codes; END IF;
  IF to_regclass('public.api_keys') IS NOT NULL THEN UPDATE api_keys SET revoked_at = NOW() WHERE revoked_at IS NULL; END IF;
  IF to_regclass('public.print_agents') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'print_agents' AND column_name = 'token_hash') THEN
      UPDATE print_agents SET token_hash = NULL;
    END IF;
  END IF;
  IF to_regclass('public.webhook_receipts') IS NOT NULL THEN TRUNCATE TABLE webhook_receipts; END IF;
  IF to_regclass('public.api_request_logs') IS NOT NULL THEN TRUNCATE TABLE api_request_logs; END IF;
END $$;

COMMIT;
SQL

echo "==> Staging database sanitization completed cleanly."
