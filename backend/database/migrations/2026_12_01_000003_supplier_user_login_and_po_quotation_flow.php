<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('suppliers')) {
            Schema::table('suppliers', function (Blueprint $table) {
                if (! Schema::hasColumn('suppliers', 'user_id')) {
                    $table->uuid('user_id')->nullable()->index()->after('tenant_id');
                }
                if (! Schema::hasColumn('suppliers', 'payment_methods_json')) {
                    $table->text('payment_methods_json')->nullable()->after('payment_terms');
                }
            });
        }

        if (Schema::hasTable('purchase_orders')) {
            Schema::table('purchase_orders', function (Blueprint $table) {
                if (! Schema::hasColumn('purchase_orders', 'order_reference')) {
                    $table->string('order_reference', 120)->nullable()->after('po_number');
                }
                if (! Schema::hasColumn('purchase_orders', 'quotation_status')) {
                    $table->string('quotation_status', 30)->default('none')->after('status');
                }
                if (! Schema::hasColumn('purchase_orders', 'supplier_stage')) {
                    $table->string('supplier_stage', 30)->default('new')->after('quotation_status');
                }
                if (! Schema::hasColumn('purchase_orders', 'tax_bps')) {
                    $table->integer('tax_bps')->default(0)->after('tax_paise');
                }
                if (! Schema::hasColumn('purchase_orders', 'discount_paise')) {
                    $table->bigInteger('discount_paise')->default(0)->after('tax_bps');
                }
                if (! Schema::hasColumn('purchase_orders', 'shipping_paise')) {
                    $table->bigInteger('shipping_paise')->default(0)->after('discount_paise');
                }
                if (! Schema::hasColumn('purchase_orders', 'supplier_delivery_date')) {
                    $table->date('supplier_delivery_date')->nullable()->after('expected_date');
                }
                if (! Schema::hasColumn('purchase_orders', 'tracking_number')) {
                    $table->string('tracking_number', 120)->nullable()->after('supplier_delivery_date');
                }
            });
        }

        if (Schema::hasTable('supplier_quotations')) {
            Schema::table('supplier_quotations', function (Blueprint $table) {
                if (! Schema::hasColumn('supplier_quotations', 'purchase_order_id')) {
                    $table->uuid('purchase_order_id')->nullable()->index()->after('purchase_requisition_id');
                }
                if (! Schema::hasColumn('supplier_quotations', 'reference_no')) {
                    $table->string('reference_no', 60)->nullable()->after('quotation_number');
                }
                if (! Schema::hasColumn('supplier_quotations', 'tax_bps')) {
                    $table->integer('tax_bps')->default(0)->after('total_paise');
                }
                if (! Schema::hasColumn('supplier_quotations', 'tax_paise')) {
                    $table->bigInteger('tax_paise')->default(0)->after('tax_bps');
                }
                if (! Schema::hasColumn('supplier_quotations', 'discount_paise')) {
                    $table->bigInteger('discount_paise')->default(0)->after('tax_paise');
                }
                if (! Schema::hasColumn('supplier_quotations', 'shipping_paise')) {
                    $table->bigInteger('shipping_paise')->default(0)->after('discount_paise');
                }
            });
        }
    }

    public function down(): void
    {
        // Forward-only safe migration
    }
};
