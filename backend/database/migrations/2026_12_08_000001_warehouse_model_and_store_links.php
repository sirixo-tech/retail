<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('warehouse_store_links')) {
            Schema::create('warehouse_store_links', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('warehouse_id')->index();
                $table->uuid('store_id')->index();
                $table->unsignedSmallInteger('priority')->default(1);
                $table->boolean('is_default')->default(false);
                $table->timestamps();

                $table->unique(['tenant_id', 'warehouse_id', 'store_id'], 'wh_store_links_tenant_wh_store_uq');
            });
        }

        if (! Schema::hasColumn('stores', 'auto_approve_transfers')) {
            Schema::table('stores', function (Blueprint $table) {
                $table->boolean('auto_approve_transfers')->default(false)->after('accepts_online_orders');
            });
        }

        // Backfill warehouse_store_links from legacy linked_store_id, primary_warehouse_id, secondary_warehouse_id
        if (Schema::hasTable('stores')) {
            $stores = DB::table('stores')->get();
            foreach ($stores as $s) {
                $role = ($s->location_role === 'dark_store') ? 'warehouse' : ($s->location_role ?: 'store');
                $settings = is_string($s->settings) ? json_decode($s->settings, true) : (array) ($s->settings ?? []);

                if ($role === 'warehouse') {
                    $linkedStoreId = $s->linked_store_id ?? ($settings['linked_store_id'] ?? null);
                    if ($linkedStoreId) {
                        DB::table('warehouse_store_links')->insertOrIgnore([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $s->tenant_id,
                            'warehouse_id' => $s->id,
                            'store_id' => $linkedStoreId,
                            'priority' => 1,
                            'is_default' => true,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                    // Strip legacy warehouse_kind / operator_name / linked_store_id from JSON settings
                    if (is_array($settings)) {
                        unset($settings['warehouse_kind'], $settings['operator_name'], $settings['linked_store_id']);
                        DB::table('stores')->where('id', $s->id)->update([
                            'location_role' => 'warehouse',
                            'settings' => json_encode($settings),
                        ]);
                    }
                } else {
                    if (! empty($s->primary_warehouse_id)) {
                        DB::table('warehouse_store_links')->insertOrIgnore([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $s->tenant_id,
                            'warehouse_id' => $s->primary_warehouse_id,
                            'store_id' => $s->id,
                            'priority' => 1,
                            'is_default' => true,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                    if (! empty($s->secondary_warehouse_id)) {
                        DB::table('warehouse_store_links')->insertOrIgnore([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $s->tenant_id,
                            'warehouse_id' => $s->secondary_warehouse_id,
                            'store_id' => $s->id,
                            'priority' => 2,
                            'is_default' => false,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }
            }
        }

        // Migrate tenants.settings.profile.online_fulfillment_source away from removed warehouse_then_store mode
        if (Schema::hasTable('tenants')) {
            $tenants = DB::table('tenants')->get(['id', 'settings']);
            foreach ($tenants as $t) {
                $settings = is_string($t->settings) ? json_decode($t->settings, true) : (array) ($t->settings ?? []);
                if (! is_array($settings)) {
                    continue;
                }
                $src = $settings['profile']['online_fulfillment_source'] ?? null;
                if (in_array($src, ['warehouse_then_store', 'dark_store_then_store', 'dark_stores'], true)) {
                    $hasEligibleWh = DB::table('stores')
                        ->where('tenant_id', $t->id)
                        ->whereNull('deleted_at')
                        ->where('status', 'active')
                        ->whereIn('location_role', ['warehouse', 'dark_store'])
                        ->where('accepts_online_orders', true)
                        ->exists();
                    $settings['profile']['online_fulfillment_source'] = $hasEligibleWh ? 'warehouses' : 'stores';
                    DB::table('tenants')->where('id', $t->id)->update(['settings' => json_encode($settings)]);
                }
            }
        }

        // Drop indexes before dropping columns (required on SQLite & clean on Postgres)
        foreach (['stores_warehouse_kind_index', 'stores_linked_store_id_index', 'stores_primary_warehouse_id_index', 'stores_secondary_warehouse_id_index'] as $idx) {
            if (in_array(DB::getDriverName(), ['sqlite', 'pgsql'], true)) {
                DB::statement("DROP INDEX IF EXISTS \"{$idx}\"");
            } else {
                try {
                    Schema::table('stores', fn (Blueprint $t) => $t->dropIndex($idx));
                } catch (Throwable) {
                    // Index may not exist on fresh/partial schemas
                }
            }
        }

        // Drop legacy warehouse_kind & 1:1 link columns cleanly
        Schema::table('stores', function (Blueprint $table) {
            foreach (['warehouse_kind', 'linked_store_id', 'primary_warehouse_id', 'secondary_warehouse_id'] as $col) {
                if (Schema::hasColumn('stores', $col)) {
                    $table->dropColumn($col);
                }
            }
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('ALTER TABLE warehouse_store_links ENABLE ROW LEVEL SECURITY');
            DB::statement('DROP POLICY IF EXISTS tenant_isolation ON warehouse_store_links');
            DB::statement("CREATE POLICY tenant_isolation ON warehouse_store_links USING (tenant_id::text = current_setting('app.current_tenant_id', true))");
        }
    }

    public function down(): void
    {
        Schema::table('stores', function (Blueprint $table) {
            if (! Schema::hasColumn('stores', 'warehouse_kind')) {
                $table->string('warehouse_kind', 24)->nullable();
            }
            if (! Schema::hasColumn('stores', 'linked_store_id')) {
                $table->uuid('linked_store_id')->nullable();
            }
            if (! Schema::hasColumn('stores', 'primary_warehouse_id')) {
                $table->uuid('primary_warehouse_id')->nullable();
            }
            if (! Schema::hasColumn('stores', 'secondary_warehouse_id')) {
                $table->uuid('secondary_warehouse_id')->nullable();
            }
            if (Schema::hasColumn('stores', 'auto_approve_transfers')) {
                $table->dropColumn('auto_approve_transfers');
            }
        });

        if (Schema::hasTable('warehouse_store_links')) {
            $links = DB::table('warehouse_store_links')->orderBy('priority')->get();
            foreach ($links as $link) {
                DB::table('stores')
                    ->where('id', $link->warehouse_id)
                    ->whereNull('linked_store_id')
                    ->update(['linked_store_id' => $link->store_id, 'warehouse_kind' => 'in_house']);
            }
            Schema::dropIfExists('warehouse_store_links');
        }
    }
};
