<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class PruneFleetTelemetry extends Command
{
    protected $signature = 'fleet:prune-telemetry {--days=7 : Retain fleet telemetry logs newer than this many days}';

    protected $description = 'Prune fleet GPS telemetry breadcrumb logs older than the configured retention window';

    public function handle(): int
    {
        if (! Schema::hasTable('fleet_telemetry_logs')) {
            $this->info('fleet_telemetry_logs table does not exist; skipping.');

            return self::SUCCESS;
        }

        $days = max(1, (int) $this->option('days'));
        $cutoff = now()->subDays($days);

        $deleted = (int) app(TenantContext::class)->withoutTenantScope(function () use ($cutoff): int {
            return DB::table('fleet_telemetry_logs')
                ->where('recorded_at', '<', $cutoff)
                ->delete();
        });

        $this->info("Pruned {$deleted} fleet telemetry log(s) older than {$days} day(s).");

        return self::SUCCESS;
    }
}
