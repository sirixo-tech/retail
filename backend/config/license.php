<?php

/**
 * Offline-Verifiable Ed25519 License Configuration (W7.2 — Option A).
 */
return [
    'public_key_b64' => env('SELFX_LICENSE_PUBLIC_KEY'),
    'secret_key_b64' => (string) env('SELFX_LICENSE_SECRET_KEY', ''),
    'license_key' => env('SELFX_LICENSE_KEY'),
    'offline_grace_days' => (int) env('SELFX_LICENSE_GRACE_DAYS', 14),
    'heartbeat_url' => env('SELFX_LICENSE_HEARTBEAT_URL', 'https://license.sirixo.com/v1/heartbeat'),
    'enforce_domain' => (bool) env('SELFX_LICENSE_ENFORCE_DOMAIN', true),
];
