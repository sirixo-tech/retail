<?php

namespace App\Modules\Identity\Support;

use App\Modules\Pos\Models\TerminalDevice;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use Illuminate\Contracts\Auth\Authenticatable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class PermissionResolver
{
    private function resolveTerminalDevice(string $actorId, string $tenantId): ?TerminalDevice
    {
        if ($actorId === '') {
            return null;
        }

        $req = function_exists('request') ? request() : null;
        if ($req instanceof Request) {
            $reqUser = $req->user();
            if ($reqUser instanceof TerminalDevice && (string) $reqUser->id === $actorId) {
                if ($tenantId === '' || (string) $reqUser->tenant_id === $tenantId) {
                    return $reqUser;
                }

                return null;
            }
        }

        if (DB::table('users')->where('id', $actorId)->exists()) {
            return null;
        }

        $query = TerminalDevice::query()->where('id', $actorId);
        if ($tenantId !== '') {
            $query->where('tenant_id', $tenantId);
        }

        return $query->first();
    }

    /**
     * Resolve effective permissions for any Authenticatable actor (User or TerminalDevice).
     *
     * @return list<string>
     */
    public function permissionsFor(
        Authenticatable $actor,
        string $tenantId,
        ?string $activeStoreId = null,
        bool $isImpersonating = false,
    ): array {
        if ($actor instanceof TerminalDevice) {
            if (! $actor->isActivelyPaired()) {
                return [];
            }
            if ($tenantId !== '' && (string) $actor->tenant_id !== $tenantId) {
                return [];
            }
            if ($activeStoreId !== null && $activeStoreId !== '' && (string) $actor->store_id !== $activeStoreId) {
                return [];
            }

            return $actor->allowedPermissions();
        }

        return $this->permissionsForUser(
            (string) $actor->getAuthIdentifier(),
            $tenantId,
            $activeStoreId,
            $isImpersonating,
        );
    }

    public function hasPermission(
        Authenticatable $actor,
        string $permission,
        string $tenantId,
        ?string $activeStoreId = null,
        bool $isImpersonating = false,
    ): bool {
        $perm = trim($permission);
        if ($perm === '') {
            return false;
        }

        if ($actor instanceof TerminalDevice) {
            if (! $actor->isActivelyPaired()) {
                return false;
            }
            if ($tenantId !== '' && (string) $actor->tenant_id !== $tenantId) {
                return false;
            }
            if ($activeStoreId !== null && $activeStoreId !== '' && (string) $actor->store_id !== $activeStoreId) {
                return false;
            }

            return $actor->hasDevicePermission($perm);
        }

        return $this->hasAny(
            (string) $actor->getAuthIdentifier(),
            $tenantId,
            [$perm],
            $activeStoreId,
            $isImpersonating,
        );
    }

    /**
     * Returns allowed store UUIDs for an Authenticatable actor, strictly pinning TerminalDevice
     * principals to their single paired store.
     *
     * @return list<string>|null
     */
    public function allowedStoreIds(
        Authenticatable $actor,
        string $tenantId,
        ?bool $isImpersonating = null,
    ): ?array {
        if ($actor instanceof TerminalDevice) {
            if ($tenantId !== '' && (string) $actor->tenant_id !== $tenantId) {
                return [];
            }

            return [(string) $actor->store_id];
        }

        return $this->assignedStoreIds((string) $actor->getAuthIdentifier(), $tenantId, $isImpersonating);
    }

    public function roleForUser(string $userId, string $tenantId): ?string
    {
        $terminal = $this->resolveTerminalDevice($userId, $tenantId);
        if ($terminal !== null) {
            return $terminal->deviceKind() === 'kiosk' ? 'kiosk_terminal' : 'pos_terminal';
        }
        $role = DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.model_id', $userId)
            ->where('model_has_roles.tenant_id', $tenantId)
            ->value('roles.name');

        if (is_string($role) && $role !== '') {
            return strtolower(trim($role));
        }

        $user = DB::table('users')
            ->where('id', $userId)
            ->first(['kind', 'email']);

        if (! $user) {
            return null;
        }

        if ($user->kind === 'platform') {
            return 'platform';
        }

        if ($user->kind === 'tenant') {
            return 'owner';
        }

        if (! empty($user->email) && $tenantId !== '') {
            $tenantEmail = DB::table('tenants')
                ->where('id', $tenantId)
                ->value('email');
            if ($tenantEmail && strtolower(trim((string) $user->email)) === strtolower(trim((string) $tenantEmail))) {
                return 'owner';
            }
        }

        return null;
    }

    /**
     * Returns expanded allowed keys when Organization Governance imposes a hard ceiling,
     * or null when unrestricted.
     *
     * @return list<string>|null
     */
    public function tenantAllowedCeiling(string $tenantId): ?array
    {
        if ($tenantId === '') {
            return null;
        }

        $tenant = DB::table('tenants')->where('id', $tenantId)->first(['organization_id', 'settings']);
        if (! $tenant || empty($tenant->organization_id)) {
            return null;
        }

        $raw = $tenant->settings;
        $settings = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : []);
        $gov = is_array($settings['org_governance'] ?? null) ? $settings['org_governance'] : [];

        if (($gov['allow_all_permissions'] ?? true) !== false) {
            return null;
        }

        $allowed = array_values(array_filter(array_map('strval', (array) ($gov['allowed_permissions'] ?? []))));

        return PermissionCatalog::expandAliases($allowed, true);
    }

    /**
     * Resolve effective expanded permissions for a user in a tenant context.
     *
     * @return list<string>
     */
    public function permissionsForUser(
        string $userId,
        string $tenantId,
        ?string $activeStoreId = null,
        bool $isImpersonating = false,
    ): array {
        $terminal = $this->resolveTerminalDevice($userId, $tenantId);
        if ($terminal !== null) {
            return $this->permissionsFor($terminal, $tenantId, $activeStoreId, false);
        }

        $role = $this->roleForUser($userId, $tenantId);

        if ($role === 'platform' || $role === 'owner') {
            $permissions = PermissionCatalog::expandAliases(
                array_merge(['*'], PermissionCatalog::allKeys()),
                true,
            );
        } elseif ($role === null) {
            // Decision #16: Fail closed when a staff user has zero assigned roles (Pending Role Assignment).
            return [];
        } else {
            $effectiveRole = $role;
            $configuredPerms = null;

            if ($activeStoreId) {
                $activeStore = Store::query()
                    ->where('id', $activeStoreId)
                    ->where('tenant_id', $tenantId)
                    ->first();
                $rolePermsMap = is_array($activeStore?->settings['role_permissions'] ?? null)
                    ? $activeStore->settings['role_permissions']
                    : null;
                if ($rolePermsMap !== null && array_key_exists($effectiveRole, $rolePermsMap) && is_array($rolePermsMap[$effectiveRole])) {
                    $configuredPerms = $rolePermsMap[$effectiveRole];
                }
            }

            if ($configuredPerms === null && $tenantId !== '') {
                $defaultStore = Store::query()
                    ->where('tenant_id', $tenantId)
                    ->orderByDesc('is_default')
                    ->first();
                $defaultPermsMap = is_array($defaultStore?->settings['role_permissions'] ?? null)
                    ? $defaultStore->settings['role_permissions']
                    : null;
                if ($defaultPermsMap !== null && array_key_exists($effectiveRole, $defaultPermsMap) && is_array($defaultPermsMap[$effectiveRole])) {
                    $configuredPerms = $defaultPermsMap[$effectiveRole];
                }
            }

            if ($configuredPerms !== null) {
                $rawPerms = $configuredPerms;
            } else {
                $rawPerms = PermissionCatalog::defaultRolePermissions()[$effectiveRole] ?? [
                    'pos.sell',
                    'catalog.view',
                    'orders.view',
                    'customers.view',
                ];
            }

            $permissions = PermissionCatalog::expandAliases(array_map('strval', $rawPerms), true);
        }

        if (! $isImpersonating && $tenantId !== '') {
            $ceiling = $this->tenantAllowedCeiling($tenantId);
            if ($ceiling !== null) {
                $permissions = array_values(array_filter(
                    $permissions,
                    static fn (string $perm): bool => $perm !== '*' && in_array($perm, $ceiling, true)
                ));
            }
        }

        return array_values(array_unique($permissions));
    }

    /**
     * Check whether the user holds at least one of the required permission keys (or '*').
     *
     * @param  list<string>  $required
     */
    public function hasAny(
        string $userId,
        string $tenantId,
        array $required,
        ?string $activeStoreId = null,
        bool $isImpersonating = false,
    ): bool {
        $terminal = $this->resolveTerminalDevice($userId, $tenantId);
        if ($terminal !== null) {
            if (! $terminal->isActivelyPaired()) {
                return false;
            }
            if ($activeStoreId !== null && $activeStoreId !== '' && (string) $terminal->store_id !== $activeStoreId) {
                return false;
            }
            if ($required === []) {
                return true;
            }
            foreach ($required as $perm) {
                if (is_string($perm) && $terminal->hasDevicePermission($perm)) {
                    return true;
                }
            }

            return false;
        }

        if ($required === [] || in_array('*', $required, true)) {
            return true;
        }

        $granted = $this->permissionsForUser($userId, $tenantId, $activeStoreId, $isImpersonating);
        if (in_array('*', $granted, true)) {
            return true;
        }

        $needed = PermissionCatalog::expandAliases($required, false);

        return array_intersect($needed, $granted) !== [];
    }

    /**
     * Returns distinct assigned store/warehouse UUIDs when a staff member is location-scoped
     * via `model_has_roles.store_id`, `[]` (fail-closed: zero branch access) when a non-owner,
     * non-platform staff user has zero role assignments, or `null` when unrestricted (platform
     * admin, impersonating, tenant owner, or holding any tenant-wide role row where
     * `store_id IS NULL` / `''`).
     *
     * @return list<string>|null
     */
    public function assignedStoreIds(string $userId, string $tenantId, ?bool $isImpersonating = null): ?array
    {
        if ($userId === '' || $tenantId === '') {
            return null;
        }

        $terminal = $this->resolveTerminalDevice($userId, $tenantId);
        if ($terminal !== null) {
            return $this->allowedStoreIds($terminal, $tenantId, false);
        }

        $impersonating = $isImpersonating;
        if ($impersonating === null) {
            $req = function_exists('request') ? request() : null;
            $impersonating = ($req instanceof Request && $req->hasSession())
                ? (bool) $req->session()->get('impersonator_id')
                : false;
        }
        if ($impersonating) {
            return null;
        }

        $userKind = DB::table('users')->where('id', $userId)->value('kind');
        if ($userKind === 'platform') {
            return null;
        }

        $role = $this->roleForUser($userId, $tenantId);
        if (in_array($role, ['owner', 'platform'], true)) {
            return null;
        }

        $rows = DB::table('model_has_roles')
            ->where('model_id', $userId)
            ->where('tenant_id', $tenantId)
            ->pluck('store_id');

        if ($rows->isEmpty()) {
            // CRIT-08: Fail closed for non-owner, non-platform staff with zero role assignments
            return [];
        }

        if ($rows->contains(static fn ($s): bool => $s === null || trim((string) $s) === '')) {
            return null;
        }

        $explicit = $rows
            ->map(static fn ($s): string => trim((string) $s))
            ->filter(static fn (string $s): bool => $s !== '')
            ->unique()
            ->values()
            ->all();

        return $explicit === [] ? [] : $explicit;
    }

    /**
     * Convenience wrapper to extract assignedStoreIds directly from an HTTP request.
     *
     * @return list<string>|null
     */
    public function assignedStoreIdsForRequest(Request $request, ?string $tenantId = null): ?array
    {
        $user = $request->user();
        if (! $user) {
            return null;
        }
        $resolvedTenantId = trim((string) ($tenantId
            ?: $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: ''));
        if ($user instanceof TerminalDevice) {
            return $this->allowedStoreIds($user, $resolvedTenantId, false);
        }
        if ($resolvedTenantId === '') {
            return null;
        }
        $impersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');

        return $this->assignedStoreIds((string) $user->id, $resolvedTenantId, $impersonating);
    }

    public function canAccessStore(string $userId, string $tenantId, ?string $storeId, ?bool $isImpersonating = null): bool
    {
        if ($storeId === null || trim($storeId) === '') {
            return true;
        }
        $assigned = $this->assignedStoreIds($userId, $tenantId, $isImpersonating);
        if ($assigned === null) {
            return true;
        }
        $trimmed = trim($storeId);
        if (strtoupper($trimmed) === 'ALL') {
            return false;
        }

        return in_array($trimmed, $assigned, true);
    }

    public function assertStoreAllowed(Request $request, ?string $storeId, ?string $tenantId = null): ?JsonResponse
    {
        if ($storeId === null || trim($storeId) === '') {
            return null;
        }
        $user = $request->user();
        if (! $user) {
            return null;
        }
        $resolvedTenantId = trim((string) ($tenantId
            ?: $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: ''));
        if ($user instanceof TerminalDevice) {
            $targetStore = trim($storeId);
            if ($targetStore !== (string) $user->store_id
                || ($resolvedTenantId !== '' && $resolvedTenantId !== (string) $user->tenant_id)
            ) {
                return ApiResponse::error(
                    'permission.branch_denied',
                    'This terminal device is strictly scoped to its paired store branch.',
                    403,
                    ['store_id' => $targetStore],
                );
            }

            return null;
        }
        if ($resolvedTenantId === '') {
            return null;
        }
        $impersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
        if (! $this->canAccessStore((string) $user->id, $resolvedTenantId, $storeId, $impersonating)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to access this store branch or warehouse.',
                403,
                ['store_id' => trim($storeId)],
            );
        }

        return null;
    }

    /**
     * Returns true when a staff member is location-scoped strictly to warehouse location(s).
     */
    public function isWarehouseOnlyScoped(Request $request, ?string $tenantId = null): bool
    {
        $assigned = $this->assignedStoreIdsForRequest($request, $tenantId);
        if ($assigned === null || $assigned === []) {
            return false;
        }
        $nonWarehouseExists = DB::table('stores')
            ->whereIn('id', $assigned)
            ->where(function ($q): void {
                $q->whereNull('location_role')
                    ->orWhereNotIn('location_role', ['warehouse', 'dark_store']);
            })
            ->exists();

        return ! $nonWarehouseExists;
    }

    /**
     * Verify user & staff profile & tenant are active and hold delivery driver permissions.
     */
    public function hasDeliveryDriverAccess(string $userId, string $tenantId): bool
    {
        if ($userId === '' || $tenantId === '') {
            return false;
        }

        $userActive = DB::table('users')
            ->where('id', $userId)
            ->where('status', 'active')
            ->exists();
        if (! $userActive) {
            return false;
        }

        $staffActive = DB::table('staff_profiles')
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->exists();
        if (! $staffActive) {
            return false;
        }

        $tenantActive = DB::table('tenants')
            ->where('id', $tenantId)
            ->whereNull('deleted_at')
            ->where('status', '!=', 'suspended')
            ->exists();
        if (! $tenantActive) {
            return false;
        }

        return $this->hasAny($userId, $tenantId, PermissionCatalog::deliveryDriverKeys());
    }

    /**
     * True if this staff member should appear in rider assignment / delivery fleet rosters.
     * Store owners only appear if explicitly configured in `delivery_partner_settings`.
     */
    public function isDeliveryRiderCandidate(
        string $userId,
        string $tenantId,
        bool $hasPartnerSettings = false,
    ): bool {
        if (! $this->hasDeliveryDriverAccess($userId, $tenantId)) {
            return false;
        }

        $role = $this->roleForUser($userId, $tenantId);
        if (in_array($role, ['owner', 'platform'], true)) {
            return $hasPartnerSettings;
        }

        return true;
    }
}
