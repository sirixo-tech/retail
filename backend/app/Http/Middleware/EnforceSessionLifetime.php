<?php

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use App\Support\PlatformConfig;
use App\Support\TenantSettings;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

class EnforceSessionLifetime
{
    public function handle(Request $request, Closure $next): Response
    {
        if ($request->is('api/v1/public/*')
            || $request->is('api/public/*')
            || ! Auth::check()
            || $request->attributes->get('sanctum_authenticated') === true
            || ! $request->hasSession()) {
            return $next($request);
        }

        // FLOW-04: Enforce mandatory 2FA setup gate when tenant policy requires 2FA
        if ((bool) $request->session()->get('auth.must_setup_2fa') === true) {
            $allowedDuring2faSetup = $request->is('api/v1/auth/two-factor*')
                || $request->is('api/v1/auth/*/two-factor*')
                || $request->is('api/v1/auth/logout*')
                || $request->is('api/v1/auth/*/logout')
                || $request->is('api/v1/auth/me')
                || $request->is('api/v1/auth/*/me')
                || $request->is('api/v1/auth/password')
                || $request->is('api/v1/auth/phone/*')
                || $request->is('api/v1/auth/staff/login')
                || $request->is('api/v1/auth/platform/login')
                || $request->is('api/v1/auth/forgot-password')
                || $request->is('api/v1/auth/reset-password');
            if (! $allowedDuring2faSetup) {
                return ApiResponse::error(
                    'auth.two_factor_setup_required',
                    'Your store security policy requires enabling two-factor authentication before continuing.',
                    403,
                );
            }
        }

        $tenantId = (string) ($request->session()->get('tenant_id') ?? '');
        $tenantMinutes = 0;
        if ($tenantId !== '') {
            $tenantProfile = TenantSettings::forTenant($tenantId);
            $tenantMinutes = (int) ($tenantProfile['auth_policy']['session_timeout_minutes'] ?? 0);
        }

        $platformMinutes = (int) (PlatformConfig::all()['security']['session_timeout_minutes'] ?? 0);
        $minutes = $tenantMinutes > 0 ? $tenantMinutes : $platformMinutes;
        $started = $request->session()->get('auth.started_at');

        // SEC-25: Fail closed if absolute session timeout is configured and auth.started_at is missing
        if ($minutes > 0) {
            $expired = ! is_string($started)
                || $started === ''
                || now()->diffInMinutes(Carbon::parse($started), true) >= $minutes;
            if ($expired) {
                Auth::guard('web')->logout();
                $request->session()->invalidate();
                $request->session()->regenerateToken();

                return ApiResponse::error('auth.expired', 'Your session timed out. Sign in again.', 401);
            }
        } elseif (! is_string($started) || $started === '') {
            $request->session()->put('auth.started_at', now()->toIso8601String());
        }

        return $next($request);
    }
}
