<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Modules\Hrm\Services\AttendancePolicyService;
use App\Modules\Tenancy\Models\Store;
use App\Support\AuditLog;
use App\Support\IsoTime;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class AutoCheckoutStalePunches extends Command
{
    protected $signature = 'hrm:auto-checkout-stale-punches {--dry-run : Report stale punches without updating records}';

    protected $description = 'Automatically check out stale open attendance punches past shift end plus store grace buffer';

    public function handle(TenantContext $tenantContext, AttendancePolicyService $attendancePolicy): int
    {
        if (! Schema::hasTable('attendance_punches')) {
            return self::SUCCESS;
        }

        $dryRun = (bool) $this->option('dry-run');
        $nowUtc = now()->utc();
        $closedCount = 0;
        $scannedCount = 0;

        $tenantIds = $tenantContext->withoutTenantScope(static function (): array {
            return DB::table('attendance_punches')
                ->whereNull('punched_out_at')
                ->distinct()
                ->pluck('tenant_id')
                ->map(static fn ($id): string => (string) $id)
                ->filter(static fn (string $id): bool => $id !== '')
                ->values()
                ->all();
        });

        foreach ($tenantIds as $tenantId) {
            $tenantContext->actingAsTenant($tenantId, function () use (
                $tenantId,
                $attendancePolicy,
                $nowUtc,
                $dryRun,
                &$closedCount,
                &$scannedCount
            ): void {
                $openPunches = DB::table('attendance_punches')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('punched_out_at')
                    ->get();

                if ($openPunches->isEmpty()) {
                    return;
                }

                $stores = Store::query()
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->get()
                    ->keyBy('id');
                $defaultStore = $stores->sortByDesc('is_default')->first();

                $shiftIds = $openPunches->pluck('office_shift_id')->filter()->unique()->values()->all();
                $shifts = $shiftIds !== []
                    ? DB::table('hrm_office_shifts')
                        ->where('tenant_id', $tenantId)
                        ->whereIn('id', $shiftIds)
                        ->get()
                        ->keyBy('id')
                    : collect();

                $empIds = $openPunches->pluck('employee_id')->filter()->unique()->values()->all();
                $employees = $empIds !== []
                    ? DB::table('hrm_employees')
                        ->where('tenant_id', $tenantId)
                        ->whereIn('id', $empIds)
                        ->get(['id', 'store_id', 'office_shift_id'])
                        ->keyBy('id')
                    : collect();

                $hasAutoCheckoutCols = Schema::hasColumn('attendance_punches', 'auto_checked_out');

                foreach ($openPunches as $punch) {
                    $scannedCount++;

                    $emp = ! empty($punch->employee_id) ? $employees->get($punch->employee_id) : null;
                    $storeId = (string) ($punch->store_id ?: ($emp?->store_id ?? ''));
                    /** @var Store|null $store */
                    $store = ($storeId !== '' ? $stores->get($storeId) : null) ?? $defaultStore;
                    if (! $store) {
                        continue;
                    }

                    $settings = $attendancePolicy->getStoreAttendanceSettings($store);
                    $bufferHours = max(1, (int) $settings['auto_checkout_after_shift_hours']);
                    $tz = IsoTime::resolveTimezone($store->timezone ?? null);

                    $punchedInUtc = Carbon::parse((string) $punch->punched_in_at, 'UTC')->utc();
                    $punchedInLocal = $punchedInUtc->copy()->setTimezone($tz);

                    $shiftId = (string) ($punch->office_shift_id ?: ($emp?->office_shift_id ?? ''));
                    $shift = $shiftId !== '' ? $shifts->get($shiftId) : null;
                    if ($shift === null && $shiftId !== '') {
                        $shift = DB::table('hrm_office_shifts')
                            ->where('tenant_id', $tenantId)
                            ->where('id', $shiftId)
                            ->first();
                        if ($shift) {
                            $shifts->put($shiftId, $shift);
                        }
                    }

                    if ($shift !== null && ! empty($shift->start_time) && ! empty($shift->end_time)) {
                        $window = $attendancePolicy->resolveShiftWindow(
                            $shift,
                            $punchedInLocal,
                            $tz,
                            ! empty($punch->work_date) ? (string) $punch->work_date : null,
                        );
                        $expectedEndUtc = $window['shift_end_utc'];
                        $maxCappedMinutes = $window['expected_shift_minutes'];
                        if ($expectedEndUtc->lessThanOrEqualTo($punchedInUtc)) {
                            $expectedEndUtc = $punchedInUtc->copy()->addMinutes($maxCappedMinutes);
                        }
                    } else {
                        $maxCappedMinutes = max(
                            AttendancePolicyService::DEFAULT_UNASSIGNED_OVERTIME_BASE_MINUTES,
                            (int) $settings['default_min_shift_minutes'],
                        );
                        $expectedEndUtc = $punchedInUtc->copy()->addMinutes($maxCappedMinutes);
                    }

                    $staleCutoffUtc = $expectedEndUtc->copy()->addHours($bufferHours);
                    if ($nowUtc->lessThan($staleCutoffUtc)) {
                        continue;
                    }

                    $workedMinutes = min(
                        $maxCappedMinutes,
                        max(0, (int) round($punchedInUtc->diffInMinutes($expectedEndUtc, false)))
                    );

                    $nextStatus = (string) ($punch->status ?: 'present');
                    if (in_array($nextStatus, ['present', 'late'], true) && $workedMinutes < AttendancePolicyService::HALF_DAY_THRESHOLD_MINUTES) {
                        $nextStatus = 'half_day';
                    }

                    $existingNotes = trim((string) ($punch->notes ?? ''));
                    $autoNote = 'Auto-closed (missed clock-out)';
                    $finalNotes = mb_substr(
                        $existingNotes !== '' ? "{$existingNotes} | {$autoNote}" : $autoNote,
                        0,
                        255
                    );

                    if (! $dryRun) {
                        $updates = [
                            'punched_out_at' => $expectedEndUtc,
                            'status' => $nextStatus,
                            'notes' => $finalNotes,
                            'updated_at' => $nowUtc,
                        ];
                        if ($hasAutoCheckoutCols) {
                            $updates['worked_minutes'] = $workedMinutes;
                            $updates['overtime_minutes'] = 0;
                            $updates['auto_checked_out'] = true;
                        }

                        $affected = DB::table('attendance_punches')
                            ->where('id', $punch->id)
                            ->whereNull('punched_out_at')
                            ->update($updates);

                        if ($affected > 0) {
                            $closedCount++;
                            AuditLog::write(
                                $tenantId,
                                null,
                                'attendance.auto_checkout',
                                (string) $punch->id,
                                [
                                    'user_id' => (string) $punch->user_id,
                                    'employee_id' => $punch->employee_id ? (string) $punch->employee_id : null,
                                    'store_id' => (string) $store->id,
                                    'punched_out_at' => IsoTime::toIso($expectedEndUtc),
                                    'worked_minutes' => $workedMinutes,
                                ]
                            );
                        }
                    } else {
                        $closedCount++;
                    }
                }
            });
        }

        $prefix = $dryRun ? '[DRY RUN] ' : '';
        $this->info("{$prefix}Scanned {$scannedCount} open attendance punch(es); auto-checked out {$closedCount} stale punch(es).");

        return self::SUCCESS;
    }
}
