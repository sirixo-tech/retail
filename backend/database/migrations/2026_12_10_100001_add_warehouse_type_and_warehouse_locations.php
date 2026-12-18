<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('stores') && ! Schema::hasColumn('stores', 'warehouse_type')) {
            Schema::table('stores', function (Blueprint $table) {
                $table->string('warehouse_type', 32)->nullable()->after('location_role');
                $table->index('warehouse_type', 'stores_warehouse_type_idx');
            });

            // Backfill canonical warehouse_type for existing warehouse records:
            // - Linked to a store via warehouse_store_links (or linked_store_id) => 'in_store_hub'
            // - Standalone / previously outsourced warehouse => 'warehouse'
            $linkedWarehouseIds = [];
            if (Schema::hasTable('warehouse_store_links')) {
                $linkedWarehouseIds = DB::table('warehouse_store_links')
                    ->distinct()
                    ->pluck('warehouse_id')
                    ->filter()
                    ->map(fn ($id) => (string) $id)
                    ->all();
            }

            if ($linkedWarehouseIds !== []) {
                DB::table('stores')
                    ->whereIn('id', $linkedWarehouseIds)
                    ->whereIn('location_role', ['warehouse', 'dark_store'])
                    ->update(['warehouse_type' => 'in_store_hub']);
            }

            if (Schema::hasColumn('stores', 'linked_store_id')) {
                DB::table('stores')
                    ->whereIn('location_role', ['warehouse', 'dark_store'])
                    ->whereNotNull('linked_store_id')
                    ->whereNull('warehouse_type')
                    ->update(['warehouse_type' => 'in_store_hub']);
            }

            DB::table('stores')
                ->whereIn('location_role', ['warehouse', 'dark_store'])
                ->whereNull('warehouse_type')
                ->update(['warehouse_type' => 'warehouse']);
        }

        if (! Schema::hasTable('warehouse_locations')) {
            Schema::create('warehouse_locations', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->string('zone', 40)->nullable();
                $table->string('aisle', 40)->nullable();
                $table->string('rack', 40)->nullable();
                $table->string('shelf', 40)->nullable();
                $table->string('bin', 40)->nullable();
                $table->string('code', 80);
                $table->string('name', 120)->nullable();
                $table->string('location_type', 32)->default('storage'); // receiving | storage | pick_face | packing | staging | quarantine | dispatch | returns
                $table->decimal('max_capacity_units', 14, 3)->nullable();
                $table->boolean('is_default_pick')->default(false);
                $table->boolean('is_active')->default(true);
                $table->integer('sort_order')->default(0);
                $table->text('notes')->nullable();
                $table->timestamps();

                $table->unique(['store_id', 'code'], 'wh_locations_store_code_uniq');
                $table->index('tenant_id', 'wh_locations_tenant_idx');
                $table->index('store_id', 'wh_locations_store_idx');
                $table->index(['tenant_id', 'store_id', 'is_active'], 'wh_locations_tenant_store_active_idx');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('warehouse_locations');

        if (Schema::hasTable('stores') && Schema::hasColumn('stores', 'warehouse_type')) {
            Schema::table('stores', function (Blueprint $table) {
                $table->dropIndex('stores_warehouse_type_idx');
                $table->dropColumn('warehouse_type');
            });
        }
    }
};
