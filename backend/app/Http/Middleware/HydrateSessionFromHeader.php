<?php

namespace App\Http\Middleware;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Pos\Models\TerminalDevice;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Cookie\CookieValuePrefix;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\Response;

/**
 * Dual-accept authentication hydrator (W2.1):
 * 1. Primary: Laravel Sanctum Bearer tokens (`Authorization: Bearer <id>|<token>`),
 *    with instant DB revocation, expiration, and scoped tenant/store/counter abilities.
 * 2. Legacy (1-release deprecation window): 40-char session ID via `X-Session-Id` or `Bearer`.
 */
class HydrateSessionFromHeader
{
    public function handle(Request $request, Closure $next): Response
    {
        $bearer = $request->bearerToken();

        // 1. Sanctum personal access token (contains '|' delimiter)
        if ($bearer !== null && str_contains($bearer, '|') && Schema::hasTable('personal_access_tokens')) {
            $accessToken = PersonalAccessToken::findToken($bearer);
            if ($accessToken) {
                $expired = $accessToken->expires_at !== null && $accessToken->expires_at->isPast();
                $tokenable = ! $expired
                    ? app(TenantContext::class)->withoutTenantScope(static fn () => $accessToken->tokenable)
                    : null;

                // Dedicated TerminalDevice Authenticatable path (SEC-03)
                if ($tokenable instanceof TerminalDevice) {
                    if (! $tokenable->isActivelyPaired()) {
                        app(TenantContext::class)->reset();
                        Auth::guard('web')->forgetUser();
                        $request->attributes->set('sanctum_token_invalid', true);
                        $request->cookies->remove((string) config('session.cookie'));

                        return ApiResponse::error(
                            'auth.terminal_unpaired',
                            'This terminal device is unpaired, disconnected, or inactive.',
                            401,
                        );
                    }

                    $deviceKind = $tokenable->deviceKind();
                    $tenantId = (string) $tokenable->tenant_id;
                    $storeId = (string) $tokenable->store_id;
                    $terminalId = (string) $tokenable->id;

                    $abilities = is_array($accessToken->abilities) ? $accessToken->abilities : [];
                    foreach ($abilities as $ability) {
                        if (is_string($ability) && str_starts_with($ability, 'tenant:') && substr($ability, 7) !== $tenantId) {
                            app(TenantContext::class)->reset();

                            return ApiResponse::error('auth.unauthorized', 'Terminal token tenant scope mismatch.', 401);
                        }
                        if (is_string($ability) && str_starts_with($ability, 'store:') && substr($ability, 6) !== $storeId) {
                            app(TenantContext::class)->reset();

                            return ApiResponse::error('auth.unauthorized', 'Terminal token store scope mismatch.', 401);
                        }
                    }

                    if (method_exists($tokenable, 'withAccessToken')) {
                        $tokenable->withAccessToken($accessToken);
                    }

                    $tenantContext = app(TenantContext::class);
                    if ($tenantId !== '') {
                        $tenantContext->setTenantId($tenantId);
                    }
                    if ($storeId !== '') {
                        $tenantContext->setStoreId($storeId);
                    }

                    $request->attributes->set('terminal_device', $tokenable);
                    $request->attributes->set('terminal_id', $terminalId);
                    $request->attributes->set('terminal_kind', $deviceKind);
                    $request->attributes->set('device_token_kind', $deviceKind === 'kiosk' ? 'kiosk' : 'pos_terminal');
                    $request->attributes->set('sanctum_token', $accessToken);
                    $request->attributes->set('sanctum_authenticated', true);
                    $request->attributes->set('auth_via_bearer_token', true);
                    $request->attributes->set('token_tenant_id', $tenantId);
                    $request->attributes->set('token_store_id', $storeId);
                    $request->attributes->set('token_counter_id', $terminalId);

                    if ($deviceKind === 'kiosk' && ! $this->isAllowedKioskPath($request)) {
                        $tenantContext->reset();

                        return ApiResponse::error(
                            'permission.device_scope_denied',
                            'Kiosk device tokens can only access kiosk endpoints.',
                            403,
                        );
                    }

                    if ($deviceKind === 'pos' && $this->isForbiddenPosDevicePath($request)) {
                        $tenantContext->reset();

                        return ApiResponse::error(
                            'permission.device_scope_denied',
                            'POS terminal device tokens cannot access owner or administrative endpoints.',
                            403,
                        );
                    }

                    if ($deviceKind === 'pos') {
                        $tokenable->enablePosRouteKindCompatibility();
                    }

                    Auth::guard('web')->setUser($tokenable);
                    $request->setUserResolver(static fn () => $tokenable);

                    if ($headerError = $this->resolveHeaderStoreContext($request, $tokenable)) {
                        $tenantContext->reset();
                        Auth::guard('web')->forgetUser();

                        return $headerError;
                    }

                    try {
                        $accessToken->forceFill(['last_used_at' => now()])->save();
                    } catch (\Throwable) {
                        // Best-effort touch
                    }

                    try {
                        return $next($request);
                    } finally {
                        Auth::guard('web')->forgetUser();
                    }
                }

                // Human User (and legacy User-backed device tokens for backwards compatibility)
                if ($tokenable && ($tokenable->status ?? 'active') === 'active') {
                    if (method_exists($tokenable, 'withAccessToken')) {
                        $tokenable->withAccessToken($accessToken);
                    }
                    Auth::guard('web')->setUser($tokenable);
                    $request->setUserResolver(static fn () => $tokenable);
                    $request->attributes->set('sanctum_token', $accessToken);
                    $request->attributes->set('sanctum_authenticated', true);
                    $request->attributes->set('auth_via_bearer_token', true);

                    // Hydrate scoped tenant/store abilities from the token
                    $abilities = is_array($accessToken->abilities) ? $accessToken->abilities : [];
                    $hasWildcard = in_array('*', $abilities, true);
                    $isKioskDevice = in_array('device:kiosk', $abilities, true)
                        || (in_array('kiosk:order', $abilities, true) && ! $hasWildcard);
                    $isPosTerminalDevice = in_array('device:pos_terminal', $abilities, true);

                    if ($isKioskDevice) {
                        $request->attributes->set('device_token_kind', 'kiosk');
                    } elseif ($isPosTerminalDevice) {
                        $request->attributes->set('device_token_kind', 'pos_terminal');
                    }

                    foreach ($abilities as $ability) {
                        if (is_string($ability) && str_starts_with($ability, 'tenant:')) {
                            $tenantId = substr($ability, 7);
                            if ($tenantId !== '') {
                                $request->attributes->set('token_tenant_id', $tenantId);
                                app(TenantContext::class)->setTenantId($tenantId);
                            }
                        } elseif (is_string($ability) && str_starts_with($ability, 'store:')) {
                            $storeId = substr($ability, 6);
                            if ($storeId !== '') {
                                $request->attributes->set('token_store_id', $storeId);
                                app(TenantContext::class)->setStoreId($storeId);
                            }
                        } elseif (is_string($ability) && str_starts_with($ability, 'counter:')) {
                            $counterId = substr($ability, 8);
                            if ($counterId !== '') {
                                $request->attributes->set('token_counter_id', $counterId);
                            }
                        }
                    }

                    // SEC-03: Block restricted kiosk device tokens from general staff/admin routes
                    if ($isKioskDevice && ! $this->isAllowedKioskPath($request)) {
                        app(TenantContext::class)->reset();

                        return ApiResponse::error(
                            'permission.device_scope_denied',
                            'Kiosk device tokens can only access kiosk endpoints.',
                            403,
                        );
                    }

                    // Resolve & enforce X-Store-Id branch header context for authenticated tenant Bearer calls
                    if ($headerError = $this->resolveHeaderStoreContext($request, $tokenable)) {
                        app(TenantContext::class)->reset();

                        return $headerError;
                    }

                    // Update last_used_at safely without breaking read-only transactions
                    try {
                        $accessToken->forceFill(['last_used_at' => now()])->save();
                    } catch (\Throwable) {
                        // Best-effort touch
                    }

                    return $next($request);
                }
            }

            // Invalid/revoked/expired Sanctum token must NOT fall through to a stale cookie session (SEC-13)
            $request->attributes->set('sanctum_token_invalid', true);
            $request->cookies->remove((string) config('session.cookie'));

            return $next($request);
        }

        // 2. Legacy 40-char session ID hydration (deprecated; retained for 1 Flutter release cycle)
        $sessionCookie = (string) config('session.cookie');
        $sessionId = null;

        if ($request->hasHeader('X-Session-Id')) {
            $sessionId = (string) $request->header('X-Session-Id');
        } elseif ($bearer !== null) {
            $sessionId = $bearer;
        }

        if ($sessionId !== null && preg_match('/^[a-zA-Z0-9]{40}$/', $sessionId)) {
            $request->attributes->set('auth_via_bearer_token', true);
            try {
                $encrypter = app('encrypter');
                $prefix = CookieValuePrefix::create($sessionCookie, $encrypter->getKey());
                $encrypted = $encrypter->encrypt($prefix.$sessionId, false);
                $request->cookies->set($sessionCookie, $encrypted);
            } catch (\Throwable) {
                $request->cookies->set($sessionCookie, $sessionId);
            }
        }

        return $next($request);
    }

