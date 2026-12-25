<?php

declare(strict_types=1);

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\OrganizationScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Dedicated Organization HQ Team & Governance Roles Controller.
 * Cleanly separates HQ governance members (Owner, Operations Manager, Merchandising Lead,
 * Finance Admin, Directory Editor) from single-store POS Cashiers/Delivery staff.
 */
class OrganizationTeamController
{
    /** @var array<string, array{label: string, description: string, permissions: list<string>}> */
    public const ORG_ROLES = [
        'owner' => [
            'label' => 'Organization Owner',
            'description' => 'Full control over member stores, locations, governance, billing, domains, and HQ team.',
            'permissions' => ['*'],
        ],
        'operations_manager' => [
            'label' => 'Operations & Area Manager',
            'description' => 'Manage member stores, hierarchical locations, hub kiosks, and cross-store reports.',
            'permissions' => ['settings.view', 'branches.manage', 'reports.view', 'settings.manage'],
        ],
        'merchandising_lead' => [
            'label' => 'Merchandising & Pricing Lead',
            'description' => 'Control directory listing, selling price locks, promo banners, and catalog analytics.',
            'permissions' => ['settings.view', 'catalog.manage', 'reports.view'],
        ],
        'finance_admin' => [
            'label' => 'Finance & Billing Admin',
            'description' => 'Manage organization subscription plans, billing coverage matrix, GST reports, and invoices.',
            'permissions' => ['settings.view', 'billing.manage', 'settings.billing', 'reports.view'],
        ],
        'directory_editor' => [
            'label' => 'Directory & Content Editor',
            'description' => 'Update storefront branding, promo banners, kiosk slides, and directory visibility.',
            'permissions' => ['settings.view', 'storefront.manage'],
        ],
    ];

    public function index(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        return ApiResponse::ok($this->buildPayload($org));
    }

