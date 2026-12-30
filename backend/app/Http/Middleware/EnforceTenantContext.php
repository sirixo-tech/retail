<?php

namespace App\Http\Middleware;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Pos\Models\TerminalDevice;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class EnforceTenantContext
{
    public function __construct(private TenantContext $tenantContext) {}

    public function handle(Request $request, Closure $next): Response
    {
        if ($request->is('api/v1/public/*') || $request->is('api/public/*')) {
            $this->tenantContext->bypass();

            if ($request->hasHeader('Idempotency-Key')) {
                $slug = $request->route('slug');
                if (is_string($slug) && trim($slug) !== '') {
                    $publicStore = Store::resolvePublic($slug);
                    if ($publicStore) {
                        $this->tenantContext->setTenantId((string) $publicStore->tenant_id);
                        $this->tenantContext->setStoreId((string) $publicStore->id);
                    }
                }
            }

            return $next($request);
        }

        if ($request->attributes->get('sanctum_token_invalid') === true) {
            return ApiResponse::error('auth.unauthorized', 'Access token is invalid, expired, or revoked.', 401);
        }

        $user = $request->user();

        // If unauthenticated, allow public/auth routes to handle it
        if (! $user) {
            return $next($request);
        }

        $hasSession = $request->hasSession();

        if ($user instanceof TerminalDevice) {
            if (! $user->isActivelyPaired()) {
                $this->tenantContext->reset();

                return ApiResponse::error(
                    'auth.terminal_unpaired',
                    'This terminal device is unpaired, disconnected, or inactive.',
                    401,
                );
            }

            $effectiveTenantId = (string) $user->tenant_id;
            $effectiveStoreId = (string) $user->store_id;
            if ($effectiveTenantId === '' || $effectiveStoreId === '') {
                $this->tenantContext->reset();

                return ApiResponse::error(
                    'auth.unauthorized',
                    'Terminal device is missing tenant or store assignment.',
                    401,
                );
            }

            $tenantStatus = DB::table('tenants')->where('id', $effectiveTenantId)->value('status');
            if (in_array((string) $tenantStatus, ['suspended', 'archived'], true)) {
                $this->tenantContext->reset();

                return ApiResponse::error(
                    'tenant.suspended',
                    'This workspace is currently suspended. Please contact platform billing support to reactivate.',
                    403,
                );
            }

            $this->tenantContext->setTenantId($effectiveTenantId);
            $this->tenantContext->setStoreId($effectiveStoreId);
            $request->attributes->set('terminal_device', $user);
            $request->attributes->set('terminal_id', (string) $user->id);
            $request->attributes->set('terminal_kind', $user->deviceKind());
            $request->attributes->set('token_tenant_id', $effectiveTenantId);
            $request->attributes->set('token_store_id', $effectiveStoreId);
            $request->attributes->set('token_counter_id', (string) $user->id);

            if ($hasSession) {
                $request->session()->put('tenant_id', $effectiveTenantId);
                $request->session()->put('active_store_id', $effectiveStoreId);
                $request->session()->put('store_id', $effectiveStoreId);
            }

            if ($request->headers->has('X-Store-Id')) {
                $headerStoreId = trim((string) ($request->header('X-Store-Id') ?? ''));
                if ($headerStoreId === '' || ! Str::isUuid($headerStoreId)) {
                    $this->tenantContext->reset();

                    return ApiResponse::error(
                        'validation.invalid_store_header',
                        'Invalid X-Store-Id header. Expected a valid store UUID.',
                        422,
                    );
                }
                if ($headerStoreId !== $effectiveStoreId) {
                    $this->tenantContext->reset();

                    return ApiResponse::error(
                        'permission.branch_denied',
                        'This terminal device is strictly scoped to its paired store branch.',
                        403,
                        ['store_id' => $headerStoreId],
                    );
                }
            }

            return $next($request);
        }

        if ($request->attributes->get('sanctum_authenticated') === true && $hasSession) {
            $tokenTenantId = $request->attributes->get('token_tenant_id');
            $tokenStoreId = $request->attributes->get('token_store_id');
            if (is_string($tokenTenantId) && $tokenTenantId !== '' && ! $request->session()->get('tenant_id')) {
                $request->session()->put('tenant_id', $tokenTenantId);
            }
            if (is_string($tokenStoreId) && $tokenStoreId !== '' && ! $request->session()->get('active_store_id')) {
                $request->session()->put('active_store_id', $tokenStoreId);
                $request->session()->put('store_id', $tokenStoreId);
            }
        }

        if (method_exists($user, 'isPlatform') && $user->isPlatform()) {
            // Platform endpoints always operate cross-tenant; tenant endpoints only scope when actively impersonating
            $isPlatformRoute = $request->is('api/v1/platform/*') || $request->is('api/platform/*');
            $isImpersonating = $hasSession && ! empty($request->session()->get('impersonator_id'));
            $impersonatedTenantId = $hasSession ? $request->session()->get('tenant_id') : null;
            if (! $isPlatformRoute && $isImpersonating && ! empty($impersonatedTenantId)) {
                $this->tenantContext->setTenantId((string) $impersonatedTenantId);
                if ($headerError = $this->applyHeaderStoreContext($request, (string) $impersonatedTenantId, $hasSession)) {
                    return $headerError;
                }
            } else {
                $this->tenantContext->bypass();
            }

            return $next($request);
        }

        if (isset($user->kind) && $user->kind === 'staff') {
            $sessionTenantId = $hasSession ? $request->session()->get('tenant_id') : null;

            // Find all active staff profiles for this user (bypass RLS before tenant context is set)
            $activeTenantIds = $this->tenantContext->withoutTenantScope(fn () => DB::table('staff_profiles')
                ->where('user_id', $user->id)
                ->where('status', 'active')
                ->pluck('tenant_id')
                ->map(fn ($id) => (string) $id)
                ->all());

            if (empty($activeTenantIds)) {
                return ApiResponse::error(
                    'auth.forbidden_tenant',
                    'No active staff profile found for this account.',
                    403
                );
            }

            if (! empty($sessionTenantId)) {
                $sessionTenantId = (string) $sessionTenantId;
                if (! in_array($sessionTenantId, $activeTenantIds, true)) {
                    Log::warning('[SECURITY ALERT] Cross-tenant manipulation detected: User '.$user->id.' attempted access with session tenant '.$sessionTenantId);

                    return ApiResponse::error(
                        'auth.tenant_mismatch',
                        'Tenant context mismatch. Access forbidden.',
                        403
                    );
                }

                $effectiveTenantId = $sessionTenantId;
            } else {
                // If session tenant_id is not yet set, initialize from primary staff profile
                $effectiveTenantId = $activeTenantIds[0];
                if ($hasSession) {
                    $request->session()->put('tenant_id', $effectiveTenantId);
                }
            }

            $tenantStatus = DB::table('tenants')->where('id', $effectiveTenantId)->value('status');
            if (in_array((string) $tenantStatus, ['suspended', 'archived'], true)) {
                $allowedWhileSuspended = $request->is('api/v1/auth/logout')
                    || $request->is('api/v1/auth/me')
                    || $request->is('api/v1/auth/staff/me')
                    || $request->is('api/v1/auth/staff/logout')
                    || $request->is('api/v1/auth/logout-everywhere')
                    || $request->is('api/v1/billing')
                    || $request->is('api/v1/billing/*');
                if (! $allowedWhileSuspended) {
                    return ApiResponse::error(
                        'tenant.suspended',
                        'This workspace is currently suspended. Please contact platform billing support to reactivate.',
                        403
                    );
                }
            }

            $this->tenantContext->setTenantId($effectiveTenantId);

            if ($headerError = $this->applyHeaderStoreContext($request, $effectiveTenantId, $hasSession)) {
                return $headerError;
            }

            if ($this->tenantContext->storeId() === null) {
                $fallbackStoreId = $request->attributes->get('token_store_id')
                    ?: ($hasSession ? ($request->session()->get('active_store_id') ?: $request->session()->get('store_id')) : null);

                // Re-hydrate the default accessible branch when a persistent ("Keep me signed in")
                // remember cookie restores a user into a fresh session without active_store_id.
                if ((! is_string($fallbackStoreId) || $fallbackStoreId === '') && $hasSession) {
                    $assignedIds = app(PermissionResolver::class)->assignedStoreIds(
                        (string) $user->id,
                        $effectiveTenantId,
                        (bool) $request->session()->get('impersonator_id'),
                    );
                    $franchiseStoreIds = DB::table('franchises')
                        ->where('tenant_id', $effectiveTenantId)
                        ->whereNotNull('store_id')
                        ->pluck('store_id')
                        ->map(fn ($id) => (string) $id)
                        ->all();

                    $defaultStore = DB::table('stores')
                        ->where('tenant_id', $effectiveTenantId)
                        ->whereNull('deleted_at')
                        ->where('status', 'active')
                        ->when(! empty($franchiseStoreIds), fn ($q) => $q->whereNotIn('id', $franchiseStoreIds))
                        ->when($assignedIds !== null, fn ($q) => $q->whereIn('id', $assignedIds))
                        ->orderByDesc('is_default')
                        ->orderBy('name')
                        ->value('id');

                    if (is_string($defaultStore) && $defaultStore !== '') {
                        $fallbackStoreId = $defaultStore;
                        $request->session()->put('active_store_id', $fallbackStoreId);
                        $request->session()->put('store_id', $fallbackStoreId);
                    }
                }

                if (is_string($fallbackStoreId) && $fallbackStoreId !== '') {
                    $this->tenantContext->setStoreId($fallbackStoreId);
                }
            }
        }

        return $next($request);
    }

