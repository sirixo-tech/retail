<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('orders')) {
            if (! Schema::hasColumn('orders', 'packing_status')) {
                Schema::table('orders', function (Blueprint $table): void {
                    $table->string('packing_status', 24)->default('new')->index();
                });
            }
            if (Schema::hasColumn('orders', 'kitchen_status')) {
                DB::table('orders')
                    ->whereNotNull('kitchen_status')
                    ->update(['packing_status' => DB::raw('kitchen_status')]);

                if (DB::getDriverName() === 'pgsql') {
                    DB::statement('DROP INDEX IF EXISTS "orders_kitchen_status_index"');
                } else {
                    try {
                        Schema::table('orders', function (Blueprint $table): void {
                            $table->dropIndex('orders_kitchen_status_index');
                        });
                    } catch (Throwable) {
                    }
                }

                Schema::table('orders', function (Blueprint $table): void {
                    $table->dropColumn('kitchen_status');
                });
            }
        }

        if (Schema::hasTable('sales')) {
            if (! Schema::hasColumn('sales', 'packing_status')) {
                Schema::table('sales', function (Blueprint $table): void {
                    $table->string('packing_status', 24)->default('new');
                });
            }
            if (Schema::hasColumn('sales', 'kitchen_status')) {
                DB::table('sales')
                    ->whereNotNull('kitchen_status')
                    ->update(['packing_status' => DB::raw('kitchen_status')]);

                Schema::table('sales', function (Blueprint $table): void {
                    $table->dropColumn('kitchen_status');
                });
            }
        }

        if (Schema::hasTable('platform_module_states')) {
            DB::table('platform_module_states')->where('module_key', 'kitchen')->delete();
        }
        if (Schema::hasTable('tenant_module_overrides')) {
            DB::table('tenant_module_overrides')->where('module_key', 'kitchen')->delete();
        }
        if (Schema::hasTable('features')) {
            $featureIds = DB::table('features')->where('key', 'module.kitchen')->pluck('id');
            if ($featureIds->isNotEmpty() && Schema::hasTable('plan_features')) {
                DB::table('plan_features')->whereIn('feature_id', $featureIds)->delete();
            }
            DB::table('features')->where('key', 'module.kitchen')->delete();
        }

        Schema::dropIfExists('vendor_catalog_requests');
        Schema::dropIfExists('vendor_payments');
        Schema::dropIfExists('vendors');
        Schema::dropIfExists('shelf_replenishment_tasks');
        Schema::dropIfExists('shelf_stock_locations');

        if (Schema::hasTable('suppliers')) {
            $dropSupplierCols = array_values(array_filter(
                [
                    'commission_mode',
                    'commission_bps',
                    'commission_fixed_paise',
                    'category_commission_rules',
                    'is_consignment',
                    'settlement_cycle',
                    'consignment_terms',
                    'vendor_id',
                ],
                fn (string $col): bool => Schema::hasColumn('suppliers', $col),
            ));
            if ($dropSupplierCols !== []) {
                Schema::table('suppliers', function (Blueprint $table) use ($dropSupplierCols): void {
                    $table->dropColumn($dropSupplierCols);
                });
            }
        }

        foreach (['store_items', 'stock_balances', 'stock_ledger_entries'] as $tableName) {
            if (! Schema::hasTable($tableName)) {
                continue;
            }
            $cols = array_values(array_filter(
                ['ownership_class', 'vendor_id'],
                fn (string $col): bool => Schema::hasColumn($tableName, $col),
            ));
            if ($cols !== []) {
                foreach ($cols as $col) {
                    $indexName = "{$tableName}_{$col}_index";
                    if (DB::getDriverName() === 'pgsql') {
                        DB::statement("DROP INDEX IF EXISTS \"{$indexName}\"");
                    } else {
                        try {
                            Schema::table($tableName, function (Blueprint $table) use ($indexName): void {
                                $table->dropIndex($indexName);
                            });
                        } catch (Throwable) {
                        }
                    }
                }
                Schema::table($tableName, function (Blueprint $table) use ($cols): void {
                    $table->dropColumn($cols);
                });
            }
        }
    }

    public function down(): void
    {
        // Forward-only cleanup migration.
    }
};
