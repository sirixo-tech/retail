<?php

declare(strict_types=1);

namespace App\Modules\Hrm\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Notifications\SmsGateway;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\PortalTokenRevocation;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * Store-Specific Staff QR Check-In & In-Platform Self-Service Hub.
 *
 * Replaces the legacy open Staff Portal with a store-scoped QR check-in flow:
 * - Admins manage/rotate/toggle each store's unique `staff_qr_token`
 * - Staff scan the store QR and authenticate with real Email+Password or Mobile+OTP
 * - Rotating or disabling a store QR immediately invalidates old QR links and active sessions
 */
final class StaffQrController
{
    public function __construct(
        private readonly SmsGateway $sms,
    ) {}

    /* ========================================================================
     * 1. CONSOLE ADMIN MANAGEMENT (AUTHENTICATED TENANT STAFF)
     * ====================================================================== */

    public function showStoreQr(Request $request, string $store): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('stores')
            ->where('id', $store)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $token = trim((string) ($row->staff_qr_token ?? ''));
        if ($token === '') {
            $token = $this->generateUniqueQrToken();
            DB::table('stores')->where('id', $row->id)->update([
                'staff_qr_token' => $token,
                'staff_qr_enabled' => $row->staff_qr_enabled === null ? true : (bool) $row->staff_qr_enabled,
                'updated_at' => now(),
            ]);
            $row = DB::table('stores')->where('id', $row->id)->first();
        }

