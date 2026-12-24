<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('fleet_gps_devices')) {
            Schema::create('fleet_gps_devices', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('vehicle_id')->nullable();
                $table->string('imei', 32);
                $table->string('serial_number', 64)->nullable();
                $table->string('device_model', 80)->nullable();
                $table->string('sim_msisdn', 32)->nullable();
                $table->string('sim_iccid', 32)->nullable();
                // traccar|osmand|teltonika|concox_gt06|ais140|obd2|fleetx|loconav|generic_webhook|mqtt
                $table->string('provider', 32)->default('traccar');
                // hmac_sha256|device_token|tenant_webhook_imei
                $table->string('auth_mode', 32)->default('device_token');
                $table->char('ingest_token_hash', 64)->nullable();
                $table->text('webhook_secret_encrypted')->nullable();
                $table->boolean('has_ignition_sensor')->default(false);
                $table->boolean('has_temp_sensor')->default(false);
                $table->boolean('has_fuel_sensor')->default(false);
                $table->boolean('has_door_sensor')->default(false);
                $table->boolean('has_obd2')->default(false);
                // provisioned|online|offline|tampered|disabled
                $table->string('status', 24)->default('provisioned');
                $table->timestamp('last_seen_at')->nullable();
                $table->string('last_ip', 45)->nullable();
                $table->decimal('last_battery_v', 5, 2)->nullable();
                $table->decimal('last_ext_power_v', 5, 2)->nullable();
                $table->unsignedSmallInteger('last_gsm_signal_pct')->nullable();
                $table->unsignedSmallInteger('last_satellites')->nullable();
                $table->string('firmware_version', 64)->nullable();
                $table->json('last_raw_payload')->nullable();
                $table->softDeletes();
                $table->timestamps();

                $table->index(['tenant_id', 'status'], 'fleet_gps_devices_tenant_status_idx');
                $table->index(['tenant_id', 'vehicle_id'], 'fleet_gps_devices_tenant_vehicle_idx');
                $table->index(['ingest_token_hash'], 'fleet_gps_devices_token_hash_idx');
                $table->index(['imei'], 'fleet_gps_devices_imei_idx');
            });

            if (DB::getDriverName() === 'pgsql') {
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS fleet_gps_devices_imei_active_uniq ON fleet_gps_devices (imei) WHERE deleted_at IS NULL');
            }
        }

        if (Schema::hasTable('fleet_vehicles')) {
            Schema::table('fleet_vehicles', function (Blueprint $table): void {
                if (! Schema::hasColumn('fleet_vehicles', 'is_cold_chain')) {
                    $table->boolean('is_cold_chain')->default(false);
                }
                if (! Schema::hasColumn('fleet_vehicles', 'target_temp_min_c')) {
                    $table->decimal('target_temp_min_c', 5, 2)->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'target_temp_max_c')) {
                    $table->decimal('target_temp_max_c', 5, 2)->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'speed_limit_kmh')) {
                    $table->unsignedSmallInteger('speed_limit_kmh')->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'telemetry_priority')) {
                    $table->string('telemetry_priority', 24)->default('hardware_primary');
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_telemetry_source')) {
                    $table->string('last_telemetry_source', 24)->default('none');
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_hardware_gps_at')) {
                    $table->timestamp('last_hardware_gps_at')->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_driver_gps_at')) {
                    $table->timestamp('last_driver_gps_at')->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_ignition_on')) {
                    $table->boolean('last_ignition_on')->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_temp_c')) {
                    $table->decimal('last_temp_c', 5, 2)->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_door_open')) {
                    $table->boolean('last_door_open')->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_odometer_km')) {
                    $table->decimal('last_odometer_km', 10, 2)->nullable();
                }
                if (! Schema::hasColumn('fleet_vehicles', 'last_battery_v')) {
                    $table->decimal('last_battery_v', 5, 2)->nullable();
                }
            });
        }

        if (Schema::hasTable('fleet_telemetry_logs')) {
            Schema::table('fleet_telemetry_logs', function (Blueprint $table): void {
                if (! Schema::hasColumn('fleet_telemetry_logs', 'device_id')) {
                    $table->uuid('device_id')->nullable()->index('fleet_telemetry_device_idx');
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'source')) {
                    $table->string('source', 24)->default('driver_app');
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'ignition_on')) {
                    $table->boolean('ignition_on')->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'temp_c')) {
                    $table->decimal('temp_c', 5, 2)->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'door_open')) {
                    $table->boolean('door_open')->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'odometer_km')) {
                    $table->decimal('odometer_km', 10, 2)->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'battery_v')) {
                    $table->decimal('battery_v', 5, 2)->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'satellites')) {
                    $table->unsignedSmallInteger('satellites')->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'gsm_signal_pct')) {
                    $table->unsignedSmallInteger('gsm_signal_pct')->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'event_code')) {
                    $table->string('event_code', 48)->nullable();
                }
                if (! Schema::hasColumn('fleet_telemetry_logs', 'attributes')) {
                    $table->json('attributes')->nullable();
                }
            });

            if (in_array(DB::getDriverName(), ['pgsql', 'sqlite'], true)) {
                DB::statement('CREATE INDEX IF NOT EXISTS fleet_telemetry_tenant_trip_time_idx ON fleet_telemetry_logs (tenant_id, trip_id, recorded_at)');
            } else {
                Schema::table('fleet_telemetry_logs', function (Blueprint $table): void {
                    $table->index(['tenant_id', 'trip_id', 'recorded_at'], 'fleet_telemetry_tenant_trip_time_idx');
                });
            }
        }

        if (! Schema::hasTable('fleet_geofences')) {
            Schema::create('fleet_geofences', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id')->nullable();
                $table->string('name', 120);
                // depot|warehouse|delivery_zone|restricted|customer_hub
                $table->string('zone_type', 32)->default('delivery_zone');
                // circle|polygon
                $table->string('shape', 16)->default('circle');
                $table->decimal('center_lat', 10, 7)->nullable();
                $table->decimal('center_lng', 10, 7)->nullable();
                $table->unsignedInteger('radius_m')->nullable();
                $table->json('polygon_coords')->nullable();
                $table->boolean('alert_on_enter')->default(true);
                $table->boolean('alert_on_exit')->default(true);
                $table->boolean('is_active')->default(true);
                $table->json('applies_to_vehicle_ids')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'is_active'], 'fleet_geofences_tenant_active_idx');
            });
        }

        if (! Schema::hasTable('fleet_alerts')) {
            Schema::create('fleet_alerts', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('vehicle_id');
                $table->uuid('device_id')->nullable();
                $table->uuid('trip_id')->nullable();
                $table->uuid('driver_id')->nullable();
                // overspeed|geofence_enter|geofence_exit|temp_breach_high|temp_breach_low|door_open_breach|gps_offline|power_cut_tamper|sos_panic|harsh_braking|unauthorized_movement|eta_delayed
                $table->string('alert_type', 40);
                // info|warning|critical
                $table->string('severity', 16)->default('warning');
                $table->string('title', 180);
                $table->text('message')->nullable();
                $table->decimal('lat', 10, 7)->nullable();
                $table->decimal('lng', 10, 7)->nullable();
                $table->decimal('metric_value', 12, 2)->nullable();
                $table->decimal('threshold_value', 12, 2)->nullable();
                // open|acknowledged|resolved
                $table->string('status', 24)->default('open');
                $table->uuid('acknowledged_by')->nullable();
                $table->timestamp('acknowledged_at')->nullable();
                $table->timestamp('resolved_at')->nullable();
                $table->json('metadata')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'status', 'created_at'], 'fleet_alerts_tenant_status_created_idx');
                $table->index(['tenant_id', 'vehicle_id', 'alert_type'], 'fleet_alerts_tenant_vehicle_type_idx');
            });
        }

        if (DB::getDriverName() === 'pgsql') {
            foreach (['fleet_gps_devices', 'fleet_geofences', 'fleet_alerts'] as $tbl) {
                if (Schema::hasTable($tbl)) {
                    RlsHelper::enableRls($tbl);
                }
            }
        }
    }

    public function down(): void
    {
        if (in_array(DB::getDriverName(), ['pgsql', 'sqlite'], true)) {
            DB::statement('DROP INDEX IF EXISTS fleet_telemetry_tenant_trip_time_idx');
        }
        Schema::dropIfExists('fleet_alerts');
        Schema::dropIfExists('fleet_geofences');
        Schema::dropIfExists('fleet_gps_devices');
    }
};
