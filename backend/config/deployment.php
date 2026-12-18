<?php

/**
 * Deployment Mode Configuration (W7.2 — Option A Dedicated Licensed Edition).
 *
 * - `saas` (default): Full multi-tenant SaaS on `retail.sirixo.com` — ZERO behavior change.
 * - `licensed`: Dedicated single-client deployment with Ed25519 offline-verifiable licensing,
 *   SaaS-only multi-tenant routes disabled (`404`), and optional read-only Cloud Catalogue pull.
 */
return [
    'mode' => env('APP_DEPLOYMENT_MODE', 'saas'),
    'release_channel' => env('APP_RELEASE_CHANNEL', 'stable'),
    'cloud_catalog_url' => env('SELFX_CLOUD_CATALOG_URL', 'https://retail.sirixo.com/api/v1/catalog/cloud-lookup'),
    'cloud_catalog_api_key' => env('SELFX_CLOUD_CATALOG_API_KEY'),
];