    public function store(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180'],
            'phone' => ['nullable', 'string', 'max:20'],
            'role' => ['required', Rule::in(array_keys(self::ORG_ROLES))],
            'password' => ['required', 'string', 'min:8'],
        ]);

        if ($data['role'] === 'owner') {
            return ApiResponse::error('validation.failed', 'Use Operations & Area Manager or Finance Admin for additional HQ leaders.', 422);
        }

        $email = strtolower(trim($data['email']));
        $actorId = $request->user()?->id;

        $txResult = DB::transaction(function () use ($org, $data, $email, $actorId): array {
            DB::table('tenants')->where('id', $org->id)->lockForUpdate()->first();

            $limit = app(Entitlement::class)->enforcedLimit((string) $org->id, 'limit.staff');
            if ($limit !== null) {
                $count = StaffProfile::query()->where('tenant_id', $org->id)->count();
                if ($count >= $limit) {
                    return [
                        'error' => 'entitlement.limit_exceeded',
                        'message' => 'The plan has no room for another staff member.',
                        'status' => 422,
                        'meta' => [
                            'feature' => 'limit.staff',
                            'limit' => $limit,
                        ],
                    ];
                }
            }

            if (User::query()->whereRaw('LOWER(email) = ?', [$email])->exists()) {
                return [
                    'error' => 'validation.failed',
                    'message' => 'That email address is already registered.',
                    'status' => 422,
                ];
            }

            $userId = (string) Str::uuid7();
            $user = new User;
            $user->id = $userId;
            $user->name = trim($data['name']);
            $user->email = $email;
            $user->phone_e164 = ! empty($data['phone']) ? trim((string) $data['phone']) : null;
            $user->password = Hash::make($data['password']);
            $user->kind = 'staff';
            $user->status = 'active';
            $user->must_change_password = false;
            $user->save();

            $profileId = (string) Str::uuid7();
            $roleMeta = self::ORG_ROLES[$data['role']];

            DB::table('staff_profiles')->insert([
                'id' => $profileId,
                'tenant_id' => $org->id,
                'user_id' => $userId,
                'display_name' => $roleMeta['label'],
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $this->assignRoleToUser($org->id, $userId, $data['role']);

            // Persist explicit org role key on org settings map so custom governance roles always display cleanly
            $freshOrg = Tenant::query()->find($org->id);
            $settings = is_array($freshOrg?->settings) ? $freshOrg->settings : (is_array($org->settings) ? $org->settings : []);
            $settings['hq_roles'][$userId] = $data['role'];
            if ($freshOrg) {
                $freshOrg->settings = $settings;
                $freshOrg->save();
            } else {
                $org->settings = $settings;
                $org->save();
            }

            AuditLog::write($org->id, $actorId, 'organization.team_member_added', $userId, ['role' => $data['role']]);

            return ['profile_id' => $profileId];
        });

        if (isset($txResult['error'])) {
            return ApiResponse::error(
                (string) $txResult['error'],
                (string) $txResult['message'],
                (int) $txResult['status'],
                $txResult['meta'] ?? [],
            );
        }

        $payload = $this->buildPayload($org->fresh());
        $payload['created_id'] = (string) $txResult['profile_id'];

        return ApiResponse::ok($payload, 201);
    }

    public function update(Request $request, string $staffId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $profile = StaffProfile::query()->where('tenant_id', $org->id)->where('id', $staffId)->with('user')->first();
        if (! $profile || ! $profile->user) {
            return ApiResponse::error('resource.not_found', 'Team member not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'phone' => ['nullable', 'string', 'max:20'],
            'role' => ['sometimes', 'required', Rule::in(array_keys(self::ORG_ROLES))],
            'status' => ['sometimes', 'required', Rule::in(['active', 'inactive', 'suspended'])],
            'password' => ['nullable', 'string', 'min:8'],
        ]);

        $user = $profile->user;
        $isOwner = $this->isUserOwner($org->id, (string) $user->id);
        $actor = $request->user();
        $actorIsOwnerOrPlatform = ($request->hasSession() && (bool) $request->session()->get('impersonator_id'))
            || ($actor?->kind === 'platform')
            || ($actor && $this->isUserOwner($org->id, (string) $actor->id));

        // SEC-06: Subordinate HQ team members cannot modify or reset credentials of the Organization Owner or Platform Admin
        if (($isOwner || $user->kind === 'platform') && ! $actorIsOwnerOrPlatform) {
            return ApiResponse::error('permission.denied', 'Only the Organization Owner can modify an Organization Owner account.', 403);
        }

        if ($isOwner && isset($data['status']) && $data['status'] !== 'active') {
            return ApiResponse::error('validation.failed', 'The Organization Owner account cannot be suspended.', 422);
        }

        if (isset($data['name'])) {
            $user->name = trim($data['name']);
        }
        if (array_key_exists('phone', $data)) {
            $user->phone_e164 = trim((string) ($data['phone'] ?? '')) ?: null;
        }
        $mustRevoke = false;
        if (! empty($data['password'])) {
            $user->password = Hash::make($data['password']);
            $mustRevoke = true;
        }
        if (isset($data['status']) && ! $isOwner) {
            $user->status = $data['status'];
            $profile->status = $data['status'];
            if ($data['status'] !== 'active') {
                $mustRevoke = true;
            }
        }
        $user->save();

        if ($mustRevoke) {
            $this->revokeUserSessionsAndTokens((string) $user->id);
        }

        if (isset($data['role']) && ! $isOwner && $data['role'] !== 'owner') {
            $profile->display_name = self::ORG_ROLES[$data['role']]['label'];
            $this->assignRoleToUser($org->id, (string) $user->id, $data['role']);
            $settings = is_array($org->settings) ? $org->settings : [];
            $settings['hq_roles'][(string) $user->id] = $data['role'];
            $org->settings = $settings;
            $org->save();
        }
        $profile->save();

        AuditLog::write($org->id, $request->user()?->id, 'organization.team_member_updated', (string) $user->id);

        return ApiResponse::ok($this->buildPayload($org->fresh()));
    }

    public function destroy(Request $request, string $staffId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $profile = StaffProfile::query()->where('tenant_id', $org->id)->where('id', $staffId)->first();
        if (! $profile) {
            return ApiResponse::error('resource.not_found', 'Team member not found.', 404);
        }

        if ($this->isUserOwner($org->id, (string) $profile->user_id)) {
            return ApiResponse::error('validation.failed', 'The primary Organization Owner cannot be removed.', 422);
        }

        $userId = (string) $profile->user_id;
        DB::table('model_has_roles')->where('tenant_id', $org->id)->where('model_id', $userId)->delete();
        $profile->delete();
        $this->revokeUserSessionsAndTokens($userId);

        $settings = is_array($org->settings) ? $org->settings : [];
        unset($settings['hq_roles'][$userId]);
        $org->settings = $settings;
        $org->save();

        AuditLog::write($org->id, $request->user()?->id, 'organization.team_member_removed', $userId);

        return ApiResponse::ok($this->buildPayload($org->fresh()));
    }

    /**
     * @return array<string, mixed>
     */
    private function buildPayload(Tenant $org): array
    {
        $settings = is_array($org->settings) ? $org->settings : [];
        $hqRolesMap = is_array($settings['hq_roles'] ?? null) ? $settings['hq_roles'] : [];

        $profiles = StaffProfile::query()
            ->where('tenant_id', $org->id)
            ->with('user')
            ->orderBy('created_at')
            ->get();

        $rolesByUser = DB::table('model_has_roles as mhr')
            ->join('roles as r', 'r.id', '=', 'mhr.role_id')
            ->where('mhr.tenant_id', $org->id)
            ->pluck('r.name', 'mhr.model_id');

        $team = $profiles->map(function (StaffProfile $sp) use ($rolesByUser, $hqRolesMap, $org) {
            $uid = (string) $sp->user_id;
            $dbRole = strtolower((string) ($rolesByUser[$uid] ?? ''));
            $normalizedDbRole = str_starts_with($dbRole, 'org_') ? substr($dbRole, 4) : $dbRole;
            $roleKey = $dbRole === 'owner'
                ? 'owner'
                : (string) ($hqRolesMap[$uid] ?? (array_key_exists($normalizedDbRole, self::ORG_ROLES) ? $normalizedDbRole : 'operations_manager'));
            if (strtolower((string) ($sp->user?->email ?? '')) === strtolower((string) $org->email)) {
                $roleKey = 'owner';
            }
            $meta = self::ORG_ROLES[$roleKey] ?? self::ORG_ROLES['operations_manager'];

            return [
                'id' => (string) $sp->id,
                'user_id' => $uid,
                'name' => (string) ($sp->user?->name ?? $sp->display_name ?? 'HQ Member'),
                'email' => (string) ($sp->user?->email ?? ''),
                'phone' => $sp->user?->phone_e164,
                'role_key' => $roleKey,
                'role_label' => $meta['label'],
                'role_description' => $meta['description'],
                'is_owner' => $roleKey === 'owner',
                'status' => (string) ($sp->status ?? 'active'),
                'created_at' => $sp->created_at?->toIso8601String(),
            ];
        })->values();

        // Cross-store member owners directory (read-only reference for HQ managers)
        $storeOwners = OrganizationScope::run($org, function (array $memberIds) {
            if (empty($memberIds)) {
                return collect();
            }
            $members = Tenant::query()->whereIn('id', $memberIds)->orderBy('name')->get(['id', 'name', 'slug', 'email', 'phone_e164', 'status']);
            $owners = DB::table('model_has_roles as mhr')
                ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                ->join('users as u', 'u.id', '=', 'mhr.model_id')
                ->whereIn('mhr.tenant_id', $memberIds)
                ->where('r.name', 'owner')
                ->get(['mhr.tenant_id', 'u.name', 'u.email', 'u.phone_e164'])
                ->keyBy('tenant_id');

            return $members->map(function (Tenant $m) use ($owners) {
                $ow = $owners->get($m->id);

                return [
                    'tenant_id' => (string) $m->id,
                    'store_name' => (string) $m->name,
                    'store_slug' => (string) $m->slug,
                    'status' => (string) $m->status,
                    'owner_name' => (string) ($ow->name ?? $m->name),
                    'owner_email' => (string) ($ow->email ?? $m->email),
                    'owner_phone' => $ow->phone_e164 ?? $m->phone_e164,
                ];
            })->values();
        });

        $rolesCatalog = [];
        foreach (self::ORG_ROLES as $key => $info) {
            $rolesCatalog[] = [
                'key' => $key,
                'label' => $info['label'],
                'description' => $info['description'],
                'permissions' => $info['permissions'],
            ];
        }

        return [
            'stats' => [
                'hq_members' => $team->count(),
                'active_members' => $team->where('status', 'active')->count(),
                'store_owners' => $storeOwners->count(),
                'roles_count' => count($rolesCatalog),
            ],
            'team' => $team,
            'store_owners' => $storeOwners,
            'roles' => $rolesCatalog,
        ];
    }

    private function assignRoleToUser(string $orgId, string $userId, string $roleKey): void
    {
        // R2-H12: Create/sync distinct scoped HQ Spatie roles (`org_directory_editor`, `org_finance_admin`, etc.)
        // instead of mapping every non-owner role to broad `manager` permissions.
        $scopedRoleName = $roleKey === 'owner' ? 'owner' : 'org_'.$roleKey;

        // SEC-06: Always scope role lookup strictly to this organization's tenant_id
        $roleId = DB::table('roles')
            ->where('tenant_id', $orgId)
            ->where('name', $scopedRoleName)
            ->value('id');
        if (! $roleId) {
            $roleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $roleId,
                'tenant_id' => $orgId,
                'name' => $scopedRoleName,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Sync role's explicit permission set on the organization's default store settings so PermissionResolver stays exact
        if ($roleKey !== 'owner' && isset(self::ORG_ROLES[$roleKey])) {
            $orgStore = DB::table('stores')
                ->where('tenant_id', $orgId)
                ->orderByDesc('is_default')
                ->first(['id', 'settings']);
            if ($orgStore) {
                $storeSettings = is_string($orgStore->settings ?? null)
                    ? (json_decode((string) $orgStore->settings, true) ?: [])
                    : (is_array($orgStore->settings ?? null) ? $orgStore->settings : []);
                if (! isset($storeSettings['role_permissions']) || ! is_array($storeSettings['role_permissions'])) {
                    $storeSettings['role_permissions'] = [];
                }
                $storeSettings['role_permissions'][$scopedRoleName] = self::ORG_ROLES[$roleKey]['permissions'];
                DB::table('stores')
                    ->where('id', $orgStore->id)
                    ->update([
                        'settings' => json_encode($storeSettings),
                        'updated_at' => now(),
                    ]);
            }
        }

        DB::table('model_has_roles')->where('tenant_id', $orgId)->where('model_id', $userId)->delete();
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $roleId,
            'model_type' => User::class,
            'model_id' => $userId,
            'tenant_id' => $orgId,
        ]);
    }

    private function revokeUserSessionsAndTokens(string $userId): void
    {
        if (Schema::hasTable('sessions')) {
            DB::table('sessions')->where('user_id', $userId)->delete();
        }
        if (Schema::hasTable('personal_access_tokens')) {
            DB::table('personal_access_tokens')->where('tokenable_id', $userId)->delete();
        }
    }

    private function isUserOwner(string $orgId, string $userId): bool
    {
        $hasOwnerRole = DB::table('model_has_roles as mhr')
            ->join('roles as r', 'r.id', '=', 'mhr.role_id')
            ->where('mhr.tenant_id', $orgId)
            ->where('mhr.model_id', $userId)
            ->where('r.name', 'owner')
            ->exists();
        if ($hasOwnerRole) {
            return true;
        }

        $orgEmail = DB::table('tenants')->where('id', $orgId)->value('email');
        $userEmail = DB::table('users')->where('id', $userId)->value('email');

        return $orgEmail && $userEmail && strtolower((string) $orgEmail) === strtolower((string) $userEmail);
    }

    private function resolveOrg(Request $request): Tenant|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active organization found.', 401);
        }
        $org = Tenant::query()->find($tenantId);
        if (! $org || $org->kind !== 'organization') {
            return ApiResponse::error('auth.forbidden', 'This endpoint is only available inside an organization workspace.', 403);
        }

        return $org;
    }
}
