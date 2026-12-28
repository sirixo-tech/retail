<?php

namespace App\Modules\Identity\Http\Controllers;

use App\Http\Middleware\RequirePlatformPermission;
use App\Modules\Hrm\Services\AttendancePolicyService;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionCatalog;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Identity\Support\PlatformPermissionCatalog;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\IsoTime;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class StaffController
{
    private const SYSTEM_ROLES = ['owner', 'manager', 'cashier', 'inventory', 'warehouse_manager', 'delivery'];

    private const ASSIGNABLE_SYSTEM_ROLES = ['manager', 'cashier', 'inventory', 'warehouse_manager', 'delivery'];

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $resolver = app(PermissionResolver::class);
        $actorAssignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);
        if ($actorAssignedStoreIds !== null && $actorAssignedStoreIds === []) {
            return ApiResponse::ok([]);
        }

        $statusFilter = strtolower(trim((string) $request->query('status', '')));
        $unassignedOnly = filter_var($request->query('unassigned', false), FILTER_VALIDATE_BOOLEAN);

        $franchiseUserIds = DB::table('franchises')
            ->where('tenant_id', $tenantId)
            ->whereNotNull('franchise_user_id')
            ->pluck('franchise_user_id')
            ->all();

        $rawRows = DB::table('staff_profiles')
            ->join('users', 'users.id', '=', 'staff_profiles.user_id')
            ->leftJoin('hrm_employees', function ($join) use ($tenantId) {
                $join->on('hrm_employees.user_id', '=', 'users.id')->where('hrm_employees.tenant_id', '=', $tenantId);
            })
            ->leftJoin('hrm_departments', 'hrm_departments.id', '=', 'hrm_employees.department_id')
            ->leftJoin('hrm_designations', 'hrm_designations.id', '=', 'hrm_employees.designation_id')
            ->where('staff_profiles.tenant_id', $tenantId)
            ->when(! empty($franchiseUserIds), fn ($q) => $q->whereNotIn('users.id', $franchiseUserIds))
            ->orderBy('users.name')
            ->get([
                'users.id',
                'users.name',
                'users.email',
                'users.phone_e164',
                'users.status',
                'users.created_at',
                'staff_profiles.pin_hash',
                'staff_profiles.status as profile_status',
                'hrm_employees.id as hrm_employee_id',
                'hrm_employees.employee_code',
                'hrm_employees.date_of_birth',
                'hrm_employees.portal_enabled',
                'hrm_employees.store_id as hrm_store_id',
                'hrm_employees.status as hrm_status',
                'hrm_departments.name as department_name',
                'hrm_designations.name as designation_name',
            ]);

        $userIds = $rawRows->pluck('id')->unique()->values()->all();
        $roleAssignmentsByUser = $userIds === []
            ? collect()
            : DB::table('model_has_roles as mhr')
                ->leftJoin('roles as r', 'r.id', '=', 'mhr.role_id')
                ->leftJoin('stores as s', 's.id', '=', 'mhr.store_id')
                ->where('mhr.tenant_id', $tenantId)
                ->whereIn('mhr.model_id', $userIds)
                ->get([
                    'mhr.model_id',
                    'mhr.store_id',
                    'r.name as role_name',
                    's.name as store_name',
                    's.code as store_code',
                    's.location_role as store_location_role',
                ])
                ->groupBy('model_id');

        $actorUserId = (string) ($request->user()?->id ?? '');
        $seenUsers = [];
        $rows = [];
        foreach ($rawRows as $r) {
            $uid = (string) $r->id;
            if (isset($seenUsers[$uid])) {
                continue;
            }
            $seenUsers[$uid] = true;

            $assignments = $roleAssignmentsByUser->get($uid) ?? collect();
            $explicitRole = $assignments->pluck('role_name')->filter()->first();
            $resolvedRole = is_string($explicitRole) && trim($explicitRole) !== ''
                ? strtolower(trim($explicitRole))
                : $resolver->roleForUser($uid, $tenantId);
            $roleAssigned = $resolvedRole !== null;

            $hasUnrestrictedRow = $assignments->isNotEmpty()
                && $assignments->contains(static fn ($a): bool => $a->store_id === null || trim((string) $a->store_id) === '');

            $assignedStoreIds = [];
            $assignedStores = [];
            if ($assignments->isNotEmpty() && ! $hasUnrestrictedRow) {
                $seenStores = [];
                foreach ($assignments as $a) {
                    $sid = trim((string) ($a->store_id ?? ''));
                    if ($sid === '' || isset($seenStores[$sid])) {
                        continue;
                    }
                    $seenStores[$sid] = true;
                    $assignedStoreIds[] = $sid;
                    $locRole = (string) ($a->store_location_role ?? 'store');
                    $assignedStores[] = [
                        'id' => $sid,
                        'name' => (string) ($a->store_name ?? 'Location'),
                        'code' => $a->store_code ?? null,
                        'location_role' => $locRole === 'dark_store' ? 'warehouse' : ($locRole !== '' ? $locRole : 'store'),
                    ];
                }
            }

            if ($actorAssignedStoreIds !== null && $uid !== $actorUserId) {
                if (! $roleAssigned) {
                    $hrmStoreId = trim((string) ($r->hrm_store_id ?? ''));
                    if ($hrmStoreId === '' || ! in_array($hrmStoreId, $actorAssignedStoreIds, true)) {
                        continue;
                    }
                } elseif ($assignedStoreIds === [] || array_intersect($assignedStoreIds, $actorAssignedStoreIds) === []) {
                    continue;
                }
            }

            $statusBadge = ! $roleAssigned ? 'pending_role' : (string) $r->status;

            if ($unassignedOnly || $statusFilter === 'pending_role') {
                if ($roleAssigned) {
                    continue;
                }
            } elseif ($statusFilter !== '' && $statusFilter !== 'all') {
                if (strtolower((string) $r->status) !== $statusFilter) {
                    continue;
                }
            }

            $rows[] = [
                'id' => $r->id,
                'name' => $r->name,
                'email' => $r->email,
                'phone' => $r->phone_e164,
                'status' => $r->status,
                'status_badge' => $statusBadge,
                'role' => $resolvedRole,
                'role_assigned' => $roleAssigned,
                'assigned_store_ids' => $assignedStoreIds,
                'assigned_stores' => $assignedStores,
                'is_location_scoped' => $assignedStoreIds !== [],
                'has_pin' => ! empty($r->pin_hash),
                'created_at' => IsoTime::toIso($r->created_at),
                'hrm_employee_id' => $r->hrm_employee_id,
                'hrm_store_id' => $r->hrm_store_id,
                'employee_code' => $r->employee_code,
                'date_of_birth' => $r->date_of_birth,
                'portal_enabled' => $r->portal_enabled !== null ? (bool) $r->portal_enabled : null,
                'department_name' => $r->department_name,
                'designation_name' => $r->designation_name,
            ];
        }

        return ApiResponse::ok($rows);
    }

    public function store(Request $request): JsonResponse
    {
        if ($request->hasSession() && $request->session()->get('impersonator_id')) {
            return ApiResponse::error('impersonation.denied', 'Adding staff is blocked while viewing a store.', 403);
        }
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        if (! $this->canManageStaff($request->user()->id, $tenantId, $request)) {
            return ApiResponse::error('permission.denied', 'You do not have permission to manage store staff.', 403);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180'],
            'phone' => ['nullable', 'string', 'max:32'],
            'password' => ['required', 'string', 'min:8'],
            'role' => ['required', 'string', 'max:60'],
            'store_ids' => ['nullable', 'array'],
            'store_ids.*' => ['uuid'],
            'store_id' => ['nullable', 'uuid'],
        ]);

        $normalizedEmail = strtolower(trim($data['email']));
        $data['email'] = $normalizedEmail;

        $roleName = strtolower(trim($data['role']));
        if ($roleName === 'owner') {
            return ApiResponse::error('validation.failed', 'The owner role cannot be manually assigned to staff.', 422);
        }

        $rawStoreIds = [];
        if (isset($data['store_ids']) && is_array($data['store_ids'])) {
            $rawStoreIds = $data['store_ids'];
        } elseif (! empty($data['store_id'])) {
            $rawStoreIds = [(string) $data['store_id']];
        }
        $validatedStores = $this->validateAssignedStores($tenantId, $roleName, $rawStoreIds);
        if ($validatedStores instanceof JsonResponse) {
            return $validatedStores;
        }

        $auth = $this->actorTenantAuthority($request, $tenantId);
        if (! $auth['is_owner_or_platform']) {
            $targetRolePerms = $this->effectiveCanonicalPermissionsForRole($tenantId, $roleName);
            $excessPerms = array_values(array_diff($targetRolePerms, $auth['permissions']));
            if ($excessPerms !== []) {
                return ApiResponse::error(
                    'permission.denied',
                    'You cannot assign a role with permissions you do not hold.',
                    403,
                    ['disallowed_permissions' => $excessPerms],
                );
            }

            if ($auth['assigned_store_ids'] !== null) {
                if ($validatedStores === [] || array_diff($validatedStores, $auth['assigned_store_ids']) !== []) {
                    return ApiResponse::error(
                        'permission.denied',
                        'Branch-scoped staff managers can only assign staff within their own authorized store branches.',
                        403,
                    );
                }
            }
        }

        $normalizedPhone = $this->normalizePhoneE164($data['phone'] ?? null);
        $actorId = $request->user()->id;
        $defaultStoreId = $validatedStores[0]
            ?? ($request->hasSession() ? ($request->session()->get('active_store_id') ?: null) : null)
            ?? DB::table('stores')->where('tenant_id', $tenantId)->whereNull('deleted_at')->orderByDesc('is_default')->value('id');

        $txResult = DB::transaction(function () use ($tenantId, $data, $roleName, $validatedStores, $normalizedPhone, $actorId, $defaultStoreId): array|User {
            DB::table('tenants')->where('id', $tenantId)->lockForUpdate()->first();

            $existingUser = User::query()->whereRaw('LOWER(email) = ?', [$data['email']])->first();
            $reactivating = false;
            if ($existingUser) {
                $activeElsewhere = StaffProfile::query()
                    ->withoutTenancy()
                    ->where('user_id', $existingUser->id)
                    ->where('tenant_id', '!=', $tenantId)
                    ->exists();
                $existingProfileHere = StaffProfile::query()
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $existingUser->id)
                    ->first();
                $terminatedHrmHere = Schema::hasTable('hrm_employees')
                    ? DB::table('hrm_employees')
                        ->where('tenant_id', $tenantId)
                        ->where(function ($q) use ($existingUser, $data): void {
                            $q->where('user_id', $existingUser->id)
                                ->orWhereRaw('LOWER(email) = ?', [$data['email']]);
                        })
                        ->where('status', 'terminated')
                        ->exists()
                    : false;

                $canReactivate = $existingUser->kind === 'staff'
                    && ! $activeElsewhere
                    && ($existingProfileHere === null || $existingProfileHere->status !== 'active')
                    && ($existingUser->status !== 'active' || $terminatedHrmHere);

                if (! $canReactivate) {
                    return [
                        'error' => 'validation.failed',
                        'message' => 'That email is already used.',
                        'status' => 422,
                    ];
                }
                $reactivating = true;
            }

            $needsProfileSlot = ! $reactivating
                || ! StaffProfile::query()->where('tenant_id', $tenantId)->where('user_id', $existingUser->id)->exists();
            if ($needsProfileSlot) {
                $limit = $this->staffLimit($tenantId);
                $count = StaffProfile::query()->where('tenant_id', $tenantId)->count();
                if ($limit >= 0 && $count >= $limit) {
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

            $roleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', $roleName)->value('id');
            if (! $roleId) {
                if (in_array($roleName, self::ASSIGNABLE_SYSTEM_ROLES, true)) {
                    $roleId = (string) Str::uuid7();
                    DB::table('roles')->insert([
                        'id' => $roleId,
                        'tenant_id' => $tenantId,
                        'name' => $roleName,
                        'guard_name' => 'web',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                } else {
                    return [
                        'error' => 'validation.failed',
                        'message' => 'That role is not set up for this store.',
                        'status' => 422,
                    ];
                }
            }

            if ($reactivating && $existingUser) {
                $existingUser->name = $data['name'];
                $existingUser->phone_e164 = $normalizedPhone;
                $existingUser->password = $data['password'];
                $existingUser->email_verified_at = $existingUser->email_verified_at ?? now();
                $existingUser->must_change_password = true;
                $existingUser->status = 'active';
                $existingUser->save();
                $user = $existingUser;

                $existingProfile = StaffProfile::query()
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $user->id)
                    ->first();
                if ($existingProfile) {
                    $existingProfile->display_name = $data['name'];
                    $existingProfile->status = 'active';
                    $existingProfile->save();
                } else {
                    StaffProfile::query()->create([
                        'user_id' => $user->id,
                        'tenant_id' => $tenantId,
                        'display_name' => $data['name'],
                        'status' => 'active',
                    ]);
                }
            } else {
                $user = User::query()->create([
                    'kind' => 'staff',
                    'name' => $data['name'],
                    'email' => $data['email'],
                    'email_verified_at' => now(),
                    'phone_e164' => $normalizedPhone,
                    'password' => $data['password'],
                    'must_change_password' => true,
                    'status' => 'active',
                ]);
                StaffProfile::query()->create([
                    'user_id' => $user->id,
                    'tenant_id' => $tenantId,
                    'display_name' => $data['name'],
                    'status' => 'active',
                ]);
            }

            $this->writeRoleAssignments($tenantId, (string) $user->id, (string) $roleId, $validatedStores);
            $this->ensureSyncedHrmEmployee($tenantId, $user, $roleName, $defaultStoreId ? (string) $defaultStoreId : null);
            AuditLog::write($tenantId, $actorId, $reactivating ? 'staff.reactivated' : 'staff.created', $user->id);

            return $user;
        });

        if (is_array($txResult)) {
            return ApiResponse::error(
                (string) $txResult['error'],
                (string) $txResult['message'],
                (int) $txResult['status'],
                $txResult['meta'] ?? [],
            );
        }

        $user = $txResult;

        return ApiResponse::ok([
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'phone' => $user->phone_e164,
            'role' => $roleName,
            'role_assigned' => true,
            'assigned_store_ids' => $validatedStores,
        ], 201);
    }

    public function update(Request $request, string $staff): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        if (! $this->canManageStaff($request->user()->id, $tenantId, $request)) {
            return ApiResponse::error('permission.denied', 'You do not have permission to manage store staff.', 403);
        }
        if (! Str::isUuid($staff)) {
            return ApiResponse::error('resource.not_found', 'Staff member not found.', 404);
        }
        $profile = StaffProfile::query()->where('tenant_id', $tenantId)->where('user_id', $staff)->first();
        if (! $profile) {
            return ApiResponse::error('resource.not_found', 'Staff member not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'email' => ['sometimes', 'required', 'email', 'max:180'],
            'phone' => ['nullable', 'string', 'max:32'],
            'role' => ['sometimes', 'required', 'string', 'max:60'],
            'status' => ['sometimes', 'required', 'in:active,suspended,disabled'],
            'password' => ['nullable', 'string', 'min:8'],
            'pin' => ['nullable', 'regex:/^[0-9]{4}$/'],
            'store_ids' => ['sometimes', 'nullable', 'array'],
            'store_ids.*' => ['uuid'],
            'store_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        $user = User::query()->find($staff);
        if (! $user) {
            return ApiResponse::error('resource.not_found', 'User not found.', 404);
        }

        $currentRoleRow = DB::table('model_has_roles as mhr')
            ->join('roles as r', 'r.id', '=', 'mhr.role_id')
            ->where('mhr.tenant_id', $tenantId)
            ->where('mhr.model_id', $user->id)
            ->first(['r.id as role_id', 'r.name as role_name']);

        $targetRoleName = $currentRoleRow !== null && is_string($currentRoleRow->role_name) && trim($currentRoleRow->role_name) !== ''
            ? strtolower(trim($currentRoleRow->role_name))
            : null;
        $auth = $this->actorTenantAuthority($request, $tenantId);
        $actorIsOwnerOrPlatform = $auth['is_owner_or_platform'];
        $isSelf = (string) $user->id === (string) $request->user()->id;

        // SEC-06: Subordinate staff cannot modify, reset credentials of, or demote a Tenant Owner or Platform Admin
        if (($targetRoleName === 'owner' || $user->kind === 'platform') && ! $actorIsOwnerOrPlatform) {
            return ApiResponse::error('permission.denied', 'Only a store owner can modify an owner account.', 403);
        }

        $effectiveRoleName = isset($data['role'])
            ? strtolower(trim($data['role']))
            : $targetRoleName;

        if (isset($data['role']) && $effectiveRoleName === 'owner') {
            if (! $actorIsOwnerOrPlatform) {
                return ApiResponse::error('permission.denied', 'The owner role cannot be manually assigned to staff.', 403);
            }
            if ($targetRoleName !== 'owner') {
                return ApiResponse::error('validation.failed', 'The owner role cannot be manually assigned to staff.', 422);
            }
        }

        $resolvedRoleIdForUpdate = null;
        if (isset($data['role'])) {
            $resolvedRoleIdForUpdate = DB::table('roles')
                ->where('tenant_id', $tenantId)
                ->whereRaw('LOWER(name) = ?', [$effectiveRoleName])
                ->value('id');
            if (! $resolvedRoleIdForUpdate && ! in_array($effectiveRoleName, self::ASSIGNABLE_SYSTEM_ROLES, true)) {
                return ApiResponse::error('validation.failed', 'That role is not set up for this store.', 422);
            }
        }

        $hasStoreIdsPayload = array_key_exists('store_ids', $data) || array_key_exists('store_id', $data);
        $validatedStoreIds = null;
        if ($hasStoreIdsPayload) {
            $rawStoreIds = array_key_exists('store_ids', $data)
                ? (is_array($data['store_ids']) ? $data['store_ids'] : [])
                : (! empty($data['store_id']) ? [(string) $data['store_id']] : []);
            $validated = $this->validateAssignedStores($tenantId, (string) ($effectiveRoleName ?? ''), $rawStoreIds);
            if ($validated instanceof JsonResponse) {
                return $validated;
            }
            $validatedStoreIds = $validated;
        } elseif ($effectiveRoleName === 'warehouse_manager' && isset($data['role'])) {
            $existingStoreIds = DB::table('model_has_roles')
                ->where('tenant_id', $tenantId)
                ->where('model_id', $user->id)
                ->whereNotNull('store_id')
                ->pluck('store_id')
                ->map(static fn ($s): string => trim((string) $s))
                ->filter(static fn (string $s): bool => $s !== '')
                ->unique()
                ->values()
                ->all();
            if ($existingStoreIds === [] && Schema::hasTable('hrm_employees')) {
                $hrmSid = DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('user_id', $user->id)->value('store_id');
                if (is_string($hrmSid) && trim($hrmSid) !== '') {
                    $existingStoreIds = [trim($hrmSid)];
                }
            }
            $validated = $this->validateAssignedStores($tenantId, $effectiveRoleName, $existingStoreIds);
            if ($validated instanceof JsonResponse) {
                return $validated;
            }
        }

        if (! $actorIsOwnerOrPlatform) {
            if ($isSelf) {
                if (isset($data['role']) && $effectiveRoleName !== $targetRoleName) {
                    return ApiResponse::error('permission.denied', 'You cannot change your own role.', 403);
                }
                if ($hasStoreIdsPayload && $auth['assigned_store_ids'] !== null) {
                    return ApiResponse::error('permission.denied', 'You cannot modify your own branch access restrictions.', 403);
                }
            } elseif ($targetRoleName !== null) {
                $targetCurrentPerms = $this->effectiveCanonicalPermissionsForRole($tenantId, $targetRoleName);
                if (array_diff($targetCurrentPerms, $auth['permissions']) !== []) {
                    return ApiResponse::error(
                        'permission.denied',
                        'You cannot modify a staff member whose role has permissions exceeding your own.',
                        403,
                    );
                }
            }

            if (isset($data['role']) && $effectiveRoleName !== null) {
                $requestedRolePerms = $this->effectiveCanonicalPermissionsForRole($tenantId, $effectiveRoleName);
                $excessPerms = array_values(array_diff($requestedRolePerms, $auth['permissions']));
                if ($excessPerms !== []) {
                    return ApiResponse::error(
                        'permission.denied',
                        'You cannot assign a role with permissions you do not hold.',
                        403,
                        ['disallowed_permissions' => $excessPerms],
                    );
                }
            }

            if ($auth['assigned_store_ids'] !== null) {
                if (! $isSelf) {
                    $targetAssigned = app(PermissionResolver::class)->assignedStoreIds((string) $user->id, $tenantId, false);
                    if ($targetRoleName === null) {
                        $hrmSid = Schema::hasTable('hrm_employees')
                            ? trim((string) (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('user_id', $user->id)->value('store_id') ?? ''))
                            : '';
                        if ($hrmSid === '' || ! in_array($hrmSid, $auth['assigned_store_ids'], true)) {
                            return ApiResponse::error(
                                'permission.denied',
                                'You cannot modify staff assigned outside your authorized store branches.',
                                403,
                            );
                        }
                    } elseif ($targetAssigned === null || ($targetAssigned !== [] && array_diff($targetAssigned, $auth['assigned_store_ids']) !== [])) {
                        return ApiResponse::error(
                            'permission.denied',
                            'You cannot modify staff assigned outside your authorized store branches.',
                            403,
                        );
                    }
                }
                if ($hasStoreIdsPayload) {
                    if ($validatedStoreIds === [] || array_diff($validatedStoreIds ?? [], $auth['assigned_store_ids']) !== []) {
                        return ApiResponse::error(
                            'permission.denied',
                            'You cannot clear or expand branch access outside your own authorized store branches.',
                            403,
                        );
                    }
                }
            }
        }

        if (isset($data['name'])) {
            $user->name = $data['name'];
            $profile->display_name = $data['name'];
        }
        if (isset($data['email'])) {
            $normalizedEmail = strtolower(trim($data['email']));
            if ($normalizedEmail !== strtolower((string) $user->email)) {
                if (User::query()->whereRaw('LOWER(email) = ?', [$normalizedEmail])->where('id', '!=', $user->id)->exists()) {
                    return ApiResponse::error('validation.failed', 'That email is already used.', 422);
                }
                $user->email = $normalizedEmail;
            }
            $data['email'] = $normalizedEmail;
        }
        if (array_key_exists('phone', $data)) {
            $user->phone_e164 = $this->normalizePhoneE164($data['phone']);
        }
        $mustRevokeSessions = false;
        if (isset($data['status'])) {
            $user->status = $data['status'];
            $profile->status = $data['status'];
            if ($data['status'] !== 'active') {
                $mustRevokeSessions = true;
            }
        }
        if (! empty($data['password'])) {
            $user->password = $data['password'];
            $user->email_verified_at = $user->email_verified_at ?? now();
            $user->must_change_password = false;
            $mustRevokeSessions = true;
        }
        if (! empty($data['pin'])) {
            $profile->pin_hash = Hash::make($data['pin']);
        }
        $user->save();
        $profile->save();

        if ($mustRevokeSessions) {
            $this->revokeUserSessionsAndTokens((string) $user->id);
        }

        if (Schema::hasTable('hrm_employees')) {
            $hrmUpdates = ['updated_at' => now()];
            if (isset($data['name'])) {
                $parts = preg_split('/\s+/', trim($data['name']), 2) ?: [trim($data['name'])];
                $hrmUpdates['first_name'] = mb_substr($parts[0], 0, 80);
                $hrmUpdates['last_name'] = isset($parts[1]) && trim($parts[1]) !== '' ? mb_substr(trim($parts[1]), 0, 80) : null;
            }
            if (isset($data['email'])) {
                $hrmUpdates['email'] = strtolower(trim($data['email']));
            }
            if (array_key_exists('phone', $data)) {
                $hrmUpdates['phone'] = $user->phone_e164;
            }
            if (isset($data['status'])) {
                // Keep `suspended` distinct from `terminated` so temporary suspensions do not terminate HR records!
                $hrmUpdates['status'] = match ($data['status']) {
                    'active' => 'active',
                    'suspended' => 'suspended',
                    default => 'terminated',
                };
            }
            if (isset($data['role'])) {
                $hrmUpdates['role_name'] = $effectiveRoleName;
            }
            if ($hasStoreIdsPayload) {
                $hrmUpdates['store_id'] = $validatedStoreIds !== [] ? $validatedStoreIds[0] : null;
            }
            if (count($hrmUpdates) > 1) {
                DB::table('hrm_employees')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $user->id)
                    ->update($hrmUpdates);
            }
        }

        $targetRoleId = $currentRoleRow?->role_id ? (string) $currentRoleRow->role_id : null;
        if (isset($data['role']) && $effectiveRoleName !== null) {
            $resolvedRoleId = $resolvedRoleIdForUpdate;
            if (! $resolvedRoleId && in_array($effectiveRoleName, self::ASSIGNABLE_SYSTEM_ROLES, true)) {
                $resolvedRoleId = (string) Str::uuid7();
                DB::table('roles')->insert([
                    'id' => $resolvedRoleId,
                    'tenant_id' => $tenantId,
                    'name' => $effectiveRoleName,
                    'guard_name' => 'web',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            if ($resolvedRoleId) {
                $targetRoleId = (string) $resolvedRoleId;
            }
        }

        if ($targetRoleId !== null) {
            if ($hasStoreIdsPayload) {
                $this->writeRoleAssignments($tenantId, (string) $user->id, $targetRoleId, $validatedStoreIds ?? []);
            } elseif (isset($data['role'])) {
                $existingRoleRow = DB::table('model_has_roles')
                    ->where('tenant_id', $tenantId)
                    ->where('model_id', $user->id)
                    ->exists();
                if ($existingRoleRow) {
                    DB::table('model_has_roles')
                        ->where('tenant_id', $tenantId)
                        ->where('model_id', $user->id)
                        ->update(['role_id' => $targetRoleId, 'updated_at' => now()]);
                } else {
                    $initialStores = [];
                    if (! $actorIsOwnerOrPlatform && $auth['assigned_store_ids'] !== null) {
                        $hrmSid = Schema::hasTable('hrm_employees')
                            ? trim((string) (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('user_id', $user->id)->value('store_id') ?? ''))
                            : '';
                        $initialStores = $hrmSid !== '' && in_array($hrmSid, $auth['assigned_store_ids'], true)
                            ? [$hrmSid]
                            : [$auth['assigned_store_ids'][0]];
                    } elseif ($effectiveRoleName === 'warehouse_manager' && Schema::hasTable('hrm_employees')) {
                        $hrmSid = trim((string) (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('user_id', $user->id)->value('store_id') ?? ''));
                        if ($hrmSid !== '') {
                            $initialStores = [$hrmSid];
                        }
                    }
                    $this->writeRoleAssignments($tenantId, (string) $user->id, $targetRoleId, $initialStores);
                }
            }
        }

        if (Schema::hasTable('audit_logs')) {
            $impersonatorId = $request->hasSession() ? $request->session()->get('impersonator_id') : null;
            AuditLog::write(
                $tenantId,
                (string) ($impersonatorId ?: $request->user()->id),
                'staff.updated',
                $user->id,
                [
                    'role_assigned' => isset($data['role']) ? $effectiveRoleName : null,
                    'password_reset' => ! empty($data['password']),
                    'pin_reset' => ! empty($data['pin']),
                    'store_ids_updated' => $hasStoreIdsPayload,
                    'impersonated' => (bool) $impersonatorId,
                ]
            );
        }

        $finalAssigned = DB::table('model_has_roles')
            ->where('tenant_id', $tenantId)
            ->where('model_id', $user->id)
            ->whereNotNull('store_id')
            ->pluck('store_id')
            ->map(static fn ($s): string => trim((string) $s))
            ->filter(static fn (string $s): bool => $s !== '')
            ->unique()
            ->values()
            ->all();

        return ApiResponse::ok([
            'id' => $user->id,
            'updated' => true,
            'role' => $effectiveRoleName,
            'role_assigned' => $effectiveRoleName !== null,
            'assigned_store_ids' => $finalAssigned,
        ]);
    }

    public function destroy(Request $request, string $staff): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        if (! $this->canManageStaff($request->user()->id, $tenantId, $request)) {
            return ApiResponse::error('permission.denied', 'You do not have permission to manage store staff.', 403);
        }
        if ($staff === $request->user()->id) {
            return ApiResponse::error('validation.failed', 'You cannot remove your own account.', 422);
        }
        if (! Str::isUuid($staff)) {
            return ApiResponse::error('resource.not_found', 'Staff member not found.', 404);
        }

        // SEC-06: Subordinate staff cannot delete a Tenant Owner or Platform Admin
        $targetUser = User::query()->find($staff);
        $targetRole = app(PermissionResolver::class)->roleForUser($staff, $tenantId);
        $auth = $this->actorTenantAuthority($request, $tenantId);
        if (($targetRole === 'owner' || $targetUser?->kind === 'platform') && ! $auth['is_owner_or_platform']) {
            return ApiResponse::error('permission.denied', 'Only a store owner can remove an owner account.', 403);
        }
        if (! $auth['is_owner_or_platform']) {
            if ($targetRole !== null) {
                $targetPerms = $this->effectiveCanonicalPermissionsForRole($tenantId, $targetRole);
                if (array_diff($targetPerms, $auth['permissions']) !== []) {
                    return ApiResponse::error('permission.denied', 'You cannot remove a staff member whose role has permissions exceeding your own.', 403);
                }
            }
            if ($auth['assigned_store_ids'] !== null) {
                $targetAssigned = app(PermissionResolver::class)->assignedStoreIds($staff, $tenantId, false);
                if ($targetRole === null) {
                    $hrmSid = Schema::hasTable('hrm_employees')
                        ? trim((string) (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('user_id', $staff)->value('store_id') ?? ''))
                        : '';
                    if ($hrmSid === '' || ! in_array($hrmSid, $auth['assigned_store_ids'], true)) {
                        return ApiResponse::error('permission.denied', 'You cannot remove staff assigned outside your authorized store branches.', 403);
                    }
                } elseif ($targetAssigned === null || ($targetAssigned !== [] && array_diff($targetAssigned, $auth['assigned_store_ids']) !== [])) {
                    return ApiResponse::error('permission.denied', 'You cannot remove staff assigned outside your authorized store branches.', 403);
                }
            }
        }

        $deleted = StaffProfile::query()->where('tenant_id', $tenantId)->where('user_id', $staff)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Staff member not found.', 404);
        }

        DB::transaction(function () use ($tenantId, $staff): void {
            $now = now();
            DB::table('model_has_roles')->where('tenant_id', $tenantId)->where('model_id', $staff)->delete();

            if (Schema::hasTable('hrm_employees')) {
                $empIds = DB::table('hrm_employees')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $staff)
                    ->pluck('id')
                    ->all();

                DB::table('hrm_employees')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $staff)
                    ->update([
                        'status' => 'terminated',
                        'portal_enabled' => false,
                        'updated_at' => $now,
                    ]);

                if ($empIds !== [] && Schema::hasTable('hrm_leave_requests')) {
                    DB::table('hrm_leave_requests')
                        ->where('tenant_id', $tenantId)
                        ->whereIn('employee_id', $empIds)
                        ->where('status', 'pending')
                        ->update([
                            'status' => 'cancelled',
                            'review_note' => 'Cancelled on staff removal',
                            'updated_at' => $now,
                        ]);
                }

                if ($empIds !== [] && Schema::hasTable('hrm_contracts')) {
                    DB::table('hrm_contracts')
                        ->where('tenant_id', $tenantId)
                        ->whereIn('employee_id', $empIds)
                        ->where('status', 'active')
                        ->update([
                            'status' => 'terminated',
                            'updated_at' => $now,
                        ]);
                }
            }

            if (Schema::hasTable('attendance_punches')) {
                $punchUpdates = [
                    'punched_out_at' => $now,
                    'notes' => 'Auto-closed on staff removal',
                    'updated_at' => $now,
                ];
                if (Schema::hasColumn('attendance_punches', 'auto_checked_out')) {
                    $punchUpdates['auto_checked_out'] = true;
                }
                DB::table('attendance_punches')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $staff)
                    ->whereNull('punched_out_at')
                    ->update($punchUpdates);
            }

            $hasOtherActiveProfile = StaffProfile::query()
                ->withoutTenancy()
                ->where('user_id', $staff)
                ->where('tenant_id', '!=', $tenantId)
                ->where('status', 'active')
                ->exists();
            if (! $hasOtherActiveProfile) {
                User::query()->where('id', $staff)->where('kind', 'staff')->update([
                    'status' => 'inactive',
                    'updated_at' => $now,
                ]);
            }
        });

        $this->revokeUserSessionsAndTokens($staff);
        AuditLog::write($tenantId, $request->user()?->id, 'staff.deleted', $staff, ['role' => $targetRole]);

        return ApiResponse::ok(['id' => $staff, 'deleted' => true]);
    }

    public function roles(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $store = Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        $savedPerms = is_array($store?->settings['role_permissions'] ?? null) ? $store->settings['role_permissions'] : [];
        $savedMeta = is_array($store?->settings['role_meta'] ?? null) ? $store->settings['role_meta'] : [];

        $resolver = app(PermissionResolver::class);
        $ceiling = ($request->hasSession() && $request->session()->get('impersonator_id')) ? null : $resolver->tenantAllowedCeiling($tenantId);

        $allGroups = PermissionCatalog::groups();
        $canonicalKeys = PermissionCatalog::allKeys();
        if ($ceiling !== null) {
            $groups = array_values(array_filter(array_map(function (array $g) use ($ceiling): ?array {
                $items = array_values(array_filter(
                    $g['items'],
                    static fn (array $item): bool => in_array($item['key'], $ceiling, true)
                ));

                return $items === [] ? null : ['group' => $g['group'], 'items' => $items];
            }, $allGroups)));
            $allKeys = array_values(array_filter(
                $canonicalKeys,
                static fn (string $k): bool => in_array($k, $ceiling, true)
            ));
        } else {
            $groups = $allGroups;
            $allKeys = $canonicalKeys;
        }

        $counts = DB::table('model_has_roles')
            ->where('tenant_id', $tenantId)
            ->selectRaw('role_id, count(distinct model_id) as total')
            ->groupBy('role_id')
            ->pluck('total', 'role_id');

        $defaults = PermissionCatalog::defaultRolePermissions();

        $roles = DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->orderBy('created_at')
            ->get()
            ->map(function ($r) use ($savedPerms, $savedMeta, $counts, $defaults, $allKeys, $ceiling) {
                $name = $r->name;
                $hasSaved = array_key_exists($name, $savedPerms) && is_array($savedPerms[$name]);
                if ($name === 'owner') {
                    $perms = $ceiling === null
                        ? array_values(array_unique(array_merge(['*'], $allKeys)))
                        : $allKeys;
                } else {
                    $raw = $hasSaved
                        ? $savedPerms[$name]
                        : ($defaults[$name] ?? ['pos.sell', 'catalog.view', 'orders.view', 'customers.view']);
                    $expanded = PermissionCatalog::expandAliases(array_map('strval', (array) $raw), true);
                    $perms = array_values(array_filter(
                        $allKeys,
                        static fn (string $k): bool => in_array($k, $expanded, true)
                    ));
                }
                $meta = $savedMeta[$name] ?? [];

                return [
                    'id' => $r->id,
                    'code' => $name,
                    'name' => $meta['label'] ?? ucfirst(str_replace('_', ' ', $name)),
                    'label' => $meta['label'] ?? ucfirst(str_replace('_', ' ', $name)),
                    'description' => $meta['description'] ?? $this->defaultRoleDescription($name),
                    'system' => in_array($name, self::SYSTEM_ROLES, true),
                    'is_system' => in_array($name, self::SYSTEM_ROLES, true),
                    'staff_count' => (int) ($counts[$r->id] ?? 0),
                    'permissions' => $perms,
                ];
            });

        return response()->json([
            'data' => $roles,
            'available_permissions' => $allKeys,
            'permission_groups' => $groups,
            'ceiling_restricted' => $ceiling !== null,
            'meta' => ['request_id' => (string) Str::uuid7()],
            'error' => null,
        ]);
    }

    public function storeRole(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        if (! $this->canManageStaff($request->user()->id, $tenantId, $request)) {
            return ApiResponse::error('permission.denied', 'You do not have permission to manage store roles.', 403);
        }
        $data = $request->validate([
            'code' => ['nullable', 'string', 'max:60'],
            'name' => ['required', 'string', 'max:60'],
            'description' => ['nullable', 'string', 'max:200'],
            'permissions' => ['required', 'array'],
        ]);

        $rawCode = ! empty($data['code']) ? $data['code'] : $data['name'];
        $slug = Str::snake(strtolower(trim($rawCode)));
        if ($slug === '' || $slug === 'owner') {
            return ApiResponse::error('validation.failed', 'That role name is reserved.', 422);
        }
        if (DB::table('roles')->where('tenant_id', $tenantId)->where('name', $slug)->exists()) {
            return ApiResponse::error('conflict.duplicate', 'A role with that name already exists.', 422);
        }

        $resolver = app(PermissionResolver::class);
        $auth = $this->actorTenantAuthority($request, $tenantId);
        $ceiling = ($request->hasSession() && $request->session()->get('impersonator_id')) ? null : $resolver->tenantAllowedCeiling($tenantId);
        $allowedKeys = PermissionCatalog::allKeys();
        if ($ceiling !== null) {
            $allowedKeys = array_values(array_filter($allowedKeys, static fn (string $k): bool => in_array($k, $ceiling, true)));
        }
        $rawPerms = array_values(array_unique(array_map(static fn ($p): string => trim((string) $p), $data['permissions'])));
        $expanded = PermissionCatalog::expandAliases($rawPerms);
        $cleanPerms = array_values(array_filter($allowedKeys, static fn (string $k): bool => in_array($k, $expanded, true)));

        if (! $auth['is_owner_or_platform']) {
            if (in_array('*', $rawPerms, true)) {
                return ApiResponse::error('permission.denied', 'Only a store owner can grant wildcard permissions.', 403);
            }
            $excess = array_values(array_diff($cleanPerms, $auth['permissions']));
            if ($excess !== []) {
                return ApiResponse::error(
                    'permission.denied',
                    'You cannot create a role with permissions you do not hold.',
                    403,
                    ['disallowed_permissions' => $excess],
                );
            }
        }

        $id = (string) Str::uuid7();
        DB::table('roles')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $slug,
            'guard_name' => 'web',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $store = Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        if ($store) {
            $settings = $store->settings ?? [];
            $settings['role_permissions'][$slug] = $cleanPerms;
            $settings['role_meta'][$slug] = [
                'label' => trim($data['name']),
                'description' => trim((string) ($data['description'] ?? 'Custom store role')),
            ];
            $store->settings = $settings;
            $store->save();
        }

        AuditLog::write($tenantId, $request->user()?->id, 'staff.role_created', $id, ['code' => $slug, 'permissions_count' => count($cleanPerms)]);

        return ApiResponse::ok([
            'id' => $id,
            'code' => $slug,
            'name' => trim($data['name']),
            'label' => trim($data['name']),
            'system' => false,
            'staff_count' => 0,
            'permissions' => $cleanPerms,
        ], 201);
    }

    public function updateRole(Request $request, string $role): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        if (! $this->canManageStaff($request->user()->id, $tenantId, $request)) {
            return ApiResponse::error('permission.denied', 'You do not have permission to manage store roles.', 403);
        }
        $row = DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($role) {
                if (Str::isUuid($role)) {
                    $q->where('id', $role)->orWhere('name', $role);
                } else {
                    $q->where('name', $role);
                }
            })
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Role not found.', 404);
        }
        $auth = $this->actorTenantAuthority($request, $tenantId);
        if (strtolower(trim((string) $row->name)) === 'owner') {
            return ApiResponse::error(
                $auth['is_owner_or_platform'] ? 'validation.failed' : 'permission.denied',
                'The Owner role always retains full store permissions.',
                $auth['is_owner_or_platform'] ? 422 : 403,
            );
        }

        $data = $request->validate([
            'name' => ['nullable', 'string', 'max:60'],
            'label' => ['nullable', 'string', 'max:60'],
            'description' => ['nullable', 'string', 'max:200'],
            'permissions' => ['required', 'array'],
        ]);

        $resolver = app(PermissionResolver::class);
        $ceiling = ($request->hasSession() && $request->session()->get('impersonator_id')) ? null : $resolver->tenantAllowedCeiling($tenantId);
        $allowedKeys = PermissionCatalog::allKeys();
        if ($ceiling !== null) {
            $allowedKeys = array_values(array_filter($allowedKeys, static fn (string $k): bool => in_array($k, $ceiling, true)));
        }
        $rawPerms = array_values(array_unique(array_map(static fn ($p): string => trim((string) $p), $data['permissions'])));
        $expanded = PermissionCatalog::expandAliases($rawPerms);
        $cleanPerms = array_values(array_filter($allowedKeys, static fn (string $k): bool => in_array($k, $expanded, true)));

        if (! $auth['is_owner_or_platform']) {
            if ($auth['role'] !== null && strtolower((string) $row->name) === strtolower($auth['role'])) {
                return ApiResponse::error('permission.denied', 'You cannot modify your own role permissions.', 403);
            }
            $existingPerms = $this->effectiveCanonicalPermissionsForRole($tenantId, (string) $row->name);
            if (array_diff($existingPerms, $auth['permissions']) !== []) {
                return ApiResponse::error('permission.denied', 'You cannot modify a role with permissions exceeding your own.', 403);
            }
            if (in_array('*', $rawPerms, true)) {
                return ApiResponse::error('permission.denied', 'Only a store owner can grant wildcard permissions.', 403);
            }
            $excess = array_values(array_diff($cleanPerms, $auth['permissions']));
            if ($excess !== []) {
                return ApiResponse::error(
                    'permission.denied',
                    'You cannot grant permissions that you do not hold.',
                    403,
                    ['disallowed_permissions' => $excess],
                );
            }
        }

        $label = $data['label'] ?? ($data['name'] ?? null);

        $store = Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        if ($store) {
            $settings = $store->settings ?? [];
            $settings['role_permissions'][$row->name] = $cleanPerms;
            $existingMeta = $settings['role_meta'][$row->name] ?? [];
            $settings['role_meta'][$row->name] = [
                'label' => $label ?? ($existingMeta['label'] ?? ucfirst($row->name)),
                'description' => $data['description'] ?? ($existingMeta['description'] ?? $this->defaultRoleDescription($row->name)),
            ];
            $store->settings = $settings;
            $store->save();
        }

        AuditLog::write($tenantId, $request->user()?->id, 'staff.role_updated', (string) $row->id, ['code' => $row->name, 'permissions_count' => count($cleanPerms)]);

        return ApiResponse::ok(['id' => $row->id, 'code' => $row->name, 'name' => $row->name, 'updated' => true]);
    }

    public function destroyRole(Request $request, string $role): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        if (! $this->canManageStaff($request->user()->id, $tenantId, $request)) {
            return ApiResponse::error('permission.denied', 'You do not have permission to manage store roles.', 403);
        }
        if (! Str::isUuid($role)) {
            return ApiResponse::error('resource.not_found', 'Role not found.', 404);
        }
        $row = DB::table('roles')->where('tenant_id', $tenantId)->where('id', $role)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Role not found.', 404);
        }
        if (in_array($row->name, self::SYSTEM_ROLES, true)) {
            return ApiResponse::error('validation.failed', 'Default system roles cannot be deleted.', 422);
        }
        $auth = $this->actorTenantAuthority($request, $tenantId);
        if (! $auth['is_owner_or_platform']) {
            if ($auth['role'] !== null && strtolower((string) $row->name) === strtolower($auth['role'])) {
                return ApiResponse::error('permission.denied', 'You cannot delete your own role.', 403);
            }
            $existingPerms = $this->effectiveCanonicalPermissionsForRole($tenantId, (string) $row->name);
            if (array_diff($existingPerms, $auth['permissions']) !== []) {
                return ApiResponse::error('permission.denied', 'You cannot delete a role with permissions exceeding your own.', 403);
            }
        }
        if (DB::table('model_has_roles')->where('role_id', $row->id)->exists()) {
            return ApiResponse::error('conflict.in_use', 'Reassign staff members before deleting this role.', 422);
        }
        DB::table('roles')->where('id', $row->id)->delete();
        AuditLog::write($tenantId, $request->user()?->id, 'staff.role_deleted', (string) $row->id, ['code' => $row->name]);

        return ApiResponse::ok(['id' => $row->id, 'deleted' => true]);
    }

    public function pin(Request $request): JsonResponse
    {
        if ($request->hasSession() && $request->session()->get('impersonator_id')) {
            return ApiResponse::error('impersonation.denied', 'PIN changes are blocked while viewing a store.', 403);
        }
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $data = $request->validate([
            'pin' => ['required', 'regex:/^[0-9]{4}$/'],
        ]);
        $updated = DB::table('staff_profiles')
            ->where('user_id', $request->user()->id)
            ->where('tenant_id', $tenantId)
            ->update([
                'pin_hash' => Hash::make($data['pin']),
                'updated_at' => now(),
            ]);
        if (! $updated) {
            return ApiResponse::error('resource.not_found', 'Staff profile not found.', 404);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'staff.pin_updated', (string) $request->user()?->id);

        return ApiResponse::ok(['saved' => true]);
    }

    // Platform Super Admins (Staff) Management
    public function platformAdmins(): JsonResponse
    {
        $rolesById = Schema::hasTable('platform_roles')
            ? DB::table('platform_roles')->get(['id', 'name', 'slug'])->keyBy('id')
            : collect();

        $cols = ['id', 'name', 'email', 'status', 'two_factor_confirmed_at', 'created_at', 'updated_at'];
        if (Schema::hasColumn('users', 'platform_role_id')) {
            $cols[] = 'platform_role_id';
        }
        if (Schema::hasColumn('users', 'last_login_at')) {
            $cols[] = 'last_login_at';
        }

        $rows = User::query()
            ->where('kind', 'platform')
            ->orderBy('created_at')
            ->get($cols)
            ->map(function (User $u) use ($rolesById) {
                $role = $u->platform_role_id ? $rolesById->get($u->platform_role_id) : null;

                return [
                    'id' => $u->id,
                    'name' => $u->name,
                    'email' => $u->email,
                    'status' => $u->status,
                    'platform_role_id' => $u->platform_role_id ?? null,
                    'role_name' => $role?->name ?? 'Platform Admin',
                    'role_slug' => $role?->slug ?? 'platform-admin',
                    'two_factor_enabled' => $u->two_factor_confirmed_at !== null,
                    'last_login_at' => $u->last_login_at ?? null,
                    'created_at' => $u->created_at,
                    'updated_at' => $u->updated_at,
                ];
            });

        return ApiResponse::ok($rows);
    }

    public function storePlatformAdmin(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180'],
            'password' => ['required', 'string', 'min:8'],
            'status' => ['nullable', 'in:active,suspended'],
            'platform_role_id' => ['nullable', 'uuid'],
        ]);

        $email = strtolower(trim($data['email']));
        if (User::query()->whereRaw('LOWER(email) = ?', [$email])->exists()) {
            return ApiResponse::error('validation.failed', 'That email address is already registered.', 422);
        }

        $actor = RequirePlatformPermission::resolvePermissions($request->user());
        if (! $actor['has_valid_role']) {
            return ApiResponse::error('auth.forbidden', 'A valid platform role assignment is required.', 403);
        }

        $roleId = $data['platform_role_id'] ?? null;
        if (Schema::hasTable('platform_roles') && Schema::hasColumn('users', 'platform_role_id')) {
            if (! $roleId) {
                if (! $actor['is_wildcard']) {
                    return ApiResponse::error('permission.denied', 'Only a Platform Super Admin can assign the wildcard super-admin role.', 403);
                }
                $roleId = DB::table('platform_roles')->where('slug', 'platform-admin')->value('id');
            }

            $roleRow = $roleId ? DB::table('platform_roles')->where('id', $roleId)->first() : null;
            if (! $roleRow) {
                return ApiResponse::error('validation.failed', 'Selected platform role does not exist.', 422);
            }

            $rolePerms = $this->decodePlatformRolePermissions($roleRow->permissions);
            $roleIsWildcard = in_array('*', $rolePerms, true) || $roleRow->slug === 'platform-admin';

            // CRIT-02: Non-wildcard platform staff can ONLY assign roles whose permissions are a subset of their own
            if (! $actor['is_wildcard']) {
                if ($roleIsWildcard) {
                    return ApiResponse::error('permission.denied', 'Only a Platform Super Admin can assign the wildcard super-admin role.', 403);
                }
                $excess = array_values(array_diff(
                    array_intersect($rolePerms, PlatformPermissionCatalog::allKeys()),
                    $actor['permissions'],
                ));
                if ($excess !== []) {
                    return ApiResponse::error(
                        'permission.denied',
                        'You cannot assign a platform role with permissions you do not hold.',
                        403,
                        ['disallowed_permissions' => $excess],
                    );
                }
            }
        }

        $attrs = [
            'kind' => 'platform',
            'name' => $data['name'],
            'email' => $email,
            'password' => $data['password'],
            'must_change_password' => false,
            'status' => $data['status'] ?? 'active',
        ];
        if (Schema::hasColumn('users', 'platform_role_id')) {
            $attrs['platform_role_id'] = $roleId;
        }
        $admin = User::query()->create($attrs);
        AuditLog::privilegedAccess((string) $request->user()?->id, 'platform_admin.created', null, (string) $admin->id);

        return ApiResponse::ok([
            'id' => $admin->id,
            'name' => $admin->name,
            'email' => $admin->email,
            'status' => $admin->status,
            'platform_role_id' => $roleId,
        ], 201);
    }

    public function updatePlatformAdmin(Request $request, string $adminId): JsonResponse
    {
        if (! Str::isUuid($adminId)) {
            return ApiResponse::error('resource.not_found', 'Super Admin not found.', 404);
        }
        $admin = User::query()->where('kind', 'platform')->find($adminId);
        if (! $admin) {
            return ApiResponse::error('resource.not_found', 'Super Admin not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'email' => ['sometimes', 'required', 'email', 'max:180'],
            'password' => ['nullable', 'string', 'min:8'],
            'status' => ['sometimes', 'required', 'in:active,suspended'],
            'platform_role_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        // CRIT-02: Enforce strict permission subset and block self-role escalation on platform staff updates
        $actor = RequirePlatformPermission::resolvePermissions($request->user());
        if (! $actor['has_valid_role']) {
            return ApiResponse::error('auth.forbidden', 'A valid platform role assignment is required.', 403);
        }
        $target = RequirePlatformPermission::resolvePermissions($admin);
        $actorIsSuperAdmin = $actor['is_wildcard'];
        $isSelf = (string) $request->user()?->id === (string) $admin->id;

        if (! $actorIsSuperAdmin) {
            if ($target['is_wildcard']) {
                return ApiResponse::error('permission.denied', 'Only a Platform Super Admin can modify a Super Admin account.', 403);
            }
            if (! $isSelf) {
                $targetBeyondActor = array_values(array_diff(
                    array_intersect($target['permissions'], PlatformPermissionCatalog::allKeys()),
                    $actor['permissions'],
                ));
                if ($targetBeyondActor !== []) {
                    return ApiResponse::error('permission.denied', 'You cannot modify a platform staff member whose role exceeds your permissions.', 403);
                }
            }
        }

        if (array_key_exists('platform_role_id', $data) && Schema::hasTable('platform_roles') && Schema::hasColumn('users', 'platform_role_id')) {
            if ($isSelf && ! $actorIsSuperAdmin) {
                return ApiResponse::error('permission.denied', 'You cannot change your own platform role.', 403);
            }
            $requestedRoleId = $data['platform_role_id'];
            if ($requestedRoleId === null || trim((string) $requestedRoleId) === '') {
                return ApiResponse::error(
                    $actorIsSuperAdmin ? 'validation.failed' : 'permission.denied',
                    'A valid platform role must be assigned.',
                    $actorIsSuperAdmin ? 422 : 403,
                );
            }
            $roleRow = DB::table('platform_roles')->where('id', $requestedRoleId)->first();
            if (! $roleRow) {
                return ApiResponse::error('validation.failed', 'Selected platform role does not exist.', 422);
            }
            $rolePerms = $this->decodePlatformRolePermissions($roleRow->permissions);
            $roleIsWildcard = in_array('*', $rolePerms, true) || $roleRow->slug === 'platform-admin';
            if (! $actorIsSuperAdmin) {
                if ($roleIsWildcard) {
                    return ApiResponse::error('permission.denied', 'Only a Platform Super Admin can assign the wildcard super-admin role.', 403);
                }
                $excess = array_values(array_diff(
                    array_intersect($rolePerms, PlatformPermissionCatalog::allKeys()),
                    $actor['permissions'],
                ));
                if ($excess !== []) {
                    return ApiResponse::error(
                        'permission.denied',
                        'You cannot assign a platform role with permissions you do not hold.',
                        403,
                        ['disallowed_permissions' => $excess],
                    );
                }
            }
        }

        if (isset($data['email'])) {
            $email = strtolower(trim($data['email']));
            if ($email !== strtolower((string) $admin->email)) {
                if (User::query()->whereRaw('LOWER(email) = ?', [$email])->where('id', '!=', $admin->id)->exists()) {
                    return ApiResponse::error('validation.failed', 'That email address is already registered.', 422);
                }
                $admin->email = $email;
            }
        }
        if (isset($data['name'])) {
            $admin->name = $data['name'];
        }
        $mustRevoke = false;
        if (isset($data['status'])) {
            $admin->status = $data['status'];
            if ($data['status'] !== 'active') {
                $mustRevoke = true;
            }
        }
        if (array_key_exists('platform_role_id', $data) && Schema::hasColumn('users', 'platform_role_id')) {
            $admin->platform_role_id = $data['platform_role_id'];
        }
        if (! empty($data['password'])) {
            $admin->password = $data['password'];
            $admin->must_change_password = false;
            $mustRevoke = true;
        }
        $admin->save();

        if ($mustRevoke) {
            $this->revokeUserSessionsAndTokens((string) $admin->id);
        }
        AuditLog::privilegedAccess((string) $request->user()?->id, 'platform_admin.updated', null, (string) $admin->id);

        return ApiResponse::ok(['id' => $admin->id, 'updated' => true]);
    }

    public function destroyPlatformAdmin(Request $request, string $adminId): JsonResponse
    {
        if ($request->user()?->id === $adminId) {
            return ApiResponse::error('validation.failed', 'You cannot delete your own active Super Admin account.', 422);
        }
        if (! Str::isUuid($adminId)) {
            return ApiResponse::error('resource.not_found', 'Super Admin not found.', 404);
        }
        $target = User::query()->where('kind', 'platform')->find($adminId);
        if (! $target) {
            return ApiResponse::error('resource.not_found', 'Super Admin not found.', 404);
        }
        $actor = RequirePlatformPermission::resolvePermissions($request->user());
        if (! $actor['has_valid_role']) {
            return ApiResponse::error('auth.forbidden', 'A valid platform role assignment is required.', 403);
        }
        $targetPerms = RequirePlatformPermission::resolvePermissions($target);
        if (! $actor['is_wildcard']) {
            if ($targetPerms['is_wildcard']) {
                return ApiResponse::error('permission.denied', 'Only a Platform Super Admin can remove a Super Admin account.', 403);
            }
            if (array_diff(array_intersect($targetPerms['permissions'], PlatformPermissionCatalog::allKeys()), $actor['permissions']) !== []) {
                return ApiResponse::error('permission.denied', 'You cannot remove a platform staff member whose role exceeds your permissions.', 403);
            }
        }
        $count = User::query()->where('kind', 'platform')->count();
        if ($count <= 1) {
            return ApiResponse::error('validation.failed', 'At least one Super Admin account must remain active.', 422);
        }
        User::query()->where('kind', 'platform')->where('id', $adminId)->delete();
        $this->revokeUserSessionsAndTokens($adminId);
        AuditLog::privilegedAccess((string) $request->user()?->id, 'platform_admin.deleted', null, $adminId);

        return ApiResponse::ok(['id' => $adminId, 'deleted' => true]);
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

    private function isPlatformSuperAdmin(?User $user): bool
    {
        $resolved = RequirePlatformPermission::resolvePermissions($user);

        return $resolved['has_valid_role'] && $resolved['is_wildcard'];
    }

    /**
     * @return list<string>
     */
    private function decodePlatformRolePermissions(mixed $raw): array
    {
        $perms = is_string($raw) ? json_decode($raw, true) : (array) $raw;
        if (! is_array($perms)) {
            return [];
        }

        return array_values(array_unique(array_filter(array_map(
            static fn ($p): string => trim((string) $p),
            $perms
        ), static fn (string $p): bool => $p !== '')));
    }

    /**
     * Resolve effective tenant authority, expanded permissions, and branch restrictions for the actor.
     *
     * @return array{is_owner_or_platform: bool, role: ?string, permissions: list<string>, assigned_store_ids: list<string>|null}
     */
    private function actorTenantAuthority(Request $request, string $tenantId): array
    {
        $actor = $request->user();
        $impersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
        $resolver = app(PermissionResolver::class);
        $actorRole = $actor ? $resolver->roleForUser((string) $actor->id, $tenantId) : null;
        $isOwnerOrPlatform = $impersonating
            || in_array($actorRole, ['owner', 'platform'], true)
            || ($actor?->kind === 'platform');

        $activeStoreId = $request->hasSession() ? ($request->session()->get('active_store_id') ?: null) : null;
        $permissions = $actor
            ? $resolver->permissionsForUser(
                (string) $actor->id,
                $tenantId,
                $activeStoreId ? (string) $activeStoreId : null,
                $impersonating,
            )
            : [];
        $assignedStoreIds = $actor
            ? $resolver->assignedStoreIds((string) $actor->id, $tenantId, $impersonating)
            : [];

        return [
            'is_owner_or_platform' => $isOwnerOrPlatform,
            'role' => $actorRole,
            'permissions' => $permissions,
            'assigned_store_ids' => $assignedStoreIds,
        ];
    }

    /**
     * Resolve canonical permissions currently granted to a tenant role name.
     *
     * @return list<string>
     */
    private function effectiveCanonicalPermissionsForRole(string $tenantId, string $roleName): array
    {
        $key = strtolower(trim($roleName));
        $allKeys = PermissionCatalog::allKeys();
        if ($key === 'owner') {
            return $allKeys;
        }

        $store = Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        $savedPerms = is_array($store?->settings['role_permissions'] ?? null)
            ? $store->settings['role_permissions']
            : [];

        $raw = (array_key_exists($key, $savedPerms) && is_array($savedPerms[$key]))
            ? $savedPerms[$key]
            : (PermissionCatalog::defaultRolePermissions()[$key] ?? ['pos.sell', 'catalog.view', 'orders.view', 'customers.view']);

        $expanded = PermissionCatalog::expandAliases(array_map('strval', $raw), true);

        return array_values(array_intersect($allKeys, $expanded));
    }

    private function defaultRoleDescription(string $name): string
    {
        return match ($name) {
            'owner' => 'Full administrative access to all store modules, billing, staff, and security settings.',
            'manager' => 'Store operations manager with POS, catalog, inventory, purchases, orders, and reports access.',
            'cashier' => 'Counter billing specialist with POS terminal, shift register, customer lookup, and order pickup.',
            'inventory' => 'Stock & warehouse controller with product catalog, GRN purchases, stock counts, and transfers.',
            'warehouse_manager' => 'Assigned warehouse operations lead managing bins, put-away, GRN receiving, stock counts, transfers, and online order fulfillment.',
            'delivery' => 'Fulfilment & rider coordinator with online order pick-list, dispatch, and delivery OTP handover.',
            default => 'Custom store role with tailored module permissions.',
        };
    }

    /**
     * Validate store_ids belong to `$tenantId` and enforce warehouse assignment for `warehouse_manager`.
     *
     * @param  list<string>  $rawStoreIds
     * @return list<string>|JsonResponse
     */
    private function validateAssignedStores(string $tenantId, string $roleName, array $rawStoreIds): array|JsonResponse
    {
        $cleanIds = array_values(array_unique(array_filter(array_map(
            static fn ($id): string => trim((string) $id),
            $rawStoreIds
        ))));

        $validStores = $cleanIds === []
            ? collect()
            : Store::query()
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $cleanIds)
                ->get(['id', 'location_role']);

        if ($cleanIds !== [] && $validStores->count() !== count($cleanIds)) {
            return ApiResponse::error(
                'validation.failed',
                'One or more assigned store or warehouse locations do not belong to this tenant.',
                422,
            );
        }

        if ($roleName === 'warehouse_manager') {
            $hasWarehouse = $validStores->contains(
                static fn (Store $s): bool => in_array((string) ($s->location_role ?? ''), ['warehouse', 'dark_store'], true)
            );
            if ($validStores->isEmpty() || ! $hasWarehouse) {
                return ApiResponse::error(
                    'validation.failed',
                    'Warehouse Manager accounts must be assigned to at least one warehouse location.',
                    422,
                );
            }
        }

        return $cleanIds;
    }

    /**
     * Replace `model_has_roles` rows for `(tenant_id, model_id)` with 1 row per assigned store_id,
     * or 1 tenant-wide row (`store_id = null`) when `$storeIds` is empty.
     *
     * @param  list<string>  $storeIds
     */
    private function writeRoleAssignments(string $tenantId, string $userId, string $roleId, array $storeIds): void
    {
        DB::table('model_has_roles')
            ->where('tenant_id', $tenantId)
            ->where('model_id', $userId)
            ->delete();

        $now = now();
        if ($storeIds === []) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $roleId,
                'model_id' => $userId,
                'model_type' => User::class,
                'tenant_id' => $tenantId,
                'store_id' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            return;
        }

        foreach ($storeIds as $storeId) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $roleId,
                'model_id' => $userId,
                'model_type' => User::class,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }
    }

    private function canManageStaff(string $userId, string $tenantId, ?Request $request = null): bool
    {
        $req = $request ?? (function_exists('request') ? request() : null);
        $activeStoreId = ($req && $req->hasSession()) ? ($req->session()->get('active_store_id') ?: null) : null;
        $isImpersonating = ($req && $req->hasSession()) ? (bool) $req->session()->get('impersonator_id') : false;

        return app(PermissionResolver::class)->hasAny(
            $userId,
            $tenantId,
            ['staff.manage'],
            $activeStoreId ? (string) $activeStoreId : null,
            $isImpersonating,
        );
    }

    private function staffLimit(string $tenantId): int
    {
        return app(Entitlement::class)->value($tenantId, 'limit.staff');
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (app(AttendancePolicyService::class)->resolveTenantId($request) ?? '');
    }

    private function ensureSyncedHrmEmployee(string $tenantId, User $user, ?string $roleName, ?string $storeId): void
    {
        if (! Schema::hasTable('hrm_employees')) {
            return;
        }

        $email = strtolower(trim((string) $user->email));
        $fullName = trim((string) $user->name);
        $parts = preg_split('/\s+/', $fullName, 2) ?: [$fullName];
        $firstName = mb_substr($parts[0] ?: 'Staff', 0, 80);
        $lastName = isset($parts[1]) && trim($parts[1]) !== '' ? mb_substr(trim($parts[1]), 0, 80) : null;

        $existing = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($user, $email): void {
                $q->where('user_id', $user->id)->orWhereRaw('LOWER(email) = ?', [$email]);
            })
            ->first();

        $now = now();
        if ($existing) {
            DB::table('hrm_employees')
                ->where('id', $existing->id)
                ->update([
                    'user_id' => (string) $user->id,
                    'first_name' => $firstName,
                    'last_name' => $lastName,
                    'email' => $email,
                    'phone' => $user->phone_e164 ?: $existing->phone,
                    'store_id' => $storeId ?: $existing->store_id,
                    'role_name' => $roleName,
                    'portal_enabled' => true,
                    'status' => 'active',
                    'updated_at' => $now,
                ]);

            return;
        }

        $seq = DB::table('hrm_employees')->where('tenant_id', $tenantId)->count() + 1;
        $code = 'EMP-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
        while (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('employee_code', $code)->exists()) {
            $seq++;
            $code = 'EMP-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
        }

        DB::table('hrm_employees')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => (string) $user->id,
            'employee_code' => $code,
            'first_name' => $firstName,
            'last_name' => $lastName,
            'email' => $email,
            'phone' => $user->phone_e164 ?: null,
            'date_of_birth' => null,
            'joining_date' => IsoTime::todayLocal(),
            'store_id' => $storeId,
            'role_name' => $roleName,
            'employment_type' => 'full_time',
            'base_salary_paise' => 0,
            'portal_password_hash' => null,
            'portal_password_changed' => true,
            'portal_enabled' => true,
            'status' => 'active',
            'created_at' => $now,
            'updated_at' => $now,
        ]);
    }

    private function normalizePhoneE164(?string $raw): ?string
    {
        $trimmed = trim((string) ($raw ?? ''));
        if ($trimmed === '') {
            return null;
        }
        $digits = preg_replace('/\D+/', '', $trimmed) ?? '';
        if (strlen($digits) === 10) {
            return '+91'.$digits;
        }
        if (strlen($digits) === 12 && str_starts_with($digits, '91')) {
            return '+'.$digits;
        }
        if (str_starts_with($trimmed, '+') && $digits !== '') {
            return '+'.$digits;
        }

        return $digits !== '' ? $digits : $trimmed;
    }
}
