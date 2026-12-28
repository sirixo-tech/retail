<?php

declare(strict_types=1);

namespace App\Modules\Hrm\Http\Controllers;

use App\Modules\Hrm\Services\AttendancePolicyService;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionCatalog;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Pos\Services\PinPolicyService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\IsoTime;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class HrmController
{
    private const ASSIGNABLE_SYSTEM_ROLES = ['manager', 'cashier', 'inventory', 'warehouse_manager', 'delivery'];

    public function __construct(
        private readonly AttendancePolicyService $attendancePolicy,
        private readonly PinPolicyService $pinPolicy,
    ) {}

    public function overview(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $tz = $this->resolveTenantTimezone($tenantId);
        $today = IsoTime::todayLocal($tz);
        $todayRange = IsoTime::dateRangeToUtc($today, $today, $tz);
        $currentMonth = IsoTime::nowLocal($tz)->format('Y-m');

        $empBase = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('store_id', $assignedStoreIds));

        $empIdsInScope = $assignedStoreIds !== null
            ? (clone $empBase)->pluck('id')->all()
            : null;

        $presentTodayQuery = DB::table('attendance_punches')
            ->leftJoin('hrm_employees', function ($join) use ($tenantId): void {
                $join->on('hrm_employees.user_id', '=', 'attendance_punches.user_id')
                    ->where('hrm_employees.tenant_id', '=', $tenantId);
            })
            ->where('attendance_punches.tenant_id', $tenantId)
            ->where(function ($q) use ($today, $todayRange): void {
                $q->where('attendance_punches.work_date', $today);
                if ($todayRange['from'] !== null) {
                    $q->orWhere('attendance_punches.punched_in_at', '>=', $todayRange['from']);
                }
            })
            ->when($assignedStoreIds !== null, function ($q) use ($assignedStoreIds): void {
                $q->where(function ($inner) use ($assignedStoreIds): void {
                    $inner->whereIn('attendance_punches.store_id', $assignedStoreIds)
                        ->orWhereIn('hrm_employees.store_id', $assignedStoreIds);
                });
            });

        $pendingLeaveQuery = DB::table('hrm_leave_requests')
            ->where('tenant_id', $tenantId)
            ->where('status', 'pending')
            ->when($empIdsInScope !== null, fn ($q) => $q->whereIn('employee_id', $empIdsInScope));

        $payrollQuery = DB::table('hrm_payrolls')
            ->where('tenant_id', $tenantId)
            ->where('pay_month', $currentMonth)
            ->when($empIdsInScope !== null, fn ($q) => $q->whereIn('employee_id', $empIdsInScope));

        $contractsQuery = DB::table('hrm_contracts')
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->when($empIdsInScope !== null, fn ($q) => $q->whereIn('employee_id', $empIdsInScope));

        return ApiResponse::ok([
            'companies_count' => (int) DB::table('hrm_companies')->where('tenant_id', $tenantId)->count(),
            'departments_count' => (int) DB::table('hrm_departments')->where('tenant_id', $tenantId)->count(),
            'designations_count' => (int) DB::table('hrm_designations')->where('tenant_id', $tenantId)->count(),
            'shifts_count' => (int) DB::table('hrm_office_shifts')->where('tenant_id', $tenantId)->count(),
            'active_employees_count' => (int) (clone $empBase)->where('status', 'active')->count(),
            'total_employees_count' => (int) (clone $empBase)->count(),
            'pending_role_employees_count' => (int) (clone $empBase)->where('status', 'active')->whereNull('role_name')->count(),
            'present_today_count' => (int) $presentTodayQuery->count(),
            'pending_leave_requests_count' => (int) $pendingLeaveQuery->count(),
            'upcoming_holidays_count' => (int) DB::table('hrm_holidays')
                ->where('tenant_id', $tenantId)
                ->where('end_date', '>=', $today)
                ->count(),
            'latest_payroll_paise' => (int) $payrollQuery->sum('net_pay_paise'),
            'active_contracts_count' => (int) $contractsQuery->count(),
        ]);
    }

    /* ========================================================================
     * 1. COMPANIES
     * ====================================================================== */

    public function companies(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $rows = DB::table('hrm_companies')
            ->where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get()
            ->map(fn ($r): array => $this->formatTimestamps($r));

        return ApiResponse::ok($rows);
    }

    public function storeCompany(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_companies')->where('id', $id)->first()), 201);
    }

    public function updateCompany(Request $request, string $company): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_companies')->where('id', $company)->first()));
    }

    public function destroyCompany(Request $request, string $company): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $exists = DB::table('hrm_companies')->where('id', $company)->where('tenant_id', $tenantId)->exists();
        if (! $exists) {
            return ApiResponse::error('resource.not_found', 'Company not found.', 404);
        }

        $inUse = DB::table('hrm_departments')->where('tenant_id', $tenantId)->where('company_id', $company)->exists()
            || DB::table('hrm_designations')->where('tenant_id', $tenantId)->where('company_id', $company)->exists()
            || DB::table('hrm_office_shifts')->where('tenant_id', $tenantId)->where('company_id', $company)->exists()
            || DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('company_id', $company)->exists()
            || DB::table('hrm_holidays')->where('tenant_id', $tenantId)->where('company_id', $company)->exists();

        if ($inUse) {
            return ApiResponse::error('conflict.in_use', 'Reassign departments, shifts, holidays, or employees before deleting this company.', 409);
        }

        DB::table('hrm_companies')->where('id', $company)->where('tenant_id', $tenantId)->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 2. DEPARTMENTS
     * ====================================================================== */

    public function departments(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $rows = DB::table('hrm_departments')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_departments.company_id')
            ->where('hrm_departments.tenant_id', $tenantId)
            ->orderBy('hrm_departments.name')
            ->get([
                'hrm_departments.*',
                'hrm_companies.name as company_name',
            ])
            ->map(fn ($r): array => $this->formatTimestamps($r));

        return ApiResponse::ok($rows);
    }

    public function storeDepartment(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['nullable', 'string', 'max:32'],
            'company_id' => ['nullable', 'uuid'],
            'head_employee_id' => ['nullable', 'uuid'],
            'description' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
            ['hrm_employees', $data['head_employee_id'] ?? null, 'department head'],
        ])) {
            return $err;
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_departments')->where('id', $id)->first()), 201);
    }

    public function updateDepartment(Request $request, string $department): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
            ['hrm_employees', $data['head_employee_id'] ?? null, 'department head'],
        ])) {
            return $err;
        }

        DB::table('hrm_departments')->where('id', $department)->update([
            'company_id' => $data['company_id'] ?? null,
            'name' => trim($data['name']),
            'code' => isset($data['code']) ? strtoupper(trim($data['code'])) : null,
            'head_employee_id' => $data['head_employee_id'] ?? null,
            'description' => $data['description'] ?? null,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_departments')->where('id', $department)->first()));
    }

    public function destroyDepartment(Request $request, string $department): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $exists = DB::table('hrm_departments')->where('id', $department)->where('tenant_id', $tenantId)->exists();
        if (! $exists) {
            return ApiResponse::error('resource.not_found', 'Department not found.', 404);
        }

        $inUse = DB::table('hrm_designations')->where('tenant_id', $tenantId)->where('department_id', $department)->exists()
            || DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('department_id', $department)->exists();

        if ($inUse) {
            return ApiResponse::error('conflict.in_use', 'Reassign designations or employees before deleting this department.', 409);
        }

        DB::table('hrm_departments')->where('id', $department)->where('tenant_id', $tenantId)->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 3. DESIGNATIONS
     * ====================================================================== */

    public function designations(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $rows = DB::table('hrm_designations')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_designations.company_id')
            ->leftJoin('hrm_departments', 'hrm_departments.id', '=', 'hrm_designations.department_id')
            ->where('hrm_designations.tenant_id', $tenantId)
            ->orderBy('hrm_designations.name')
            ->get([
                'hrm_designations.*',
                'hrm_companies.name as company_name',
                'hrm_departments.name as department_name',
            ])
            ->map(fn ($r): array => $this->formatTimestamps($r));

        return ApiResponse::ok($rows);
    }

    public function storeDesignation(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'company_id' => ['nullable', 'uuid'],
            'department_id' => ['nullable', 'uuid'],
            'description' => ['nullable', 'string', 'max:500'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
            ['hrm_departments', $data['department_id'] ?? null, 'department'],
        ])) {
            return $err;
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_designations')->where('id', $id)->first()), 201);
    }

    public function updateDesignation(Request $request, string $designation): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
            ['hrm_departments', $data['department_id'] ?? null, 'department'],
        ])) {
            return $err;
        }

        DB::table('hrm_designations')->where('id', $designation)->update([
            'company_id' => $data['company_id'] ?? null,
            'department_id' => $data['department_id'] ?? null,
            'name' => trim($data['name']),
            'description' => $data['description'] ?? null,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_designations')->where('id', $designation)->first()));
    }

    public function destroyDesignation(Request $request, string $designation): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $exists = DB::table('hrm_designations')->where('id', $designation)->where('tenant_id', $tenantId)->exists();
        if (! $exists) {
            return ApiResponse::error('resource.not_found', 'Designation not found.', 404);
        }

        if (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('designation_id', $designation)->exists()) {
            return ApiResponse::error('conflict.in_use', 'Reassign employees before deleting this designation.', 409);
        }

        DB::table('hrm_designations')->where('id', $designation)->where('tenant_id', $tenantId)->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 4. OFFICE SHIFTS
     * ====================================================================== */

    public function shifts(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $rows = DB::table('hrm_office_shifts')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_office_shifts.company_id')
            ->where('hrm_office_shifts.tenant_id', $tenantId)
            ->orderBy('hrm_office_shifts.name')
            ->get([
                'hrm_office_shifts.*',
                'hrm_companies.name as company_name',
            ])
            ->map(function ($s): array {
                $arr = $this->formatTimestamps($s);
                $arr['weekly_schedule'] = is_string($s->weekly_schedule) ? json_decode($s->weekly_schedule, true) : ($s->weekly_schedule ?? []);
                $arr['min_shift_minutes'] = isset($s->min_shift_minutes) && $s->min_shift_minutes !== null ? (int) $s->min_shift_minutes : null;
                $arr['early_clockout_grace_minutes'] = isset($s->early_clockout_grace_minutes) && $s->early_clockout_grace_minutes !== null ? (int) $s->early_clockout_grace_minutes : 15;
                $arr['lock_clockout_until_shift_end'] = ! property_exists($s, 'lock_clockout_until_shift_end') || $s->lock_clockout_until_shift_end === null ? true : (bool) $s->lock_clockout_until_shift_end;

                return $arr;
            });

        return ApiResponse::ok($rows);
    }

    public function storeShift(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'company_id' => ['nullable', 'uuid'],
            'start_time' => ['required', 'regex:/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/'],
            'end_time' => ['required', 'regex:/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/'],
            'grace_minutes' => ['nullable', 'integer', 'min:0', 'max:180'],
            'min_shift_minutes' => ['nullable', 'integer', 'min:30', 'max:1440'],
            'early_clockout_grace_minutes' => ['nullable', 'integer', 'min:0', 'max:180'],
            'lock_clockout_until_shift_end' => ['nullable', 'boolean'],
            'weekly_schedule' => ['nullable', 'array'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
        ])) {
            return $err;
        }

        $id = (string) Str::uuid7();
        $insert = [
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
        ];
        if (Schema::hasColumn('hrm_office_shifts', 'lock_clockout_until_shift_end')) {
            $insert['min_shift_minutes'] = $data['min_shift_minutes'] ?? null;
            $insert['early_clockout_grace_minutes'] = $data['early_clockout_grace_minutes'] ?? 15;
            $insert['lock_clockout_until_shift_end'] = (bool) ($data['lock_clockout_until_shift_end'] ?? true);
        }

        DB::table('hrm_office_shifts')->insert($insert);

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_office_shifts')->where('id', $id)->first()), 201);
    }

    public function updateShift(Request $request, string $shift): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('hrm_office_shifts')->where('id', $shift)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Office shift not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'company_id' => ['nullable', 'uuid'],
            'start_time' => ['required', 'regex:/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/'],
            'end_time' => ['required', 'regex:/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/'],
            'grace_minutes' => ['nullable', 'integer', 'min:0', 'max:180'],
            'min_shift_minutes' => ['nullable', 'integer', 'min:30', 'max:1440'],
            'early_clockout_grace_minutes' => ['nullable', 'integer', 'min:0', 'max:180'],
            'lock_clockout_until_shift_end' => ['nullable', 'boolean'],
            'weekly_schedule' => ['nullable', 'array'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
        ])) {
            return $err;
        }

        $updates = [
            'company_id' => $data['company_id'] ?? null,
            'name' => trim($data['name']),
            'start_time' => $data['start_time'],
            'end_time' => $data['end_time'],
            'grace_minutes' => $data['grace_minutes'] ?? $row->grace_minutes,
            'weekly_schedule' => isset($data['weekly_schedule']) ? json_encode($data['weekly_schedule']) : $row->weekly_schedule,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('hrm_office_shifts', 'lock_clockout_until_shift_end')) {
            if (array_key_exists('min_shift_minutes', $data)) {
                $updates['min_shift_minutes'] = $data['min_shift_minutes'];
            }
            if (array_key_exists('early_clockout_grace_minutes', $data)) {
                $updates['early_clockout_grace_minutes'] = $data['early_clockout_grace_minutes'] ?? 15;
            }
            if (array_key_exists('lock_clockout_until_shift_end', $data)) {
                $updates['lock_clockout_until_shift_end'] = (bool) $data['lock_clockout_until_shift_end'];
            }
        }

        DB::table('hrm_office_shifts')->where('id', $shift)->update($updates);

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_office_shifts')->where('id', $shift)->first()));
    }

    public function destroyShift(Request $request, string $shift): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $exists = DB::table('hrm_office_shifts')->where('id', $shift)->where('tenant_id', $tenantId)->exists();
        if (! $exists) {
            return ApiResponse::error('resource.not_found', 'Office shift not found.', 404);
        }

        $inUse = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->where('office_shift_id', $shift)
            ->where('status', '!=', 'terminated')
            ->exists();
        if ($inUse) {
            return ApiResponse::error('conflict.in_use', 'Reassign active employees from this shift before deleting it.', 409);
        }

        DB::table('hrm_office_shifts')->where('id', $shift)->where('tenant_id', $tenantId)->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    /* ========================================================================
     * 5. EMPLOYEES (ROLE-FREE HIRING -> AUTO-SYNCS TO /staff AS PENDING ROLE)
     * ====================================================================== */

    public function employees(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $rawRows = DB::table('hrm_employees')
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

        $userIds = $rawRows->pluck('user_id')->filter()->unique()->values()->all();
        $rolesByUser = $userIds === []
            ? collect()
            : DB::table('model_has_roles as mhr')
                ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                ->where('mhr.tenant_id', $tenantId)
                ->whereIn('mhr.model_id', $userIds)
                ->pluck('r.name', 'mhr.model_id');

        $rows = $rawRows->map(function ($r) use ($rolesByUser): array {
            $arr = $this->formatTimestamps($r);
            $assignedRole = $r->user_id ? ($rolesByUser[$r->user_id] ?? null) : null;
            $effectiveRole = is_string($assignedRole) && trim($assignedRole) !== ''
                ? strtolower(trim($assignedRole))
                : ($r->role_name !== null && trim((string) $r->role_name) !== '' ? strtolower(trim((string) $r->role_name)) : null);
            $arr['role_name'] = $effectiveRole;
            $arr['role_assigned'] = is_string($assignedRole) && trim($assignedRole) !== '';
            $arr['portal_enabled'] = (bool) ($r->portal_enabled ?? true);

            return $arr;
        });

        return ApiResponse::ok($rows);
    }

    public function storeEmployee(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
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
        ]);

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
            ['hrm_departments', $data['department_id'] ?? null, 'department'],
            ['hrm_designations', $data['designation_id'] ?? null, 'designation'],
            ['hrm_office_shifts', $data['office_shift_id'] ?? null, 'office shift'],
            ['stores', $data['store_id'] ?? null, 'store branch', true],
        ])) {
            return $err;
        }

        $email = strtolower(trim($data['email']));

        // Decision #16: Hiring in HRM requires NO role and NO password.
        // If caller explicitly supplies `role_name`, validate strictly against real tenant roles (never auto-insert typos).
        $rawRoleName = isset($data['role_name']) ? strtolower(trim((string) $data['role_name'])) : '';
        $roleName = $rawRoleName !== '' ? $rawRoleName : null;

        $actorIsOwnerOrPlatform = $this->isActorOwnerOrPlatform($request, $tenantId);
        if ($roleName !== null) {
            if ($this->isOwnerRoleName($roleName)) {
                return ApiResponse::error(
                    $actorIsOwnerOrPlatform ? 'validation.failed' : 'permission.denied',
                    'The owner role cannot be assigned to HRM employees.',
                    $actorIsOwnerOrPlatform ? 422 : 403,
                );
            }
            if (! $this->isValidTenantRole($tenantId, $roleName)) {
                return ApiResponse::error(
                    'validation.failed',
                    'That role is not set up for this store. Create it in Staff & Roles or leave role unassigned.',
                    422,
                );
            }
            if (! $this->canActorAssignRole($request, $tenantId, $roleName)) {
                return ApiResponse::error('permission.denied', 'You cannot assign a role with permissions you do not hold.', 403);
            }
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
        $pinToStoreId = $assignedStoreIds !== null ? $targetStoreId : $targetStoreId;

        $existingHrmRow = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->whereRaw('LOWER(email) = ?', [$email])
            ->first();
        if ($existingHrmRow && $existingHrmRow->status !== 'terminated') {
            return ApiResponse::error('validation.failed', 'An employee with this email already exists.', 422);
        }

        $existingUser = User::query()->whereRaw('LOWER(email) = ?', [$email])->first();
        if ($existingUser) {
            if ($existingUser->kind !== 'staff') {
                return ApiResponse::error('validation.failed', 'That email belongs to a non-staff account.', 422);
            }
            $belongsElsewhere = StaffProfile::query()
                ->withoutTenancy()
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
            if ($assignedStoreIds !== null && ! ($existingHrmRow && $existingHrmRow->status === 'terminated')) {
                $existingTargetBranches = app(PermissionResolver::class)->assignedStoreIds((string) $existingUser->id, $tenantId, false);
                if ($existingTargetBranches === null || ($existingTargetBranches !== [] && array_diff($existingTargetBranches, $assignedStoreIds) !== [])) {
                    return ApiResponse::error('permission.branch_denied', 'You cannot modify staff assigned outside your store branches.', 403);
                }
            }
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
        $hasExplicitPassword = ! empty($data['password']);
        $tz = $this->resolveTenantTimezone($tenantId, $targetStoreId);

        $employeeId = DB::transaction(function () use (
            $tenantId,
            $data,
            $email,
            $roleName,
            $existingUser,
            $existingHrmRow,
            $fullName,
            $normalizedPhone,
            $pinToStoreId,
            $targetStoreId,
            $hasExplicitPassword,
            $tz
        ): string {
            $user = $existingUser;
            if (! $user) {
                $user = User::query()->create([
                    'kind' => 'staff',
                    'name' => $fullName,
                    'email' => $email,
                    'email_verified_at' => now(),
                    'phone_e164' => $normalizedPhone,
                    'password' => $hasExplicitPassword ? (string) $data['password'] : Str::random(32),
                    'must_change_password' => ! $hasExplicitPassword,
                    'status' => 'active',
                ]);
            } else {
                $user->name = $fullName;
                $user->status = 'active';
                $user->email_verified_at = $user->email_verified_at ?? now();
                if ($normalizedPhone !== null) {
                    $user->phone_e164 = $normalizedPhone;
                }
                if ($hasExplicitPassword) {
                    $user->password = (string) $data['password'];
                    $user->must_change_password = false;
                }
                $user->save();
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
            } else {
                $profile->display_name = $fullName;
                $profile->status = 'active';
                $profile->save();
            }

            if ($existingHrmRow) {
                $empId = (string) $existingHrmRow->id;
                DB::table('hrm_employees')->where('id', $empId)->update([
                    'user_id' => $user->id,
                    'employee_code' => trim((string) ($data['employee_code'] ?? $existingHrmRow->employee_code)),
                    'first_name' => trim($data['first_name']),
                    'last_name' => isset($data['last_name']) ? trim($data['last_name']) : null,
                    'email' => $email,
                    'phone' => $normalizedPhone,
                    'date_of_birth' => $data['date_of_birth'] ?? null,
                    'gender' => $data['gender'] ?? null,
                    'joining_date' => $data['joining_date'] ?? IsoTime::todayLocal($tz),
                    'company_id' => $data['company_id'] ?? null,
                    'department_id' => $data['department_id'] ?? null,
                    'designation_id' => $data['designation_id'] ?? null,
                    'office_shift_id' => $data['office_shift_id'] ?? null,
                    'store_id' => $targetStoreId,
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
                    'portal_password_changed' => $hasExplicitPassword,
                    'portal_enabled' => (bool) ($data['portal_enabled'] ?? true),
                    'status' => 'active',
                    'updated_at' => now(),
                ]);
            } else {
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
                    'joining_date' => $data['joining_date'] ?? IsoTime::todayLocal($tz),
                    'company_id' => $data['company_id'] ?? null,
                    'department_id' => $data['department_id'] ?? null,
                    'designation_id' => $data['designation_id'] ?? null,
                    'office_shift_id' => $data['office_shift_id'] ?? null,
                    'store_id' => $targetStoreId,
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
                    'portal_password_changed' => $hasExplicitPassword,
                    'portal_enabled' => (bool) ($data['portal_enabled'] ?? true),
                    'status' => 'active',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            // Run syncUserRole AFTER hrm_employees insert so Owner-created branch scoping works.
            // When roleName is null (Decision #16), leave ZERO model_has_roles rows (Pending Role).
            if ($roleName !== null) {
                $this->syncUserRole($tenantId, (string) $user->id, $roleName, $pinToStoreId);
            } elseif ($existingHrmRow) {
                DB::table('model_has_roles')
                    ->where('tenant_id', $tenantId)
                    ->where('model_id', $user->id)
                    ->delete();
            }

            return $empId;
        });

        AuditLog::write($tenantId, $request->user()?->id, 'hrm.employee_created', $employeeId, [
            'role_assigned' => $roleName !== null,
            'role_name' => $roleName,
            'reactivated' => $existingHrmRow !== null,
        ]);

        $created = DB::table('hrm_employees')->where('id', $employeeId)->first();
        if ($created) {
            unset($created->portal_password_hash);
            $arr = $this->formatTimestamps($created);
            $arr['role_assigned'] = $roleName !== null;

            return ApiResponse::ok($arr, 201);
        }

        return ApiResponse::ok($created, 201);
    }

    public function updateEmployee(Request $request, string $employee): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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
            'status' => ['nullable', Rule::in(['active', 'on_leave', 'suspended', 'terminated'])],
        ]);

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
            ['hrm_departments', $data['department_id'] ?? null, 'department'],
            ['hrm_designations', $data['designation_id'] ?? null, 'designation'],
            ['hrm_office_shifts', $data['office_shift_id'] ?? null, 'office shift'],
            ['stores', $data['store_id'] ?? null, 'store branch', true],
        ])) {
            return $err;
        }

        $email = strtolower(trim($data['email']));
        $actorIsOwnerOrPlatform = $this->isActorOwnerOrPlatform($request, $tenantId);
        $currentRoleName = $row->role_name !== null && trim((string) $row->role_name) !== ''
            ? strtolower(trim((string) $row->role_name))
            : null;

        $roleProvided = array_key_exists('role_name', $data);
        if ($roleProvided) {
            $rawRole = strtolower(trim((string) ($data['role_name'] ?? '')));
            $nextRoleName = $rawRole !== '' ? $rawRole : null;
        } else {
            $nextRoleName = $currentRoleName;
        }

        if ((($row->user_id && $this->isTargetOwnerOrPlatform((string) $row->user_id, $tenantId)) || $this->isOwnerRoleName($row->role_name ?? null))
            && ! $actorIsOwnerOrPlatform) {
            return ApiResponse::error('permission.denied', 'Only a store owner can modify an owner account.', 403);
        }

        if ($roleProvided && $nextRoleName !== null) {
            if ($this->isOwnerRoleName($nextRoleName)) {
                return ApiResponse::error(
                    $actorIsOwnerOrPlatform ? 'validation.failed' : 'permission.denied',
                    'The owner role cannot be assigned manually.',
                    $actorIsOwnerOrPlatform ? 422 : 403,
                );
            }
            if (! $this->isValidTenantRole($tenantId, $nextRoleName)) {
                return ApiResponse::error(
                    'validation.failed',
                    'That role is not set up for this store. Create it in Staff & Roles first.',
                    422,
                );
            }
        }

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);
        $storeProvided = array_key_exists('store_id', $data);
        $targetStoreId = $storeProvided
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
            if ($row->user_id && (string) $row->user_id === (string) $request->user()?->id && $roleProvided && $nextRoleName !== $currentRoleName) {
                return ApiResponse::error('permission.denied', 'You cannot change your own role.', 403);
            }
            if ($roleProvided && $nextRoleName !== null && ! $this->canActorAssignRole($request, $tenantId, $nextRoleName)) {
                return ApiResponse::error('permission.denied', 'You cannot assign a role with permissions you do not hold.', 403);
            }
        }

        if ($row->user_id && User::query()->whereRaw('LOWER(email) = ?', [$email])->where('id', '!=', $row->user_id)->exists()) {
            return ApiResponse::error('validation.failed', 'That email is already assigned to another account.', 422);
        }

        $fullName = trim($data['first_name'].' '.($data['last_name'] ?? ''));
        $empStatus = $data['status'] ?? $row->status;
        $userStatus = match ($empStatus) {
            'terminated' => 'inactive',
            'suspended' => 'suspended',
            default => 'active',
        };
        $profileStatus = match ($empStatus) {
            'terminated' => 'inactive',
            'suspended' => 'suspended',
            default => 'active',
        };
        $normalizedPhone = array_key_exists('phone', $data)
            ? $this->normalizePhoneE164($data['phone'])
            : ($row->phone ?? null);
        $storeChanged = $storeProvided && ((string) ($row->store_id ?? '') !== (string) ($targetStoreId ?? ''));

        DB::transaction(function () use (
            $tenantId,
            $employee,
            $row,
            $data,
            $email,
            $roleProvided,
            $nextRoleName,
            $fullName,
            $empStatus,
            $userStatus,
            $profileStatus,
            $normalizedPhone,
            $targetStoreId,
            $storeChanged
        ): void {
            $updates = [
                'employee_code' => trim((string) ($data['employee_code'] ?? $row->employee_code)),
                'first_name' => trim($data['first_name']),
                'last_name' => isset($data['last_name']) ? trim($data['last_name']) : null,
                'email' => $email,
                'phone' => $normalizedPhone,
                'date_of_birth' => array_key_exists('date_of_birth', $data) ? $data['date_of_birth'] : $row->date_of_birth,
                'gender' => $data['gender'] ?? null,
                'joining_date' => $data['joining_date'] ?? $row->joining_date,
                'company_id' => array_key_exists('company_id', $data) ? $data['company_id'] : $row->company_id,
                'department_id' => array_key_exists('department_id', $data) ? $data['department_id'] : $row->department_id,
                'designation_id' => array_key_exists('designation_id', $data) ? $data['designation_id'] : $row->designation_id,
                'office_shift_id' => array_key_exists('office_shift_id', $data) ? $data['office_shift_id'] : $row->office_shift_id,
                'store_id' => $targetStoreId,
                'role_name' => $nextRoleName,
                'employment_type' => $data['employment_type'] ?? $row->employment_type,
                'base_salary_paise' => (int) ($data['base_salary_paise'] ?? $row->base_salary_paise),
                'address' => array_key_exists('address', $data) ? $data['address'] : $row->address,
                'emergency_contact_name' => array_key_exists('emergency_contact_name', $data) ? $data['emergency_contact_name'] : $row->emergency_contact_name,
                'emergency_contact_phone' => array_key_exists('emergency_contact_phone', $data) ? $data['emergency_contact_phone'] : $row->emergency_contact_phone,
                'bank_name' => array_key_exists('bank_name', $data) ? $data['bank_name'] : $row->bank_name,
                'bank_account_no' => array_key_exists('bank_account_no', $data) ? $data['bank_account_no'] : $row->bank_account_no,
                'bank_ifsc' => array_key_exists('bank_ifsc', $data) ? $data['bank_ifsc'] : $row->bank_ifsc,
                'gov_id_number' => array_key_exists('gov_id_number', $data) ? $data['gov_id_number'] : $row->gov_id_number,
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
                        $user->email_verified_at = $user->email_verified_at ?? now();
                        $user->must_change_password = false;
                    }
                    $user->save();
                }

                StaffProfile::query()
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $row->user_id)
                    ->update([
                        'display_name' => $fullName,
                        'status' => $profileStatus,
                        'updated_at' => now(),
                    ]);

                if ($roleProvided) {
                    if ($nextRoleName !== null) {
                        $this->syncUserRole($tenantId, (string) $row->user_id, $nextRoleName, $targetStoreId);
                    } else {
                        DB::table('model_has_roles')
                            ->where('tenant_id', $tenantId)
                            ->where('model_id', $row->user_id)
                            ->delete();
                    }
                } elseif ($storeChanged) {
                    // Sync branch reassignment on model_has_roles when user already has role rows
                    $existingRoleRows = DB::table('model_has_roles')
                        ->where('tenant_id', $tenantId)
                        ->where('model_id', $row->user_id)
                        ->get(['id', 'role_id', 'store_id']);

                    if ($existingRoleRows->isNotEmpty()) {
                        $first = $existingRoleRows->first();
                        DB::table('model_has_roles')
                            ->where('tenant_id', $tenantId)
                            ->where('model_id', $row->user_id)
                            ->where('id', '!=', $first->id)
                            ->delete();
                        DB::table('model_has_roles')
                            ->where('id', $first->id)
                            ->update([
                                'store_id' => $targetStoreId,
                                'updated_at' => now(),
                            ]);
                    }
                }
            }
        });

        if ($row->user_id && (in_array($empStatus, ['terminated', 'suspended'], true) || ! empty($data['password']) || ($roleProvided && $nextRoleName === null))) {
            $this->revokeUserSessionsAndTokens((string) $row->user_id);
        }

        $updated = DB::table('hrm_employees')->where('id', $employee)->first();
        if ($updated) {
            unset($updated->portal_password_hash);

            return ApiResponse::ok($this->formatTimestamps($updated));
        }

        return ApiResponse::ok($updated);
    }

    public function destroyEmployee(Request $request, string $employee): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        $now = now();
        DB::transaction(function () use ($tenantId, $employee, $row, $now): void {
            DB::table('hrm_employees')->where('id', $employee)->update([
                'status' => 'terminated',
                'portal_enabled' => false,
                'updated_at' => $now,
            ]);

            // Close any open attendance punches for this employee
            $openPunches = DB::table('attendance_punches')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($employee, $row): void {
                    $q->where('employee_id', $employee);
                    if (! empty($row->user_id)) {
                        $q->orWhere('user_id', $row->user_id);
                    }
                })
                ->whereNull('punched_out_at')
                ->get(['id', 'punched_in_at', 'notes']);

            $hasWorkedCols = Schema::hasColumn('attendance_punches', 'worked_minutes');
            foreach ($openPunches as $op) {
                $worked = max(0, (int) round(Carbon::parse((string) $op->punched_in_at, 'UTC')->diffInMinutes($now->copy()->utc(), false)));
                $note = trim((string) ($op->notes ?? ''));
                $closeUpdates = [
                    'punched_out_at' => $now,
                    'notes' => mb_substr($note !== '' ? "{$note} | Auto-closed on termination" : 'Auto-closed on termination', 0, 255),
                    'updated_at' => $now,
                ];
                if ($hasWorkedCols) {
                    $closeUpdates['worked_minutes'] = $worked;
                    $closeUpdates['overtime_minutes'] = 0;
                    $closeUpdates['auto_checked_out'] = true;
                }
                DB::table('attendance_punches')->where('id', $op->id)->update($closeUpdates);
            }

            // Cancel pending leave requests
            DB::table('hrm_leave_requests')
                ->where('tenant_id', $tenantId)
                ->where('employee_id', $employee)
                ->where('status', 'pending')
                ->update([
                    'status' => 'cancelled',
                    'review_note' => 'Cancelled on employee termination',
                    'updated_at' => $now,
                ]);

            // Terminate active contracts
            DB::table('hrm_contracts')
                ->where('tenant_id', $tenantId)
                ->where('employee_id', $employee)
                ->where('status', 'active')
                ->update([
                    'status' => 'terminated',
                    'updated_at' => $now,
                ]);

            if ($row->user_id) {
                DB::table('model_has_roles')
                    ->where('tenant_id', $tenantId)
                    ->where('model_id', $row->user_id)
                    ->delete();

                StaffProfile::query()
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $row->user_id)
                    ->update(['status' => 'inactive', 'updated_at' => $now]);

                $hasOtherActiveProfile = StaffProfile::query()
                    ->withoutTenancy()
                    ->where('user_id', $row->user_id)
                    ->where('tenant_id', '!=', $tenantId)
                    ->where('status', 'active')
                    ->exists();
                if (! $hasOtherActiveProfile) {
                    User::query()->where('id', $row->user_id)->where('kind', 'staff')->update([
                        'status' => 'inactive',
                        'updated_at' => $now,
                    ]);
                }
            }
        });

        if ($row->user_id) {
            $this->revokeUserSessionsAndTokens((string) $row->user_id);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'hrm.employee_terminated', $employee, [
            'user_id' => $row->user_id ? (string) $row->user_id : null,
            'email' => (string) $row->email,
        ]);

        return ApiResponse::ok(['terminated' => true]);
    }

    public function resetPortalPassword(Request $request, string $employee): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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
                $user->email_verified_at = $user->email_verified_at ?? now();
                $user->must_change_password = false;
                $user->save();
            }
            $this->revokeUserSessionsAndTokens((string) $row->user_id);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'hrm.employee_password_updated', $employee);

        return ApiResponse::ok(['password_updated' => true]);
    }

    /* ========================================================================
     * 6. ATTENDANCE & ATTENDANCE POLICY SETTINGS
     * ====================================================================== */

    public function attendanceSettings(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $store = $this->attendancePolicy->resolveStoreForRequest($request, $tenantId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }
        if ($err = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $err;
        }

        $settings = $this->attendancePolicy->getStoreAttendanceSettings($store);

        return ApiResponse::ok(array_merge($settings, [
            'store_id' => (string) $store->id,
            'store_name' => (string) $store->name,
            'has_supervisor_pin' => $this->pinPolicy->hasConfiguredPin($store),
        ]));
    }

    public function updateAttendanceSettings(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'enforce_shift_clockout_lock' => ['sometimes', 'boolean'],
            'default_min_shift_minutes' => ['sometimes', 'integer', 'min:0', 'max:1440'],
            'early_clockout_grace_minutes' => ['sometimes', 'integer', 'min:0', 'max:180'],
            'double_scan_cooldown_seconds' => ['sometimes', 'integer', 'min:0', 'max:3600'],
            'geofence_enabled' => ['sometimes', 'boolean'],
            'geofence_radius_meters' => ['sometimes', 'integer', 'min:25', 'max:5000'],
            'auto_checkout_after_shift_hours' => ['sometimes', 'integer', 'min:1', 'max:24'],
        ]);

        $store = $this->attendancePolicy->resolveStoreForRequest($request, $tenantId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }
        if ($err = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $err;
        }

        $current = $this->attendancePolicy->getStoreAttendanceSettings($store);
        $nextHrm = [
            'enforce_shift_clockout_lock' => array_key_exists('enforce_shift_clockout_lock', $data)
                ? (bool) $data['enforce_shift_clockout_lock']
                : $current['enforce_shift_clockout_lock'],
            'default_min_shift_minutes' => array_key_exists('default_min_shift_minutes', $data)
                ? (int) $data['default_min_shift_minutes']
                : $current['default_min_shift_minutes'],
            'early_clockout_grace_minutes' => array_key_exists('early_clockout_grace_minutes', $data)
                ? (int) $data['early_clockout_grace_minutes']
                : $current['early_clockout_grace_minutes'],
            'double_scan_cooldown_seconds' => array_key_exists('double_scan_cooldown_seconds', $data)
                ? (int) $data['double_scan_cooldown_seconds']
                : $current['double_scan_cooldown_seconds'],
            'geofence_enabled' => array_key_exists('geofence_enabled', $data)
                ? (bool) $data['geofence_enabled']
                : $current['geofence_enabled'],
            'geofence_radius_meters' => array_key_exists('geofence_radius_meters', $data)
                ? (int) $data['geofence_radius_meters']
                : $current['geofence_radius_meters'],
            'auto_checkout_after_shift_hours' => array_key_exists('auto_checkout_after_shift_hours', $data)
                ? (int) $data['auto_checkout_after_shift_hours']
                : $current['auto_checkout_after_shift_hours'],
        ];

        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['hrm'] = array_merge(is_array($settings['hrm'] ?? null) ? $settings['hrm'] : [], $nextHrm);
        $store->settings = $settings;
        $store->save();

        AuditLog::write($tenantId, $request->user()?->id, 'hrm.attendance_settings_updated', (string) $store->id, $nextHrm);

        return ApiResponse::ok(array_merge($nextHrm, [
            'store_id' => (string) $store->id,
            'store_name' => (string) $store->name,
            'has_supervisor_pin' => $this->pinPolicy->hasConfiguredPin($store),
        ]));
    }

    public function attendance(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $date = trim((string) $request->query('date', ''));
        $fromDate = trim((string) $request->query('from_date', ''));
        $toDate = trim((string) $request->query('to_date', ''));
        $employeeId = trim((string) $request->query('employee_id', ''));
        $status = trim((string) $request->query('status', ''));
        $source = trim((string) $request->query('source', ''));
        $search = trim((string) $request->query('search', ''));

        $tz = $this->resolveTenantTimezone($tenantId);

        $dateRange = ['from' => null, 'to' => null];
        if ($date !== '') {
            try {
                Carbon::parse($date, $tz);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid date value.', 422);
            }
            $dateRange = IsoTime::dateRangeToUtc($date, $date, $tz);
        }

        $parsedFrom = null;
        if ($fromDate !== '') {
            try {
                Carbon::parse($fromDate, $tz);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid from_date value.', 422);
            }
            $parsedFrom = IsoTime::dateRangeToUtc($fromDate, null, $tz)['from'];
        }
        $parsedTo = null;
        if ($toDate !== '') {
            try {
                Carbon::parse($toDate, $tz);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid to_date value.', 422);
            }
            $parsedTo = IsoTime::dateRangeToUtc(null, $toDate, $tz)['to'];
        }

        $assignedStoreIds = $this->actorAssignedStoreIds($request, $tenantId);

        $selectCols = [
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
        ];
        if (Schema::hasColumn('attendance_punches', 'worked_minutes')) {
            $selectCols[] = 'attendance_punches.worked_minutes';
            $selectCols[] = 'attendance_punches.overtime_minutes';
            $selectCols[] = 'attendance_punches.break_minutes';
            $selectCols[] = 'attendance_punches.early_checkout_approved_by';
            $selectCols[] = 'attendance_punches.early_checkout_reason';
            $selectCols[] = 'attendance_punches.auto_checked_out';
            $selectCols[] = 'approvers.name as early_checkout_approved_by_name';
        }

        $query = DB::table('attendance_punches')
            ->join('users', 'users.id', '=', 'attendance_punches.user_id')
            ->leftJoin('hrm_employees', function ($join) use ($tenantId): void {
                $join->on('hrm_employees.user_id', '=', 'users.id')->where('hrm_employees.tenant_id', '=', $tenantId);
            })
            ->leftJoin('hrm_office_shifts', 'hrm_office_shifts.id', '=', 'attendance_punches.office_shift_id')
            ->leftJoin('stores', 'stores.id', '=', 'attendance_punches.store_id');

        if (Schema::hasColumn('attendance_punches', 'early_checkout_approved_by')) {
            $query->leftJoin('users as approvers', 'approvers.id', '=', 'attendance_punches.early_checkout_approved_by');
        }

        $rows = $query
            ->where('attendance_punches.tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, function ($q) use ($assignedStoreIds): void {
                $q->where(function ($inner) use ($assignedStoreIds): void {
                    $inner->whereIn('hrm_employees.store_id', $assignedStoreIds)
                        ->orWhereIn('attendance_punches.store_id', $assignedStoreIds);
                });
            })
            ->when($date !== '', function ($q) use ($date, $dateRange): void {
                $q->where(function ($inner) use ($date, $dateRange): void {
                    $inner->where('attendance_punches.work_date', $date);
                    if ($dateRange['from'] !== null && $dateRange['to'] !== null) {
                        $inner->orWhereBetween('attendance_punches.punched_in_at', [$dateRange['from'], $dateRange['to']]);
                    }
                });
            })
            ->when($parsedFrom !== null, function ($q) use ($fromDate, $parsedFrom): void {
                $q->where(function ($inner) use ($fromDate, $parsedFrom): void {
                    $inner->where('attendance_punches.work_date', '>=', $fromDate)
                        ->orWhere('attendance_punches.punched_in_at', '>=', $parsedFrom);
                });
            })
            ->when($parsedTo !== null, function ($q) use ($toDate, $parsedTo): void {
                $q->where(function ($inner) use ($toDate, $parsedTo): void {
                    $inner->where('attendance_punches.work_date', '<=', $toDate)
                        ->orWhere('attendance_punches.punched_in_at', '<=', $parsedTo);
                });
            })
            ->when($employeeId !== '', function ($q) use ($employeeId): void {
                $q->where(function ($inner) use ($employeeId): void {
                    $inner->where('hrm_employees.id', $employeeId)
                        ->orWhere('attendance_punches.employee_id', $employeeId);
                });
            })
            ->when($status !== '' && $status !== 'all', fn ($q) => $q->where('attendance_punches.status', $status))
            ->when($source !== '' && $source !== 'all', fn ($q) => $q->where('attendance_punches.source', $source))
            ->when($search !== '', function ($q) use ($search): void {
                $term = '%'.strtolower($search).'%';
                $q->where(function ($inner) use ($term): void {
                    $inner->whereRaw('LOWER(users.name) LIKE ?', [$term])
                        ->orWhereRaw('LOWER(users.email) LIKE ?', [$term])
                        ->orWhereRaw("LOWER(COALESCE(hrm_employees.employee_code, '')) LIKE ?", [$term])
                        ->orWhereRaw("LOWER(COALESCE(stores.name, '')) LIKE ?", [$term]);
                });
            })
            ->orderByDesc('attendance_punches.punched_in_at')
            ->limit(250)
            ->get($selectCols)
            ->map(fn ($p): array => $this->attendancePolicy->formatPunch($p));

        return ApiResponse::ok($rows);
    }

    public function storeAttendance(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        $inTimeRaw = ! empty($data['punched_in_time']) ? trim((string) $data['punched_in_time']) : '09:00';
        $outTimeRaw = ! empty($data['punched_out_time']) ? trim((string) $data['punched_out_time']) : null;
        if (! $this->isValidWallClockTime($inTimeRaw) || ($outTimeRaw !== null && ! $this->isValidWallClockTime($outTimeRaw))) {
            return ApiResponse::error('validation.invalid_date', 'Invalid punched_in_time or punched_out_time value.', 422);
        }

        $storeId = $emp->store_id
            ? (string) $emp->store_id
            : (string) (DB::table('stores')->where('tenant_id', $tenantId)->whereNull('deleted_at')->orderByDesc('is_default')->value('id') ?? '');
        $tz = $this->resolveTenantTimezone($tenantId, $storeId !== '' ? $storeId : null);

        try {
            $inAt = IsoTime::localTimeToUtc($data['work_date'], $inTimeRaw, $tz);
            $outAt = $outTimeRaw !== null
                ? IsoTime::localTimeToUtc($data['work_date'], $outTimeRaw, $tz)
                : null;
        } catch (\Throwable) {
            return ApiResponse::error('validation.invalid_date', 'Invalid punched_in_time or punched_out_time value.', 422);
        }

        if ($outAt !== null && $outAt->lt($inAt)) {
            return ApiResponse::error('validation.failed', 'Clock-out time must be on or after clock-in time.', 422);
        }

        $workedMinutes = null;
        $overtimeMinutes = 0;
        if ($outAt !== null) {
            $workedMinutes = max(0, (int) round($inAt->diffInMinutes($outAt, false)));
            $overtimeMinutes = $this->computeOvertimeMinutes($tenantId, $emp->office_shift_id ? (string) $emp->office_shift_id : null, $workedMinutes, $tz, $data['work_date']);
        }

        $id = (string) Str::uuid7();
        $insert = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => $storeId !== '' ? $storeId : null,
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
        ];
        if (Schema::hasColumn('attendance_punches', 'worked_minutes')) {
            $insert['worked_minutes'] = $workedMinutes;
            $insert['overtime_minutes'] = $overtimeMinutes;
            $insert['break_minutes'] = 0;
            $insert['auto_checked_out'] = false;
        }

        DB::table('attendance_punches')->insert($insert);

        return ApiResponse::ok($this->attendancePolicy->formatPunch(DB::table('attendance_punches')->where('id', $id)->first()), 201);
    }

    public function updateAttendance(Request $request, string $punch): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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
            'punched_in_time' => ['nullable', 'string', 'max:10'],
            'punched_out_time' => ['nullable', 'string', 'max:10'],
            'notes' => ['nullable', 'string', 'max:250'],
        ]);

        $storeId = (string) ($row->store_id ?: ($emp?->store_id ?? ''));
        $tz = $this->resolveTenantTimezone($tenantId, $storeId !== '' ? $storeId : null);
        $baseDate = $row->work_date ?: Carbon::parse((string) $row->punched_in_at, 'UTC')->setTimezone($tz)->toDateString();

        $effectiveIn = Carbon::parse((string) $row->punched_in_at, 'UTC')->utc();
        $effectiveOut = $row->punched_out_at ? Carbon::parse((string) $row->punched_out_at, 'UTC')->utc() : null;

        $updates = ['updated_at' => now()];
        if (isset($data['status'])) {
            $updates['status'] = $data['status'];
        }
        if (array_key_exists('notes', $data)) {
            $updates['notes'] = $data['notes'];
        }
        if (! empty($data['punched_in_time'])) {
            $inTimeRaw = trim((string) $data['punched_in_time']);
            if (! $this->isValidWallClockTime($inTimeRaw)) {
                return ApiResponse::error('validation.invalid_date', 'Invalid punched_in_time value.', 422);
            }
            try {
                $effectiveIn = IsoTime::localTimeToUtc($baseDate, $inTimeRaw, $tz);
                $updates['punched_in_at'] = $effectiveIn;
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid punched_in_time value.', 422);
            }
        }
        if (! empty($data['punched_out_time'])) {
            $outTimeRaw = trim((string) $data['punched_out_time']);
            if (! $this->isValidWallClockTime($outTimeRaw)) {
                return ApiResponse::error('validation.invalid_date', 'Invalid punched_out_time value.', 422);
            }
            try {
                $effectiveOut = IsoTime::localTimeToUtc($baseDate, $outTimeRaw, $tz);
                $updates['punched_out_at'] = $effectiveOut;
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid punched_out_time value.', 422);
            }
        }

        if ($effectiveOut !== null && $effectiveOut->lt($effectiveIn)) {
            return ApiResponse::error('validation.failed', 'Clock-out time must be on or after clock-in time.', 422);
        }

        if ($effectiveOut !== null && Schema::hasColumn('attendance_punches', 'worked_minutes')) {
            $workedMinutes = max(0, (int) round($effectiveIn->diffInMinutes($effectiveOut, false)));
            $shiftId = (string) ($row->office_shift_id ?: ($emp?->office_shift_id ?? ''));
            $updates['worked_minutes'] = $workedMinutes;
            $updates['overtime_minutes'] = $this->computeOvertimeMinutes($tenantId, $shiftId !== '' ? $shiftId : null, $workedMinutes, $tz, $baseDate);
        }

        DB::table('attendance_punches')->where('id', $punch)->update($updates);

        return ApiResponse::ok($this->attendancePolicy->formatPunch(DB::table('attendance_punches')->where('id', $punch)->first()));
    }

    public function destroyAttendance(Request $request, string $punch): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('attendance_punches')->where('id', $punch)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Attendance record not found.', 404);
        }
        $emp = $row->employee_id
            ? DB::table('hrm_employees')->where('id', $row->employee_id)->where('tenant_id', $tenantId)->first()
            : ($row->user_id ? DB::table('hrm_employees')->where('user_id', $row->user_id)->where('tenant_id', $tenantId)->first() : null);
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot delete attendance for employees outside your assigned store branches.', 403);
        }

        DB::table('attendance_punches')->where('id', $punch)->where('tenant_id', $tenantId)->delete();
        AuditLog::write($tenantId, $request->user()?->id, 'hrm.attendance_deleted', $punch, [
            'employee_id' => $row->employee_id ? (string) $row->employee_id : null,
            'work_date' => $row->work_date,
        ]);

        return ApiResponse::ok(['id' => $punch, 'deleted' => true]);
    }

    /* ========================================================================
     * 7. LEAVE TYPES & LEAVE REQUESTS
     * ====================================================================== */

    public function leaveTypes(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        $rows = DB::table('hrm_leave_types')
            ->where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get()
            ->map(fn ($r): array => $this->formatTimestamps($r));

        return ApiResponse::ok($rows);
    }

    public function storeLeaveType(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_leave_types')->where('id', $id)->first()), 201);
    }

    public function updateLeaveType(Request $request, string $leaveType): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('hrm_leave_types')->where('id', $leaveType)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Leave type not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'code' => ['nullable', 'string', 'max:16'],
            'days_per_year' => ['required', 'integer', 'min:0', 'max:365'],
            'is_paid' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:250'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);

        DB::table('hrm_leave_types')->where('id', $leaveType)->update([
            'name' => trim($data['name']),
            'code' => array_key_exists('code', $data) && $data['code'] !== null ? strtoupper(trim((string) $data['code'])) : $row->code,
            'days_per_year' => (int) $data['days_per_year'],
            'is_paid' => array_key_exists('is_paid', $data) ? (bool) $data['is_paid'] : (bool) $row->is_paid,
            'description' => array_key_exists('description', $data) ? $data['description'] : $row->description,
            'status' => $data['status'] ?? $row->status,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_leave_types')->where('id', $leaveType)->first()));
    }

    public function destroyLeaveType(Request $request, string $leaveType): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $exists = DB::table('hrm_leave_types')->where('id', $leaveType)->where('tenant_id', $tenantId)->exists();
        if (! $exists) {
            return ApiResponse::error('resource.not_found', 'Leave type not found.', 404);
        }

        if (DB::table('hrm_leave_requests')->where('tenant_id', $tenantId)->where('leave_type_id', $leaveType)->exists()) {
            return ApiResponse::error('conflict.in_use', 'This leave type has existing leave requests and cannot be deleted. Set it inactive instead.', 409);
        }

        DB::table('hrm_leave_types')->where('id', $leaveType)->where('tenant_id', $tenantId)->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    public function leaveRequests(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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
            ])
            ->map(fn ($r): array => $this->formatTimestamps($r, ['reviewed_at', 'created_at', 'updated_at']));

        return ApiResponse::ok($rows);
    }

    public function storeLeaveRequest(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_leave_requests')->where('id', $id)->first()), 201);
    }

    public function reviewLeaveRequest(Request $request, string $leaveRequest): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('hrm_leave_requests')->where('id', $leaveRequest)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Leave request not found.', 404);
        }
        $emp = DB::table('hrm_employees')->where('id', $row->employee_id)->where('tenant_id', $tenantId)->first();
        if ($emp && ! $this->canActorManageEmployeeBranch($request, $tenantId, $emp)) {
            return ApiResponse::error('permission.branch_denied', 'You cannot review leave requests for employees outside your assigned store branches.', 403);
        }
        if ((string) $row->status !== 'pending') {
            return ApiResponse::error('conflict.locked', "Only pending leave requests can be reviewed (current status: {$row->status}).", 409);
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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_leave_requests')->where('id', $leaveRequest)->first(), ['reviewed_at', 'created_at', 'updated_at']));
    }

    /* ========================================================================
     * 8. HOLIDAYS
     * ====================================================================== */

    public function holidays(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $rows = DB::table('hrm_holidays')
            ->leftJoin('hrm_companies', 'hrm_companies.id', '=', 'hrm_holidays.company_id')
            ->where('hrm_holidays.tenant_id', $tenantId)
            ->orderBy('hrm_holidays.start_date')
            ->get([
                'hrm_holidays.*',
                'hrm_companies.name as company_name',
            ])
            ->map(fn ($r): array => $this->formatTimestamps($r));

        return ApiResponse::ok($rows);
    }

    public function storeHoliday(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'title' => ['required', 'string', 'max:160'],
            'company_id' => ['nullable', 'uuid'],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'is_optional' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:500'],
        ]);

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
        ])) {
            return $err;
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_holidays')->where('id', $id)->first()), 201);
    }

    public function updateHoliday(Request $request, string $holiday): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        if ($err = $this->assertOwnedForeignUuids($tenantId, [
            ['hrm_companies', $data['company_id'] ?? null, 'company'],
        ])) {
            return $err;
        }

        DB::table('hrm_holidays')->where('id', $holiday)->update([
            'company_id' => $data['company_id'] ?? null,
            'title' => trim($data['title']),
            'start_date' => $data['start_date'],
            'end_date' => $data['end_date'],
            'is_optional' => (bool) ($data['is_optional'] ?? false),
            'description' => $data['description'] ?? null,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_holidays')->where('id', $holiday)->first()));
    }

    public function destroyHoliday(Request $request, string $holiday): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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
            ])
            ->map(fn ($r): array => $this->formatTimestamps($r, ['paid_at', 'created_at', 'updated_at']));

        return ApiResponse::ok($rows);
    }

    public function generatePayroll(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'pay_month' => ['required', 'regex:/^\d{4}-\d{2}$/'],
            'employee_id' => ['nullable', 'uuid'],
            'deduct_unexcused_absences' => ['nullable', 'boolean'],
        ]);

        $tz = $this->resolveTenantTimezone($tenantId);
        $payMonth = $data['pay_month'];
        $monthStart = Carbon::createFromFormat('!Y-m', $payMonth, $tz)->startOfMonth();
        $monthEnd = (clone $monthStart)->endOfMonth();
        $monthStartStr = $monthStart->toDateString();
        $monthEndStr = $monthEnd->toDateString();
        $monthUtcRange = IsoTime::dateRangeToUtc($monthStartStr, $monthEndStr, $tz);

        // Preload mandatory holidays (global + company-specific)
        $holidays = DB::table('hrm_holidays')
            ->where('tenant_id', $tenantId)
            ->where('is_optional', false)
            ->where('start_date', '<=', $monthEndStr)
            ->where('end_date', '>=', $monthStartStr)
            ->get(['company_id', 'start_date', 'end_date']);

        $defaultWorkingDays = $this->computeScheduledWorkingDays($monthStart, $monthEnd, ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], $holidays, null);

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
            return ApiResponse::ok(['pay_month' => $payMonth, 'working_days' => $defaultWorkingDays, 'created' => 0, 'updated' => 0], 201);
        }

        // Preload shifts for weekly_schedule-accurate working days per employee
        $shiftIds = $employees->pluck('office_shift_id')->filter()->unique()->values()->all();
        $shiftsById = $shiftIds !== []
            ? DB::table('hrm_office_shifts')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $shiftIds)
                ->get(['id', 'weekly_schedule'])
                ->keyBy('id')
            : collect();

        $empIds = $employees->pluck('id')->all();
        $userIds = $employees->pluck('user_id')->filter()->unique()->values()->all();
        $userToEmpId = [];
        foreach ($employees as $e) {
            if (! empty($e->user_id)) {
                $userToEmpId[(string) $e->user_id] = (string) $e->id;
            }
        }

        // Query IST-bounded punches; exclude unclosed punches (punched_out_at IS NULL) and 0-min punches from paid days!
        $punchCols = ['employee_id', 'user_id', 'work_date', 'punched_in_at', 'punched_out_at', 'status'];
        if (Schema::hasColumn('attendance_punches', 'worked_minutes')) {
            $punchCols[] = 'worked_minutes';
        }

        $punches = DB::table('attendance_punches')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($empIds, $userIds): void {
                $q->whereIn('employee_id', $empIds);
                if ($userIds !== []) {
                    $q->orWhereIn('user_id', $userIds);
                }
            })
            ->whereNotNull('punched_out_at')
            ->where(function ($q) use ($monthStartStr, $monthEndStr, $monthUtcRange): void {
                $q->whereBetween('work_date', [$monthStartStr, $monthEndStr]);
                if ($monthUtcRange['from'] !== null && $monthUtcRange['to'] !== null) {
                    $q->orWhere(function ($sub) use ($monthUtcRange): void {
                        $sub->whereNull('work_date')
                            ->whereBetween('punched_in_at', [$monthUtcRange['from'], $monthUtcRange['to']]);
                    });
                }
            })
            ->whereIn('status', ['present', 'late', 'half_day'])
            ->get($punchCols);

        // Deduplicate by work_date per employee and preserve 0.5 half-day weights (never truncate to int)
        $presentByEmpDate = [];
        foreach ($punches as $p) {
            $workedMins = $this->attendancePolicy->computeWorkedMinutes($p);
            if ($workedMins <= 0) {
                continue;
            }
            $eId = ! empty($p->employee_id)
                ? (string) $p->employee_id
                : ($userToEmpId[(string) ($p->user_id ?? '')] ?? null);
            if ($eId === null) {
                continue;
            }
            $dateKey = ! empty($p->work_date)
                ? (string) $p->work_date
                : Carbon::parse((string) $p->punched_in_at, 'UTC')->setTimezone($tz)->toDateString();
            if ($dateKey < $monthStartStr || $dateKey > $monthEndStr) {
                continue;
            }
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

        DB::transaction(function () use (
            $tenantId,
            $payMonth,
            $monthStart,
            $monthEnd,
            $holidays,
            $shiftsById,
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
                $shift = ! empty($emp->office_shift_id) ? $shiftsById->get($emp->office_shift_id) : null;
                $schedule = $this->parseWeeklySchedule($shift?->weekly_schedule ?? null);
                $workingDays = $this->computeScheduledWorkingDays(
                    $monthStart,
                    $monthEnd,
                    $schedule,
                    $holidays,
                    $emp->company_id ? (string) $emp->company_id : null,
                );

                // Preserve .5 half-days (column is decimal(5,1))
                $presentDaysFloat = round((float) array_sum($presentByEmpDate[$eId] ?? []), 1);

                $paidLeaveDays = 0.0;
                $unpaidLeaveDays = 0.0;
                foreach ($allLeaves->get($eId, collect()) as $l) {
                    $clamped = $this->clampedLeaveDays($l, $monthStart, $monthEnd);
                    if ((bool) $l->is_paid) {
                        $paidLeaveDays += $clamped;
                    } else {
                        $unpaidLeaveDays += $clamped;
                    }
                }
                $paidLeaveDays = round($paidLeaveDays, 1);
                $unpaidLeaveDays = round($unpaidLeaveDays, 1);

                $unexcusedAbsences = 0.0;
                if ($deductAbsences && $monthEnd->isPast()) {
                    $unexcusedAbsences = max(0.0, round((float) $workingDays - $presentDaysFloat - $paidLeaveDays - $unpaidLeaveDays, 1));
                }
                $effectiveUnpaidDays = round(min((float) $workingDays, $unpaidLeaveDays + $unexcusedAbsences), 1);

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
                        'present_days' => $presentDaysFloat,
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
                        'present_days' => $presentDaysFloat,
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
            'working_days' => $defaultWorkingDays,
            'created' => $createdCount,
            'updated' => $updatedCount,
        ], 201);
    }

    public function updatePayroll(Request $request, string $payroll): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_payrolls')->where('id', $payroll)->first(), ['paid_at', 'created_at', 'updated_at']));
    }

    public function markPayrollPaid(Request $request, string $payroll): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        return ApiResponse::ok($this->formatTimestamps($paidRow, ['paid_at', 'created_at', 'updated_at']));
    }

    /* ========================================================================
     * 10. CONTRACTS
     * ====================================================================== */

    public function contracts(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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
            ])
            ->map(fn ($r): array => $this->formatTimestamps($r));

        return ApiResponse::ok($rows);
    }

    public function storeContract(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_contracts')->where('id', $id)->first()), 201);
    }

    public function updateContract(Request $request, string $contract): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

        return ApiResponse::ok($this->formatTimestamps(DB::table('hrm_contracts')->where('id', $contract)->first()));
    }

    public function destroyContract(Request $request, string $contract): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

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

    /* ========================================================================
     * INTERNAL HELPERS
     * ====================================================================== */

    private function resolveTenantId(Request $request): string
    {
        return (string) ($this->attendancePolicy->resolveTenantId($request) ?? '');
    }

    private function resolveTenantTimezone(string $tenantId, ?string $storeId = null): string
    {
        if ($storeId !== null && $storeId !== '') {
            $storeTz = DB::table('stores')->where('id', $storeId)->where('tenant_id', $tenantId)->value('timezone');
            if (is_string($storeTz) && trim($storeTz) !== '') {
                return IsoTime::resolveTimezone(trim(explode(' ', trim($storeTz))[0]));
            }
        }
        $defaultStoreTz = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->value('timezone');
        if (is_string($defaultStoreTz) && trim($defaultStoreTz) !== '') {
            return IsoTime::resolveTimezone(trim(explode(' ', trim($defaultStoreTz))[0]));
        }
        $tenantTz = DB::table('tenants')->where('id', $tenantId)->value('timezone');
        if (is_string($tenantTz) && trim($tenantTz) !== '') {
            return IsoTime::resolveTimezone(trim(explode(' ', trim($tenantTz))[0]));
        }

        return IsoTime::DEFAULT_TZ;
    }

    /**
     * @param  list<array{0: string, 1: mixed, 2: string, 3?: bool}>  $checks
     */
    private function assertOwnedForeignUuids(string $tenantId, array $checks): ?JsonResponse
    {
        foreach ($checks as $check) {
            $table = $check[0];
            $id = is_string($check[1]) ? trim($check[1]) : '';
            $label = $check[2];
            $softDelete = (bool) ($check[3] ?? false);
            if ($id === '') {
                continue;
            }
            $query = DB::table($table)->where('id', $id)->where('tenant_id', $tenantId);
            if ($softDelete) {
                $query->whereNull('deleted_at');
            }
            if (! $query->exists()) {
                return ApiResponse::error(
                    'validation.failed',
                    "Selected {$label} does not belong to this store.",
                    422,
                );
            }
        }

        return null;
    }

    private function isValidTenantRole(string $tenantId, string $roleName): bool
    {
        $clean = strtolower(trim($roleName));
        if ($clean === '' || $this->isOwnerRoleName($clean)) {
            return false;
        }
        if (in_array($clean, self::ASSIGNABLE_SYSTEM_ROLES, true)) {
            return true;
        }

        return DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->whereRaw('LOWER(name) = ?', [$clean])
            ->exists();
    }

    private function isValidWallClockTime(string $timeStr): bool
    {
        return preg_match('/^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/', trim($timeStr)) === 1;
    }

    private function computeOvertimeMinutes(string $tenantId, ?string $shiftId, int $workedMinutes, string $tz, string $workDate): int
    {
        $expectedBase = AttendancePolicyService::DEFAULT_UNASSIGNED_OVERTIME_BASE_MINUTES;
        if ($shiftId !== null && $shiftId !== '') {
            $shift = DB::table('hrm_office_shifts')
                ->where('id', $shiftId)
                ->where('tenant_id', $tenantId)
                ->first();
            if ($shift && ! empty($shift->start_time) && ! empty($shift->end_time)) {
                $ref = Carbon::parse($workDate.' 00:00:00', $tz);
                $expectedBase = $this->attendancePolicy->resolveShiftWindow($shift, $ref, $tz, $workDate)['expected_shift_minutes'];
            }
        }

        return max(0, $workedMinutes - $expectedBase);
    }

    /**
     * @return list<string>
     */
    private function parseWeeklySchedule(mixed $raw): array
    {
        $decoded = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : null);
        if (! is_array($decoded) || $decoded === []) {
            return ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
        }
        $normalized = array_values(array_unique(array_filter(array_map(
            static fn ($d): string => substr(strtolower(trim((string) $d)), 0, 3),
            $decoded
        ), static fn (string $d): bool => in_array($d, ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], true))));

        return $normalized !== [] ? $normalized : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    }

    /**
     * @param  list<string>  $scheduleDays
     * @param  Collection<int, object>  $holidays
     */
    private function computeScheduledWorkingDays(
        Carbon $monthStart,
        Carbon $monthEnd,
        array $scheduleDays,
        Collection $holidays,
        ?string $companyId,
    ): int {
        $holidayDates = [];
        foreach ($holidays as $h) {
            if (! empty($h->company_id) && $companyId !== null && (string) $h->company_id !== $companyId) {
                continue;
            }
            if (! empty($h->company_id) && $companyId === null) {
                continue;
            }
            $cursor = Carbon::parse((string) $h->start_date)->max($monthStart)->startOfDay();
            $hEnd = Carbon::parse((string) $h->end_date)->min($monthEnd)->startOfDay();
            while ($cursor->lte($hEnd)) {
                $holidayDates[$cursor->toDateString()] = true;
                $cursor->addDay();
            }
        }

        $workingDays = 0;
        $dayCursor = $monthStart->copy()->startOfDay();
        $endDay = $monthEnd->copy()->startOfDay();
        while ($dayCursor->lte($endDay)) {
            $dow = strtolower($dayCursor->format('D'));
            if (in_array($dow, $scheduleDays, true) && ! isset($holidayDates[$dayCursor->toDateString()])) {
                $workingDays++;
            }
            $dayCursor->addDay();
        }

        return max(1, $workingDays);
    }

    /**
     * @param  list<string>  $cols
     * @return array<string, mixed>
     */
    private function formatTimestamps(?object $row, array $cols = ['created_at', 'updated_at']): array
    {
        if ($row === null) {
            return [];
        }
        $arr = (array) $row;
        foreach ($cols as $col) {
            if (array_key_exists($col, $arr)) {
                $arr[$col] = IsoTime::toIso($arr[$col]);
            }
        }

        return $arr;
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
            if (! in_array($roleName, self::ASSIGNABLE_SYSTEM_ROLES, true)) {
                throw new \InvalidArgumentException('Unknown role cannot be synced through HRM.');
            }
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
            $firstId = (string) $existingRows->first()->id;
            if ($hrmStoreId !== null) {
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
            'store_id' => $hrmStoreId,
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
