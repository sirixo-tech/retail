<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Http\Request;

/**
 * Enforces CSRF protection for browser cookie-authenticated mutations on /api/v1/*
 * while exempting stateless Bearer-token API clients (Sanctum mobile/device/agent),
 * inbound third-party webhooks, and public/login endpoints.
 */
class VerifyBrowserCsrf extends PreventRequestForgery
{
    /**
     * @var array<int, string>
     */
    protected $except = [
        'api/v1/public/*',
        'api/public/*',
        'api/v1/webhooks/*',
        'api/v1/auth/platform/login',
        'api/v1/auth/staff/login',
        'api/v1/auth/platform/two-factor/challenge',
        'api/v1/auth/staff/two-factor/challenge',
        'api/v1/auth/register-tenant',
        'api/v1/auth/email/verify',
        'api/v1/auth/phone/*',
        'api/v1/auth/google/*',
        'api/v1/auth/forgot-password',
        'api/v1/auth/reset-password',
        'api/v1/auth/impersonation/accept',
        'api/v1/franchise-portal/*',
        'api/v1/customer-portal/*',
        'api/v1/driver/*',
        'api/v1/driver-pwa/*',
        'api/v1/staff-qr/*',
        'api/v1/public/portals/*',
        // Note: `api/v1/kiosk/*` is NOT wildcard-exempt because cookie-authenticated POS browser routes
        // like `POST /api/v1/kiosk/validate-qr` require CSRF protection. Paired Kiosk device Sanctum
        // Bearer tokens bypass CSRF automatically via `auth_via_bearer_token === true` in `inExceptArray()`.
        'api/v1/org-kiosk/*',
        'api/v1/agent/*',
    ];

    /**
     * Allow tests to explicitly force CSRF verification even inside PHPUnit.
     */
    public static bool $enforceInTests = false;

    protected function runningUnitTests(): bool
    {
        if (self::$enforceInTests) {
            return false;
        }

        return parent::runningUnitTests();
    }

    /**
     * Stateless Authorization: Bearer clients (Sanctum personal access tokens / mobile POS /
     * Kiosk App / Print Agent) are immune to cookie-based CSRF ONLY when HydrateSessionFromHeader
     * confirmed authentication via a valid non-cookie bearer token (SEC-13).
     */
    protected function inExceptArray($request): bool
    {
        if ($request instanceof Request && $request->attributes->get('auth_via_bearer_token') === true) {
            return true;
        }

        return parent::inExceptArray($request);
    }

    public function handle($request, Closure $next)
    {
        return parent::handle($request, $next);
    }
}
