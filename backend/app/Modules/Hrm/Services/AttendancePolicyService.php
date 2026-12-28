<?php

declare(strict_types=1);

namespace App\Modules\Hrm\Services;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Pos\Services\PinPolicyService;
use App\Modules\Tenancy\Models\Store;
use App\Support\AuditLog;
use App\Support\IsoTime;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Unified attendance policy engine shared by Staff QR Check-In, Console Attendance,
 * HRM admin attendance management, and the stale-punch auto-checkout command.
 */
final class AttendancePolicyService
{
    public const HALF_DAY_THRESHOLD_MINUTES = 240;

    public const DEFAULT_UNASSIGNED_OVERTIME_BASE_MINUTES = 480;

    public function __construct(
        private readonly PinPolicyService $pinPolicy,
        private readonly PermissionResolver $permissions,
    ) {}

    /**
     * Resolve active tenant UUID cleanly across both cookie-session and Sanctum Bearer requests.
     */
    public function resolveTenantId(Request $request): ?string
    {
        $candidates = [
            $request->attributes->get('token_tenant_id'),
            $request->hasSession() ? $request->session()->get('tenant_id') : null,
            $request->attributes->get('tenant_id'),
            app(TenantContext::class)->id(),
        ];

        $user = $request->user();
        if ($user !== null && isset($user->tenant_id) && is_string($user->tenant_id)) {
            $candidates[] = $user->tenant_id;
        }

        foreach ($candidates as $candidate) {
            $val = is_string($candidate) ? trim($candidate) : (is_scalar($candidate) ? trim((string) $candidate) : '');
            if ($val !== '') {
                return $val;
            }
        }

        if ($user !== null && ($user->kind ?? null) === 'staff') {
            $fromProfile = app(TenantContext::class)->withoutTenantScope(
                static fn () => DB::table('staff_profiles')
                    ->where('user_id', $user->id)
                    ->where('status', 'active')
                    ->value('tenant_id')
            );
            if (is_string($fromProfile) && trim($fromProfile) !== '') {
                return trim($fromProfile);
            }
        }

        return null;
    }

    /**
     * Resolve target Store for an authenticated tenant request (explicit store_id -> session -> employee -> default).
     */
    public function resolveStoreForRequest(Request $request, string $tenantId, ?object $employee = null): ?Store
    {
        $candidateIds = [];

        $explicit = trim((string) ($request->input('store_id') ?: $request->query('store_id', '')));
        if ($explicit !== '' && Str::isUuid($explicit)) {
            $candidateIds[] = $explicit;
        }

        $tokenStore = trim((string) ($request->attributes->get('token_store_id') ?? ''));
        if ($tokenStore !== '' && Str::isUuid($tokenStore)) {
            $candidateIds[] = $tokenStore;
        }

        if ($request->hasSession()) {
            $sessStore = trim((string) ($request->session()->get('active_store_id') ?: $request->session()->get('store_id') ?: ''));
            if ($sessStore !== '' && Str::isUuid($sessStore)) {
                $candidateIds[] = $sessStore;
            }
        }

        if ($employee !== null && ! empty($employee->store_id) && Str::isUuid((string) $employee->store_id)) {
            $candidateIds[] = (string) $employee->store_id;
        }

        foreach (array_unique($candidateIds) as $sid) {
            $store = Store::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $sid)
                ->whereNull('deleted_at')
                ->first();
            if ($store) {
                return $store;
            }
        }

