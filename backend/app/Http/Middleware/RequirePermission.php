<?php

namespace App\Http\Middleware;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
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

        $routeStore = $request->route('store')
            ?? $request->route('storeId')
            ?? $request->route('warehouse')
            ?? $request->route('warehouseId');
        $routeStoreId = $routeStore instanceof Store
            ? (string) $routeStore->id
            : (is_string($routeStore) && trim($routeStore) !== '' ? trim($routeStore) : null);

        $explicitTargets = $this->extractExplicitStoreTargets($request, $routeStoreId);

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
        if (is_string($tokenStoreId) && $tokenStoreId !== '') {
            foreach ($explicitTargets as $targetRef) {
                if (strtoupper($targetRef) === 'ALL' || $targetRef !== $tokenStoreId) {
                    return ApiResponse::error(
                        'permission.branch_denied',
                        'This device token is scoped to a different store branch.',
                        403,
                        ['store_id' => $targetRef],
                    );
                }
            }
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

        // Branch-scoped staff AuthZ (AUTHZ-02 / CRIT-08): inspect route {store}/{warehouse}
        // AND explicit query/body store_id / warehouse_id / branch_id (including store_id=ALL).
        if (! $isImpersonating && $explicitTargets !== [] && ! (method_exists($user, 'isPlatform') && $user->isPlatform())) {
            $assignedBranches = $this->resolver->allowedStoreIds($user, (string) $tenantId, false);
            if ($assignedBranches !== null) {
                foreach ($explicitTargets as $targetRef) {
                    if (! $this->isTargetAllowedForBranches((string) $tenantId, $targetRef, $assignedBranches)) {
                        return ApiResponse::error(
                            'permission.branch_denied',
                            'You do not have permission to access this store branch.',
                            403,
                            ['store_id' => $targetRef],
                        );
                    }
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

    /**
     * Collect all explicitly supplied store/warehouse identifiers from route, query, and body.
     *
     * @return list<string>
     */
    private function extractExplicitStoreTargets(Request $request, ?string $routeStoreId): array
    {
        $targets = [];
        if ($routeStoreId !== null && $routeStoreId !== '') {
            $targets[] = $routeStoreId;
        }

        foreach (['store_id', 'warehouse_id', 'branch_id'] as $param) {
            $qVal = $request->query($param);
            if (is_string($qVal) && trim($qVal) !== '') {
                $targets[] = trim($qVal);
            }

            if (! $request->isMethod('GET') && ! $request->isMethod('HEAD')) {
                $bVal = $request->input($param);
                if (is_string($bVal) && trim($bVal) !== '') {
                    $targets[] = trim($bVal);
                }
            }
        }

        return array_values(array_unique($targets));
    }

    /**
     * Check whether an explicit store/warehouse target is permitted for a branch-scoped user.
     * Rejects `ALL` and any store/warehouse outside `$assignedBranches`.
     *
     * @param  list<string>  $assignedBranches
     */
    private function isTargetAllowedForBranches(string $tenantId, string $targetRef, array $assignedBranches): bool
    {
        $trimmed = trim($targetRef);
        if ($trimmed === '') {
            return true;
        }

        if ($assignedBranches === [] || strtoupper($trimmed) === 'ALL') {
            return false;
        }

        if (Str::isUuid($trimmed)) {
            return in_array($trimmed, $assignedBranches, true);
        }

        // Non-UUID store identifier (e.g. branch code, name, or public_slug)
        $matchedIds = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($trimmed): void {
                $q->where('code', $trimmed)
                    ->orWhere('name', $trimmed)
                    ->orWhere('public_slug', $trimmed);
            })
            ->pluck('id')
            ->map(static fn ($id): string => (string) $id)
            ->all();

        if ($matchedIds === []) {
            return false;
        }

        return array_intersect($matchedIds, $assignedBranches) !== [];
    }
}
