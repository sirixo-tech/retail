<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Cross-Origin Resource Sharing (CORS) Configuration
    |--------------------------------------------------------------------------
    |
    | Enables cross-origin requests from Flutter Web, mobile apps, local
    | development ports, and official SelfX domains with credentials support.
    |
    */

    'paths' => ['api/*', 'sanctum/csrf-cookie', 'media/*', 'branding/*', 'storage/*'],

    'allowed_methods' => ['*'],

    'allowed_origins' => (static function (): array {
        $primaryDomain = strtolower(trim((string) env('BRAND_PRIMARY_DOMAIN', 'retail.sirixo.com'), ". \t\n\r\0\x0B"));
        $primaryDomain = $primaryDomain !== '' ? $primaryDomain : 'retail.sirixo.com';
        $defaultOrigins = implode(',', [
            'https://'.$primaryDomain,
            'https://admin.'.$primaryDomain,
            'https://shop.'.$primaryDomain,
        ]);

        return array_values(array_unique(array_filter(array_map(
            'trim',
            explode(',', (string) env('CORS_ALLOWED_ORIGINS', $defaultOrigins))
        ))));
    })(),

    'allowed_origins_patterns' => array_values(array_filter(array_merge(
        in_array(env('APP_ENV', 'production'), ['local', 'testing'], true)
            ? [
                '#^https?://localhost(:\d+)?$#',
                '#^https?://127\.0\.0\.1(:\d+)?$#',
            ]
            : [],
        array_map('trim', explode(',', (string) env('CORS_ALLOWED_ORIGIN_PATTERNS', '')))
    ))),

    'allowed_headers' => [
        'Accept',
        'Authorization',
        'Content-Type',
        'If-None-Match',
        'X-Requested-With',
        'X-Request-Id',
        'X-API-Key',
        'X-CSRF-TOKEN',
        'X-XSRF-TOKEN',
        'X-Session-Id',
        'X-Store-Id',
        'X-Terminal-Id',
        'X-Cashier-Pin',
        'X-Kiosk-Admin-Pin',
        'X-Kiosk-Token',
        'X-Driver-Token',
        'X-Staff-Portal-Token',
        'X-Staff-Qr-Token',
        'X-Customer-Portal-Token',
        'X-Customer-Session-Token',
        'X-Order-Tracking-Token',
        'X-Franchise-Token',
        'X-Device-Token',
        'Idempotency-Key',
    ],

    'exposed_headers' => ['X-Request-Id', 'ETag', 'Retry-After'],

    'max_age' => 86400,

    'supports_credentials' => true,

];
