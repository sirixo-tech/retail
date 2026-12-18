<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table) {
                $table->index(['created_at'], 'orders_platform_created_idx');
                $table->index(['tenant_id', 'created_at'], 'orders_platform_tenant_created_idx');
                $table->index(['payment_status', 'created_at'], 'orders_platform_payment_created_idx');
                $table->index(['status', 'created_at'], 'orders_platform_status_created_idx');
            });
        }

        if (Schema::hasTable('sales')) {
            Schema::table('sales', function (Blueprint $table) {
                $table->index(['created_at'], 'sales_platform_created_idx');
                $table->index(['tenant_id', 'created_at'], 'sales_platform_tenant_created_idx');
                $table->index(['status', 'created_at'], 'sales_platform_status_created_idx');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table) {
                $table->dropIndex('orders_platform_created_idx');
                $table->dropIndex('orders_platform_tenant_created_idx');
                $table->dropIndex('orders_platform_payment_created_idx');
                $table->dropIndex('orders_platform_status_created_idx');
            });
        }

        if (Schema::hasTable('sales')) {
            Schema::table('sales', function (Blueprint $table) {
                $table->dropIndex('sales_platform_created_idx');
                $table->dropIndex('sales_platform_tenant_created_idx');
                $table->dropIndex('sales_platform_status_created_idx');
            });
        }
    }
};