        return Store::query()
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
    }

    /**
     * Read normalized HRM attendance settings from `store.settings.hrm` with safe defaults.
     *
     * @return array{
     *     enforce_shift_clockout_lock: bool,
     *     default_min_shift_minutes: int,
     *     early_clockout_grace_minutes: int,
     *     double_scan_cooldown_seconds: int,
     *     geofence_enabled: bool,
     *     geofence_radius_meters: int,
     *     auto_checkout_after_shift_hours: int
     * }
     */
    public function getStoreAttendanceSettings(Store $store): array
    {
        $raw = $store->settings;
        $settings = is_array($raw)
            ? $raw
            : (is_string($raw) ? (json_decode($raw, true) ?: []) : []);

        $hrm = is_array($settings['hrm'] ?? null) ? $settings['hrm'] : [];
        $legacyQr = is_array($settings['staff_qr'] ?? null) ? $settings['staff_qr'] : [];

        return [
            'enforce_shift_clockout_lock' => (bool) ($hrm['enforce_shift_clockout_lock'] ?? true),
            'default_min_shift_minutes' => max(0, min(1440, (int) ($hrm['default_min_shift_minutes'] ?? 240))),
            'early_clockout_grace_minutes' => max(0, min(180, (int) ($hrm['early_clockout_grace_minutes'] ?? 15))),
            'double_scan_cooldown_seconds' => max(0, min(3600, (int) ($hrm['double_scan_cooldown_seconds'] ?? 60))),
            'geofence_enabled' => (bool) ($hrm['geofence_enabled'] ?? ($legacyQr['geofence_enabled'] ?? false)),
            'geofence_radius_meters' => max(25, min(5000, (int) ($hrm['geofence_radius_meters'] ?? ($legacyQr['geofence_radius_meters'] ?? 150)))),
            'auto_checkout_after_shift_hours' => max(1, min(24, (int) ($hrm['auto_checkout_after_shift_hours'] ?? 4))),
        ];
    }

    /**
     * Resolve exact local + UTC start/end timestamps for a shift, safely handling overnight shifts
     * (e.g. `22:00` to `06:00` where `end_time <= start_time` wraps into the next calendar day).
     *
     * @return array{
     *     work_date: string,
     *     shift_start_local: Carbon,
     *     shift_end_local: Carbon,
     *     shift_start_utc: Carbon,
     *     shift_end_utc: Carbon,
     *     expected_shift_minutes: int,
     *     is_overnight: bool
     * }
     */
    public function resolveShiftWindow(object $shift, Carbon $referenceLocal, string $tz, ?string $explicitWorkDate = null): array
    {
        $zone = IsoTime::resolveTimezone($tz);
        $startStr = $this->normalizeTimeString((string) ($shift->start_time ?? '09:00'), '09:00:00');
        $endStr = $this->normalizeTimeString((string) ($shift->end_time ?? '18:00'), '18:00:00');
        $isOvernight = $endStr <= $startStr;

        if ($explicitWorkDate !== null && trim($explicitWorkDate) !== '') {
            $workDate = trim($explicitWorkDate);
        } elseif ($isOvernight && $referenceLocal->format('H:i:s') < $endStr) {
            // Staff arriving past midnight for an overnight shift (e.g. 00:30 for 22:00-06:00) belong to yesterday's shift date.
            $workDate = $referenceLocal->copy()->subDay()->toDateString();
        } else {
            $workDate = $referenceLocal->toDateString();
        }

        $shiftStartLocal = Carbon::parse($workDate.' '.$startStr, $zone);
        $shiftEndLocal = Carbon::parse($workDate.' '.$endStr, $zone);
        if ($shiftEndLocal->lessThanOrEqualTo($shiftStartLocal)) {
            $shiftEndLocal->addDay();
        }

        $expectedShiftMinutes = max(60, (int) round($shiftStartLocal->diffInMinutes($shiftEndLocal, false)));

        return [
            'work_date' => $workDate,
            'shift_start_local' => $shiftStartLocal,
            'shift_end_local' => $shiftEndLocal,
            'shift_start_utc' => $shiftStartLocal->copy()->utc(),
            'shift_end_utc' => $shiftEndLocal->copy()->utc(),
            'expected_shift_minutes' => $expectedShiftMinutes,
            'is_overnight' => $isOvernight,
        ];
    }

    /**
     * Evaluate whether self clock-out is currently locked for an open attendance punch.
     *
     * @return array{
     *     locked: bool,
     *     locked_until: ?string,
     *     locked_until_local: ?string,
     *     remaining_seconds: int,
     *     expected_shift_minutes: int,
     *     elapsed_minutes: int,
     *     reason: ?string
     * }
     */
    public function computeClockOutLock(object $openPunch, ?object $shift, Store $store, ?Carbon $nowUtc = null): array
    {
        $settings = $this->getStoreAttendanceSettings($store);
        $tz = IsoTime::resolveTimezone($store->timezone ?? null);
        $now = ($nowUtc ?? now())->copy()->utc();
        $punchedInUtc = Carbon::parse((string) $openPunch->punched_in_at, 'UTC')->utc();
        $punchedInLocal = $punchedInUtc->copy()->setTimezone($tz);
        $elapsedMinutes = max(0, (int) round($punchedInUtc->diffInMinutes($now, false)));

        $window = null;
        if ($shift !== null && ! empty($shift->start_time) && ! empty($shift->end_time)) {
            $workDate = ! empty($openPunch->work_date) ? (string) $openPunch->work_date : null;
            $window = $this->resolveShiftWindow($shift, $punchedInLocal, $tz, $workDate);
            $expectedShiftMinutes = $window['expected_shift_minutes'];
        } else {
            $expectedShiftMinutes = max(0, (int) $settings['default_min_shift_minutes']);
        }

        if (! $settings['enforce_shift_clockout_lock']) {
            return [
                'locked' => false,
                'locked_until' => null,
                'locked_until_local' => null,
                'remaining_seconds' => 0,
                'expected_shift_minutes' => $expectedShiftMinutes,
                'elapsed_minutes' => $elapsedMinutes,
                'reason' => null,
            ];
        }

        $lockUntilUtc = null;
        $reasonContext = null;

        if ($shift !== null) {
            $shiftLockEnabled = ! property_exists($shift, 'lock_clockout_until_shift_end')
                || $shift->lock_clockout_until_shift_end === null
                ? true
                : (bool) $shift->lock_clockout_until_shift_end;

            if (! $shiftLockEnabled) {
                return [
                    'locked' => false,
                    'locked_until' => null,
                    'locked_until_local' => null,
                    'remaining_seconds' => 0,
                    'expected_shift_minutes' => $expectedShiftMinutes,
                    'elapsed_minutes' => $elapsedMinutes,
                    'reason' => null,
                ];
            }

            $shiftMinMinutes = property_exists($shift, 'min_shift_minutes') && $shift->min_shift_minutes !== null
                ? (int) $shift->min_shift_minutes
                : null;

            if ($shiftMinMinutes !== null && $shiftMinMinutes > 0) {
                $lockUntilUtc = $punchedInUtc->copy()->addMinutes($shiftMinMinutes);
                $reasonContext = [
                    'mode' => 'min_shift',
                    'min_minutes' => $shiftMinMinutes,
                ];
            } elseif ($window !== null) {
                $earlyGrace = property_exists($shift, 'early_clockout_grace_minutes') && $shift->early_clockout_grace_minutes !== null
                    ? max(0, (int) $shift->early_clockout_grace_minutes)
                    : $settings['early_clockout_grace_minutes'];

                $lockUntilLocal = $window['shift_end_local']->copy()->subMinutes($earlyGrace);
                $lockUntilUtc = $lockUntilLocal->copy()->utc();
                $reasonContext = [
                    'mode' => 'shift_end',
                    'shift_end_local' => $window['shift_end_local'],
                    'early_grace' => $earlyGrace,
                ];
            }
        } else {
            $minShiftMinutes = max(0, (int) $settings['default_min_shift_minutes']);
            if ($minShiftMinutes > 0) {
                $lockUntilUtc = $punchedInUtc->copy()->addMinutes($minShiftMinutes);
                $reasonContext = [
                    'mode' => 'min_shift',
                    'min_minutes' => $minShiftMinutes,
                ];
            }
        }

        if ($lockUntilUtc === null) {
            return [
                'locked' => false,
                'locked_until' => null,
                'locked_until_local' => null,
                'remaining_seconds' => 0,
                'expected_shift_minutes' => $expectedShiftMinutes,
                'elapsed_minutes' => $elapsedMinutes,
                'reason' => null,
            ];
        }

        $remainingSeconds = (int) round($now->diffInSeconds($lockUntilUtc, false));
        if ($remainingSeconds <= 0) {
            return [
                'locked' => false,
                'locked_until' => null,
                'locked_until_local' => null,
                'remaining_seconds' => 0,
                'expected_shift_minutes' => $expectedShiftMinutes,
                'elapsed_minutes' => $elapsedMinutes,
                'reason' => null,
            ];
        }

        $lockLocalCarbon = $lockUntilUtc->copy()->setTimezone($tz);
        $tzLabel = $tz === 'Asia/Kolkata' ? 'IST' : $lockLocalCarbon->format('T');
        $lockedUntilLocal = $lockLocalCarbon->format('h:i A').' '.$tzLabel;

        if (($reasonContext['mode'] ?? '') === 'shift_end') {
            /** @var Carbon $shiftEndLocal */
            $shiftEndLocal = $reasonContext['shift_end_local'];
            $earlyGrace = (int) $reasonContext['early_grace'];
            $reason = "Clock-out is locked until {$lockedUntilLocal} (shift ends at {$shiftEndLocal->format('h:i A')} {$tzLabel} with {$earlyGrace}m early grace). Use Manager PIN override for emergency early clock-out.";
        } else {
            $minMins = (int) ($reasonContext['min_minutes'] ?? $settings['default_min_shift_minutes']);
            $reason = "Clock-out is locked until {$lockedUntilLocal} (minimum shift duration {$minMins} minutes). Use Manager PIN override for emergency early clock-out.";
        }

        return [
            'locked' => true,
            'locked_until' => IsoTime::toIso($lockUntilUtc),
            'locked_until_local' => $lockedUntilLocal,
            'remaining_seconds' => $remainingSeconds,
            'expected_shift_minutes' => $expectedShiftMinutes,
            'elapsed_minutes' => $elapsedMinutes,
            'reason' => $reason,
        ];
    }

    /**
     * Unified clock-in handler for both Staff QR (`source = 'store_qr'`) and Console (`source = 'console'`).
     *
     * @param  array<string, mixed>  $opts
     * @return array<string, mixed>
     */
    public function clockIn(Store $store, object $user, ?object $employee, array $opts = []): array
    {
        $tenantId = (string) $store->tenant_id;
        $source = (string) ($opts['source'] ?? 'console');
        $isQr = $source === 'store_qr';
        $settings = $this->getStoreAttendanceSettings($store);
        $nowUtc = (isset($opts['now_utc']) && $opts['now_utc'] instanceof Carbon ? $opts['now_utc'] : now())->copy()->utc();

        if ($isQr) {
            if ($employee === null || (property_exists($employee, 'portal_enabled') && ! (bool) $employee->portal_enabled)) {
                return [
                    'ok' => false,
                    'status' => 403,
                    'code' => 'auth.portal_disabled',
                    'message' => 'Staff QR Check-In access is disabled for your profile.',
                    'meta' => [],
                ];
            }

            $branchErr = $this->assertStoreBranchAccessForQr($store, $user, $employee);
            if ($branchErr !== null) {
                return $branchErr;
            }

            $geoErr = $this->assertGeofence($store, $settings, $opts, 'clock in');
            if ($geoErr !== null) {
                return $geoErr;
            }
        }

        if ($settings['double_scan_cooldown_seconds'] > 0) {
            $lastClosed = DB::table('attendance_punches')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($employee, $user): void {
                    if ($employee !== null && ! empty($employee->id)) {
                        $q->where('employee_id', $employee->id)->orWhere('user_id', $user->id);
                    } else {
                        $q->where('user_id', $user->id);
                    }
                })
                ->whereNotNull('punched_out_at')
                ->orderByDesc('punched_out_at')
                ->first(['punched_out_at']);

            if ($lastClosed && ! empty($lastClosed->punched_out_at)) {
                $lastOutUtc = Carbon::parse((string) $lastClosed->punched_out_at, 'UTC')->utc();
                $secondsSinceOut = (int) round($lastOutUtc->diffInSeconds($nowUtc, false));
                if ($secondsSinceOut >= 0 && $secondsSinceOut < $settings['double_scan_cooldown_seconds']) {
                    $retryAfter = max(1, $settings['double_scan_cooldown_seconds'] - $secondsSinceOut);

                    return [
                        'ok' => false,
                        'status' => 429,
                        'code' => 'attendance.cooldown_active',
                        'message' => "Please wait {$retryAfter} seconds before clocking in again.",
                        'meta' => ['retry_after_seconds' => $retryAfter],
                    ];
                }
            }
        }

        $shift = null;
        if ($employee !== null && ! empty($employee->office_shift_id)) {
            $shift = DB::table('hrm_office_shifts')
                ->where('id', $employee->office_shift_id)
                ->where('tenant_id', $tenantId)
                ->first();
        }

        $tz = IsoTime::resolveTimezone($store->timezone ?? null);
        $nowLocal = $nowUtc->copy()->setTimezone($tz);
        $workDate = $nowLocal->toDateString();
        $status = 'present';

        if ($shift !== null && ! empty($shift->start_time) && ! empty($shift->end_time)) {
            try {
                $window = $this->resolveShiftWindow($shift, $nowLocal, $tz);
                $workDate = $window['work_date'];
                $grace = max(0, (int) ($shift->grace_minutes ?? 15));
                if ($nowLocal->greaterThan($window['shift_start_local']->copy()->addMinutes($grace))) {
                    $status = 'late';
                }
            } catch (\Throwable) {
                // Keep default present status and local date
            }
        }

        $duplicateResponse = $isQr
            ? [
                'ok' => false,
                'status' => 422,
                'code' => 'attendance.already_clocked_in',
                'message' => 'You are already clocked in. Clock out before starting a new shift.',
                'meta' => [],
            ]
            : [
                'ok' => false,
                'status' => 409,
                'code' => 'conflict.punched_in',
                'message' => 'You are already punched in.',
                'meta' => [],
            ];

        try {
            $result = DB::transaction(function () use (
                $tenantId,
                $store,
                $user,
                $employee,
                $shift,
                $workDate,
                $status,
                $source,
                $opts,
                $nowUtc,
                $duplicateResponse
            ): array {
                $existingOpen = DB::table('attendance_punches')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($q) use ($employee, $user): void {
                        if ($employee !== null && ! empty($employee->id)) {
                            $q->where('employee_id', $employee->id)->orWhere('user_id', $user->id);
                        } else {
                            $q->where('user_id', $user->id);
                        }
                    })
                    ->whereNull('punched_out_at')
                    ->lockForUpdate()
                    ->first();

                if ($existingOpen) {
                    return $duplicateResponse;
                }

                $id = (string) Str::uuid7();
                $deviceInfo = trim((string) ($opts['device_info'] ?? ''));
                $notes = isset($opts['notes']) && trim((string) $opts['notes']) !== ''
                    ? mb_substr(trim((string) $opts['notes']), 0, 255)
                    : null;

                $insert = [
                    'id' => $id,
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $store->id,
                    'user_id' => (string) $user->id,
                    'employee_id' => $employee !== null ? (string) $employee->id : null,
                    'office_shift_id' => $shift !== null ? (string) $shift->id : ($employee?->office_shift_id ?? null),
                    'work_date' => $workDate,
                    'status' => $status,
                    'source' => $source,
                    'latitude' => isset($opts['latitude']) && is_numeric($opts['latitude']) ? (float) $opts['latitude'] : null,
                    'longitude' => isset($opts['longitude']) && is_numeric($opts['longitude']) ? (float) $opts['longitude'] : null,
                    'notes' => $notes,
                    'device_info' => $deviceInfo !== '' ? mb_substr($deviceInfo, 0, 190) : null,
                    'punched_in_at' => $nowUtc,
                    'punched_out_at' => null,
                    'created_at' => $nowUtc,
                    'updated_at' => $nowUtc,
                ];

                if (Schema::hasColumn('attendance_punches', 'overtime_minutes')) {
                    $insert['worked_minutes'] = null;
                    $insert['overtime_minutes'] = 0;
                    $insert['break_minutes'] = 0;
                    $insert['auto_checked_out'] = false;
                }

                DB::table('attendance_punches')->insert($insert);
                $created = DB::table('attendance_punches')->where('id', $id)->first();

                return [
                    'ok' => true,
                    'status' => 201,
                    'row' => $created,
                ];
            });
        } catch (QueryException $e) {
            if ($this->isUniqueConstraintViolation($e)) {
                return $duplicateResponse;
            }
            throw $e;
        }

        if (! ($result['ok'] ?? false)) {
            return $result;
        }

        $row = $result['row'];
        $lock = $this->computeClockOutLock($row, $shift, $store, $nowUtc);
        $formatted = $this->formatPunch($row);
        $formatted['clockout_lock'] = $lock;

        return [
            'ok' => true,
            'status' => 201,
            'punch' => $formatted,
            'clockout_lock' => $lock,
        ];
    }

    /**
     * Unified clock-out handler enforcing store match, geofence, shift clock-out lock,
     * audited Manager PIN override, night-shift-safe overtime, and half-day downgrade.
     *
     * @param  array<string, mixed>  $opts
     * @return array<string, mixed>
     */
    public function clockOut(Store $store, object $user, ?object $employee, array $opts = []): array
    {
        $tenantId = (string) $store->tenant_id;
        $source = (string) ($opts['source'] ?? 'console');
        $isQr = $source === 'store_qr';
        $settings = $this->getStoreAttendanceSettings($store);
        $nowUtc = (isset($opts['now_utc']) && $opts['now_utc'] instanceof Carbon ? $opts['now_utc'] : now())->copy()->utc();

        if ($isQr) {
            if ($employee === null || (property_exists($employee, 'portal_enabled') && ! (bool) $employee->portal_enabled)) {
                return [
                    'ok' => false,
                    'status' => 403,
                    'code' => 'auth.portal_disabled',
                    'message' => 'Staff QR Check-In access is disabled for your profile.',
                    'meta' => [],
                ];
            }

            $geoErr = $this->assertGeofence($store, $settings, $opts, 'clock out');
            if ($geoErr !== null) {
                return $geoErr;
            }
        }

        $open = DB::table('attendance_punches')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($employee, $user): void {
                if ($employee !== null && ! empty($employee->id)) {
                    $q->where('employee_id', $employee->id)->orWhere('user_id', $user->id);
                } else {
                    $q->where('user_id', $user->id);
                }
            })
            ->whereNull('punched_out_at')
            ->orderByDesc('punched_in_at')
            ->first();

        if (! $open) {
            return $isQr
                ? [
                    'ok' => false,
                    'status' => 422,
                    'code' => 'attendance.not_clocked_in',
                    'message' => 'No active clock-in shift found.',
                    'meta' => [],
                ]
                : [
                    'ok' => false,
                    'status' => 409,
                    'code' => 'conflict.punched_out',
                    'message' => 'You are not punched in.',
                    'meta' => [],
                ];
        }

        if ($isQr && ! empty($open->store_id) && (string) $open->store_id !== (string) $store->id) {
            return [
                'ok' => false,
                'status' => 403,
                'code' => 'attendance.store_mismatch',
                'message' => 'You must clock out at the same store branch where you clocked in.',
                'meta' => ['clocked_in_store_id' => (string) $open->store_id],
            ];
        }

        $shiftId = ! empty($open->office_shift_id)
            ? (string) $open->office_shift_id
            : ($employee !== null && ! empty($employee->office_shift_id) ? (string) $employee->office_shift_id : null);
        $shift = $shiftId !== null
            ? DB::table('hrm_office_shifts')->where('id', $shiftId)->where('tenant_id', $tenantId)->first()
            : null;

        $lock = $this->computeClockOutLock($open, $shift, $store, $nowUtc);
        $usedOverride = false;
        $earlyApprovedBy = null;
        $earlyReason = null;

        if ($lock['locked']) {
            $managerPin = trim((string) ($opts['manager_pin'] ?? ''));
            $overrideReason = trim((string) ($opts['override_reason'] ?? ''));

            if ($managerPin === '') {
                return [
                    'ok' => false,
                    'status' => 422,
                    'code' => 'attendance.clockout_locked',
                    'message' => (string) ($lock['reason'] ?? 'Clock-out is currently locked until your shift ends.'),
                    'meta' => array_merge($lock, [
                        'clockout_lock' => $lock,
                        'has_supervisor_pin' => $this->pinPolicy->hasConfiguredPin($store),
                    ]),
                ];
            }

            if ($overrideReason === '') {
                return [
                    'ok' => false,
                    'status' => 422,
                    'code' => 'attendance.override_reason_required',
                    'message' => 'Please enter a reason for the emergency early clock-out override.',
                    'meta' => ['clockout_lock' => $lock],
                ];
            }

            if ($this->pinPolicy->isLocked($store)) {
                $wait = $this->pinPolicy->lockoutSeconds($store);

                return [
                    'ok' => false,
                    'status' => 429,
                    'code' => 'attendance.pin_locked',
                    'message' => "Too many invalid Manager PIN attempts. Try again in {$wait} seconds.",
                    'meta' => ['retry_after_seconds' => $wait, 'clockout_lock' => $lock],
                ];
            }

            if (! $this->pinPolicy->verify($store, $managerPin, (string) $user->id)) {
                return [
                    'ok' => false,
                    'status' => 403,
                    'code' => 'attendance.invalid_manager_pin',
                    'message' => 'Invalid Manager PIN or insufficient approval permissions.',
                    'meta' => ['clockout_lock' => $lock],
                ];
            }

            $usedOverride = true;
            $earlyApprovedBy = $this->identifyApproverUserId($store, $managerPin, (string) $user->id);
            $earlyReason = mb_substr($overrideReason, 0, 255);
        }

        $punchedInUtc = Carbon::parse((string) $open->punched_in_at, 'UTC')->utc();
        $workedMinutes = max(0, (int) round($punchedInUtc->diffInMinutes($nowUtc, false)));

        $tz = IsoTime::resolveTimezone($store->timezone ?? null);
        $expectedBaseMinutes = $shift !== null && ! empty($shift->start_time) && ! empty($shift->end_time)
            ? $this->resolveShiftWindow($shift, $punchedInUtc->copy()->setTimezone($tz), $tz, ! empty($open->work_date) ? (string) $open->work_date : null)['expected_shift_minutes']
            : self::DEFAULT_UNASSIGNED_OVERTIME_BASE_MINUTES;
        $overtimeMinutes = max(0, $workedMinutes - $expectedBaseMinutes);

        $nextStatus = (string) ($open->status ?: 'present');
        if (in_array($nextStatus, ['present', 'late'], true) && $workedMinutes < self::HALF_DAY_THRESHOLD_MINUTES) {
            $nextStatus = 'half_day';
        }

        $updates = [
            'punched_out_at' => $nowUtc,
            'status' => $nextStatus,
            'updated_at' => $nowUtc,
        ];

        if (Schema::hasColumn('attendance_punches', 'worked_minutes')) {
            $updates['worked_minutes'] = $workedMinutes;
            $updates['overtime_minutes'] = $overtimeMinutes;
        }
        if ($usedOverride && Schema::hasColumn('attendance_punches', 'early_checkout_approved_by')) {
            $updates['early_checkout_approved_by'] = $earlyApprovedBy;
            $updates['early_checkout_reason'] = $earlyReason;
        }

        $outNotes = trim((string) ($opts['notes'] ?? ''));
        if ($outNotes !== '') {
            $existingNotes = trim((string) ($open->notes ?? ''));
            $updates['notes'] = mb_substr($existingNotes !== '' ? "{$existingNotes} | Out: {$outNotes}" : $outNotes, 0, 255);
        }

        DB::table('attendance_punches')->where('id', $open->id)->update($updates);

        if ($usedOverride) {
            AuditLog::write(
                $tenantId,
                $earlyApprovedBy ?? (string) $user->id,
                'attendance.early_checkout_override',
                (string) $open->id,
                [
                    'user_id' => (string) $user->id,
                    'employee_id' => $open->employee_id ? (string) $open->employee_id : null,
                    'store_id' => (string) $store->id,
                    'approved_by' => $earlyApprovedBy,
                    'approval_source' => $earlyApprovedBy !== null ? 'staff_pin' : 'store_supervisor_pin',
                    'reason' => $earlyReason,
                    'worked_minutes' => $workedMinutes,
                    'remaining_seconds' => $lock['remaining_seconds'],
                    'source' => $source,
                ]
            );
        }

        $fresh = DB::table('attendance_punches')->where('id', $open->id)->first();
        $formatted = $this->formatPunch($fresh, $workedMinutes);
        $formatted['early_checkout_override'] = $usedOverride;

        return [
            'ok' => true,
            'status' => 200,
            'punch' => $formatted,
        ];
    }

    /**
     * Format an attendance punch DB row with canonical UTC ISO-8601 Zulu timestamps.
     *
     * @return array<string, mixed>
     */
    public function formatPunch(object $punch, ?int $workedMinutesOverride = null): array
    {
        $row = (array) $punch;
        $row['punched_in_at'] = IsoTime::toIso($punch->punched_in_at ?? null);
        $row['punched_out_at'] = IsoTime::toIso($punch->punched_out_at ?? null);
        if (array_key_exists('created_at', $row)) {
            $row['created_at'] = IsoTime::toIso($punch->created_at ?? null);
        }
        if (array_key_exists('updated_at', $row)) {
            $row['updated_at'] = IsoTime::toIso($punch->updated_at ?? null);
        }

        $worked = $workedMinutesOverride;
        if ($worked === null) {
            if (isset($punch->worked_minutes) && $punch->worked_minutes !== null) {
                $worked = (int) $punch->worked_minutes;
            } else {
                $worked = $this->computeWorkedMinutes($punch);
            }
        }
        $row['worked_minutes'] = $worked;
        $row['overtime_minutes'] = isset($punch->overtime_minutes) && $punch->overtime_minutes !== null
            ? (int) $punch->overtime_minutes
            : 0;
        $row['break_minutes'] = isset($punch->break_minutes) && $punch->break_minutes !== null
            ? (int) $punch->break_minutes
            : 0;
        $row['auto_checked_out'] = (bool) ($punch->auto_checked_out ?? false);

        return $row;
    }

    public function computeWorkedMinutes(object $punch): int
    {
        if (isset($punch->worked_minutes) && $punch->worked_minutes !== null) {
            return max(0, (int) $punch->worked_minutes);
        }
        if (empty($punch->punched_in_at) || empty($punch->punched_out_at)) {
            return 0;
        }

        $inUtc = Carbon::parse((string) $punch->punched_in_at, 'UTC')->utc();
        $outUtc = Carbon::parse((string) $punch->punched_out_at, 'UTC')->utc();

        return max(0, (int) round($inUtc->diffInMinutes($outUtc, false)));
    }

    public function haversineMeters(float $lat1, float $lon1, float $lat2, float $lon2): float
    {
        $r = 6371000.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLon = deg2rad($lon2 - $lon1);
        $a = sin($dLat / 2) ** 2 + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLon / 2) ** 2;

        return 2 * $r * asin(min(1.0, sqrt($a)));
    }

    /**
     * @return array<string, mixed>|null
     */
    private function assertStoreBranchAccessForQr(Store $store, object $user, ?object $employee): ?array
    {
        $tenantId = (string) $store->tenant_id;
        $userId = (string) $user->id;
        $role = $this->permissions->roleForUser($userId, $tenantId);

        if ($role === null) {
            // Decision #16: Role-free HRM hires can still clock in via Staff QR strictly at their assigned HRM branch.
            if ($employee !== null && ! empty($employee->store_id) && (string) $employee->store_id !== (string) $store->id) {
                return [
                    'ok' => false,
                    'status' => 403,
                    'code' => 'permission.branch_denied',
                    'message' => 'You are not assigned to this branch and cannot clock in here.',
                    'meta' => [],
                ];
            }

            return null;
        }

        $assignedIds = $this->permissions->assignedStoreIds($userId, $tenantId, false);
        if ($assignedIds !== null && ! in_array((string) $store->id, $assignedIds, true)) {
            return [
                'ok' => false,
                'status' => 403,
                'code' => 'permission.branch_denied',
                'message' => 'You are not assigned to this branch and cannot clock in here.',
                'meta' => [],
            ];
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $opts
     * @return array<string, mixed>|null
     */
    private function assertGeofence(Store $store, array $settings, array $opts, string $verb): ?array
    {
        if (! $settings['geofence_enabled']) {
            return null;
        }

        $rawStoreLat = $store->lat ?? null;
        $rawStoreLng = $store->lng ?? null;
        if ($rawStoreLat === null || $rawStoreLng === null || ! is_numeric($rawStoreLat) || ! is_numeric($rawStoreLng)) {
            return null;
        }

        if (! isset($opts['latitude']) || ! isset($opts['longitude']) || ! is_numeric($opts['latitude']) || ! is_numeric($opts['longitude'])) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'attendance.geofence_location_required',
                'message' => "GPS location is required to {$verb} at this store.",
                'meta' => [],
            ];
        }

        $maxRadiusM = max(25, (int) $settings['geofence_radius_meters']);
        $distanceM = $this->haversineMeters(
            (float) $rawStoreLat,
            (float) $rawStoreLng,
            (float) $opts['latitude'],
            (float) $opts['longitude'],
        );

        if ($distanceM > $maxRadiusM) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'attendance.outside_geofence',
                'message' => 'You are '.round($distanceM).'m away from this store (maximum allowed radius is '.$maxRadiusM.'m).',
                'meta' => [
                    'distance_meters' => (int) round($distanceM),
                    'max_radius_meters' => $maxRadiusM,
                ],
            ];
        }

        return null;
    }

    private function identifyApproverUserId(Store $store, string $pin, string $actorUserId): ?string
    {
        $candidates = DB::table('staff_profiles as sp')
            ->join('users as u', 'u.id', '=', 'sp.user_id')
            ->where('sp.tenant_id', $store->tenant_id)
            ->where('sp.status', 'active')
            ->where('u.status', 'active')
            ->whereNotNull('sp.pin_hash')
            ->where('sp.pin_hash', '!=', '')
            ->get(['sp.user_id', 'sp.pin_hash']);

        $tenantId = (string) $store->tenant_id;
        $storeId = (string) $store->id;

        foreach ($candidates as $candidate) {
            $candidateUserId = (string) $candidate->user_id;
            $role = $this->permissions->roleForUser($candidateUserId, $tenantId);
            $isOwnerOrManager = in_array($role, ['owner', 'manager', 'platform'], true);
            $canApprove = $isOwnerOrManager
                || $this->permissions->hasAny($candidateUserId, $tenantId, ['pos.approve_override'], $storeId);
            if (! $canApprove) {
                continue;
            }
            if ($actorUserId !== '' && $candidateUserId === $actorUserId && ! $isOwnerOrManager) {
                continue;
            }
            if (Hash::check($pin, (string) $candidate->pin_hash)) {
                return $candidateUserId;
            }
        }

        return null;
    }

    private function normalizeTimeString(string $raw, string $fallback): string
    {
        $clean = trim($raw);
        if (preg_match('/^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/', $clean, $m) === 1) {
            return sprintf('%02d:%02d:%02d', (int) $m[1], (int) $m[2], isset($m[3]) ? (int) $m[3] : 0);
        }

        return $fallback;
    }

    private function isUniqueConstraintViolation(QueryException $e): bool
    {
        $sqlState = (string) ($e->errorInfo[0] ?? $e->getCode());
        $msg = strtolower($e->getMessage());

        return $sqlState === '23505'
            || $sqlState === '23000'
            || str_contains($msg, 'unique constraint')
            || str_contains($msg, 'duplicate key');
    }
}
