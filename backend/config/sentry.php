<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Sentry DSN
    |--------------------------------------------------------------------------
    |
    | Leave empty to disable outbound Sentry reporting (structured JSON logs
    | remain active via App\Support\Observability\ErrorReporter).
    |
    */

    'dsn' => env('SENTRY_LARAVEL_DSN', env('SENTRY_DSN')),

    /*
    |--------------------------------------------------------------------------
    | Release & Environment
    |--------------------------------------------------------------------------
    */

    'release' => env('SENTRY_RELEASE', env('APP_RELEASE', env('GIT_SHA'))),

    'environment' => env('SENTRY_ENVIRONMENT', env('APP_ENV', 'production')),

    /*
    |--------------------------------------------------------------------------
    | Sampling Rates
    |--------------------------------------------------------------------------
    */

    'sample_rate' => env('SENTRY_SAMPLE_RATE') === null
        ? 1.0
        : (float) env('SENTRY_SAMPLE_RATE'),

    'traces_sample_rate' => env('SENTRY_TRACES_SAMPLE_RATE') === null
        ? null
        : (float) env('SENTRY_TRACES_SAMPLE_RATE'),

    'profiles_sample_rate' => env('SENTRY_PROFILES_SAMPLE_RATE') === null
        ? null
        : (float) env('SENTRY_PROFILES_SAMPLE_RATE'),

    /*
    |--------------------------------------------------------------------------
    | Strict PII Protection
    |--------------------------------------------------------------------------
    |
    | Strictly disabled by default so request bodies, cookies, headers,
    | customer emails/phones, and credentials are never shipped to Sentry.
    |
    */

    'send_default_pii' => filter_var(env('SENTRY_SEND_DEFAULT_PII', false), FILTER_VALIDATE_BOOL),

    /*
    |--------------------------------------------------------------------------
    | Breadcrumbs & Tracing
    |--------------------------------------------------------------------------
    */

    'breadcrumbs' => [
        'logs' => true,
        'cache' => true,
        'sql_queries' => true,
        'sql_bindings' => false,
        'queue_info' => true,
        'command_info' => true,
        'http_client_requests' => true,
    ],

    'tracing' => [
        'queue_job_transactions' => false,
        'queue_jobs' => true,
        'sql_queries' => true,
        'sql_origin' => true,
        'views' => false,
        'http_client_requests' => true,
        'continue_after_response' => true,
        'default_integrations' => true,
    ],

    'ignore_exceptions' => [],

    'ignore_transactions' => [
        '/up',
        '/api/v1/health',
    ],

];
