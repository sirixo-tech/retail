<?php

declare(strict_types=1);

namespace App\Modules\Identity\Http\Controllers;

use App\Modules\Hrm\Services\AttendancePolicyService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Support\ApiResponse;
use App\Support\IsoTime;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AttendanceController
{
    public function __construct(
        private readonly AttendancePolicyService $attendancePolicy,
        private readonly PermissionResolver $permissions,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->attendancePolicy->resolveTenantId($request);
        if ($tenantId === null) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $actor = $request->user();
        if (! $actor) {
            return ApiResponse::error('auth.unauthorized', 'Authentication required.', 401);
        }

        $store = $this->attendancePolicy->resolveStoreForRequest($request, $tenantId);
        $tz = IsoTime::resolveTimezone($store?->timezone ?? null);
        $todayLocal = IsoTime::todayLocal($tz);
        $todayRange = IsoTime::dateRangeToUtc($todayLocal, $todayLocal, $tz);

        $activeStoreId = $request->hasSession() ? ($request->session()->get('active_store_id') ?: null) : null;
        $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
        $canViewTeam = ($actor->kind ?? null) === 'platform'
            || $this->permissions->hasAny(
                (string) $actor->id,
                $tenantId,
                ['staff.manage', 'hrm.view', 'hrm.manage'],
                $activeStoreId ? (string) $activeStoreId : null,
                $isImpersonating,
            );

        $query = DB::table('attendance_punches')
            ->join('users', 'users.id', '=', 'attendance_punches.user_id')
            ->leftJoin('hrm_employees', function ($join) use ($tenantId): void {
                $join->on('hrm_employees.user_id', '=', 'users.id')
                    ->where('hrm_employees.tenant_id', '=', $tenantId);
            })
            ->where('attendance_punches.tenant_id', $tenantId)
            ->where(function ($q) use ($todayLocal, $todayRange): void {
                $q->where('attendance_punches.work_date', $todayLocal);
                if ($todayRange['from'] !== null) {
                    $q->orWhere('attendance_punches.punched_in_at', '>=', $todayRange['from']);
                }
            })
            ->orderByDesc('attendance_punches.punched_in_at');

        if ($canViewTeam) {
            $assignedStoreIds = $this->permissions->assignedStoreIdsForRequest($request, $tenantId);
            if ($assignedStoreIds !== null) {
                if ($assignedStoreIds === []) {
                    return ApiResponse::ok([]);
                }
                $query->where(function ($sub) use ($assignedStoreIds): void {
                    $sub->whereIn('attendance_punches.store_id', $assignedStoreIds)
                        ->orWhereIn('hrm_employees.store_id', $assignedStoreIds);
                });
            }
        } else {
            $query->where('attendance_punches.user_id', $actor->id);
        }

        $rawRows = $query->get([
            'attendance_punches.id',
            'attendance_punches.user_id',
            'attendance_punches.employee_id',
            'attendance_punches.store_id',
            'attendance_punches.office_shift_id',
            'attendance_punches.work_date',
            'attendance_punches.status',
            'attendance_punches.source',
            'attendance_punches.notes',
            'attendance_punches.punched_in_at',
            'attendance_punches.punched_out_at',
            'attendance_punches.worked_minutes',
            'attendance_punches.overtime_minutes',
            'attendance_punches.break_minutes',
            'attendance_punches.auto_checked_out',
            'attendance_punches.early_checkout_approved_by',
            'attendance_punches.early_checkout_reason',
            'users.name',
        ]);

        $shiftIds = $rawRows->pluck('office_shift_id')->filter()->unique()->values()->all();
        $shifts = $shiftIds !== []
            ? DB::table('hrm_office_shifts')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $shiftIds)
                ->get()
                ->keyBy('id')
            : collect();

        $rows = $rawRows->map(function ($p) use ($store, $shifts, $actor): array {
            $formatted = $this->attendancePolicy->formatPunch($p);
            $formatted['name'] = (string) $p->name;
            if ($store !== null && empty($p->punched_out_at) && (string) $p->user_id === (string) $actor->id) {
                $shift = ! empty($p->office_shift_id) ? $shifts->get($p->office_shift_id) : null;
                $formatted['clockout_lock'] = $this->attendancePolicy->computeClockOutLock($p, $shift, $store);
            }

            return $formatted;
        })->values();

        return ApiResponse::ok($rows);
    }

    public function in(Request $request): JsonResponse
    {
        $tenantId = $this->attendancePolicy->resolveTenantId($request);
        if ($tenantId === null) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $user = $request->user();
        if (! $user) {
            return ApiResponse::error('auth.unauthorized', 'Authentication required.', 401);
        }

        $data = $request->validate([
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'notes' => ['nullable', 'string', 'max:250'],
            'store_id' => ['nullable', 'uuid'],
        ]);

        $employee = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $user->id)
            ->where('status', '!=', 'terminated')
            ->first();

        $store = $this->attendancePolicy->resolveStoreForRequest($request, $tenantId, $employee);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'No active store branch found.', 404);
        }

        $result = $this->attendancePolicy->clockIn($store, $user, $employee, [
            'source' => 'console',
            'latitude' => $data['latitude'] ?? null,
            'longitude' => $data['longitude'] ?? null,
            'notes' => $data['notes'] ?? null,
            'device_info' => mb_substr((string) ($request->userAgent() ?? ''), 0, 190),
        ]);

        if (! ($result['ok'] ?? false)) {
            return ApiResponse::error(
                (string) $result['code'],
                (string) $result['message'],
                (int) $result['status'],
                $result['meta'] ?? [],
            );
        }

        return ApiResponse::ok($result['punch'], 201);
    }

    public function out(Request $request): JsonResponse
    {
        $tenantId = $this->attendancePolicy->resolveTenantId($request);
        if ($tenantId === null) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $user = $request->user();
        if (! $user) {
            return ApiResponse::error('auth.unauthorized', 'Authentication required.', 401);
        }

        $data = $request->validate([
            'notes' => ['nullable', 'string', 'max:250'],
            'manager_pin' => ['nullable', 'string', 'max:12'],
            'override_reason' => ['nullable', 'string', 'max:255'],
            'store_id' => ['nullable', 'uuid'],
        ]);

        $employee = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $user->id)
            ->where('status', '!=', 'terminated')
            ->first();

        $store = $this->attendancePolicy->resolveStoreForRequest($request, $tenantId, $employee);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'No active store branch found.', 404);
        }

        $result = $this->attendancePolicy->clockOut($store, $user, $employee, [
            'source' => 'console',
            'notes' => $data['notes'] ?? null,
            'manager_pin' => $data['manager_pin'] ?? null,
            'override_reason' => $data['override_reason'] ?? null,
        ]);

        if (! ($result['ok'] ?? false)) {
            return ApiResponse::error(
                (string) $result['code'],
                (string) $result['message'],
                (int) $result['status'],
                $result['meta'] ?? [],
            );
        }

        return ApiResponse::ok($result['punch']);
    }
}