        return ApiResponse::ok($this->formatStoreQrConfig($row));
    }

    public function rotateStoreQr(Request $request, string $store): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('stores')
            ->where('id', $store)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $newToken = $this->generateUniqueQrToken();
        $now = now();

        DB::table('stores')->where('id', $row->id)->update([
            'staff_qr_token' => $newToken,
            'staff_qr_rotated_at' => $now,
            'updated_at' => $now,
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'store.staff_qr_rotated', (string) $row->id);

        $fresh = DB::table('stores')->where('id', $row->id)->first();

        return ApiResponse::ok($this->formatStoreQrConfig($fresh));
    }

    public function updateStoreQr(Request $request, string $store): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'staff_qr_enabled' => ['required', 'boolean'],
        ]);

        $row = DB::table('stores')
            ->where('id', $store)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $updates = [
            'staff_qr_enabled' => (bool) $data['staff_qr_enabled'],
            'updated_at' => now(),
        ];
        if (empty($row->staff_qr_token)) {
            $updates['staff_qr_token'] = $this->generateUniqueQrToken();
        }

        DB::table('stores')->where('id', $row->id)->update($updates);

        AuditLog::write($tenantId, $request->user()?->id, 'store.staff_qr_updated', (string) $row->id, [
            'staff_qr_enabled' => (bool) $data['staff_qr_enabled'],
        ]);

        $fresh = DB::table('stores')->where('id', $row->id)->first();

        return ApiResponse::ok($this->formatStoreQrConfig($fresh));
    }

    /* ========================================================================
     * 2. QR-GATED STORE STAFF CHECK-IN & SELF-SERVICE HUB
     * ====================================================================== */

    public function storeInfo(string $qrToken): JsonResponse
    {
        $store = $this->resolveQrStore($qrToken);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $tz = $this->safeTimezone($store->timezone ?? null);

        return ApiResponse::ok([
            'store_id' => (string) $store->id,
            'store_name' => (string) $store->name,
            'store_code' => (string) ($store->code ?? ''),
            'address' => $this->formatStoreAddress($store),
            'logo_url' => $this->resolveStoreLogo($store),
            'server_time' => now($tz)->toIso8601String(),
            'timezone' => $tz,
        ]);
    }

    public function login(Request $request, string $qrToken): JsonResponse
    {
        $store = $this->resolveQrStore($qrToken);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $data = $request->validate([
            'email' => ['required', 'email', 'max:180'],
            'password' => ['required', 'string', 'max:160'],
        ]);

        $email = strtolower(trim($data['email']));
        $password = (string) $data['password'];
        $tenantId = (string) $store->tenant_id;

        $user = DB::table('users')
            ->whereRaw('LOWER(email) = ?', [$email])
            ->where('kind', 'staff')
            ->first();

        if (! $user || empty($user->password) || ! Hash::check($password, (string) $user->password)) {
            return ApiResponse::error('auth.invalid_credentials', 'Invalid staff email or password.', 401);
        }

        if ($user->status !== 'active') {
            return ApiResponse::error('auth.disabled', 'This staff account is inactive or suspended.', 403);
        }

        $profile = DB::table('staff_profiles')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $user->id)
            ->where('status', 'active')
            ->first();

        if (! $profile) {
            return ApiResponse::error('auth.unauthorized', 'You do not have an active staff profile for this store.', 403);
        }

        $emp = $this->resolveOrCreateHrmEmployee($tenantId, $store, $user, $profile);
        if ($emp instanceof JsonResponse) {
            return $emp;
        }

        $token = $this->issueSessionToken($store, $user, $emp);

        return ApiResponse::ok([
            'token' => $token,
            'store' => $this->formatStoreSummary($store),
            'staff' => $this->formatStaffSummary($tenantId, $user, $emp),
        ]);
    }

    public function requestOtp(Request $request, string $qrToken): JsonResponse
    {
        $store = $this->resolveQrStore($qrToken);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $data = $request->validate([
            'phone' => ['nullable', 'string', 'max:32'],
            'identifier' => ['nullable', 'string', 'max:190'],
        ]);

        $rawInput = trim((string) ($data['phone'] ?? ($data['identifier'] ?? '')));
        $phone = $this->normalizeMobilePhone($rawInput);
        if ($phone === null) {
            return ApiResponse::error('validation.failed', 'Enter a valid 10-digit mobile number for Mobile OTP sign-in.', 422);
        }

        $tenantId = (string) $store->tenant_id;
        $match = $this->findActiveStaffByPhone($tenantId, $phone['last10'], $phone['e164']);
        if (! $match) {
            return ApiResponse::error('auth.not_found', 'No active staff member in this store matches this mobile number.', 404);
        }
        if ($match['terminated']) {
            return ApiResponse::error('auth.disabled', 'This staff account has been terminated.', 403);
        }

        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $smsResult = $this->sms->sendForTenantOrPlatform(
            $tenantId,
            $phone['e164'],
            "Your {$store->name} Staff Check-In OTP is {$code}. Valid for 10 minutes.",
            [
                'event_key' => 'staff_qr.otp',
                'store_id' => (string) $store->id,
            ]
        );
        $smsDelivered = in_array($smsResult['status'], ['sent', 'logged'], true);

        if (! $smsDelivered) {
            if ($smsResult['status'] === 'quota_exceeded') {
                return ApiResponse::error(
                    'sms.quota_exceeded',
                    $smsResult['detail'] ?: 'Monthly SMS limit reached for this store.',
                    429
                );
            }
            if ($smsResult['status'] === 'failed') {
                return ApiResponse::error(
                    'sms.failed',
                    $smsResult['detail'] ?: 'Failed to send Staff Check-In OTP via SMS carrier. Please try again.',
                    502
                );
            }
            if (! app()->environment(['local', 'testing'])) {
                return ApiResponse::error(
                    'sms.not_configured',
                    'Staff Mobile OTP check-in is unavailable because no transactional SMS gateway is configured. Please sign in with Email & Password or ask your administrator to configure an SMS carrier.',
                    503
                );
            }
        }

        $cacheKey = $this->otpCacheKey((string) $store->id, $phone['last10']);
        Cache::put($cacheKey, [
            'hash' => hash_hmac('sha256', $code, $this->signingKey()),
            'user_id' => (string) $match['user']->id,
            'attempts' => 0,
            'expires_at' => now()->addMinutes(10)->timestamp,
        ], now()->addMinutes(12));

        $payload = [
            'sent' => true,
            'channel' => $smsDelivered ? 'sms' : 'dev_log',
            'via' => $smsResult['via'],
            'masked_phone' => '******'.substr($phone['last10'], -4),
        ];
        if (app()->environment('local', 'testing')) {
            $payload['dev_otp'] = $code;
        }

        return ApiResponse::ok($payload);
    }

    public function verifyOtp(Request $request, string $qrToken): JsonResponse
    {
        $store = $this->resolveQrStore($qrToken);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $data = $request->validate([
            'phone' => ['nullable', 'string', 'max:32'],
            'identifier' => ['nullable', 'string', 'max:190'],
            'otp' => ['required', 'string', 'max:10'],
        ]);

        $rawInput = trim((string) ($data['phone'] ?? ($data['identifier'] ?? '')));
        $phone = $this->normalizeMobilePhone($rawInput);
        if ($phone === null) {
            return ApiResponse::error('validation.failed', 'Enter a valid 10-digit mobile number for Mobile OTP sign-in.', 422);
        }

        $cacheKey = $this->otpCacheKey((string) $store->id, $phone['last10']);
        $cached = Cache::get($cacheKey);
        if (! is_array($cached) || (int) ($cached['expires_at'] ?? 0) < time()) {
            return ApiResponse::error('auth.otp_expired', 'OTP expired or not requested. Please request a new code.', 422);
        }
        if ((int) ($cached['attempts'] ?? 0) >= 5) {
            return ApiResponse::error('auth.otp_locked', 'Too many failed attempts. Please request a new OTP.', 429);
        }

        $expectedHash = (string) ($cached['hash'] ?? '');
        $providedHash = hash_hmac('sha256', trim($data['otp']), $this->signingKey());
        if (! hash_equals($expectedHash, $providedHash)) {
            $cached['attempts'] = (int) ($cached['attempts'] ?? 0) + 1;
            Cache::put($cacheKey, $cached, now()->addMinutes(10));

            return ApiResponse::error('auth.invalid_otp', 'Invalid verification code.', 422);
        }

        Cache::forget($cacheKey);

        $tenantId = (string) $store->tenant_id;
        $match = $this->findActiveStaffByPhone($tenantId, $phone['last10'], $phone['e164']);
        if (! $match || $match['terminated']) {
            return ApiResponse::error('auth.unauthorized', 'Staff account is no longer active.', 403);
        }

        $emp = $this->resolveOrCreateHrmEmployee($tenantId, $store, $match['user'], $match['profile']);
        if ($emp instanceof JsonResponse) {
            return $emp;
        }

        $token = $this->issueSessionToken($store, $match['user'], $emp);

        return ApiResponse::ok([
            'token' => $token,
            'store' => $this->formatStoreSummary($store),
            'staff' => $this->formatStaffSummary($tenantId, $match['user'], $emp),
        ]);
    }

    public function logout(Request $request, string $qrToken): JsonResponse
    {
        $rawToken = $this->extractToken($request);
        if ($rawToken !== '') {
            PortalTokenRevocation::revoke('staff_qr', $rawToken, now()->addHours(24));
        }

        return ApiResponse::ok(['logged_out' => true]);
    }

    public function hub(Request $request, string $qrToken): JsonResponse
    {
        $auth = $this->authenticate($request, $qrToken);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$store, $user, $emp] = $auth;

        $tenantId = (string) $store->tenant_id;
        $shift = $emp->office_shift_id
            ? DB::table('hrm_office_shifts')->where('id', $emp->office_shift_id)->where('tenant_id', $tenantId)->first()
            : null;
        if ($shift && is_string($shift->weekly_schedule)) {
            $shift->weekly_schedule = json_decode($shift->weekly_schedule, true);
        }

        $today = now()->toDateString();
        $fourteenDaysAgo = now()->subDays(14)->startOfDay();
        $monthStart = now()->startOfMonth();

        $baseAttQuery = DB::table('attendance_punches')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($emp, $user): void {
                $q->where('employee_id', $emp->id)->orWhere('user_id', $user->id);
            });

        $recentLogs = (clone $baseAttQuery)
            ->where('punched_in_at', '>=', $fourteenDaysAgo)
            ->orderByDesc('punched_in_at')
            ->limit(30)
            ->get()
            ->map(function ($p) {
                $p->worked_minutes = $this->computeWorkedMinutes($p);

                return $p;
            })
            ->values();

        $openPunch = (clone $baseAttQuery)
            ->whereNull('punched_out_at')
            ->orderByDesc('punched_in_at')
            ->first();

        $todayPunches = (clone $baseAttQuery)
            ->where(function ($q) use ($today): void {
                $q->where('work_date', $today)->orWhere('punched_in_at', '>=', now()->startOfDay());
            })
            ->orderByDesc('punched_in_at')
            ->get()
            ->map(function ($p) {
                $p->worked_minutes = $this->computeWorkedMinutes($p);

                return $p;
            })
            ->values();

        $monthPunches = (clone $baseAttQuery)
            ->where('punched_in_at', '>=', $monthStart)
            ->get();

        $presentDates = [];
        $lateDates = [];
        $halfDates = [];
        $totalWorkedMinutes = 0;
        foreach ($monthPunches as $mp) {
            $d = (string) ($mp->work_date ?: Carbon::parse((string) $mp->punched_in_at)->toDateString());
            if (in_array((string) $mp->status, ['present', 'late', 'half_day'], true)) {
                $presentDates[$d] = true;
            }
            if ((string) $mp->status === 'late') {
                $lateDates[$d] = true;
            }
            if ((string) $mp->status === 'half_day') {
                $halfDates[$d] = true;
            }
            $totalWorkedMinutes += $this->computeWorkedMinutes($mp);
        }

        // Ensure default leave types exist for tenant
        $this->ensureDefaultLeaveTypes($tenantId);

        $leaveTypes = DB::table('hrm_leave_types')
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->orderBy('name')
            ->get();

        $allYearApproved = DB::table('hrm_leave_requests')
            ->where('tenant_id', $tenantId)
            ->where('employee_id', $emp->id)
            ->where('status', 'approved')
            ->where('start_date', '>=', now()->startOfYear()->toDateString())
            ->get();

        $leaveTypeBalances = $leaveTypes->map(function ($lt) use ($allYearApproved): array {
            $used = (float) $allYearApproved->where('leave_type_id', $lt->id)->sum('total_days');

            return [
                'id' => (string) $lt->id,
                'name' => (string) $lt->name,
                'code' => $lt->code,
                'is_paid' => (bool) $lt->is_paid,
                'days_per_year' => (int) $lt->days_per_year,
                'used_days' => $used,
                'remaining_days' => max(0.0, (float) $lt->days_per_year - $used),
            ];
        })->values();

        $leaveRequests = DB::table('hrm_leave_requests')
            ->join('hrm_leave_types', 'hrm_leave_types.id', '=', 'hrm_leave_requests.leave_type_id')
            ->where('hrm_leave_requests.tenant_id', $tenantId)
            ->where('hrm_leave_requests.employee_id', $emp->id)
            ->orderByDesc('hrm_leave_requests.created_at')
            ->limit(20)
            ->get([
                'hrm_leave_requests.*',
                'hrm_leave_types.name as leave_type_name',
                'hrm_leave_types.is_paid',
            ]);

        $payrolls = DB::table('hrm_payrolls')
            ->where('tenant_id', $tenantId)
            ->where('employee_id', $emp->id)
            ->orderByDesc('pay_month')
            ->limit(12)
            ->get();

        $contracts = DB::table('hrm_contracts')
            ->where('tenant_id', $tenantId)
            ->where('employee_id', $emp->id)
            ->orderByDesc('start_date')
            ->get();

        return ApiResponse::ok([
            'store' => $this->formatStoreSummary($store),
            'staff' => $this->formatStaffSummary($tenantId, $user, $emp),
            'shift' => $shift ? [
                'id' => (string) $shift->id,
                'name' => (string) $shift->name,
                'start_time' => (string) $shift->start_time,
                'end_time' => (string) $shift->end_time,
                'grace_minutes' => (int) ($shift->grace_minutes ?? 15),
                'weekly_schedule' => $shift->weekly_schedule,
            ] : null,
            'attendance' => [
                'is_clocked_in' => $openPunch !== null,
                'open_punch' => $openPunch,
                'today_punches' => $todayPunches,
                'recent_logs' => $recentLogs,
                'month_summary' => [
                    'present_days' => count($presentDates),
                    'late_days' => count($lateDates),
                    'half_days' => count($halfDates),
                    'total_worked_minutes' => $totalWorkedMinutes,
                ],
            ],
            'leaves' => [
                'leave_types' => $leaveTypeBalances,
                'requests' => $leaveRequests,
            ],
            'payrolls' => $payrolls,
            'contracts' => $contracts,
        ]);
    }

    public function punchIn(Request $request, string $qrToken): JsonResponse
    {
        $auth = $this->authenticate($request, $qrToken);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$store, $user, $emp] = $auth;

        $data = $request->validate([
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'notes' => ['nullable', 'string', 'max:250'],
            'device_info' => ['nullable', 'string', 'max:190'],
        ]);

        $tenantId = (string) $store->tenant_id;

        // FLOW-36: Enforce branch assignment check (non-owners assigned to specific stores cannot clock in at another branch)
        $assignedIds = app(PermissionResolver::class)->assignedStoreIds((string) $user->id, $tenantId);
        if ($assignedIds !== null && ! in_array((string) $store->id, $assignedIds, true)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You are not assigned to this branch and cannot clock in here.',
                403
            );
        }

        // FLOW-36: Enforce store Haversine geofence radius when geofencing is enabled on the store
        $storeSettings = is_string($store->settings ?? null)
            ? (json_decode((string) $store->settings, true) ?: [])
            : (is_array($store->settings ?? null) ? $store->settings : []);
        $geoCfg = is_array($storeSettings['hrm'] ?? null)
            ? $storeSettings['hrm']
            : (is_array($storeSettings['staff_qr'] ?? null) ? $storeSettings['staff_qr'] : []);
        $geofenceEnabled = (bool) ($geoCfg['geofence_enabled'] ?? false);
        $rawStoreLat = $store->lat ?? $store->latitude ?? null;
        $rawStoreLng = $store->lng ?? $store->longitude ?? null;
        $storeLat = $rawStoreLat !== null && is_numeric($rawStoreLat) ? (float) $rawStoreLat : null;
        $storeLng = $rawStoreLng !== null && is_numeric($rawStoreLng) ? (float) $rawStoreLng : null;
        if ($geofenceEnabled && $storeLat !== null && $storeLng !== null) {
            if (! isset($data['latitude']) || ! isset($data['longitude'])) {
                return ApiResponse::error(
                    'attendance.geofence_location_required',
                    'GPS location is required to clock in at this store.',
                    422
                );
            }
            $maxRadiusM = max(25, (int) ($geoCfg['geofence_radius_meters'] ?? 250));
            $distanceM = $this->haversineMeters($storeLat, $storeLng, (float) $data['latitude'], (float) $data['longitude']);
            if ($distanceM > $maxRadiusM) {
                return ApiResponse::error(
                    'attendance.outside_geofence',
                    'You are '.round($distanceM).'m away from this store (maximum allowed radius is '.$maxRadiusM.'m).',
                    422
                );
            }
        }

        $existingOpen = DB::table('attendance_punches')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($emp, $user): void {
                $q->where('employee_id', $emp->id)->orWhere('user_id', $user->id);
            })
            ->whereNull('punched_out_at')
            ->first();

        if ($existingOpen) {
            return ApiResponse::error(
                'attendance.already_clocked_in',
                'You are already clocked in. Clock out before starting a new shift.',
                422
            );
        }

        $status = 'present';
        $tz = $this->safeTimezone($store->timezone ?? null);
        $nowTz = now($tz);
        if (! empty($emp->office_shift_id)) {
            $shift = DB::table('hrm_office_shifts')
                ->where('id', $emp->office_shift_id)
                ->where('tenant_id', $tenantId)
                ->first();
            if ($shift && ! empty($shift->start_time)) {
                try {
                    $shiftStart = Carbon::parse($nowTz->toDateString().' '.$shift->start_time, $tz);
                    $grace = max(0, (int) ($shift->grace_minutes ?? 15));
                    if ($nowTz->greaterThan($shiftStart->copy()->addMinutes($grace))) {
                        $status = 'late';
                    }
                } catch (\Throwable) {
                }
            }
        }

        $deviceInfo = trim((string) ($data['device_info'] ?? ''));
        if ($deviceInfo === '') {
            $deviceInfo = mb_substr((string) ($request->userAgent() ?? ''), 0, 190);
        }

        $id = (string) Str::uuid7();
        $now = now();
        DB::table('attendance_punches')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => (string) $store->id,
            'user_id' => (string) $user->id,
            'employee_id' => (string) $emp->id,
            'office_shift_id' => $emp->office_shift_id,
            'work_date' => $nowTz->toDateString(),
            'status' => $status,
            'source' => 'store_qr',
            'latitude' => isset($data['latitude']) ? (float) $data['latitude'] : null,
            'longitude' => isset($data['longitude']) ? (float) $data['longitude'] : null,
            'notes' => isset($data['notes']) ? trim((string) $data['notes']) : null,
            'device_info' => $deviceInfo !== '' ? $deviceInfo : null,
            'punched_in_at' => $now,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return ApiResponse::ok(DB::table('attendance_punches')->where('id', $id)->first(), 201);
    }

    public function punchOut(Request $request, string $qrToken): JsonResponse
    {
        $auth = $this->authenticate($request, $qrToken);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$store, $user, $emp] = $auth;

        $data = $request->validate([
            'notes' => ['nullable', 'string', 'max:250'],
        ]);

        $tenantId = (string) $store->tenant_id;

        $open = DB::table('attendance_punches')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($emp, $user): void {
                $q->where('employee_id', $emp->id)->orWhere('user_id', $user->id);
            })
            ->whereNull('punched_out_at')
            ->orderByDesc('punched_in_at')
            ->first();

        if (! $open) {
            return ApiResponse::error('attendance.not_clocked_in', 'No active clock-in shift found.', 422);
        }

        $now = now();
        $workedMinutes = max(0, (int) Carbon::parse((string) $open->punched_in_at)->diffInMinutes($now));
        $nextStatus = (string) ($open->status ?: 'present');
        if (! empty($open->office_shift_id) && $workedMinutes < 240 && $nextStatus === 'present') {
            $nextStatus = 'half_day';
        }

        $updates = [
            'punched_out_at' => $now,
            'status' => $nextStatus,
            'updated_at' => $now,
        ];
        if (! empty($data['notes'])) {
            $existingNotes = trim((string) ($open->notes ?? ''));
            $append = trim((string) $data['notes']);
            $updates['notes'] = mb_substr($existingNotes !== '' ? "{$existingNotes} | Out: {$append}" : $append, 0, 255);
        }

        DB::table('attendance_punches')->where('id', $open->id)->update($updates);

        $fresh = DB::table('attendance_punches')->where('id', $open->id)->first();
        $response = (array) $fresh;
        $response['worked_minutes'] = $workedMinutes;

        return ApiResponse::ok($response);
    }

    public function applyLeave(Request $request, string $qrToken): JsonResponse
    {
        $auth = $this->authenticate($request, $qrToken);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$store, $user, $emp] = $auth;

        $data = $request->validate([
            'leave_type_id' => ['required', 'uuid'],
            'start_date' => ['required', 'date_format:Y-m-d'],
            'end_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'is_half_day' => ['nullable', 'boolean'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $tenantId = (string) $store->tenant_id;
        $lt = DB::table('hrm_leave_types')
            ->where('id', $data['leave_type_id'])
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $lt) {
            return ApiResponse::error('resource.not_found', 'Leave type not found.', 404);
        }

        $isHalfDay = (bool) ($data['is_half_day'] ?? false);
        if ($isHalfDay && $data['start_date'] !== $data['end_date']) {
            return ApiResponse::error('validation.failed', 'Half-day leave must start and end on the same date.', 422);
        }

        $days = $isHalfDay
            ? 0.5
            : (float) (Carbon::parse($data['start_date'])->diffInDays(Carbon::parse($data['end_date'])) + 1);

        // FLOW-36: Prevent overlapping pending/approved leave requests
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
                'You already have a pending or approved leave overlapping those dates.',
                422
            );
        }

        // FLOW-36: Enforce annual leave balance against configured days_per_year
        $allowance = (int) ($lt->days_per_year ?? 0);
        if ($allowance > 0) {
            $yearStart = Carbon::parse($data['start_date'])->startOfYear();
            $yearEnd = $yearStart->copy()->endOfYear();
            $existing = DB::table('hrm_leave_requests')
                ->where('tenant_id', $tenantId)
                ->where('employee_id', $emp->id)
                ->where('leave_type_id', $lt->id)
                ->whereIn('status', ['pending', 'approved'])
                ->where('start_date', '<=', $yearEnd->toDateString())
                ->where('end_date', '>=', $yearStart->toDateString())
                ->get(['start_date', 'end_date', 'total_days', 'is_half_day']);

            $usedDays = 0.0;
            foreach ($existing as $el) {
                $s = Carbon::parse($el->start_date)->max($yearStart)->startOfDay();
                $e = Carbon::parse($el->end_date)->min($yearEnd)->startOfDay();
                $usedDays += ! empty($el->is_half_day) ? 0.5 : (float) ($s->diffInDays($e) + 1);
            }
            if (($usedDays + $days) > (float) $allowance + 0.0001) {
                $remaining = max(0.0, round((float) $allowance - $usedDays, 1));

                return ApiResponse::error(
                    'leave.insufficient_balance',
                    "Insufficient {$lt->name} balance ({$remaining} day(s) remaining, {$days} requested).",
                    422
                );
            }
        }

        $id = (string) Str::uuid7();
        $now = now();
        DB::table('hrm_leave_requests')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'employee_id' => (string) $emp->id,
            'user_id' => (string) $user->id,
            'leave_type_id' => (string) $lt->id,
            'start_date' => $data['start_date'],
            'end_date' => $data['end_date'],
            'total_days' => $days,
            'is_half_day' => (bool) ($data['is_half_day'] ?? false),
            'reason' => $data['reason'] ?? null,
            'status' => 'pending',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return ApiResponse::ok(DB::table('hrm_leave_requests')->where('id', $id)->first(), 201);
    }

    public function cancelLeave(Request $request, string $qrToken, string $leaveRequest): JsonResponse
    {
        $auth = $this->authenticate($request, $qrToken);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$store, , $emp] = $auth;

        $row = DB::table('hrm_leave_requests')
            ->where('id', $leaveRequest)
            ->where('tenant_id', $store->tenant_id)
            ->where('employee_id', $emp->id)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Leave request not found.', 404);
        }
        if ($row->status !== 'pending') {
            return ApiResponse::error('conflict.locked', 'Only pending leave requests can be cancelled.', 409);
        }

        DB::table('hrm_leave_requests')->where('id', $row->id)->update([
            'status' => 'cancelled',
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['cancelled' => true]);
    }

    public function payslip(Request $request, string $qrToken, string $payroll): JsonResponse
    {
        $auth = $this->authenticate($request, $qrToken);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$store, , $emp] = $auth;

        $row = DB::table('hrm_payrolls')
            ->where('id', $payroll)
            ->where('tenant_id', $store->tenant_id)
            ->where('employee_id', $emp->id)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Payslip not found.', 404);
        }

        return ApiResponse::ok($row);
    }

    /* ========================================================================
     * INTERNAL HELPERS
     * ====================================================================== */

    private function resolveQrStore(string $qrToken): \stdClass|JsonResponse
    {
        $clean = trim($qrToken);
        if ($clean === '') {
            return ApiResponse::error('staff_qr.invalid', 'Invalid store check-in QR code.', 404);
        }

        $store = app(TenantContext::class)->withoutTenantScope(function () use ($clean) {
            return DB::table('stores')
                ->where('staff_qr_token', $clean)
                ->whereNull('deleted_at')
                ->where('status', 'active')
                ->first();
        });

        if (! $store) {
            return ApiResponse::error(
                'staff_qr.invalid',
                'Invalid or rotated store check-in QR code. Please scan the latest QR displayed at your store.',
                404
            );
        }

        if (! (bool) ($store->staff_qr_enabled ?? true)) {
            return ApiResponse::error(
                'staff_qr.disabled',
                'Staff QR Check-In is currently disabled for this store.',
                403
            );
        }

        app(TenantContext::class)->setTenantId((string) $store->tenant_id);

        return $store;
    }

    /**
     * @return array{0: object, 1: object, 2: object}|JsonResponse
     */
    private function authenticate(Request $request, string $qrToken): array|JsonResponse
    {
        $store = $this->resolveQrStore($qrToken);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $rawToken = $this->extractToken($request);
        if ($rawToken === '' || ! str_contains($rawToken, '.')) {
            return ApiResponse::error('auth.unauthorized', 'Staff QR Check-In sign-in required.', 401);
        }

        if (PortalTokenRevocation::isRevoked('staff_qr', $rawToken)) {
            return ApiResponse::error('auth.unauthorized', 'Session signed out. Please sign in again.', 401);
        }

        [$payloadB64, $sigB64] = explode('.', $rawToken, 2);
        $expectedSig = $this->base64UrlEncode(hash_hmac('sha256', $payloadB64, $this->signingKey(), true));
        if (! hash_equals($expectedSig, $sigB64)) {
            return ApiResponse::error('auth.unauthorized', 'Invalid Staff QR Check-In session.', 401);
        }

        $payload = json_decode($this->base64UrlDecode($payloadB64), true);
        if (
            ! is_array($payload)
            || empty($payload['tenant_id'])
            || empty($payload['store_id'])
            || empty($payload['user_id'])
            || empty($payload['employee_id'])
            || (int) ($payload['exp'] ?? 0) < time()
        ) {
            return ApiResponse::error('auth.unauthorized', 'Staff QR session expired. Please scan the store QR and sign in again.', 401);
        }

        $expectedQrHash = substr(hash('sha256', (string) $store->staff_qr_token), 0, 16);
        if (
            (string) $payload['store_id'] !== (string) $store->id
            || (string) $payload['tenant_id'] !== (string) $store->tenant_id
            || ! hash_equals($expectedQrHash, (string) ($payload['qr_hash'] ?? ''))
        ) {
            return ApiResponse::error('auth.unauthorized', 'Store QR code was rotated. Please scan the updated store QR and sign in again.', 401);
        }

        $user = DB::table('users')
            ->where('id', $payload['user_id'])
            ->where('kind', 'staff')
            ->where('status', 'active')
            ->first();
        if (! $user) {
            return ApiResponse::error('auth.unauthorized', 'Staff user account is inactive.', 401);
        }

        $profile = DB::table('staff_profiles')
            ->where('tenant_id', $store->tenant_id)
            ->where('user_id', $user->id)
            ->where('status', 'active')
            ->first();
        if (! $profile) {
            return ApiResponse::error('auth.unauthorized', 'Staff profile is inactive for this store.', 401);
        }

        $emp = DB::table('hrm_employees')
            ->where('id', $payload['employee_id'])
            ->where('tenant_id', $store->tenant_id)
            ->where('status', '!=', 'terminated')
            ->first();
        if (! $emp) {
            return ApiResponse::error('auth.unauthorized', 'Employee record is inactive.', 401);
        }

        return [$store, $user, $emp];
    }

    private function haversineMeters(float $lat1, float $lon1, float $lat2, float $lon2): float
    {
        $r = 6371000.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLon = deg2rad($lon2 - $lon1);
        $a = sin($dLat / 2) ** 2 + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLon / 2) ** 2;

        return 2 * $r * asin(min(1.0, sqrt($a)));
    }

    private function resolveOrCreateHrmEmployee(string $tenantId, object $store, object $user, object $staffProfile): \stdClass|JsonResponse
    {
        $emp = DB::table('hrm_employees')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($user): void {
                $q->where('user_id', $user->id)
                    ->orWhereRaw('LOWER(email) = ?', [strtolower((string) $user->email)]);
            })
            ->first();

        if ($emp) {
            if ($emp->status === 'terminated') {
                return ApiResponse::error('auth.disabled', 'This employee record has been terminated.', 403);
            }
            if (empty($emp->user_id)) {
                DB::table('hrm_employees')->where('id', $emp->id)->update([
                    'user_id' => $user->id,
                    'updated_at' => now(),
                ]);
                $emp->user_id = $user->id;
            }

            return $emp;
        }

        // Auto-create a clean HRM employee record for staff onboarded via /staff
        $fullName = trim((string) ($staffProfile->display_name ?: $user->name));
        $parts = preg_split('/\s+/', $fullName, 2) ?: [$fullName];
        $firstName = mb_substr($parts[0] ?: 'Staff', 0, 80);
        $lastName = isset($parts[1]) && trim($parts[1]) !== '' ? mb_substr(trim($parts[1]), 0, 80) : null;

        $roleName = DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.tenant_id', $tenantId)
            ->where('model_has_roles.model_id', $user->id)
            ->value('roles.name') ?? 'cashier';

        $seq = DB::table('hrm_employees')->where('tenant_id', $tenantId)->count() + 1;
        $code = 'EMP-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
        while (DB::table('hrm_employees')->where('tenant_id', $tenantId)->where('employee_code', $code)->exists()) {
            $seq++;
            $code = 'EMP-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
        }

        $empId = (string) Str::uuid7();
        $now = now();
        DB::table('hrm_employees')->insert([
            'id' => $empId,
            'tenant_id' => $tenantId,
            'user_id' => (string) $user->id,
            'employee_code' => $code,
            'first_name' => $firstName,
            'last_name' => $lastName,
            'email' => strtolower(trim((string) $user->email)),
            'phone' => $user->phone_e164 ?: null,
            'date_of_birth' => null,
            'joining_date' => $now->toDateString(),
            'store_id' => (string) $store->id,
            'role_name' => (string) $roleName,
            'employment_type' => 'full_time',
            'base_salary_paise' => 0,
            'portal_password_hash' => null,
            'portal_password_changed' => true,
            'portal_enabled' => true,
            'status' => 'active',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return DB::table('hrm_employees')->where('id', $empId)->first();
    }

    /**
     * @return array{user: object, profile: object, terminated: bool}|null
     */
    private function findActiveStaffByPhone(string $tenantId, string $last10, string $e164): ?array
    {
        $row = DB::table('staff_profiles as sp')
            ->join('users as u', 'u.id', '=', 'sp.user_id')
            ->leftJoin('hrm_employees as he', function ($join) use ($tenantId): void {
                $join->on('he.user_id', '=', 'u.id')->where('he.tenant_id', '=', $tenantId);
            })
            ->where('sp.tenant_id', $tenantId)
            ->where('sp.status', 'active')
            ->where('u.kind', 'staff')
            ->where('u.status', 'active')
            ->where(function ($q) use ($last10, $e164): void {
                $q->where('u.phone_e164', $e164)
                    ->orWhere('u.phone_e164', $last10)
                    ->orWhere('u.phone_e164', 'like', '%'.$last10)
                    ->orWhere('he.phone', $e164)
                    ->orWhere('he.phone', $last10)
                    ->orWhere('he.phone', 'like', '%'.$last10);
            })
            ->first([
                'u.id as user_id',
                'sp.id as profile_id',
                'he.status as hrm_status',
            ]);

        if (! $row) {
            return null;
        }

        $user = DB::table('users')->where('id', $row->user_id)->first();
        $profile = DB::table('staff_profiles')->where('id', $row->profile_id)->first();
        if (! $user || ! $profile) {
            return null;
        }

        return [
            'user' => $user,
            'profile' => $profile,
            'terminated' => $row->hrm_status === 'terminated',
        ];
    }

    private function issueSessionToken(object $store, object $user, object $emp): string
    {
        $payload = json_encode([
            'jti' => (string) Str::uuid7(),
            'tenant_id' => (string) $store->tenant_id,
            'store_id' => (string) $store->id,
            'user_id' => (string) $user->id,
            'employee_id' => (string) $emp->id,
            'qr_hash' => substr(hash('sha256', (string) $store->staff_qr_token), 0, 16),
            'exp' => time() + (60 * 60 * 12),
        ], JSON_THROW_ON_ERROR);

        $payloadB64 = $this->base64UrlEncode($payload);
        $sigB64 = $this->base64UrlEncode(hash_hmac('sha256', $payloadB64, $this->signingKey(), true));

        return "{$payloadB64}.{$sigB64}";
    }

    private function extractToken(Request $request): string
    {
        return trim((string) ($request->header('X-Staff-Qr-Token') ?: $request->bearerToken() ?: ''));
    }

    private function signingKey(): string
    {
        $key = (string) config('app.key', 'selfx-staff-qr-secret');
        if (str_starts_with($key, 'base64:')) {
            $decoded = base64_decode(substr($key, 7), true);
            if ($decoded !== false) {
                return 'selfx-staff-qr:'.$decoded;
            }
        }

        return 'selfx-staff-qr:'.($key !== '' ? $key : 'default');
    }

    private function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private function base64UrlDecode(string $data): string
    {
        $len = strlen($data);
        $pad = $len % 4 === 0 ? $len : $len + (4 - $len % 4);

        return (string) base64_decode(str_pad(strtr($data, '-_', '+/'), $pad, '='), true);
    }

    private function generateUniqueQrToken(): string
    {
        $token = Str::random(32);
        while (DB::table('stores')->where('staff_qr_token', $token)->exists()) {
            $token = Str::random(32);
        }

        return $token;
    }

    /**
     * @return array<string, mixed>
     */
    private function formatStoreQrConfig(object $store): array
    {
        return [
            'store_id' => (string) $store->id,
            'store_name' => (string) $store->name,
            'store_code' => (string) ($store->code ?? ''),
            'staff_qr_token' => (string) ($store->staff_qr_token ?? ''),
            'staff_qr_enabled' => (bool) ($store->staff_qr_enabled ?? true),
            'staff_qr_rotated_at' => $store->staff_qr_rotated_at,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatStoreSummary(object $store): array
    {
        return [
            'id' => (string) $store->id,
            'name' => (string) $store->name,
            'code' => (string) ($store->code ?? ''),
            'address' => $this->formatStoreAddress($store),
            'logo_url' => $this->resolveStoreLogo($store),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatStaffSummary(string $tenantId, object $user, object $emp): array
    {
        $department = $emp->department_id
            ? DB::table('hrm_departments')->where('id', $emp->department_id)->value('name')
            : null;
        $designation = $emp->designation_id
            ? DB::table('hrm_designations')->where('id', $emp->designation_id)->value('name')
            : null;
        $branchName = $emp->store_id
            ? DB::table('stores')->where('id', $emp->store_id)->value('name')
            : null;

        $fullName = trim(((string) ($emp->first_name ?? '')).' '.((string) ($emp->last_name ?? '')));
        if ($fullName === '') {
            $fullName = (string) $user->name;
        }

        return [
            'user_id' => (string) $user->id,
            'employee_id' => (string) $emp->id,
            'name' => $fullName,
            'employee_code' => (string) ($emp->employee_code ?? ''),
            'email' => (string) ($user->email ?: ($emp->email ?? '')),
            'phone' => $emp->phone ?: ($user->phone_e164 ?? null),
            'role_name' => (string) ($emp->role_name ?? 'cashier'),
            'designation' => $designation,
            'department' => $department,
            'branch_name' => $branchName,
            'joining_date' => $emp->joining_date,
            'employment_type' => (string) ($emp->employment_type ?? 'full_time'),
            'status' => (string) ($emp->status ?? 'active'),
        ];
    }

    private function formatStoreAddress(object $store): string
    {
        return implode(', ', array_filter([
            trim((string) ($store->address_line ?? '')),
            trim((string) ($store->city ?? '')),
            trim((string) ($store->pincode ?? '')),
        ]));
    }

    private function resolveStoreLogo(object $store): ?string
    {
        $settings = is_string($store->settings ?? null)
            ? (json_decode((string) $store->settings, true) ?: [])
            : (is_array($store->settings ?? null) ? $store->settings : []);

        $logo = $settings['online_store']['branding']['logoUrl']
            ?? ($settings['logo_url'] ?? null);

        if (is_string($logo) && trim($logo) !== '') {
            return trim($logo);
        }

        return null;
    }

    private function computeWorkedMinutes(object $punch): int
    {
        if (empty($punch->punched_in_at) || empty($punch->punched_out_at)) {
            return 0;
        }

        return max(0, (int) Carbon::parse((string) $punch->punched_in_at)->diffInMinutes(Carbon::parse((string) $punch->punched_out_at)));
    }

    private function ensureDefaultLeaveTypes(string $tenantId): void
    {
        if (DB::table('hrm_leave_types')->where('tenant_id', $tenantId)->count() > 0) {
            return;
        }
        $now = now();
        foreach ([
            ['Annual Leave', 'AL', 15, true, 'Standard paid annual vacation allowance'],
            ['Sick Leave', 'SL', 10, true, 'Paid medical and recovery leave'],
            ['Casual Leave', 'CL', 7, true, 'Short personal or urgent time off'],
            ['Unpaid Leave', 'UL', 30, false, 'Loss-of-pay leave'],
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
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }
    }

    /**
     * @return array{last10: string, e164: string}|null
     */
    private function normalizeMobilePhone(string $raw): ?array
    {
        $trimmed = trim($raw);
        if ($trimmed === '' || str_contains($trimmed, '@')) {
            return null;
        }
        $digits = preg_replace('/\D+/', '', $trimmed) ?? '';
        if (strlen($digits) < 10 || strlen($digits) > 15) {
            return null;
        }
        $last10 = substr($digits, -10);

        return ['last10' => $last10, 'e164' => '+91'.$last10];
    }

    private function safeTimezone(mixed $raw): string
    {
        $trimmed = trim((string) ($raw ?? ''));
        if ($trimmed !== '') {
            $candidate = trim(explode(' ', $trimmed)[0]);
            if ($candidate !== '') {
                try {
                    new \DateTimeZone($candidate);

                    return $candidate;
                } catch (\Throwable) {
                }
            }
        }

        $fallback = trim(explode(' ', trim((string) config('app.timezone', 'Asia/Kolkata')))[0]);
        if ($fallback !== '') {
            try {
                new \DateTimeZone($fallback);

                return $fallback;
            } catch (\Throwable) {
            }
        }

        return 'Asia/Kolkata';
    }

    private function otpCacheKey(string $storeId, string $last10): string
    {
        return "staff_qr_otp:{$storeId}:{$last10}";
    }

    private function resolveTenantId(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }
}
