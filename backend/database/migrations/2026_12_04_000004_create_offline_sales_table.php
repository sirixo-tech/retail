<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('offline_sales')) {
            return;
        }

        Schema::create('offline_sales', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->uuid('tenant_id')->index();
            $table->uuid('store_id')->index();
            $table->uuid('cashier_id')->nullable()->index();
            $table->string('cashier_name', 120)->nullable();
            $table->uuid('customer_id')->nullable()->index();
            $table->string('customer_name', 160)->nullable();
            $table->uuid('client_uuid');
            $table->string('provisional_number', 64)->nullable()->index();
            $table->uuid('sale_id')->nullable()->index();
            $table->string('sale_number', 64)->nullable();
            $table->timestamp('rung_up_at')->index();
            $table->timestamp('synced_at')->nullable();
            $table->bigInteger('total_paise')->default(0);
            $table->string('status', 24)->default('synced')->index(); // synced | rejected | discarded
            $table->string('rejection_code', 64)->nullable();
            $table->text('rejection_reason')->nullable();
            $table->json('payload');
            $table->uuid('discarded_by')->nullable();
            $table->timestamp('discarded_at')->nullable();
            $table->timestamps();

            $table->unique(['tenant_id', 'client_uuid'], 'offline_sales_tenant_client_uq');
            $table->index(['tenant_id', 'status', 'rung_up_at'], 'offline_sales_tenant_status_idx');
            $table->index(['tenant_id', 'store_id', 'rung_up_at'], 'offline_sales_tenant_store_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('offline_sales');
    }
};
