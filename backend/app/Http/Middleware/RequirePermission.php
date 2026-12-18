<?php

namespace App\Http\Middleware;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\Response;

class RequirePermission
{
    public function __construct(
        private PermissionResolver $resolver,
        private TenantContext $tenantContext,
    ) {}

    public function handle(Request $request, Closure $next, string ...$permissions): Response
    {
        $user = $request->user();
        if (! $user) {
            return ApiResponse::error('auth.unauthorized', 'Authentication required.', 401);
        }

        if (method_exists($user, 'isPlatform') && $user->isPlatform()) {
            $impersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
            if (! $impersonating) {
                return ApiResponse::error(
                    'permission.denied',
                    'Your assigned role does not have permission to perform this action.',
                    403,
                );
            }
        }

        $hasSession = $request->hasSession();
        $tenantId = ($hasSession ? $request->session()->get('tenant_id') : null) ?: $this->tenantContext->getTenantId();
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $required = [];
        foreach ($permissions as $entry) {
            foreach (explode(',', $entry) as $part) {
                $trimmed = trim($part);
                if ($trimmed !== '') {
                    $required[] = $trimmed;
                }
            }
        }

        $routeStore = $request->route('store') ?? $request->route('storeId');
        $routeStoreId = $routeStore instanceof Store
            ? (string) $routeStore->id
            : (is_string($routeStore) && trim($routeStore) !== '' ? trim($routeStore) : null);

        $tokenStoreId = $request->attributes->get('token_store_id');
        $tokenTenantId = $request->attributes->get('token_tenant_id');
        $accessToken = $request->attributes->get('sanctum_token');
        $deviceTokenKind = $request->attributes->get('device_token_kind');

        // SEC-03: Block restricted kiosk device tokens from general staff/admin permissioned routes
        if ($deviceTokenKind === 'kiosk') {
            return ApiResponse::error(
                'permission.device_scope_denied',
                'Kiosk device tokens cannot access staff API endpoints.',
                403,
            );
        }

        // SEC-03 / SEC-24: Enforce tenant/store pinning and explicit Sanctum token abilities when not wildcard '*'
        if (is_string($tokenTenantId) && $tokenTenantId !== '' && $tokenTenantId !== (string) $tenantId) {
            return ApiResponse::error(
                'permission.denied',
                'This token is scoped to a different store tenant.',
                403,
            );
        }
        if (is_string($tokenStoreId) && $tokenStoreId !== '' && $routeStoreId !== null && $tokenStoreId !== $routeStoreId) {
            return ApiResponse::error(
                'permission.branch_denied',
                'This device token is scoped to a different store branch.',
                403,
                ['store_id' => $routeStoreId],
            );
        }

        $effectiveRequired = $required;
        if ($accessToken instanceof PersonalAccessToken && ! $accessToken->can('*')) {
            if ($required !== []) {
                $effectiveRequired = array_values(array_filter(
                    $required,
                    static fn (string $perm): bool => $accessToken->can($perm),
                ));
                if ($effectiveRequired === []) {
                    return ApiResponse::error(
                        'permission.token_scope_denied',
                        'This token does not have the required permission scope for this action.',
                        403,
                        ['required' => $required],
                    );
                }
            }
        }

        $activeStoreId = $routeStoreId
            ?: (is_string($tokenStoreId) && $tokenStoreId !== '' ? $tokenStoreId : null)
            ?: ($hasSession ? ($request->session()->get('active_store_id') ?: null) : null);
        $isImpersonating = $hasSession && (bool) $request->session()->get('impersonator_id');

        // Branch-scoped staff AuthZ (AUTHZ-02): if a non-owner staff member's role assignments
        // are pinned to specific branches (`model_has_roles.store_id IS NOT NULL`), block cross-branch access.
        if (! $isImpersonating && $routeStoreId !== null && ! (method_exists($user, 'isPlatform') && $user->isPlatform())) {
            $roleName = $this->resolver->roleForUser((string) $user->id, (string) $tenantId);
            if (! in_array($roleName, ['owner', 'platform'], true)) {
                $assignedBranches = DB::table('model_has_roles')
                    ->where('model_id', (string) $user->id)
                    ->where('tenant_id', (string) $tenantId)
                    ->pluck('store_id');

                $hasTenantWideRole = $assignedBranches->contains(fn ($s) => $s === null || $s === '');
                $explicitBranches = $assignedBranches
                    ->filter(fn ($s) => is_string($s) && $s !== '')
                    ->values()
                    ->all();

                if (! $hasTenantWideRole && $explicitBranches !== [] && ! in_array($routeStoreId, $explicitBranches, true)) {
                    return ApiResponse::error(
                        'permission.branch_denied',
                        'You do not have permission to access this store branch.',
                        403,
                        ['store_id' => $routeStoreId],
                    );
                }
            }
        }

        if (! $this->resolver->hasAny(
            (string) $user->id,
            (string) $tenantId,
            $effectiveRequired,
            $activeStoreId ? (string) $activeStoreId : null,
            $isImpersonating,
        )) {
            return ApiResponse::error(
                'permission.denied',
                'Your assigned role does not have permission to perform this action.',
                403,
                ['required' => $required],
            );
        }

        return $next($request);
    }
}