    private function resolveHeaderStoreContext(Request $request, object $tokenable): ?Response
    {
        if (! $request->headers->has('X-Store-Id')
            || $request->is('api/v1/public/*')
            || $request->is('api/public/*')
        ) {
            return null;
        }

        if (method_exists($tokenable, 'isPlatform') && $tokenable->isPlatform()) {
            return null;
        }

        $headerStoreId = trim((string) ($request->header('X-Store-Id') ?? ''));
        if ($headerStoreId === '' || ! Str::isUuid($headerStoreId)) {
            return ApiResponse::error(
                'validation.invalid_store_header',
                'Invalid X-Store-Id header. Expected a valid store UUID.',
                422,
            );
        }

        if ($tokenable instanceof TerminalDevice) {
            $pairedStoreId = (string) $tokenable->store_id;
            if ($pairedStoreId === '' || $pairedStoreId !== $headerStoreId) {
                return ApiResponse::error(
                    'permission.branch_denied',
                    'This terminal device is strictly scoped to its paired store branch.',
                    403,
                    ['store_id' => $headerStoreId],
                );
            }

            $request->attributes->set('header_store_id', $headerStoreId);
            $request->attributes->set('header_store_validated_tenant_id', (string) $tokenable->tenant_id);
            app(TenantContext::class)->setStoreId($headerStoreId);

            return null;
        }

        $tokenStoreId = $request->attributes->get('token_store_id');
        if (is_string($tokenStoreId) && $tokenStoreId !== '' && $tokenStoreId !== $headerStoreId) {
            return ApiResponse::error(
                'permission.branch_denied',
                'This access token is scoped to a different store branch.',
                403,
                ['store_id' => $headerStoreId],
            );
        }

        $tokenTenantId = $request->attributes->get('token_tenant_id');
        if (! is_string($tokenTenantId) || $tokenTenantId === '') {
            // Defer tenant-scoped store lookup to EnforceTenantContext once tenant is resolved from staff_profiles
            return null;
        }

        $storeExists = DB::table('stores')
            ->where('id', $headerStoreId)
            ->where('tenant_id', $tokenTenantId)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->exists();

        if (! $storeExists) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to access this store branch.',
                403,
                ['store_id' => $headerStoreId],
            );
        }

        $branchDenied = app(PermissionResolver::class)
            ->assertStoreAllowed($request, $headerStoreId, $tokenTenantId);
        if ($branchDenied) {
            return $branchDenied;
        }

        $request->attributes->set('header_store_id', $headerStoreId);
        $request->attributes->set('header_store_validated_tenant_id', $tokenTenantId);
        app(TenantContext::class)->setStoreId($headerStoreId);
        if ($request->hasSession()) {
            $request->session()->put('active_store_id', $headerStoreId);
            $request->session()->put('store_id', $headerStoreId);
        }

        return null;
    }

    private function isAllowedKioskPath(Request $request): bool
    {
        $path = ltrim($request->path(), '/');

        return str_starts_with($path, 'api/v1/kiosk/')
            || $path === 'api/v1/kiosk'
            || str_starts_with($path, 'api/v1/org-kiosk/')
            || $path === 'api/v1/org-kiosk'
            || $path === 'api/v1/pos/terminal/token/refresh'
            || str_starts_with($path, 'api/v1/public/');
    }

    private function isForbiddenPosDevicePath(Request $request): bool
    {
        $path = ltrim($request->path(), '/');

        $blockedPrefixes = [
            'api/v1/platform',
            'api/platform',
            'api/v1/billing',
            'api/v1/organization',
            'api/v1/franchises',
            'api/v1/staff',
            'api/v1/roles',
            'api/v1/hrm',
            'api/v1/tenant',
            'api/v1/settings',
            'api/v1/integrations',
            'api/v1/ai',
            'api/v1/auth/staff/me',
            'api/v1/auth/me',
            'api/v1/auth/password',
            'api/v1/auth/staff/password',
            'api/v1/auth/account',
            'api/v1/auth/two-factor',
            'api/v1/auth/tokens',
            'api/v1/auth/logo',
            'api/v1/auth/context',
            'api/v1/auth/switch-store',
            'api/v1/auth/select-branch',
            'api/v1/auth/impersonation',
        ];

        foreach ($blockedPrefixes as $prefix) {
            if ($path === $prefix || str_starts_with($path, $prefix.'/')) {
                return true;
            }
        }

        return preg_match('#^api/v1/stores/[^/]+/switch$#', $path) === 1;
    }
}
