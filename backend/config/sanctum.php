<?php

use App\Http\Middleware\VerifyBrowserCsrf;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Laravel\Sanctum\Http\Middleware\AuthenticateSession;
use Laravel\Sanctum\Sanctum;

$isProduction = ! in_array((string) env('APP_ENV', 'production'), ['local', 'testing'], true);
$configuredStateful = trim((string) env('SANCTUM_STATEFUL_DOMAINS', ''));

if ($configuredStateful !== '') {
    $statefulDomains = array_values(array_unique(array_filter(array_map('trim', explode(',', $configuredStateful)))));
} else {
    $primaryDomain = strtolower(trim((string) env('BRAND_PRIMARY_DOMAIN', 'retail.sirixo.com'), ". \t\n\r\0\x0B"));
    $storefrontDomain = strtolower(trim((string) env('BRAND_STOREFRONT_DOMAIN', $primaryDomain), ". \t\n\r\0\x0B"));
    $appUrlHostPort = ltrim((string) Sanctum::currentApplicationUrlWithPort(), ',');

    $defaults = [];
    if ($primaryDomain !== '') {
        $defaults[] = $primaryDomain;
        $defaults[] = '*.'.$primaryDomain;
        $defaults[] = 'admin.'.$primaryDomain;
        $defaults[] = 'shop.'.$primaryDomain;
    }
    if ($storefrontDomain !== '' && $storefrontDomain !== $primaryDomain) {
        $defaults[] = $storefrontDomain;
        $defaults[] = '*.'.$storefrontDomain;
    }
    if ($appUrlHostPort !== '') {
        $appHostOnly = strtolower((string) parse_url('http://'.$appUrlHostPort, PHP_URL_HOST));
        $isLocalAppHost = in_array($appHostOnly, ['localhost', '127.0.0.1', '::1'], true) || str_ends_with($appHostOnly, '.localhost');
        if (! $isProduction || ! $isLocalAppHost) {
            $defaults[] = $appUrlHostPort;
        }
    }
    if (! $isProduction) {
        $defaults = array_merge($defaults, [
            'localhost',
            'localhost:3000',
            'localhost:3001',
            'localhost:3002',
            'localhost:3003',
            '127.0.0.1',
            '127.0.0.1:8000',
            '::1',
        ]);
    }

    $statefulDomains = array_values(array_unique(array_filter($defaults)));
}

return [
    'stateful' => $statefulDomains,

    'guard' => ['web'],

    'expiration' => env('SANCTUM_EXPIRATION') ? (int) env('SANCTUM_EXPIRATION') : null,

    'token_prefix' => env('SANCTUM_TOKEN_PREFIX', 'selfx_'),

    'middleware' => [
        'authenticate_session' => AuthenticateSession::class,
        'encrypt_cookies' => EncryptCookies::class,
        'validate_csrf_token' => VerifyBrowserCsrf::class,
    ],
];
