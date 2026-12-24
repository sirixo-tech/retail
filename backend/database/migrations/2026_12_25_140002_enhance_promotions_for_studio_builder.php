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
        if (Schema::hasTable('promotions')) {
            Schema::table('promotions', function (Blueprint $table): void {
                if (! Schema::hasColumn('promotions', 'description')) {
                    $table->text('description')->nullable();
                }
                if (! Schema::hasColumn('promotions', 'status')) {
                    $table->string('status', 20)->default('active');
                }
                if (! Schema::hasColumn('promotions', 'discount_type')) {
                    $table->string('discount_type', 16)->nullable();
                }
                if (! Schema::hasColumn('promotions', 'discount_amount_paise')) {
                    $table->unsignedBigInteger('discount_amount_paise')->nullable();
                }
                if (! Schema::hasColumn('promotions', 'min_item_count')) {
                    $table->unsignedInteger('min_item_count')->nullable();
                }
                if (! Schema::hasColumn('promotions', 'max_redemptions')) {
                    $table->unsignedInteger('max_redemptions')->nullable();
                }
                if (! Schema::hasColumn('promotions', 'per_customer_limit')) {
                    $table->unsignedInteger('per_customer_limit')->nullable();
                }
            });
        }

        if (! Schema::hasTable('promotion_redemptions')) {
            Schema::create('promotion_redemptions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('promotion_id')->index();
                $table->uuid('customer_id')->nullable()->index();
                $table->uuid('order_id')->nullable();
                $table->uuid('sale_id')->nullable();
                $table->unsignedBigInteger('discount_paise')->default(0);
                $table->timestamp('created_at')->useCurrent();

                $table->index(['tenant_id', 'promotion_id', 'customer_id'], 'promo_redemp_tenant_promo_cust_idx');
            });
        }

        if (DB::getDriverName() === 'pgsql') {
            RlsHelper::enableRls('promotion_redemptions');
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() === 'pgsql') {
            RlsHelper::disableRls('promotion_redemptions');
        }

        Schema::dropIfExists('promotion_redemptions');

        if (Schema::hasTable('promotions')) {
            Schema::table('promotions', function (Blueprint $table): void {
                foreach ([
                    'description',
                    'status',
                    'discount_type',
                    'discount_amount_paise',
                    'min_item_count',
                    'max_redemptions',
                    'per_customer_limit',
                ] as $col) {
                    if (Schema::hasColumn('promotions', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
