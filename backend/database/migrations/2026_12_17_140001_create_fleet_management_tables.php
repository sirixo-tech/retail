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
        if (! Schema::hasTable('fleet_vehicles')) {
            Schema::create('fleet_vehicles', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('home_store_id')->nullable();
                $table->string('code', 32); // e.g. KA-01-284, VH-284
                $table->string('registration_number', 40)->nullable();
                $table->string('name', 120); // e.g. Tata Ace Gold #1
                // two_wheeler | ev_three_wheeler | cargo_van | mini_truck | box_truck | heavy_truck | reefer_truck
                $table->string('vehicle_type', 32)->default('box_truck');
                $table->string('color_hex', 16)->default('#6D28D9');
                $table->decimal('max_load_kg', 10, 2)->default(1000.00);
                // petrol | diesel | cng | electric
                $table->string('fuel_type', 20)->default('diesel');
                $table->unsignedTinyInteger('fuel_level_pct')->default(85);
                $table->uuid('assigned_driver_id')->nullable(); // staff_profiles.id
                // idle | in_transit | delayed | maintenance | inactive
                $table->string('status', 24)->default('idle');
                $table->decimal('last_lat', 10, 7)->nullable();
                $table->decimal('last_lng', 10, 7)->nullable();
                $table->decimal('last_heading_deg', 6, 2)->nullable();
                $table->decimal('last_speed_kmh', 6, 2)->default(0.00);
                $table->timestamp('last_telemetry_at')->nullable();
                $table->date('insurance_expires_on')->nullable();
                $table->string('rc_number', 64)->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();
                $table->softDeletes();

                $table->unique(['tenant_id', 'code'], 'fleet_vehicles_tenant_code_uniq');
                $table->index(['tenant_id', 'status'], 'fleet_vehicles_tenant_status_idx');
                $table->index(['tenant_id', 'assigned_driver_id'], 'fleet_vehicles_tenant_driver_idx');
                $table->index(['tenant_id', 'home_store_id'], 'fleet_vehicles_tenant_home_store_idx');
            });
        }

        if (! Schema::hasTable('fleet_trips')) {
            Schema::create('fleet_trips', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('origin_store_id')->nullable();
                $table->uuid('vehicle_id');
                $table->uuid('driver_id')->nullable(); // staff_profiles.id
                $table->string('trip_number', 40);
                // customer_delivery | branch_replenishment | mixed
                $table->string('trip_kind', 32)->default('customer_delivery');
                // planned | in_transit | delayed | on_hold | completed | cancelled
                $table->string('status', 24)->default('planned');
                $table->decimal('total_load_kg', 10, 2)->default(0.00);
                $table->decimal('total_distance_km', 8, 2)->default(0.00);
                $table->decimal('remaining_distance_km', 8, 2)->default(0.00);
                $table->timestamp('planned_start_at')->nullable();
                $table->timestamp('started_at')->nullable();
                $table->timestamp('eta_at')->nullable();
                $table->timestamp('completed_at')->nullable();
                $table->text('route_polyline')->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();

                $table->foreign('vehicle_id')->references('id')->on('fleet_vehicles')->cascadeOnDelete();
                $table->unique(['tenant_id', 'trip_number'], 'fleet_trips_tenant_number_uniq');
                $table->index(['tenant_id', 'status', 'created_at'], 'fleet_trips_tenant_status_created_idx');
                $table->index(['tenant_id', 'vehicle_id', 'status'], 'fleet_trips_tenant_vehicle_status_idx');
                $table->index(['tenant_id', 'driver_id', 'status'], 'fleet_trips_tenant_driver_status_idx');
            });
        }

        if (! Schema::hasTable('fleet_trip_stops')) {
            Schema::create('fleet_trip_stops', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('trip_id');
                $table->unsignedSmallInteger('sequence')->default(1);
                // hub_pickup | customer_order | branch_transfer | org_indent
                $table->string('stop_type', 28)->default('customer_order');
                $table->uuid('order_id')->nullable();
                $table->uuid('stock_transfer_id')->nullable();
                $table->uuid('store_id')->nullable();
                $table->string('label', 160);
                $table->string('address', 320)->nullable();
                $table->decimal('lat', 10, 7)->nullable();
                $table->decimal('lng', 10, 7)->nullable();
                $table->decimal('load_kg', 10, 2)->default(0.00);
                // pending | en_route | arrived | completed | delayed | skipped | on_hold
                $table->string('status', 24)->default('pending');
                $table->timestamp('eta_at')->nullable();
                $table->timestamp('arrived_at')->nullable();
                $table->timestamp('completed_at')->nullable();
                $table->string('delay_reason', 240)->nullable();
                $table->string('pod_photo_url', 500)->nullable();
                $table->timestamps();

                $table->foreign('trip_id')->references('id')->on('fleet_trips')->cascadeOnDelete();
                $table->index(['trip_id', 'sequence'], 'fleet_trip_stops_trip_seq_idx');
                $table->index(['tenant_id', 'order_id'], 'fleet_trip_stops_tenant_order_idx');
                $table->index(['tenant_id', 'stock_transfer_id'], 'fleet_trip_stops_tenant_transfer_idx');
            });
        }

        if (! Schema::hasTable('fleet_telemetry_logs')) {
            Schema::create('fleet_telemetry_logs', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('vehicle_id');
                $table->uuid('trip_id')->nullable();
                $table->uuid('driver_id')->nullable();
                $table->decimal('lat', 10, 7);
                $table->decimal('lng', 10, 7);
                $table->decimal('speed_kmh', 6, 2)->default(0.00);
                $table->decimal('heading_deg', 6, 2)->nullable();
                $table->unsignedTinyInteger('fuel_level_pct')->nullable();
                $table->decimal('accuracy_m', 7, 2)->nullable();
                $table->timestamp('recorded_at')->useCurrent();

                $table->foreign('vehicle_id')->references('id')->on('fleet_vehicles')->cascadeOnDelete();
                $table->index(['tenant_id', 'vehicle_id', 'recorded_at'], 'fleet_telemetry_tenant_vehicle_time_idx');
                $table->index(['recorded_at'], 'fleet_telemetry_recorded_at_idx');
            });
        }

        if (DB::getDriverName() === 'pgsql') {
            foreach (['fleet_vehicles', 'fleet_trips', 'fleet_trip_stops', 'fleet_telemetry_logs'] as $tbl) {
                if (Schema::hasTable($tbl)) {
                    RlsHelper::enableRls($tbl);
                }
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('fleet_telemetry_logs');
        Schema::dropIfExists('fleet_trip_stops');
        Schema::dropIfExists('fleet_trips');
        Schema::dropIfExists('fleet_vehicles');
    }
};
