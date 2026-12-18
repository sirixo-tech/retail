<?php

namespace App\Console\Commands;

use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class AggregateDailyMetrics extends Command
{
    protected $signature = 'reports:aggregate-daily {--date= : Specific date (YYYY-MM-DD) to aggregate; defaults to yesterday}';

    protected $description = 'Store daily bill count and sales total per store';

    public function handle(TenantContext $tenantContext): int
    {
        $dateOption = trim((string) ($this->option('date') ?? ''));
        $explicitDate = $dateOption !== '' ? Carbon::parse($dateOption) : null;

        $stores = $tenantContext->withoutTenantScope(fn () => DB::table('stores')
            ->whereNull('deleted_at')
            ->get(['id', 'tenant_id']));

        foreach ($stores as $store) {
            $tenantContext->actingAsTenant((string) $store->tenant_id, function () use ($store, $explicitDate): void {
                if ($explicitDate !== null) {
                    $this->aggregateDateForStore($store, $explicitDate);

                    return;
                }

                // When invoked manually mid-day with active today sales (e.g., smoke/manual runs),
                // refresh today's snapshot if bills exist, and always finalize yesterday's full day.
                $today = now();
                $todayStats = $this->queryDayStats($store, $today);
                if ($todayStats['bills'] > 0) {
                    $this->upsertMetric($store, $today->toDateString(), $todayStats['bills'], $todayStats['sales_paise']);
                }

                $this->aggregateDateForStore($store, now()->subDay());
            });
        }

        $this->info('Daily metrics stored.');

        return self::SUCCESS;
    }

    private function aggregateDateForStore(object $store, Carbon $day): void
    {
        $stats = $this->queryDayStats($store, $day);
        $this->upsertMetric($store, $day->toDateString(), $stats['bills'], $stats['sales_paise']);
    }

    /**
     * @return array{bills: int, sales_paise: int}
     */
    private function queryDayStats(object $store, Carbon $day): array
    {
        $start = $day->copy()->startOfDay();
        $end = $day->copy()->endOfDay();

        $query = DB::table('sales')
            ->where('tenant_id', $store->tenant_id)
            ->where('store_id', $store->id)
            ->where('status', '!=', 'voided')
            ->whereBetween('created_at', [$start, $end]);

        return [
            'bills' => (clone $query)->count(),
            'sales_paise' => (int) (clone $query)->sum('total_paise'),
        ];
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
