<?php

namespace App\Modules\Hrm\Http\Controllers;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionCatalog;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class HrmController
{
    public function overview(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $today = now()->toDateString();

        return ApiResponse::ok([
            'companies_count' => (int) DB::table('hrm_companies')->where('tenant_id', $tenantId)->count(),
            'departments_count' => (int) DB::table('hrm_departments')->where('tenant_id', $tenantId)->count(),
            'designations_count' => (int) DB::table('hrm_designations')->where('tenant_id', $tenantId)->count(),
            'shifts_count' => (int) DB::table('hrm_office_shifts')->where('tenant_id', $tenantId)->count(),
            'active_employees_count' => (int) DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('status', 'active')->count(),
            'total_employees_count' => (int) DB::table('hrm_employees')->where('tenant_id', $tenantId)->count(),
            'present_today_count' => (int) DB::table('attendance_punches')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($today) {
                    $q->where('work_date', $today)->orWhere('punched_in_at', '>=', now()->startOfDay());
                })
                ->count(),
            'pending_leave_requests_count' => (int) DB::table('hrm_leave_requests')
                ->where('tenant_id', $tenantId)
                ->where('status', 'pending')
                ->count(),
            'upcoming_holidays_count' => (int) DB::table('hrm_holidays')
                ->where('tenant_id', $tenantId)
                ->where('end_date', '>=', $today)
                ->count(),
            'latest_payroll_paise' => (int) DB::table('hrm_payrolls')
                ->where('tenant_id', $tenantId)
                ->where('pay_month', now()->format('Y-m'))
                ->sum('net_pay_paise'),
            'active_contracts_count' => (int) DB::table('hrm_contracts')
                ->where('tenant_id', $tenantId)
                ->where('status', 'active')
                ->count(),
        ]);
    }

    /* ========================================================================
     * 1. COMPANIES
     * ====================================================================== */

    public function companies(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('hrm_companies')
            ->where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeCompany(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'phone' => ['nullable', 'string', 'max:32'],
            'email' => ['nullable', 'email', 'max:160'],
            'country' => ['nullable', 'string', 'max:80'],
            'city' => ['nullable', 'string', 'max:80'],
            'address' => ['nullable', 'string', 'max:300'],
            'registration_no' => ['nullable', 'string', 'max:80'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        $id = (string) Str::uuid7();
        DB::table('hrm_companies')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'phone' => $data['phone'] ?? null,
            'email' => $data['email'] ?? null,
            'country' => $data['country'] ?? null,
            'city' => $data['city'] ?? null,
            'address' => $data['address'] ?? null,
            'registration_no' => $data['registration_no'] ?? null,
            'status' => $data['status'] ?? 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_companies')->where('id', $id)->first(), 201);
    }

    public function updateCompany(Request $request, string $company): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_companies')->where('id', $company)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Company not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'phone' => ['nullable', 'string', 'max:32'],
            'email' => ['nullable', 'email', 'max:160'],
            'country' => ['nullable', 'string', 'max:80'],
            'city' => ['nullable', 'string', 'max:80'],
            'address' => ['nullable', 'string', 'max:300'],
            'registration_no' => ['nullable', 'string', 'max:80'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        DB::table('hrm_companies')->where('id', $company)->update([
            'name' => trim($data['name']),
            'phone' => $data['phone'] ?? null,
            'email' => $data['email'] ?? null,
            'country' => $data['country'] ?? null,
            'city' => $data['city'] ?? null,
            'address' => $data['address'] ?? null,
            'registration_no' => $data['registration_no'] ?? null,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_companies')->where('id', $company)->first());
    }

    public function destroyCompany(Request $request, string $company): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $deleted = DB::table('hrm_companies')->where('id', $company)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Company not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 2. DEPARTMENTS
     * ====================================================================== */

    public function departments(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('hrm_departments')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_departments.company_id')
            ->where('hrm_departments.tenant_id', $tenantId)
            ->orderBy('hrm_departments.name')
            ->get([
                'hrm_departments.*',
                'hrm_companies.name as company_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeDepartment(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['nullable', 'string', 'max:32'],
            'company_id' => ['nullable', 'uuid'],
            'head_employee_id' => ['nullable', 'uuid'],
            'description' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        $id = (string) Str::uuid7();
        DB::table('hrm_departments')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'company_id' => $data['company_id'] ?? null,
            'name' => trim($data['name']),
            'code' => isset($data['code']) ? strtoupper(trim($data['code'])) : null,
            'head_employee_id' => $data['head_employee_id'] ?? null,
            'description' => $data['description'] ?? null,
            'status' => $data['status'] ?? 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_departments')->where('id', $id)->first(), 201);
    }

    public function updateDepartment(Request $request, string $department): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_departments')->where('id', $department)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Department not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['nullable', 'string', 'max:32'],
            'company_id' => ['nullable', 'uuid'],
            'head_employee_id' => ['nullable', 'uuid'],
            'description' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        DB::table('hrm_departments')->where('id', $department)->update([
            'company_id' => $data['company_id'] ?? null,
            'name' => trim($data['name']),
            'code' => isset($data['code']) ? strtoupper(trim($data['code'])) : null,
            'head_employee_id' => $data['head_employee_id'] ?? null,
            'description' => $data['description'] ?? null,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_departments')->where('id', $department)->first());
    }

    public function destroyDepartment(Request $request, string $department): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $deleted = DB::table('hrm_departments')->where('id', $department)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Department not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 3. DESIGNATIONS
     * ====================================================================== */

    public function designations(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('hrm_designations')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_designations.company_id')
            ->leftJoin('hrm_departments', 'hrm_departments.id', '=', 'hrm_designations.department_id')
            ->where('hrm_designations.tenant_id', $tenantId)
            ->orderBy('hrm_designations.name')
            ->get([
                'hrm_designations.*',
                'hrm_companies.name as company_name',
                'hrm_departments.name as department_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeDesignation(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'company_id' => ['nullable', 'uuid'],
            'department_id' => ['nullable', 'uuid'],
            'description' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        $id = (string) Str::uuid7();
        DB::table('hrm_designations')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'company_id' => $data['company_id'] ?? null,
            'department_id' => $data['department_id'] ?? null,
            'name' => trim($data['name']),
            'description' => $data['description'] ?? null,
            'status' => $data['status'] ?? 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_designations')->where('id', $id)->first(), 201);
    }

    public function updateDesignation(Request $request, string $designation): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_designations')->where('id', $designation)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Designation not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'company_id' => ['nullable', 'uuid'],
            'department_id' => ['nullable', 'uuid'],
            'description' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        DB::table('hrm_designations')->where('id', $designation)->update([
            'company_id' => $data['company_id'] ?? null,
            'department_id' => $data['department_id'] ?? null,
            'name' => trim($data['name']),
            'description' => $data['description'] ?? null,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_designations')->where('id', $designation)->first());
    }

    public function destroyDesignation(Request $request, string $designation): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $deleted = DB::table('hrm_designations')->where('id', $designation)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Designation not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 4. OFFICE SHIFTS
     * ====================================================================== */

    public function shifts(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('hrm_office_shifts')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_office_shifts.company_id')
            ->where('hrm_office_shifts.tenant_id', $tenantId)
            ->orderBy('hrm_office_shifts.name')
            ->get([
                'hrm_office_shifts.*',
                'hrm_companies.name as company_name',
            ])
            ->map(function ($s) {
                $s->weekly_schedule = is_string($s->weekly_schedule) ? json_decode($s->weekly_schedule, true) : ($s->weekly_schedule ?? []);

                return $s;
            });

        return ApiResponse::ok($rows);
    }

    public function storeShift(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'company_id' => ['nullable', 'uuid'],
            'start_time' => ['required', 'string', 'max:10'],
            'end_time' => ['required', 'string', 'max:10'],
            'grace_minutes' => ['nullable', 'integer', 'min:0', 'max:180'],
            'weekly_schedule' => ['nullable', 'array'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        $id = (string) Str::uuid7();
        DB::table('hrm_office_shifts')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'company_id' => $data['company_id'] ?? null,
            'name' => trim($data['name']),
            'start_time' => $data['start_time'],
            'end_time' => $data['end_time'],
            'grace_minutes' => $data['grace_minutes'] ?? 15,
            'weekly_schedule' => json_encode($data['weekly_schedule'] ?? ['mon', 'tue', 'wed', 'thu', 'fri', 'sat']),
            'status' => $data['status'] ?? 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_office_shifts')->where('id', $id)->first(), 201);
    }

    public function updateShift(Request $request, string $shift): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_office_shifts')->where('id', $shift)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Office shift not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'company_id' => ['nullable', 'uuid'],
            'start_time' => ['required', 'string', 'max:10'],
            'end_time' => ['required', 'string', 'max:10'],
            'grace_minutes' => ['nullable', 'integer', 'min:0', 'max:180'],
            'weekly_schedule' => ['nullable', 'array'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        DB::table('hrm_office_shifts')->where('id', $shift)->update([
            'company_id' => $data['company_id'] ?? null,
            'name' => trim($data['name']),
            'start_time' => $data['start_time'],
            'end_time' => $data['end_time'],
            'grace_minutes' => $data['grace_minutes'] ?? $row->grace_minutes,
            'weekly_schedule' => isset($data['weekly_schedule']) ? json_encode($data['weekly_schedule']) : $row->weekly_schedule,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_office_shifts')->where('id', $shift)->first());
    }

    public function destroyShift(Request $request, string $shift): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $deleted = DB::table('hrm_office_shifts')->where('id', $shift)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Office shift not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 5. EMPLOYEES (AUTO-SYNCS TO USERS + STAFF PROFILES + ROLES FOR /staff)
     * ====================================================================== */

    public function employees(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $rows = DB::table('hrm_employees')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_employees.company_id')
            ->leftJoin('hrm_departments', 'hrm_departments.id', '=', 'hrm_employees.department_id')
            ->leftJoin('hrm_designations', 'hrm_designations.id', '=', 'hrm_employees.designation_id')
            ->leftJoin('hrm_office_shifts', 'hrm_office_shifts.id', '=', 'hrm_employees.office_shift_id')
            ->leftJoin('stores', 'stores.id', '=', 'hrm_employees.store_id')
            ->where('hrm_employees.tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('hrm_employees.store_id', $assignedStoreIds))
            ->orderBy('hrm_employees.first_name')
            ->get([
                'hrm_employees.id',
                'hrm_employees.tenant_id',
                'hrm_employees.user_id',
                'hrm_employees.employee_code',
                'hrm_employees.first_name',
                'hrm_employees.last_name',
                'hrm_employees.email',
                'hrm_employees.phone',
                'hrm_employees.date_of_birth',
                'hrm_employees.gender',
                'hrm_employees.joining_date',
                'hrm_employees.company_id',
                'hrm_employees.department_id',
                'hrm_employees.designation_id',
                'hrm_employees.office_shift_id',
                'hrm_employees.store_id',
                'hrm_employees.role_name',
                'hrm_employees.employment_type',
                'hrm_employees.base_salary_paise',
                'hrm_employees.address',
                'hrm_employees.emergency_contact_name',
                'hrm_employees.emergency_contact_phone',
                'hrm_employees.bank_name',
                'hrm_employees.bank_account_no',
                'hrm_employees.bank_ifsc',
                'hrm_employees.gov_id_number',
                'hrm_employees.portal_password_changed',
                'hrm_employees.portal_enabled',
                'hrm_employees.status',
                'hrm_employees.created_at',
                'hrm_companies.name as company_name',
                'hrm_departments.name as department_name',
                'hrm_designations.name as designation_name',
                'hrm_office_shifts.name as office_shift_name',
                'stores.name as store_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeEmployee(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'employee_code' => ['nullable', 'string', 'max:40'],
            'first_name' => ['required', 'string', 'max:80'],
            'last_name' => ['nullable', 'string', 'max:80'],
            'email' => ['required', 'email', 'max:180'],
            'password' => ['nullable', 'string', 'min:8', 'max:120'],
            'phone' => ['nullable', 'string', 'max:32'],
            'date_of_birth' => ['nullable', 'date_format:Y-m-d'],
            'gender' => ['nullable', Rule::in(['male', 'female', 'other'])],
            'joining_date' => ['nullable', 'date_format:Y-m-d'],
            'company_id' => ['nullable', 'uuid'],
            'department_id' => ['nullable', 'uuid'],
            'designation_id' => ['nullable', 'uuid'],
            'office_shift_id' => ['nullable', 'uuid'],
            'store_id' => ['nullable', 'uuid'],
            'role_name' => ['nullable', 'string', 'max:60'],
            'employment_type' => ['nullable', Rule::in(['full_time', 'part_time', 'contract', 'intern'])],
            'base_salary_paise' => ['nullable', 'integer', 'min:0'],
            'address' => ['nullable', 'string', 'max:300'],
            'emergency_contact_name' => ['nullable', 'string', 'max:120'],
            'emergency_contact_phone' => ['nullable', 'string', 'max:32'],
            'bank_name' => ['nullable', 'string', 'max:120'],
            'bank_account_no' => ['nullable', 'string', 'max:64'],
            'bank_ifsc' => ['nullable', 'string', 'max:32'],
            'gov_id_number' => ['nullable', 'string', 'max:64'],
            'portal_enabled' => ['nullable', 'boolean'],
        ]);

        $email = strtolower(trim($data['email']));
        $roleName = strtolower(trim((string) ($data['role_name'] ?? 'cashier')));
        if ($roleName === '') {
            $roleName = 'cashier';
        }
        $actorIsOwnerOrPlatform = $this->isActorOwnerOrPlatform($request, $tenantId);
        if ($this->isOwnerRoleName($roleName)) {
            return ApiResponse::error(
                $actorIsOwnerOrPlatform ? 'validation.failed' : 'permission.denied',
                'The owner role cannot be assigned to HRM employees.',
                $actorIsOwnerOrPlatform ? 422 : 403,
            );
        }
        if (! $this->canActorAssignRole($request, $tenantId, $roleName)) {
            return ApiResponse::error('permission.denied', 'You cannot assign a role with permissions you do not hold.', 403);
        }

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $targetStoreId = isset($data['store_id']) && trim((string) $data['store_id']) !== '' ? trim((string) $data['store_id']) : null;
        if ($assignedStoreIds !== null) {
            if ($targetStoreId === null || ! in_array($targetStoreId, $assignedStoreIds, true)) {
                return ApiResponse::error(
                    'permission.branch_denied',
                    'You can only onboard employees within your assigned store branches.',
                    403,
                );
            }
        }
        $pinToStoreId = $assignedStoreIds !== null ? $targetStoreId : null;

        if (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('email', $email)->exists()) {
            return ApiResponse::error('validation.failed', 'An employee with this email already exists.', 422);
        }

        $existingUser = User::query()->whereRaw('LOWER(email) = ?', [$email])->first();
        if ($existingUser) {
            if ($existingUser->kind !== 'staff') {
                return ApiResponse::error('validation.failed', 'That email belongs to a non-staff account.', 422);
            }
            $belongsElsewhere = StaffProfile::query()
                ->where('user_id', $existingUser->id)
                ->where('tenant_id', '!=', $tenantId)
                ->exists();
            if ($belongsElsewhere) {
                return ApiResponse::error('validation.failed', 'That email is already registered under another tenant.', 422);
            }
            // SEC-06: Subordinate HRM staff cannot overwrite a Tenant Owner's credentials/role via employee onboarding
            if ($this->isTargetOwnerOrPlatform((string) $existingUser->id, $tenantId) && ! $actorIsOwnerOrPlatform) {
                return ApiResponse::error('permission.denied', 'Only a store owner can modify an owner account.', 403);
            }
            if ($assignedStoreIds !== null) {
                $existingTargetBranches = app(PermissionResolver::class)->assignedStoreIds((string) $existingUser->id, $tenantId, false);
                if ($existingTargetBranches === null || ($existingTargetBranches !== [] && array_diff($existingTargetBranches, $assignedStoreIds) !== [])) {
                    return ApiResponse::error('permission.branch_denied', 'You cannot modify staff assigned outside your store branches.', 403);
                }
            }
        } elseif (empty($data['password'])) {
            return ApiResponse::error(
                'validation.failed',
                'A login password (at least 8 characters) is required when onboarding a new employee.',
                422,
                ['password' => ['A login password (at least 8 characters) is required when onboarding a new employee.']]
            );
        }

        $needsNewStaffProfile = ! $existingUser
            || ! StaffProfile::query()->where('tenant_id', $tenantId)->where('user_id', $existingUser->id)->exists();
        if ($needsNewStaffProfile) {
            $limit = app(Entitlement::class)->value($tenantId, 'limit.staff');
            $count = StaffProfile::query()->where('tenant_id', $tenantId)->count();
            if ($limit >= 0 && $count >= $limit) {
                return ApiResponse::error('entitlement.limit_exceeded', 'The plan has no room for another staff member.', 422, [
                    'feature' => 'limit.staff',
                    'limit' => $limit,
                ]);
            }
        }

        $fullName = trim($data['first_name'].' '.($data['last_name'] ?? ''));
        $normalizedPhone = $this->normalizePhoneE164($data['phone'] ?? null);

        $employeeId = DB::transaction(function () use ($tenantId, $data, $email, $roleName, $existingUser, $fullName, $normalizedPhone, $pinToStoreId) {
            $user = $existingUser;
            if (! $user) {
                $user = User::query()->create([
                    'kind' => 'staff',
                    'name' => $fullName,
                    'email' => $email,
                    'phone_e164' => $normalizedPhone,
                    'password' => (string) $data['password'],
                    'must_change_password' => false,
                    'status' => 'active',
                ]);
            } else {
                $dirty = false;
                if ($normalizedPhone !== null) {
                    $user->phone_e164 = $normalizedPhone;
                    $dirty = true;
                }
                if (! empty($data['password'])) {
                    $user->password = (string) $data['password'];
                    $user->must_change_password = false;
                    $dirty = true;
                }
                if ($dirty) {
                    $user->save();
                }
            }

            $profile = StaffProfile::query()
                ->where('tenant_id', $tenantId)
                ->where('user_id', $user->id)
                ->first();
            if (! $profile) {
                StaffProfile::query()->create([
                    'user_id' => $user->id,
                    'tenant_id' => $tenantId,
                    'display_name' => $fullName,
                    'status' => 'active',
                ]);
            }

            $this->syncUserRole($tenantId, $user->id, $roleName, $pinToStoreId);

            $code = trim((string) ($data['employee_code'] ?? ''));
            if ($code === '') {
                $seq = DB::table('hrm_employees')->where('tenant_id', $tenantId)->count() + 1;
                $code = 'EMP-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
                while (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('employee_code', $code)->exists()) {
                    $seq++;
                    $code = 'EMP-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
                }
            }

            $empId = (string) Str::uuid7();
            DB::table('hrm_employees')->insert([
                'id' => $empId,
                'tenant_id' => $tenantId,
                'user_id' => $user->id,
                'employee_code' => $code,
                'first_name' => trim($data['first_name']),
                'last_name' => isset($data['last_name']) ? trim($data['last_name']) : null,
                'email' => $email,
                'phone' => $normalizedPhone,
                'date_of_birth' => $data['date_of_birth'] ?? null,
                'gender' => $data['gender'] ?? null,
                'joining_date' => $data['joining_date'] ?? now()->toDateString(),
                'company_id' => $data['company_id'] ?? null,
                'department_id' => $data['department_id'] ?? null,
                'designation_id' => $data['designation_id'] ?? null,
                'office_shift_id' => $data['office_shift_id'] ?? null,
                'store_id' => $data['store_id'] ?? null,
                'role_name' => $roleName,
                'employment_type' => $data['employment_type'] ?? 'full_time',
                'base_salary_paise' => (int) ($data['base_salary_paise'] ?? 0),
                'address' => $data['address'] ?? null,
                'emergency_contact_name' => $data['emergency_contact_name'] ?? null,
                'emergency_contact_phone' => $data['emergency_contact_phone'] ?? null,
                'bank_name' => $data['bank_name'] ?? null,
                'bank_account_no' => $data['bank_account_no'] ?? null,
                'bank_ifsc' => $data['bank_ifsc'] ?? null,
                'gov_id_number' => $data['gov_id_number'] ?? null,
                'portal_password_hash' => null,
                'portal_password_changed' => true,
                'portal_enabled' => (bool) ($data['portal_enabled'] ?? true),
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $empId;
        });

        AuditLog::write($tenantId, $request->user()?->id, 'hrm.employee_created', $employeeId);

        $created = DB::table('hrm_employees')->where('id', $employeeId)->first();
        if ($created) {
            unset($created->portal_password_hash);
        }

        return ApiResponse::ok($created, 201);
    }

    public function updateEmployee(Request $request, string $employee): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_employees')->where('id', $employee)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Employee not found.', 404);
        }
        if (! $this->canActorManageEmployeeBranch($request, $tenantId, $row)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot modify employees outside your assigned store branches.', 403);
        }

        $data = $request->validate([
            'employee_code' => ['nullable', 'string', 'max:40'],
            'first_name' => ['required', 'string', 'max:80'],
            'last_name' => ['nullable', 'string', 'max:80'],
            'email' => ['required', 'email', 'max:180'],
            'password' => ['nullable', 'string', 'min:8', 'max:120'],
            'phone' => ['nullable', 'string', 'max:32'],
            'date_of_birth' => ['nullable', 'date_format:Y-m-d'],
            'gender' => ['nullable', Rule::in(['male', 'female', 'other'])],
            'joining_date' => ['nullable', 'date_format:Y-m-d'],
            'company_id' => ['nullable', 'uuid'],
            'department_id' => ['nullable', 'uuid'],
            'designation_id' => ['nullable', 'uuid'],
            'office_shift_id' => ['nullable', 'uuid'],
            'store_id' => ['nullable', 'uuid'],
            'role_name' => ['nullable', 'string', 'max:60'],
            'employment_type' => ['nullable', Rule::in(['full_time', 'part_time', 'contract', 'intern'])],
            'base_salary_paise' => ['nullable', 'integer', 'min:0'],
            'address' => ['nullable', 'string', 'max:300'],
            'emergency_contact_name' => ['nullable', 'string', 'max:120'],
            'emergency_contact_phone' => ['nullable', 'string', 'max:32'],
            'bank_name' => ['nullable', 'string', 'max:120'],
            'bank_account_no' => ['nullable', 'string', 'max:64'],
            'bank_ifsc' => ['nullable', 'string', 'max:32'],
            'gov_id_number' => ['nullable', 'string', 'max:64'],
            'portal_enabled' => ['nullable', 'boolean'],
            'status' => ['nullable', Rule::in(['active', 'on_leave', 'terminated'])],
        ]);

        $email = strtolower(trim($data['email']));
        $actorIsOwnerOrPlatform = $this->isActorOwnerOrPlatform($request, $tenantId);
        $currentRoleName = strtolower(trim((string) ($row->role_name ?? 'cashier')));
        $roleName = strtolower(trim((string) ($data['role_name'] ?? $row->role_name ?? 'cashier')));
        if ($roleName === '') {
            $roleName = 'cashier';
        }

        if ((($row->user_id && $this->isTargetOwnerOrPlatform((string) $row->user_id, $tenantId)) || $this->isOwnerRoleName($row->role_name ?? null))
            && ! $actorIsOwnerOrPlatform) {
            return ApiResponse::error('permission.denied', 'Only a store owner can modify an owner account.', 403);
        }

        if ($this->isOwnerRoleName($roleName)) {
            return ApiResponse::error(
                $actorIsOwnerOrPlatform ? 'validation.failed' : 'permission.denied',
                'The owner role cannot be assigned manually.',
                $actorIsOwnerOrPlatform ? 422 : 403,
            );
        }

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $targetStoreId = array_key_exists('store_id', $data)
            ? (trim((string) ($data['store_id'] ?? '')) !== '' ? trim((string) $data['store_id']) : null)
            : ($row->store_id ? (string) $row->store_id : null);
        if ($assignedStoreIds !== null) {
            if ($targetStoreId === null || ! in_array($targetStoreId, $assignedStoreIds, true)) {
                return ApiResponse::error(
                    'permission.branch_denied',
                    'You cannot assign or clear an employee branch outside your authorized store branches.',
                    403,
                );
            }
        }

        if (! $actorIsOwnerOrPlatform) {
            if ($row->user_id && (string) $row->user_id === (string) $request->user()?->id && $roleName !== $currentRoleName) {
                return ApiResponse::error('permission.denied', 'You cannot change your own role.', 403);
            }
            if (! $this->canActorAssignRole($request, $tenantId, $roleName)) {
                return ApiResponse::error('permission.denied', 'You cannot assign a role with permissions you do not hold.', 403);
            }
        }

        if ($row->user_id && User::query()->whereRaw('LOWER(email) = ?', [$email])->where('id', '!=', $row->user_id)->exists()) {
            return ApiResponse::error('validation.failed', 'That email is already assigned to another account.', 422);
        }

        $fullName = trim($data['first_name'].' '.($data['last_name'] ?? ''));
        $empStatus = $data['status'] ?? $row->status;
        $userStatus = $empStatus === 'terminated' ? 'suspended' : 'active';
        $normalizedPhone = array_key_exists('phone', $data)
            ? $this->normalizePhoneE164($data['phone'])
            : ($row->phone ?? null);
        $pinToStoreId = $assignedStoreIds !== null ? $targetStoreId : null;

        DB::transaction(function () use ($tenantId, $employee, $row, $data, $email, $roleName, $fullName, $empStatus, $userStatus, $normalizedPhone, $targetStoreId, $pinToStoreId) {
            $updates = [
                'employee_code' => trim((string) ($data['employee_code'] ?? $row->employee_code)),
                'first_name' => trim($data['first_name']),
                'last_name' => isset($data['last_name']) ? trim($data['last_name']) : null,
                'email' => $email,
                'phone' => $normalizedPhone,
                'date_of_birth' => array_key_exists('date_of_birth', $data) ? $data['date_of_birth'] : $row->date_of_birth,
                'gender' => $data['gender'] ?? null,
                'joining_date' => $data['joining_date'] ?? $row->joining_date,
                'company_id' => $data['company_id'] ?? null,
                'department_id' => $data['department_id'] ?? null,
                'designation_id' => $data['designation_id'] ?? null,
                'office_shift_id' => $data['office_shift_id'] ?? null,
                'store_id' => $targetStoreId,
                'role_name' => $roleName,
                'employment_type' => $data['employment_type'] ?? $row->employment_type,
                'base_salary_paise' => (int) ($data['base_salary_paise'] ?? $row->base_salary_paise),
                'address' => $data['address'] ?? null,
                'emergency_contact_name' => $data['emergency_contact_name'] ?? null,
                'emergency_contact_phone' => $data['emergency_contact_phone'] ?? null,
                'bank_name' => $data['bank_name'] ?? null,
                'bank_account_no' => $data['bank_account_no'] ?? null,
                'bank_ifsc' => $data['bank_ifsc'] ?? null,
                'gov_id_number' => $data['gov_id_number'] ?? null,
                'portal_enabled' => isset($data['portal_enabled']) ? (bool) $data['portal_enabled'] : (bool) $row->portal_enabled,
                'status' => $empStatus,
                'updated_at' => now(),
            ];

            DB::table('hrm_employees')->where('id', $employee)->update($updates);

            if ($row->user_id) {
                $user = User::query()->find($row->user_id);
                if ($user) {
                    $user->name = $fullName;
                    $user->email = $email;
                    $user->status = $userStatus;
                    if (array_key_exists('phone', $data)) {
                        $user->phone_e164 = $normalizedPhone;
                    }
                    if (! empty($data['password'])) {
                        $user->password = (string) $data['password'];
                        $user->must_change_password = false;
                    }
                    $user->save();
                }

                StaffProfile::query()
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $row->user_id)
                    ->update([
                        'display_name' => $fullName,
                        'status' => $userStatus,
                        'updated_at' => now(),
                    ]);

                $this->syncUserRole($tenantId, $row->user_id, $roleName, $pinToStoreId);
            }
        });

        if ($row->user_id && ($empStatus === 'terminated' || ! empty($data['password']))) {
            $this->revokeUserSessionsAndTokens((string) $row->user_id);
        }

        $updated = DB::table('hrm_employees')->where('id', $employee)->first();
        if ($updated) {
            unset($updated->portal_password_hash);
        }

        return ApiResponse::ok($updated);
    }

    public function destroyEmployee(Request $request, string $employee): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_employees')->where('id', $employee)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Employee not found.', 404);
        }
        if ((($row->user_id && $this->isTargetOwnerOrPlatform((string) $row->user_id, $tenantId)) || $this->isOwnerRoleName($row->role_name ?? null))
            && ! $this->isActorOwnerOrPlatform($request, $tenantId)) {
            return ApiResponse::error('permission.denied', 'Only a store owner can terminate an owner account.', 403);
        }
        if (! $this->canActorManageEmployeeBranch($request, $tenantId, $row)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot terminate employees outside your assigned store branches.', 403);
        }

        DB::table('hrm_employees')->where('id', $employee)->update([
            'status' => 'terminated',
            'portal_enabled' => false,
            'updated_at' => now(),
        ]);
        if ($row->user_id) {
            User::query()->where('id', $row->user_id)->update(['status' => 'suspended']);
            StaffProfile::query()->where('tenant_id', $tenantId)->where('user_id', $row->user_id)->update(['status' => 'suspended']);
            $this->revokeUserSessionsAndTokens((string) $row->user_id);
        }

        return ApiResponse::ok(['terminated' => true]);
    }

    public function resetPortalPassword(Request $request, string $employee): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_employees')->where('id', $employee)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Employee not found.', 404);
        }
        if ((($row->user_id && $this->isTargetOwnerOrPlatform((string) $row->user_id, $tenantId)) || $this->isOwnerRoleName($row->role_name ?? null))
            && ! $this->isActorOwnerOrPlatform($request, $tenantId)) {
            return ApiResponse::error('permission.denied', 'Only a store owner can reset an owner password.', 403);
        }
        if (! $this->canActorManageEmployeeBranch($request, $tenantId, $row)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot reset passwords for employees outside your assigned store branches.', 403);
        }

        $data = $request->validate([
            'password' => ['required', 'string', 'min:8', 'max:120'],
        ]);

        DB::table('hrm_employees')->where('id', $employee)->update([
            'portal_password_hash' => null,
            'portal_password_changed' => true,
            'updated_at' => now(),
        ]);
        if ($row->user_id) {
            $user = User::query()->find($row->user_id);
            if ($user) {
                $user->password = (string) $data['password'];
                $user->must_change_password = false;
                $user->save();
            }
            $this->revokeUserSessionsAndTokens((string) $row->user_id);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'hrm.employee_password_updated', $employee);

        return ApiResponse::ok(['password_updated' => true]);
    }

    private function isActorOwnerOrPlatform(Request $request, string $tenantId): bool
    {
        if ($request->hasSession() && (bool) $request->session()->get('impersonator_id')) {
            return true;
        }
        $actor = $request->user();
        if (! $actor) {
            return false;
        }
        if ($actor->kind === 'platform') {
            return true;
        }

        return $this->isOwnerRoleName(app(PermissionResolver::class)->roleForUser((string) $actor->id, $tenantId));
    }

    private function isTargetOwnerOrPlatform(string $userId, string $tenantId): bool
    {
        $target = User::query()->find($userId);
        if ($target && $target->kind === 'platform') {
            return true;
        }

        return $this->isOwnerRoleName(app(PermissionResolver::class)->roleForUser($userId, $tenantId));
    }

    private function isOwnerRoleName(?string $roleName): bool
    {
        $normalized = strtolower(trim((string) ($roleName ?? '')));
        if ($normalized === '') {
            return false;
        }

        return $normalized === 'owner'
            || Str::snake($normalized) === 'owner'
            || Str::slug($normalized) === 'owner';
    }

    /**
     * @return list<string>|null
     */
    private function actorAssignedStoreIds(Request $request, string $tenantId): ?array
    {
        return app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
    }

    private function canActorManageEmployeeBranch(Request $request, string $tenantId, object $employeeRow): bool
    {
        if ($this->isActorOwnerOrPlatform($request, $tenantId)) {
            return true;
        }

        $assigned = $this->actorAssignedStoreIds($request, $tenantId);
        if ($assigned === null) {
            return true;
        }
        if ($assigned === []) {
            return false;
        }

        $empStoreId = isset($employeeRow->store_id) ? trim((string) $employeeRow->store_id) : '';
        if ($empStoreId === '' || ! in_array($empStoreId, $assigned, true)) {
            return false;
        }

        if (! empty($employeeRow->user_id) && (string) $employeeRow->user_id !== (string) $request->user()?->id) {
            $targetAssigned = app(PermissionResolver::class)->assignedStoreIds((string) $employeeRow->user_id, $tenantId, false);
            if ($targetAssigned === null || ($targetAssigned !== [] && array_diff($targetAssigned, $assigned) !== [])) {
                return false;
            }
        }

        return true;
    }

    private function canActorAssignRole(Request $request, string $tenantId, string $roleName): bool
    {
        if ($this->isActorOwnerOrPlatform($request, $tenantId)) {
            return true;
        }

        $key = strtolower(trim($roleName));
        if ($key === '' || $this->isOwnerRoleName($key)) {
            return false;
        }

        $actor = $request->user();
        if (! $actor) {
            return false;
        }

        $resolver = app(PermissionResolver::class);
        $activeStoreId = $request->hasSession() ? ($request->session()->get('active_store_id') ?: null) : null;
        $impersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
        $actorPerms = $resolver->permissionsForUser(
            (string) $actor->id,
            $tenantId,
            $activeStoreId ? (string) $activeStoreId : null,
            $impersonating,
        );

        $store = Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        $savedPerms = is_array($store?->settings['role_permissions'] ?? null) ? $store->settings['role_permissions'] : [];
        $rawRolePerms = (array_key_exists($key, $savedPerms) && is_array($savedPerms[$key]))
            ? $savedPerms[$key]
            : (PermissionCatalog::defaultRolePermissions()[$key] ?? ['pos.sell', 'catalog.view', 'orders.view', 'customers.view']);
        $rolePerms = array_values(array_intersect(
            PermissionCatalog::allKeys(),
            PermissionCatalog::expandAliases(array_map('strval', $rawRolePerms), true),
        ));

        return array_diff($rolePerms, $actorPerms) === [];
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

    /* ========================================================================
     * 6. ATTENDANCE
     * ====================================================================== */

    public function attendance(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $date = trim((string) $request->query('date', ''));
        $fromDate = trim((string) $request->query('from_date', ''));
        $toDate = trim((string) $request->query('to_date', ''));
        $employeeId = trim((string) $request->query('employee_id', ''));
        $status = trim((string) $request->query('status', ''));
        $source = trim((string) $request->query('source', ''));
        $search = trim((string) $request->query('search', ''));

        if ($date !== '') {
            try {
                Carbon::parse($date);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid date value.', 422);
            }
        }
        $parsedFrom = null;
        if ($fromDate !== '') {
            try {
                $parsedFrom = Carbon::parse($fromDate)->startOfDay();
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid from_date value.', 422);
            }
        }
        $parsedTo = null;
        if ($toDate !== '') {
            try {
                $parsedTo = Carbon::parse($toDate)->endOfDay();
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid to_date value.', 422);
            }
        }

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);

        $rows = DB::table('attendance_punches')
            ->join('users', 'users.id', '=', 'attendance_punches.user_id')
            ->leftJoin('hrm_employees', function ($join) use ($tenantId) {
                $join->on('hrm_employees.user_id', '=', 'users.id')->where('hrm_employees.tenant_id', '=', $tenantId);
            })
            ->leftJoin('hrm_office_shifts', 'hrm_office_shifts.id', '=', 'attendance_punches.office_shift_id')
            ->leftJoin('stores', 'stores.id', '=', 'attendance_punches.store_id')
            ->where('attendance_punches.tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, function ($q) use ($assignedStoreIds): void {
                $q->where(function ($inner) use ($assignedStoreIds): void {
                    $inner->whereIn('hrm_employees.store_id', $assignedStoreIds)
                        ->orWhereIn('attendance_punches.store_id', $assignedStoreIds);
                });
            })
            ->when($date !== '', function ($q) use ($date) {
                $q->where(function ($inner) use ($date) {
                    $inner->where('attendance_punches.work_date', $date)
                        ->orWhereDate('attendance_punches.punched_in_at', $date);
                });
            })
            ->when($parsedFrom !== null, function ($q) use ($fromDate, $parsedFrom) {
                $q->where(function ($inner) use ($fromDate, $parsedFrom) {
                    $inner->where('attendance_punches.work_date', '>=', $fromDate)
                        ->orWhere('attendance_punches.punched_in_at', '>=', $parsedFrom);
                });
            })
            ->when($parsedTo !== null, function ($q) use ($toDate, $parsedTo) {
                $q->where(function ($inner) use ($toDate, $parsedTo) {
                    $inner->where('attendance_punches.work_date', '<=', $toDate)
                        ->orWhere('attendance_punches.punched_in_at', '<=', $parsedTo);
                });
            })
            ->when($employeeId !== '', function ($q) use ($employeeId) {
                $q->where(function ($inner) use ($employeeId) {
                    $inner->where('hrm_employees.id', $employeeId)
                        ->orWhere('attendance_punches.employee_id', $employeeId);
                });
            })
            ->when($status !== '' && $status !== 'all', fn ($q) => $q->where('attendance_punches.status', $status))
            ->when($source !== '' && $source !== 'all', fn ($q) => $q->where('attendance_punches.source', $source))
            ->when($search !== '', function ($q) use ($search) {
                $term = '%'.strtolower($search).'%';
                $q->where(function ($inner) use ($term) {
                    $inner->whereRaw('LOWER(users.name) LIKE ?', [$term])
                        ->orWhereRaw('LOWER(users.email) LIKE ?', [$term])
                        ->orWhereRaw('LOWER(COALESCE(hrm_employees.employee_code, \'\')) LIKE ?', [$term])
                        ->orWhereRaw('LOWER(COALESCE(stores.name, \'\')) LIKE ?', [$term]);
                });
            })
            ->orderByDesc('attendance_punches.punched_in_at')
            ->limit(250)
            ->get([
                'attendance_punches.id',
                'attendance_punches.user_id',
                'attendance_punches.employee_id',
                'attendance_punches.store_id',
                'attendance_punches.office_shift_id',
                'attendance_punches.work_date',
                'attendance_punches.status',
                'attendance_punches.notes',
                'attendance_punches.source',
                'attendance_punches.latitude',
                'attendance_punches.longitude',
                'attendance_punches.device_info',
                'attendance_punches.punched_in_at',
                'attendance_punches.punched_out_at',
                'users.name as employee_name',
                'users.email as employee_email',
                'hrm_employees.employee_code',
                'hrm_office_shifts.name as shift_name',
                'stores.name as store_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeAttendance(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'employee_id' => ['required', 'uuid'],
            'work_date' => ['required', 'date_format:Y-m-d'],
            'status' => ['required', Rule::in(['present', 'absent', 'half_day', 'late', 'on_leave'])],
            'punched_in_time' => ['nullable', 'string', 'max:10'],
            'punched_out_time' => ['nullable', 'string', 'max:10'],
            'notes' => ['nullable', 'string', 'max:250'],
        ]);

        $emp = DB::table('hrm_employees')
            ->where('id', $data['employee_id'])
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $emp || ! $emp->user_id) {
            return ApiResponse::error('resource.not_found', 'Employee not found.', 404);
        }
        if (! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot record attendance for employees outside your assigned store branches.', 403);
        }

        try {
            $inAt = Carbon::parse($data['work_date'].' '.($data['punched_in_time'] ?: '09:00'));
            $outAt = ! empty($data['punched_out_time'])
                ? Carbon::parse($data['work_date'].' '.$data['punched_out_time'])
                : null;
        } catch (\Throwable) {
            return ApiResponse::error('validation.invalid_date', 'Invalid punched_in_time or punched_out_time value.', 422);
        }

        $id = (string) Str::uuid7();
        DB::table('attendance_punches')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'user_id' => $emp->user_id,
            'employee_id' => $emp->id,
            'office_shift_id' => $emp->office_shift_id,
            'work_date' => $data['work_date'],
            'status' => $data['status'],
            'notes' => $data['notes'] ?? null,
            'source' => 'console',
            'punched_in_at' => $inAt,
            'punched_out_at' => $outAt,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('attendance_punches')->where('id', $id)->first(), 201);
    }

    public function updateAttendance(Request $request, string $punch): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('attendance_punches')->where('id', $punch)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Attendance record not found.', 404);
        }
        $emp = $row->employee_id
            ? DB::table('hrm_employees')->where('id', $row->employee_id)->where('tenant_id', $tenantId)->first()
            : ($row->user_id ? DB::table('hrm_employees')->where('user_id', $row->user_id)->where('tenant_id', $tenantId)->first() : null);
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot edit attendance for employees outside your assigned store branches.', 403);
        }

        $data = $request->validate([
            'status' => ['sometimes', Rule::in(['present', 'absent', 'half_day', 'late', 'on_leave'])],
            'punched_out_time' => ['nullable', 'string', 'max:10'],
            'notes' => ['nullable', 'string', 'max:250'],
        ]);

        $updates = ['updated_at' => now()];
        if (isset($data['status'])) {
            $updates['status'] = $data['status'];
        }
        if (array_key_exists('notes', $data)) {
            $updates['notes'] = $data['notes'];
        }
        if (! empty($data['punched_out_time'])) {
            try {
                $baseDate = $row->work_date ?: Carbon::parse($row->punched_in_at)->toDateString();
                $updates['punched_out_at'] = Carbon::parse($baseDate.' '.$data['punched_out_time']);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid punched_out_time value.', 422);
            }
        }

        DB::table('attendance_punches')->where('id', $punch)->update($updates);

        return ApiResponse::ok(DB::table('attendance_punches')->where('id', $punch)->first());
    }

    /* ========================================================================
     * 7. LEAVE TYPES & LEAVE REQUESTS
     * ====================================================================== */

    public function leaveTypes(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $count = DB::table('hrm_leave_types')->where('tenant_id', $tenantId)->count();
        if ($count === 0) {
            foreach ([
                ['Annual Leave', 'AL', 15, true, 'Standard paid annual vacation allowance'],
                ['Sick Leave', 'SL', 10, true, 'Paid medical and recovery leave'],
                ['Casual Leave', 'CL', 7, true, 'Short personal or urgent time off'],
                ['Unpaid Leave', 'UL', 30, false, 'Loss-of-pay leave (deducted pro-rata in payroll)'],
            ] as [$name, $code, $days, $paid, $desc]) {
                DB::table('hrm_leave_types')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'name' => $name,
                    'code' => $code,
                    'days_per_year' => $days,
                    'is_paid' => $paid,
                    'description' => $desc,
                    'status' => 'active',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }

        $rows = DB::table('hrm_leave_types')->where('tenant_id', $tenantId)->orderBy('name')->get();

        return ApiResponse::ok($rows);
    }

    public function storeLeaveType(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'code' => ['nullable', 'string', 'max:16'],
            'days_per_year' => ['required', 'integer', 'min:0', 'max:365'],
            'is_paid' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:250'],
        ]);

        $id = (string) Str::uuid7();
        DB::table('hrm_leave_types')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'code' => isset($data['code']) ? strtoupper(trim($data['code'])) : null,
            'days_per_year' => (int) $data['days_per_year'],
            'is_paid' => (bool) ($data['is_paid'] ?? true),
            'description' => $data['description'] ?? null,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_leave_types')->where('id', $id)->first(), 201);
    }

    public function leaveRequests(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $rows = DB::table('hrm_leave_requests')
            ->join('hrm_employees', 'hrm_employees.id', '=', 'hrm_leave_requests.employee_id')
            ->join('hrm_leave_types', 'hrm_leave_types.id', '=', 'hrm_leave_requests.leave_type_id')
            ->leftJoin('users as reviewers', 'reviewers.id', '=', 'hrm_leave_requests.reviewed_by')
            ->where('hrm_leave_requests.tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('hrm_employees.store_id', $assignedStoreIds))
            ->orderByDesc('hrm_leave_requests.created_at')
            ->get([
                'hrm_leave_requests.*',
                'hrm_employees.employee_code',
                'hrm_employees.first_name',
                'hrm_employees.last_name',
                'hrm_employees.email as employee_email',
                'hrm_leave_types.name as leave_type_name',
                'hrm_leave_types.is_paid',
                'reviewers.name as reviewed_by_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeLeaveRequest(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'employee_id' => ['required', 'uuid'],
            'leave_type_id' => ['required', 'uuid'],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'is_half_day' => ['nullable', 'boolean'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $emp = DB::table('hrm_employees')->where('id', $data['employee_id'])->where('tenant_id', $tenantId)->first();
        if (! $emp) {
            return ApiResponse::error('resource.not_found', 'Employee not found.', 404);
        }
        if (! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot manage leave requests for employees outside your assigned store branches.', 403);
        }

        $leaveType = DB::table('hrm_leave_types')
            ->where('id', $data['leave_type_id'])
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $leaveType) {
            return ApiResponse::error('resource.not_found', 'Leave type not found.', 404);
        }

        $isHalfDay = (bool) ($data['is_half_day'] ?? false);
        if ($isHalfDay && $data['start_date'] !== $data['end_date']) {
            return ApiResponse::error('validation.failed', 'Half-day leave must start and end on the same date.', 422);
        }

        $days = $isHalfDay
            ? 0.5
            : (float) (Carbon::parse($data['start_date'])->diffInDays(Carbon::parse($data['end_date'])) + 1);

        // FLOW-36: Prevent overlapping pending/approved leave requests for the same employee
        $hasOverlap = DB::table('hrm_leave_requests')
            ->where('tenant_id', $tenantId)
            ->where('employee_id', $emp->id)
            ->whereIn('status', ['pending', 'approved'])
            ->where('start_date', '<=', $data['end_date'])
            ->where('end_date', '>=', $data['start_date'])
            ->exists();
        if ($hasOverlap) {
            return ApiResponse::error(
                'leave.overlap',
                'This employee already has a pending or approved leave overlapping the selected dates.',
                422
            );
        }

        // FLOW-36: Enforce annual leave balance against configured days_per_year
        $allowance = (int) ($leaveType->days_per_year ?? 0);
        if ($allowance > 0) {
            $yearStart = Carbon::parse($data['start_date'])->startOfYear();
            $yearEnd = $yearStart->copy()->endOfYear();
            $existingLeaves = DB::table('hrm_leave_requests')
                ->where('tenant_id', $tenantId)
                ->where('employee_id', $emp->id)
                ->where('leave_type_id', $leaveType->id)
                ->whereIn('status', ['pending', 'approved'])
                ->where('start_date', '<=', $yearEnd->toDateString())
                ->where('end_date', '>=', $yearStart->toDateString())
                ->get(['start_date', 'end_date', 'total_days', 'is_half_day']);

            $usedDays = 0.0;
            foreach ($existingLeaves as $el) {
                $usedDays += $this->clampedLeaveDays($el, $yearStart, $yearEnd);
            }
            $requestedInYear = $this->clampedLeaveDays((object) [
                'start_date' => $data['start_date'],
                'end_date' => $data['end_date'],
                'total_days' => $days,
                'is_half_day' => $isHalfDay,
            ], $yearStart, $yearEnd);

            if (($usedDays + $requestedInYear) > (float) $allowance + 0.0001) {
                $remaining = max(0.0, round((float) $allowance - $usedDays, 1));

                return ApiResponse::error(
                    'leave.insufficient_balance',
                    "Insufficient {$leaveType->name} balance ({$remaining} day(s) remaining, {$requestedInYear} requested).",
                    422
                );
            }
        }

        $id = (string) Str::uuid7();
        DB::table('hrm_leave_requests')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'employee_id' => $emp->id,
            'user_id' => $emp->user_id,
            'leave_type_id' => $data['leave_type_id'],
            'start_date' => $data['start_date'],
            'end_date' => $data['end_date'],
            'total_days' => $days,
            'is_half_day' => $isHalfDay,
            'reason' => $data['reason'] ?? null,
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_leave_requests')->where('id', $id)->first(), 201);
    }

    public function reviewLeaveRequest(Request $request, string $leaveRequest): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_leave_requests')->where('id', $leaveRequest)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Leave request not found.', 404);
        }
        $emp = DB::table('hrm_employees')->where('id', $row->employee_id)->where('tenant_id', $tenantId)->first();
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot review leave requests for employees outside your assigned store branches.', 403);
        }

        $data = $request->validate([
            'status' => ['required', Rule::in(['approved', 'rejected', 'cancelled'])],
            'review_note' => ['nullable', 'string', 'max:400'],
        ]);

        DB::table('hrm_leave_requests')->where('id', $leaveRequest)->update([
            'status' => $data['status'],
            'reviewed_by' => $request->user()?->id,
            'reviewed_at' => now(),
            'review_note' => $data['review_note'] ?? null,
            'updated_at' => now(),
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'hrm.leave_reviewed', $leaveRequest, ['status' => $data['status']]);

        return ApiResponse::ok(DB::table('hrm_leave_requests')->where('id', $leaveRequest)->first());
    }

    /* ========================================================================
     * 8. HOLIDAYS
     * ====================================================================== */

    public function holidays(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('hrm_holidays')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_holidays.company_id')
            ->where('hrm_holidays.tenant_id', $tenantId)
            ->orderBy('hrm_holidays.start_date')
            ->get([
                'hrm_holidays.*',
                'hrm_companies.name as company_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeHoliday(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'title' => ['required', 'string', 'max:160'],
            'company_id' => ['nullable', 'uuid'],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'is_optional' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:500'],
        ]);

        $id = (string) Str::uuid7();
        DB::table('hrm_holidays')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'company_id' => $data['company_id'] ?? null,
            'title' => trim($data['title']),
            'start_date' => $data['start_date'],
            'end_date' => $data['end_date'],
            'is_optional' => (bool) ($data['is_optional'] ?? false),
            'description' => $data['description'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_holidays')->where('id', $id)->first(), 201);
    }

    public function updateHoliday(Request $request, string $holiday): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_holidays')->where('id', $holiday)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Holiday not found.', 404);
        }

        $data = $request->validate([
            'title' => ['required', 'string', 'max:160'],
            'company_id' => ['nullable', 'uuid'],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'is_optional' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:500'],
        ]);

        DB::table('hrm_holidays')->where('id', $holiday)->update([
            'company_id' => $data['company_id'] ?? null,
            'title' => trim($data['title']),
            'start_date' => $data['start_date'],
            'end_date' => $data['end_date'],
            'is_optional' => (bool) ($data['is_optional'] ?? false),
            'description' => $data['description'] ?? null,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_holidays')->where('id', $holiday)->first());
    }

    public function destroyHoliday(Request $request, string $holiday): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $deleted = DB::table('hrm_holidays')->where('id', $holiday)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Holiday not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 9. PAYROLL
     * ====================================================================== */

    public function payrolls(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $payMonth = trim((string) $request->query('pay_month', ''));
        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);

        $rows = DB::table('hrm_payrolls')
            ->join('hrm_employees', 'hrm_employees.id', '=', 'hrm_payrolls.employee_id')
            ->leftJoin('hrm_departments', 'hrm_departments.id', '=', 'hrm_employees.department_id')
            ->where('hrm_payrolls.tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('hrm_employees.store_id', $assignedStoreIds))
            ->when($payMonth !== '', fn ($q) => $q->where('hrm_payrolls.pay_month', $payMonth))
            ->orderByDesc('hrm_payrolls.pay_month')
            ->orderBy('hrm_employees.first_name')
            ->get([
                'hrm_payrolls.*',
                'hrm_employees.employee_code',
                'hrm_employees.first_name',
                'hrm_employees.last_name',
                'hrm_employees.email as employee_email',
                'hrm_departments.name as department_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function generatePayroll(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'pay_month' => ['required', 'regex:/^\d{4}-\d{2}$/'],
            'employee_id' => ['nullable', 'uuid'],
            'deduct_unexcused_absences' => ['nullable', 'boolean'],
        ]);

        $payMonth = $data['pay_month'];
        $monthStart = Carbon::createFromFormat('!Y-m', $payMonth)->startOfMonth();
        $monthEnd = (clone $monthStart)->endOfMonth();
        $monthStartStr = $monthStart->toDateString();
        $monthEndStr = $monthEnd->toDateString();

        // FLOW-36: Compute real calendar working days (actual non-Sunday days minus mandatory hrm_holidays)
        $holidayDates = [];
        $holidays = DB::table('hrm_holidays')
            ->where('tenant_id', $tenantId)
            ->where('is_optional', false)
            ->where('start_date', '<=', $monthEndStr)
            ->where('end_date', '>=', $monthStartStr)
            ->get(['start_date', 'end_date']);
        foreach ($holidays as $h) {
            $cursor = Carbon::parse($h->start_date)->max($monthStart)->startOfDay();
            $hEnd = Carbon::parse($h->end_date)->min($monthEnd)->startOfDay();
            while ($cursor->lte($hEnd)) {
                $holidayDates[$cursor->toDateString()] = true;
                $cursor->addDay();
            }
        }
        $workingDays = 0;
        $dayCursor = $monthStart->copy()->startOfDay();
        while ($dayCursor->lte($monthEnd)) {
            if ($dayCursor->dayOfWeek !== Carbon::SUNDAY && ! isset($holidayDates[$dayCursor->toDateString()])) {
                $workingDays++;
            }
            $dayCursor->addDay();
        }
        $workingDays = max(1, $workingDays);

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        if (! empty($data['employee_id']) && $assignedStoreIds !== null) {
            $targetEmp = DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('id', $data['employee_id'])->first();
            if ($targetEmp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $targetEmp)) {
                return ApiResponse::error('permission.branch_denied', 'You cannot generate payroll for employees outside your assigned store branches.', 403);
            }
        }

        $employees = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'terminated')
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('store_id', $assignedStoreIds))
            ->when(! empty($data['employee_id']), fn ($q) => $q->where('id', $data['employee_id']))
            ->get();

        if ($employees->isEmpty()) {
            return ApiResponse::ok(['pay_month' => $payMonth, 'created' => 0, 'updated' => 0], 201);
        }

        // DB-39: Pre-aggregate attendance, leaves, and existing payrolls in batched queries (zero N+1)
        $empIds = $employees->pluck('id')->all();
        $userIds = $employees->pluck('user_id')->filter()->unique()->values()->all();
        $userToEmpId = [];
        foreach ($employees as $e) {
            if (! empty($e->user_id)) {
                $userToEmpId[(string) $e->user_id] = (string) $e->id;
            }
        }

        $punches = DB::table('attendance_punches')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($empIds, $userIds): void {
                $q->whereIn('employee_id', $empIds);
                if ($userIds !== []) {
                    $q->orWhereIn('user_id', $userIds);
                }
            })
            ->whereBetween('punched_in_at', [$monthStart, $monthEnd])
            ->whereIn('status', ['present', 'late', 'half_day'])
            ->get(['employee_id', 'user_id', 'work_date', 'punched_in_at', 'status']);

        // Deduplicate by work_date per employee and weight half_day as 0.5 (FLOW-36)
        $presentByEmpDate = [];
        foreach ($punches as $p) {
            $eId = ! empty($p->employee_id)
                ? (string) $p->employee_id
                : ($userToEmpId[(string) ($p->user_id ?? '')] ?? null);
            if ($eId === null) {
                continue;
            }
            $dateKey = ! empty($p->work_date)
                ? (string) $p->work_date
                : substr((string) $p->punched_in_at, 0, 10);
            $weight = $p->status === 'half_day' ? 0.5 : 1.0;
            $presentByEmpDate[$eId][$dateKey] = max($presentByEmpDate[$eId][$dateKey] ?? 0.0, $weight);
        }

        $allLeaves = DB::table('hrm_leave_requests')
            ->join('hrm_leave_types', 'hrm_leave_types.id', '=', 'hrm_leave_requests.leave_type_id')
            ->where('hrm_leave_requests.tenant_id', $tenantId)
            ->whereIn('hrm_leave_requests.employee_id', $empIds)
            ->where('hrm_leave_requests.status', 'approved')
            ->where('hrm_leave_requests.start_date', '<=', $monthEndStr)
            ->where('hrm_leave_requests.end_date', '>=', $monthStartStr)
            ->get([
                'hrm_leave_requests.employee_id',
                'hrm_leave_requests.start_date',
                'hrm_leave_requests.end_date',
                'hrm_leave_requests.total_days',
                'hrm_leave_requests.is_half_day',
                'hrm_leave_types.is_paid',
            ])
            ->groupBy('employee_id');

        $deductAbsences = (bool) ($data['deduct_unexcused_absences'] ?? false);
        $createdCount = 0;
        $updatedCount = 0;

        // DB-39: Execute entire payroll batch atomically inside DB::transaction()
        DB::transaction(function () use (
            $tenantId,
            $payMonth,
            $monthStart,
            $monthEnd,
            $workingDays,
            $employees,
            $empIds,
            $presentByEmpDate,
            $allLeaves,
            $deductAbsences,
            &$createdCount,
            &$updatedCount
        ): void {
            $existingByEmp = DB::table('hrm_payrolls')
                ->where('tenant_id', $tenantId)
                ->where('pay_month', $payMonth)
                ->whereIn('employee_id', $empIds)
                ->lockForUpdate()
                ->get()
                ->keyBy('employee_id');

            foreach ($employees as $emp) {
                $eId = (string) $emp->id;
                $presentDaysFloat = array_sum($presentByEmpDate[$eId] ?? []);
                $presentDays = (int) round($presentDaysFloat);

                $paidLeaveDays = 0.0;
                $unpaidLeaveDays = 0.0;
                foreach ($allLeaves->get($eId, collect()) as $l) {
                    // FLOW-36: Clamp cross-month leaves strictly to [monthStart, monthEnd]
                    $clamped = $this->clampedLeaveDays($l, $monthStart, $monthEnd);
                    if ((bool) $l->is_paid) {
                        $paidLeaveDays += $clamped;
                    } else {
                        $unpaidLeaveDays += $clamped;
                    }
                }

                $unexcusedAbsences = 0.0;
                if ($deductAbsences && $monthEnd->isPast()) {
                    $unexcusedAbsences = max(0.0, (float) $workingDays - $presentDaysFloat - $paidLeaveDays - $unpaidLeaveDays);
                }
                $effectiveUnpaidDays = min((float) $workingDays, $unpaidLeaveDays + $unexcusedAbsences);

                $base = (int) $emp->base_salary_paise;
                $unpaidDeduction = $effectiveUnpaidDays > 0 && $base > 0
                    ? (int) round(($base / $workingDays) * $effectiveUnpaidDays)
                    : 0;

                $existing = $existingByEmp->get($eId);
                if ($existing) {
                    if ($existing->status === 'paid') {
                        continue;
                    }
                    $net = max(
                        0,
                        $base + (int) $existing->allowances_paise + (int) $existing->bonus_paise
                        - (int) $existing->deductions_paise - $unpaidDeduction
                    );
                    DB::table('hrm_payrolls')->where('id', $existing->id)->update([
                        'working_days' => $workingDays,
                        'present_days' => $presentDays,
                        'leave_days' => $paidLeaveDays,
                        'unpaid_leave_days' => $effectiveUnpaidDays,
                        'base_salary_paise' => $base,
                        'unpaid_leave_deduction_paise' => $unpaidDeduction,
                        'net_pay_paise' => $net,
                        'updated_at' => now(),
                    ]);
                    $updatedCount++;
                } else {
                    $net = max(0, $base - $unpaidDeduction);
                    DB::table('hrm_payrolls')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'employee_id' => $emp->id,
                        'user_id' => $emp->user_id,
                        'pay_month' => $payMonth,
                        'working_days' => $workingDays,
                        'present_days' => $presentDays,
                        'leave_days' => $paidLeaveDays,
                        'unpaid_leave_days' => $effectiveUnpaidDays,
                        'base_salary_paise' => $base,
                        'allowances_paise' => 0,
                        'bonus_paise' => 0,
                        'deductions_paise' => 0,
                        'unpaid_leave_deduction_paise' => $unpaidDeduction,
                        'net_pay_paise' => $net,
                        'status' => 'draft',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                    $createdCount++;
                }
            }
        });

        return ApiResponse::ok([
            'pay_month' => $payMonth,
            'working_days' => $workingDays,
            'created' => $createdCount,
            'updated' => $updatedCount,
        ], 201);
    }

    public function updatePayroll(Request $request, string $payroll): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_payrolls')->where('id', $payroll)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Payroll entry not found.', 404);
        }
        $emp = DB::table('hrm_employees')->where('id', $row->employee_id)->where('tenant_id', $tenantId)->first();
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot update payroll for employees outside your assigned store branches.', 403);
        }
        if ($row->status === 'paid') {
            return ApiResponse::error('conflict.locked', 'Paid payroll runs cannot be modified.', 409);
        }

        $data = $request->validate([
            'allowances_paise' => ['nullable', 'integer', 'min:0'],
            'bonus_paise' => ['nullable', 'integer', 'min:0'],
            'deductions_paise' => ['nullable', 'integer', 'min:0'],
            'status' => ['nullable', Rule::in(['draft', 'approved'])],
            'notes' => ['nullable', 'string', 'max:400'],
        ]);

        $allowances = $data['allowances_paise'] ?? (int) $row->allowances_paise;
        $bonus = $data['bonus_paise'] ?? (int) $row->bonus_paise;
        $deductions = $data['deductions_paise'] ?? (int) $row->deductions_paise;
        $net = max(0, (int) $row->base_salary_paise + $allowances + $bonus - $deductions - (int) $row->unpaid_leave_deduction_paise);

        DB::table('hrm_payrolls')->where('id', $payroll)->update([
            'allowances_paise' => $allowances,
            'bonus_paise' => $bonus,
            'deductions_paise' => $deductions,
            'net_pay_paise' => $net,
            'status' => $data['status'] ?? $row->status,
            'notes' => array_key_exists('notes', $data) ? $data['notes'] : $row->notes,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_payrolls')->where('id', $payroll)->first());
    }

    public function markPayrollPaid(Request $request, string $payroll): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $payrollRow = DB::table('hrm_payrolls')->where('id', $payroll)->where('tenant_id', $tenantId)->first();
        if (! $payrollRow) {
            return ApiResponse::error('resource.not_found', 'Payroll entry not found.', 404);
        }
        $emp = DB::table('hrm_employees')->where('id', $payrollRow->employee_id)->where('tenant_id', $tenantId)->first();
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot pay payroll for employees outside your assigned store branches.', 403);
        }

        $data = $request->validate([
            'payment_method' => ['required', 'string', 'max:40'],
            'payment_reference' => ['nullable', 'string', 'max:120'],
        ]);

        // R2-M09: Row-locked atomic idempotency check prevents double-posting / mutating paid_at
        $outcome = DB::transaction(function () use ($payroll, $tenantId, $data): array {
            $locked = DB::table('hrm_payrolls')
                ->where('id', $payroll)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if (! $locked) {
                return ['state' => 'not_found'];
            }

            if ((string) $locked->status === 'paid') {
                return ['state' => 'already_paid', 'row' => $locked];
            }

            DB::table('hrm_payrolls')->where('id', $payroll)->update([
                'status' => 'paid',
                'payment_method' => $data['payment_method'],
                'payment_reference' => $data['payment_reference'] ?? null,
                'paid_at' => now(),
                'updated_at' => now(),
            ]);

            return [
                'state' => 'paid',
                'row' => DB::table('hrm_payrolls')->where('id', $payroll)->first(),
            ];
        });

        if ($outcome['state'] === 'not_found') {
            return ApiResponse::error('resource.not_found', 'Payroll entry not found.', 404);
        }
        if ($outcome['state'] === 'already_paid') {
            return ApiResponse::error('conflict.already_paid', 'This payroll entry has already been marked as paid.', 409);
        }

        $paidRow = $outcome['row'];
        AuditLog::write($tenantId, $request->user()?->id, 'hrm.payroll_paid', $payroll, ['net_pay_paise' => $paidRow->net_pay_paise]);

        return ApiResponse::ok($paidRow);
    }

    /* ========================================================================
     * 10. CONTRACTS
     * ====================================================================== */

    public function contracts(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $rows = DB::table('hrm_contracts')
            ->join('hrm_employees', 'hrm_employees.id', '=', 'hrm_contracts.employee_id')
            ->where('hrm_contracts.tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('hrm_employees.store_id', $assignedStoreIds))
            ->orderByDesc('hrm_contracts.created_at')
            ->get([
                'hrm_contracts.*',
                'hrm_employees.employee_code',
                'hrm_employees.first_name',
                'hrm_employees.last_name',
                'hrm_employees.email as employee_email',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeContract(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'employee_id' => ['required', 'uuid'],
            'contract_number' => ['nullable', 'string', 'max:60'],
            'title' => ['required', 'string', 'max:160'],
            'contract_type' => ['required', Rule::in(['permanent', 'fixed_term', 'probation', 'consultant'])],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'compensation_paise' => ['required', 'integer', 'min:0'],
            'terms' => ['nullable', 'string', 'max:2000'],
            'document_url' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'expired', 'terminated'])],
        ]);

        $emp = DB::table('hrm_employees')->where('id', $data['employee_id'])->where('tenant_id', $tenantId)->first();
        if (! $emp) {
            return ApiResponse::error('resource.not_found', 'Employee not found.', 404);
        }
        if (! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot create contracts for employees outside your assigned store branches.', 403);
        }

        $seq = DB::table('hrm_contracts')->where('tenant_id', $tenantId)->count() + 1;
        $contractNumber = trim((string) ($data['contract_number'] ?? '')) ?: 'CTR-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);

        $id = (string) Str::uuid7();
        DB::table('hrm_contracts')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'employee_id' => $emp->id,
            'user_id' => $emp->user_id,
            'contract_number' => $contractNumber,
            'title' => trim($data['title']),
            'contract_type' => $data['contract_type'],
            'start_date' => $data['start_date'],
            'end_date' => $data['end_date'] ?? null,
            'compensation_paise' => (int) $data['compensation_paise'],
            'terms' => $data['terms'] ?? null,
            'document_url' => $data['document_url'] ?? null,
            'status' => $data['status'] ?? 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_contracts')->where('id', $id)->first(), 201);
    }

    public function updateContract(Request $request, string $contract): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_contracts')->where('id', $contract)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Contract not found.', 404);
        }
        $emp = DB::table('hrm_employees')->where('id', $row->employee_id)->where('tenant_id', $tenantId)->first();
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot modify contracts for employees outside your assigned store branches.', 403);
        }

        $data = $request->validate([
            'title' => ['required', 'string', 'max:160'],
            'contract_type' => ['required', Rule::in(['permanent', 'fixed_term', 'probation', 'consultant'])],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'compensation_paise' => ['required', 'integer', 'min:0'],
            'terms' => ['nullable', 'string', 'max:2000'],
            'document_url' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'expired', 'terminated'])],
        ]);

        DB::table('hrm_contracts')->where('id', $contract)->update([
            'title' => trim($data['title']),
            'contract_type' => $data['contract_type'],
            'start_date' => $data['start_date'],
            'end_date' => $data['end_date'] ?? null,
            'compensation_paise' => (int) $data['compensation_paise'],
            'terms' => $data['terms'] ?? null,
            'document_url' => $data['document_url'] ?? null,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('hrm_contracts')->where('id', $contract)->first());
    }

    public function destroyContract(Request $request, string $contract): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('hrm_contracts')->where('id', $contract)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Contract not found.', 404);
        }
        $emp = DB::table('hrm_employees')->where('id', $row->employee_id)->where('tenant_id', $tenantId)->first();
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot delete contracts for employees outside your assigned store branches.', 403);
        }
        DB::table('hrm_contracts')->where('id', $contract)->where('tenant_id', $tenantId)->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    private function syncUserRole(string $tenantId, string $userId, string $roleName, ?string $pinToStoreId = null): void
    {
        $roleName = strtolower(trim($roleName));
        if ($roleName === '' || $this->isOwnerRoleName($roleName)) {
            throw new \InvalidArgumentException('The owner role cannot be synced through HRM.');
        }

        $roleId = DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->whereRaw('LOWER(name) = ?', [$roleName])
            ->value('id');
        if (! $roleId) {
            $roleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $roleId,
                'tenant_id' => $tenantId,
                'name' => $roleName,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $existingRows = DB::table('model_has_roles')
            ->where('tenant_id', $tenantId)
            ->where('model_id', $userId)
            ->get(['id', 'store_id']);

        $hrmStoreId = $pinToStoreId ?: DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $userId)
            ->value('store_id');
        $hrmStoreId = is_string($hrmStoreId) && trim($hrmStoreId) !== '' ? trim($hrmStoreId) : null;

        if ($existingRows->isNotEmpty()) {
            $hasPinnedStore = $existingRows->contains(
                static fn ($r): bool => is_string($r->store_id) && trim($r->store_id) !== ''
            );

            if (($roleName === 'warehouse_manager' && ! $hasPinnedStore && $hrmStoreId !== null)
                || ($pinToStoreId !== null && $hrmStoreId !== null)) {
                $firstId = (string) $existingRows->first()->id;
                DB::table('model_has_roles')
                    ->where('tenant_id', $tenantId)
                    ->where('model_id', $userId)
                    ->where('id', '!=', $firstId)
                    ->delete();
                DB::table('model_has_roles')
                    ->where('id', $firstId)
                    ->update([
                        'role_id' => $roleId,
                        'store_id' => $hrmStoreId,
                        'updated_at' => now(),
                    ]);
            } else {
                DB::table('model_has_roles')
                    ->where('tenant_id', $tenantId)
                    ->where('model_id', $userId)
                    ->update([
                        'role_id' => $roleId,
                        'updated_at' => now(),
                    ]);
            }

            return;
        }

        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $roleId,
            'model_id' => $userId,
            'model_type' => User::class,
            'tenant_id' => $tenantId,
            'store_id' => ($pinToStoreId !== null || $roleName === 'warehouse_manager') ? $hrmStoreId : null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /**
     * Clamp a leave request's day count strictly to the [windowStart, windowEnd] boundary (`FLOW-36`).
     */
    private function clampedLeaveDays(object $leave, Carbon $windowStart, Carbon $windowEnd): float
    {
        $start = Carbon::parse((string) $leave->start_date)->startOfDay();
        $end = Carbon::parse((string) $leave->end_date)->startOfDay();
        $wStart = $windowStart->copy()->startOfDay();
        $wEnd = $windowEnd->copy()->startOfDay();

        if ($end->lt($wStart) || $start->gt($wEnd)) {
            return 0.0;
        }
        if (! empty($leave->is_half_day)) {
            return 0.5;
        }
        $clampedStart = $start->max($wStart);
        $clampedEnd = $end->min($wEnd);

        return (float) ($clampedStart->diffInDays($clampedEnd) + 1);
    }
}