    private function applyHeaderStoreContext(Request $request, string $tenantId, bool $hasSession): ?Response
    {
        if (! $request->headers->has('X-Store-Id')) {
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

        $tokenStoreId = $request->attributes->get('token_store_id');
        if (is_string($tokenStoreId) && $tokenStoreId !== '' && $tokenStoreId !== $headerStoreId) {
            return ApiResponse::error(
                'permission.branch_denied',
                'This access token is scoped to a different store branch.',
                403,
                ['store_id' => $headerStoreId],
            );
        }

        $alreadyValidated = $request->attributes->get('header_store_id') === $headerStoreId
            && $request->attributes->get('header_store_validated_tenant_id') === $tenantId;

        if (! $alreadyValidated) {
            $storeExists = DB::table('stores')
                ->where('id', $headerStoreId)
                ->where('tenant_id', $tenantId)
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
                ->assertStoreAllowed($request, $headerStoreId, $tenantId);
            if ($branchDenied) {
                return $branchDenied;
            }
        }

        $request->attributes->set('header_store_id', $headerStoreId);
        $request->attributes->set('header_store_validated_tenant_id', $tenantId);
        $this->tenantContext->setStoreId($headerStoreId);

        if ($hasSession) {
            $request->session()->put('active_store_id', $headerStoreId);
            $request->session()->put('store_id', $headerStoreId);
        }

        return null;
    }

    public function terminate(Request $request, Response $response): void
    {
        try {
            $this->tenantContext->reset();
        } catch (\Throwable $e) {
            if (! str_contains($e->getMessage(), '25P02') && (string) $e->getCode() !== '25P02') {
                throw $e;
            }
        }
    }
}
