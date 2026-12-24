<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Fleet\Services\FleetAlertEvaluatorService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Schema;

class CheckOfflineFleetDevices extends Command
{
    protected $signature = 'fleet:check-offline-devices {--minutes=5 : Mark online devices offline after N minutes without heartbeat}';

    protected $description = 'Mark silent Fleet GPS hardware devices offline and emit gps_offline alerts for active vehicles';

    public function handle(TenantContext $tenantContext, FleetAlertEvaluatorService $alertEvaluator): int
    {
        if (! Schema::hasTable('fleet_gps_devices')) {
            return self::SUCCESS;
        }

        $thresholdMinutes = max(1, (int) $this->option('minutes'));
        $cutoff = now()->subMinutes($thresholdMinutes);
        $markedOffline = 0;
        $alertsCreated = 0;

        $tenantIds = $tenantContext->withoutTenantScope(static function () use ($cutoff): array {
            return FleetGpsDevice::query()
                ->where('status', 'online')
                ->where(function ($q) use ($cutoff): void {
                    $q->whereNull('last_seen_at')->orWhere('last_seen_at', '<', $cutoff);
                })
                ->distinct()
                ->pluck('tenant_id')
                ->map(static fn ($id): string => (string) $id)
                ->all();
        });

        foreach ($tenantIds as $tenantId) {
            $tenantContext->actingAsTenant($tenantId, function () use ($tenantId, $cutoff, $thresholdMinutes, $alertEvaluator, &$markedOffline, &$alertsCreated): void {
                $staleDevices = FleetGpsDevice::query()
                    ->where('tenant_id', $tenantId)
                    ->where('status', 'online')
                    ->where(function ($q) use ($cutoff): void {
                        $q->whereNull('last_seen_at')->orWhere('last_seen_at', '<', $cutoff);
                    })
                    ->get();

                foreach ($staleDevices as $device) {
                    $device->status = 'offline';
                    $device->save();
                    $markedOffline++;

                    if ($device->vehicle_id) {
                        $vehicle = FleetVehicle::query()
                            ->where('tenant_id', $tenantId)
                            ->where('id', $device->vehicle_id)
                            ->first();
                        if ($vehicle) {
                            $activeTrip = Schema::hasTable('fleet_trips')
                                ? FleetTrip::query()
                                    ->where('tenant_id', $tenantId)
                                    ->where('vehicle_id', $vehicle->id)
                                    ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
                                    ->latest('created_at')
                                    ->first()
                                : null;

                            if ($activeTrip || in_array($vehicle->status, ['in_transit', 'delayed'], true)) {
                                $alert = $alertEvaluator->emitOfflineAlert($vehicle, $device, $activeTrip, $thresholdMinutes);
                                if ($alert !== null) {
                                    $alertsCreated++;
                                }
                            }
                        }
                    }
                }
            });
        }

        $this->info("Checked fleet GPS heartbeats: {$markedOffline} marked offline, {$alertsCreated} alerts created.");

        return self::SUCCESS;
    }
}
