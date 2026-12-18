<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('stores')) {
            Schema::table('stores', function (Blueprint $table): void {
                if (! Schema::hasColumn('stores', 'service_radius_km')) {
                    $table->decimal('service_radius_km', 6, 2)->nullable()->after('lng');
                }
                if (! Schema::hasColumn('stores', 'serviceable_pincodes')) {
                    $table->json('serviceable_pincodes')->nullable()->after('service_radius_km');
                }
                if (! Schema::hasColumn('stores', 'max_concurrent_orders')) {
                    $table->unsignedInteger('max_concurrent_orders')->nullable()->after('serviceable_pincodes');
                }
                if (! Schema::hasColumn('stores', 'online_routing_priority')) {
                    $table->unsignedSmallInteger('online_routing_priority')->default(100)->after('max_concurrent_orders');
                }
            });

            // Backfill any legacy warehouse delivery_radius_km / serviceable_pincodes stored in stores.settings JSON
            DB::table('stores')->whereNotNull('settings')->orderBy('id')->chunk(200, function ($rows): void {
                foreach ($rows as $row) {
                    $settings = is_string($row->settings)
                        ? (json_decode($row->settings, true) ?: [])
                        : (is_array($row->settings) ? $row->settings : []);
                    $wh = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];

                    $update = [];
                    if ($row->service_radius_km === null && isset($wh['delivery_radius_km']) && is_numeric($wh['delivery_radius_km']) && (float) $wh['delivery_radius_km'] > 0) {
                        $update['service_radius_km'] = round((float) $wh['delivery_radius_km'], 2);
                    }
                    if ($row->serviceable_pincodes === null && ! empty($wh['serviceable_pincodes'])) {
                        $pins = is_array($wh['serviceable_pincodes'])
                            ? $wh['serviceable_pincodes']
                            : preg_split('/[\s,;]+/', (string) $wh['serviceable_pincodes'], -1, PREG_SPLIT_NO_EMPTY);
                        $cleanPins = array_values(array_unique(array_filter(array_map(
                            static fn ($p): string => trim((string) $p),
                            is_array($pins) ? $pins : []
                        ))));
                        if ($cleanPins !== []) {
                            $update['serviceable_pincodes'] = json_encode($cleanPins);
                        }
                    }
                    if ($update !== []) {
                        DB::table('stores')->where('id', $row->id)->update($update);
                    }
                }
            });

            $driver = DB::getDriverName();
            try {
                if ($driver === 'pgsql' || $driver === 'sqlite') {
                    DB::statement('CREATE INDEX IF NOT EXISTS "stores_tenant_online_routing_idx" ON "stores" ("tenant_id", "status", "accepts_online_orders", "location_role")');
                } else {
                    Schema::table('stores', function (Blueprint $table): void {
                        $table->index(['tenant_id', 'status', 'accepts_online_orders', 'location_role'], 'stores_tenant_online_routing_idx');
                    });
                }
            } catch (Throwable) {
            }
        }

        if (Schema::hasTable('orders') && ! Schema::hasColumn('orders', 'routing_decision_log')) {
            Schema::table('orders', function (Blueprint $table): void {
                $table->json('routing_decision_log')->nullable()->after('allocated_store_id');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('orders') && Schema::hasColumn('orders', 'routing_decision_log')) {
            Schema::table('orders', function (Blueprint $table): void {
                $table->dropColumn('routing_decision_log');
            });
        }

        if (Schema::hasTable('stores')) {
            try {
                Schema::table('stores', function (Blueprint $table): void {
                    $table->dropIndex('stores_tenant_online_routing_idx');
                });
            } catch (Throwable) {
            }

            Schema::table('stores', function (Blueprint $table): void {
                $drop = array_values(array_filter(
                    ['online_routing_priority', 'max_concurrent_orders', 'serviceable_pincodes', 'service_radius_km'],
                    static fn (string $col): bool => Schema::hasColumn('stores', $col)
                ));
                if ($drop !== []) {
                    $table->dropColumn($drop);
                }
            });
        }
    }
};
