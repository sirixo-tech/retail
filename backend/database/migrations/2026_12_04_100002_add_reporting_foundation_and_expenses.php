<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('expense_categories')) {
            Schema::create('expense_categories', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('name', 120);
                $table->string('code', 40)->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->unique(['tenant_id', 'name']);
            });
        }

        if (! Schema::hasTable('expenses')) {
            Schema::create('expenses', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->uuid('expense_category_id')->index();
                $table->bigInteger('amount_paise');
                $table->string('payment_mode', 30)->default('cash'); // cash|upi|bank_transfer|card|cheque
                $table->string('reference', 120)->nullable();
                $table->text('notes')->nullable();
                $table->date('expense_date')->index();
                $table->uuid('recorded_by')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'expense_date']);
                $table->index(['tenant_id', 'store_id', 'expense_date']);
            });
        }

        if (Schema::hasTable('sale_lines') && ! Schema::hasColumn('sale_lines', 'unit_cost_paise')) {
            Schema::table('sale_lines', function (Blueprint $table) {
                $table->bigInteger('unit_cost_paise')->nullable()->after('unit_price_paise');
            });

            // Safe backfill of historical sale_lines from store_items.cost_paise
            if (Schema::hasTable('store_items') && Schema::hasColumn('store_items', 'cost_paise') && Schema::hasColumn('sale_lines', 'store_item_id')) {
                DB::statement('UPDATE sale_lines SET unit_cost_paise = COALESCE((SELECT cost_paise FROM store_items WHERE store_items.id = sale_lines.store_item_id), 0) WHERE unit_cost_paise IS NULL');
            }
        }

        if (Schema::hasTable('sales')) {
            Schema::table('sales', function (Blueprint $table) {
                if (! Schema::hasColumn('sales', 'cashier_id')) {
                    $table->uuid('cashier_id')->nullable()->after('shift_id');
                }
                if (! Schema::hasColumn('sales', 'channel')) {
                    $table->string('channel', 30)->default('pos')->after('order_id');
                }
            });

            if (Schema::hasTable('shifts') && Schema::hasColumn('shifts', 'user_id') && Schema::hasColumn('sales', 'shift_id')) {
                DB::statement('UPDATE sales SET cashier_id = (SELECT user_id FROM shifts WHERE shifts.id = sales.shift_id) WHERE cashier_id IS NULL AND shift_id IS NOT NULL');
            }
            if (Schema::hasTable('orders') && Schema::hasColumn('orders', 'channel') && Schema::hasColumn('sales', 'order_id')) {
                DB::statement("UPDATE sales SET channel = COALESCE((SELECT channel FROM orders WHERE orders.id = sales.order_id), 'pos') WHERE order_id IS NOT NULL");
            }
        }

        if (Schema::hasTable('report_schedules')) {
            Schema::table('report_schedules', function (Blueprint $table) {
                if (! Schema::hasColumn('report_schedules', 'frequency')) {
                    $table->string('frequency', 20)->default('daily')->after('email');
                }
                if (! Schema::hasColumn('report_schedules', 'report_type')) {
                    $table->string('report_type', 40)->default('sales')->after('frequency');
                }
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('expenses');
        Schema::dropIfExists('expense_categories');
    }
};
