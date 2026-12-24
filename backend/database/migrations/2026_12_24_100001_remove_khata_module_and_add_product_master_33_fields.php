<?php

declare(strict_types=1);

use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1. Live-DB-safe Khata retirement: hide module.khata feature & detach from plans/overrides
        //    WITHOUT dropping legacy khata_entries / customer_portal_payments / customers.khata_balance_paise
        //    so PostgreSQL RLS policies and GST audit history remain intact.
        if (Schema::hasTable('features')) {
            app(TenantContext::class)->withoutTenantScope(function (): void {
                $khataFeatureId = DB::table('features')->where('key', 'module.khata')->value('id');
                if ($khataFeatureId !== null) {
                    DB::table('features')
                        ->where('id', $khataFeatureId)
                        ->update([
                            'show_on_pricing' => false,
                            'updated_at' => now(),
                        ]);

                    if (Schema::hasTable('plan_features')) {
                        DB::table('plan_features')->where('feature_id', $khataFeatureId)->delete();
                    }
                    if (Schema::hasTable('tenant_feature_overrides')) {
                        DB::table('tenant_feature_overrides')->where('feature_id', $khataFeatureId)->delete();
                    }
                }
            });
        }

        // 2. 33-Field Product Master & Inventory Classification (#1 Perishable / #2 Non-Food)
        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                if (! Schema::hasColumn('store_items', 'inventory_classification')) {
                    $table->string('inventory_classification', 32)
                        ->default('company_non_food')
                        ->index('store_items_inv_class_idx');
                }
                if (! Schema::hasColumn('store_items', 'inventory_type')) {
                    $table->string('inventory_type', 32)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'manufacturer')) {
                    $table->string('manufacturer', 191)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'fssai_license_no')) {
                    $table->string('fssai_license_no', 64)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'pack_size')) {
                    $table->string('pack_size', 64)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'pack_config_units')) {
                    $table->string('pack_config_units', 64)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'packaging_type')) {
                    $table->string('packaging_type', 64)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'product_form')) {
                    $table->string('product_form', 64)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'selling_format')) {
                    $table->string('selling_format', 64)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'shelf_life_value')) {
                    $table->unsignedInteger('shelf_life_value')->nullable();
                }
                if (! Schema::hasColumn('store_items', 'shelf_life_unit')) {
                    $table->string('shelf_life_unit', 16)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'storage_type')) {
                    $table->string('storage_type', 64)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'preferred_supplier_id')) {
                    $table->uuid('preferred_supplier_id')
                        ->nullable()
                        ->index('store_items_pref_supplier_idx');
                }
            });
        }

        // 3. Universal Batch Manufacturing Date on GRN & Opening Stock Import Rows
        if (Schema::hasTable('goods_receipt_lines')) {
            Schema::table('goods_receipt_lines', function (Blueprint $table): void {
                if (! Schema::hasColumn('goods_receipt_lines', 'manufacturing_date')) {
                    $table->date('manufacturing_date')->nullable();
                }
            });
        }

        if (Schema::hasTable('opening_stock_import_rows')) {
            Schema::table('opening_stock_import_rows', function (Blueprint $table): void {
                if (! Schema::hasColumn('opening_stock_import_rows', 'manufacturing_date')) {
                    $table->date('manufacturing_date')->nullable();
                }
            });
        }

        // 4. Near-Expiry Clearance Markdown columns on stock_batches
        if (Schema::hasTable('stock_batches')) {
            Schema::table('stock_batches', function (Blueprint $table): void {
                if (! Schema::hasColumn('stock_batches', 'markdown_price_paise')) {
                    $table->bigInteger('markdown_price_paise')->nullable();
                }
                if (! Schema::hasColumn('stock_batches', 'markdown_pct')) {
                    $table->decimal('markdown_pct', 5, 2)->nullable();
                }
                if (! Schema::hasColumn('stock_batches', 'markdown_applied_at')) {
                    $table->timestamp('markdown_applied_at')->nullable();
                }
            });
        }

        // 5. Allow internal non-supplier spoilage logs in supplier_return_replacements (nullable supplier_id)
        if (Schema::hasTable('supplier_return_replacements') && Schema::hasColumn('supplier_return_replacements', 'supplier_id')) {
            if (DB::getDriverName() === 'pgsql') {
                DB::statement('ALTER TABLE supplier_return_replacements ALTER COLUMN supplier_id DROP NOT NULL');
            } else {
                Schema::table('supplier_return_replacements', function (Blueprint $table): void {
                    $table->uuid('supplier_id')->nullable()->change();
                });
            }
        }

        // 6. Store full cart metadata (customer_id, coupon_code, discounts, notes, variant_meta) on pos_holds
        if (Schema::hasTable('pos_holds') && ! Schema::hasColumn('pos_holds', 'meta')) {
            Schema::table('pos_holds', function (Blueprint $table): void {
                $table->json('meta')->nullable();
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('pos_holds') && Schema::hasColumn('pos_holds', 'meta')) {
            Schema::table('pos_holds', function (Blueprint $table): void {
                $table->dropColumn('meta');
            });
        }

        if (Schema::hasTable('stock_batches')) {
            Schema::table('stock_batches', function (Blueprint $table): void {
                foreach (['markdown_price_paise', 'markdown_pct', 'markdown_applied_at'] as $col) {
                    if (Schema::hasColumn('stock_batches', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('opening_stock_import_rows') && Schema::hasColumn('opening_stock_import_rows', 'manufacturing_date')) {
            Schema::table('opening_stock_import_rows', function (Blueprint $table): void {
                $table->dropColumn('manufacturing_date');
            });
        }

        if (Schema::hasTable('goods_receipt_lines') && Schema::hasColumn('goods_receipt_lines', 'manufacturing_date')) {
            Schema::table('goods_receipt_lines', function (Blueprint $table): void {
                $table->dropColumn('manufacturing_date');
            });
        }

        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                foreach (['store_items_inv_class_idx', 'store_items_pref_supplier_idx'] as $idx) {
                    try {
                        $table->dropIndex($idx);
                    } catch (Throwable) {
                    }
                }
                $cols = [
                    'inventory_classification',
                    'inventory_type',
                    'manufacturer',
                    'fssai_license_no',
                    'pack_size',
                    'pack_config_units',
                    'packaging_type',
                    'product_form',
                    'selling_format',
                    'shelf_life_value',
                    'shelf_life_unit',
                    'storage_type',
                    'preferred_supplier_id',
                ];
                foreach ($cols as $col) {
                    if (Schema::hasColumn('store_items', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
