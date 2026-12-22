<?php

namespace App\Console\Commands;

use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class AggregateDailyMetrics extends Command
{
    protected $signature = 'reports:aggregate-daily {--date= : Specific date (YYYY-MM-DD) to aggregate; defaults to yesterday}';

    protected $description = 'Store daily bill count and sales total per store';

    public function handle(TenantContext $tenantContext): int
    {
        $dateOption = trim((string) ($this->option('date') ?? ''));
        $hasStoreTz = Schema::hasColumn('stores', 'timezone');

        $stores = $tenantContext->withoutTenantScope(fn () => DB::table('stores')
            ->whereNull('deleted_at')
            ->get($hasStoreTz ? ['id', 'tenant_id', 'timezone'] : ['id', 'tenant_id']));

        foreach ($stores as $store) {
            $storeTz = $this->resolveStoreTimezone($store->timezone ?? null);
            $tenantContext->actingAsTenant((string) $store->tenant_id, function () use ($store, $dateOption, $storeTz): void {
                if ($dateOption !== '') {
                    $explicitDate = Carbon::parse($dateOption, $storeTz);
                    $this->aggregateDateForStore($store, $explicitDate, $storeTz);

                    return;
                }

                // F-30: Bucket daily sales strictly in the store's local timezone (default Asia/Kolkata) converted to UTC
                $today = now($storeTz);
                $todayStats = $this->queryDayStats($store, $today, $storeTz);
                if ($todayStats['bills'] > 0) {
                    $this->upsertMetric($store, $today->toDateString(), $todayStats['bills'], $todayStats['sales_paise']);
                }

                $this->aggregateDateForStore($store, $today->copy()->subDay(), $storeTz);
            });
        }

        $this->info('Daily metrics stored.');

        return self::SUCCESS;
    }

    private function aggregateDateForStore(object $store, Carbon $day, string $storeTz): void
    {
        $stats = $this->queryDayStats($store, $day, $storeTz);
        $this->upsertMetric($store, $day->toDateString(), $stats['bills'], $stats['sales_paise']);
    }

    /**
     * @return array{bills: int, sales_paise: int}
     */
    private function queryDayStats(object $store, Carbon $day, string $storeTz): array
    {
        $startUtc = $day->copy()->timezone($storeTz)->startOfDay()->utc();
        $endUtc = $day->copy()->timezone($storeTz)->endOfDay()->utc();

        $query = DB::table('sales')
            ->where('tenant_id', $store->tenant_id)
            ->where('store_id', $store->id)
            ->where('status', '!=', 'voided')
            ->whereBetween('created_at', [$startUtc, $endUtc]);

        return [
            'bills' => (clone $query)->count(),
            'sales_paise' => (int) (clone $query)->sum('total_paise'),
        ];
    }

    private function resolveStoreTimezone(?string $raw): string
    {
        $tz = trim((string) ($raw ?? ''));
        if ($tz === '') {
            return 'Asia/Kolkata';
        }
        try {
            new \DateTimeZone($tz);

            return $tz;
        } catch (\Throwable) {
            return 'Asia/Kolkata';
        }
    }

    private function upsertMetric(object $store, string $metricDate, int $bills, int $salesPaise): void
    {
        $existingId = DB::table('daily_store_metrics')
            ->where('store_id', $store->id)
            ->where('metric_date', $metricDate)
            ->value('id');

        $now = now();
        if ($existingId !== null) {
            DB::table('daily_store_metrics')
                ->where('id', $existingId)
                ->update([
                    'bills' => $bills,
                    'sales_paise' => $salesPaise,
                    'updated_at' => $now,
                ]);
        } else {
            DB::table('daily_store_metrics')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'metric_date' => $metricDate,
                'bills' => $bills,
                'sales_paise' => $salesPaise,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }
    }
}
