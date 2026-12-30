<?php

namespace App\Http\Middleware;

use App\Modules\Identity\Models\User;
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

        $guard = Auth::guard('web');
        $user = $request->user();

        // Fail closed immediately if a previously remembered or active user was disabled/suspended.
        if ($user instanceof User && ($user->status ?? 'active') !== 'active') {
            $guard->logout();
            $user->forceFill(['remember_token' => null])->saveQuietly();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return ApiResponse::error('auth.disabled', 'This account is no longer active.', 401);
        }

        $viaRemember = method_exists($guard, 'viaRemember') && $guard->viaRemember();
        if ($viaRemember) {
            $request->session()->put('auth.remembered', true);
            $request->session()->put('auth.started_at', now()->toIso8601String());

            // Ensure mandatory 2FA setup policy is still enforced when a session is restored via remember cookie.
            if ($user instanceof User && $user->kind === 'staff' && ! $user->two_factor_confirmed_at) {
                $restoredTenantId = (string) ($request->session()->get('tenant_id') ?? '');
                if ($restoredTenantId !== '') {
                    $restoredPolicy = TenantSettings::forTenant($restoredTenantId)['auth_policy'] ?? [];
                    if (($restoredPolicy['require_two_factor'] ?? false) === true) {
                        $request->session()->put('auth.must_setup_2fa', true);
                    }
                }
            }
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

        $isRemembered = (bool) $request->session()->get('auth.remembered', false) || $viaRemember;
        $started = $request->session()->get('auth.started_at');

        // Persistent "Keep me signed in on this device" sessions stay alive until explicit Sign Out,
        // Logout Everywhere, password reset/change, or account suspension.
        if ($isRemembered) {
            if (! is_string($started) || $started === '') {
                $request->session()->put('auth.started_at', now()->toIso8601String());
            }

            return $next($request);
        }

        $tenantId = (string) ($request->session()->get('tenant_id') ?? '');
        $tenantMinutes = 0;
        if ($tenantId !== '') {
            $tenantProfile = TenantSettings::forTenant($tenantId);
            $tenantMinutes = (int) ($tenantProfile['auth_policy']['session_timeout_minutes'] ?? 0);
        }

        $platformMinutes = (int) (PlatformConfig::all()['security']['session_timeout_minutes'] ?? 0);
        $minutes = $tenantMinutes > 0 ? $tenantMinutes : $platformMinutes;

        // SEC-25: Fail closed if absolute session timeout is configured and auth.started_at is missing
        if ($minutes > 0) {
            $expired = ! is_string($started)
                || $started === ''
                || now()->diffInMinutes(Carbon::parse($started), true) >= $minutes;
            if ($expired) {
                $guard->logout();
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
