<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('plans', function (Blueprint $table) {
            if (! Schema::hasColumn('plans', 'target_kind')) {
                $table->string('target_kind', 24)->default('single_store')->index();
            }
            if (! Schema::hasColumn('plans', 'description')) {
                $table->text('description')->nullable();
            }
        });

        // Backfill target_kind = 'organization' for plans with module.multi_store enabled
        $multiStoreFeatureId = DB::table('features')->where('key', 'module.multi_store')->value('id');
        if ($multiStoreFeatureId) {
            $orgPlanIds = DB::table('plan_features')
                ->where('feature_id', $multiStoreFeatureId)
                ->where('value', '>', 0)
                ->pluck('plan_id');
            if ($orgPlanIds->isNotEmpty()) {
                DB::table('plans')->whereIn('id', $orgPlanIds)->update(['target_kind' => 'organization']);
            }
        }

        Schema::table('tenants', function (Blueprint $table) {
            if (! Schema::hasColumn('tenants', 'billing_mode')) {
                $table->string('billing_mode', 32)->default('organization_pays');
            }
            if (! Schema::hasColumn('tenants', 'order_prefix')) {
                $table->string('order_prefix', 16)->nullable();
            }
        });

        Schema::table('stores', function (Blueprint $table) {
            if (! Schema::hasColumn('stores', 'order_prefix')) {
                $table->string('order_prefix', 16)->nullable();
            }
        });

        Schema::table('orders', function (Blueprint $table) {
            if (! Schema::hasColumn('orders', 'token_number')) {
                $table->unsignedInteger('token_number')->nullable()->index();
            }
            if (! Schema::hasColumn('orders', 'kitchen_status')) {
                $table->string('kitchen_status', 24)->default('new')->index();
            }
        });

        Schema::table('sales', function (Blueprint $table) {
            if (! Schema::hasColumn('sales', 'token_number')) {
                $table->unsignedInteger('token_number')->nullable()->index();
            }
        });

        if (! Schema::hasTable('daily_token_numbers')) {
            Schema::create('daily_token_numbers', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id');
                $table->string('business_date', 8);
                $table->unsignedInteger('last_token')->default(0);
                $table->timestamps();
                $table->unique(['store_id', 'business_date']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('daily_token_numbers');

        Schema::table('sales', function (Blueprint $table) {
            if (Schema::hasColumn('sales', 'token_number')) {
                $table->dropColumn('token_number');
            }
        });

        Schema::table('orders', function (Blueprint $table) {
            $cols = [];
            if (Schema::hasColumn('orders', 'token_number')) {
                $cols[] = 'token_number';
            }
            if (Schema::hasColumn('orders', 'kitchen_status')) {
                $cols[] = 'kitchen_status';
            }
            if ($cols) {
                $table->dropColumn($cols);
            }
        });

        Schema::table('stores', function (Blueprint $table) {
            if (Schema::hasColumn('stores', 'order_prefix')) {
                $table->dropColumn('order_prefix');
            }
        });

        Schema::table('tenants', function (Blueprint $table) {
            $cols = [];
            if (Schema::hasColumn('tenants', 'billing_mode')) {
                $cols[] = 'billing_mode';
            }
            if (Schema::hasColumn('tenants', 'order_prefix')) {
                $cols[] = 'order_prefix';
            }
            if ($cols) {
                $table->dropColumn($cols);
            }
        });

        Schema::table('plans', function (Blueprint $table) {
            $cols = [];
            if (Schema::hasColumn('plans', 'target_kind')) {
                $cols[] = 'target_kind';
            }
            if (Schema::hasColumn('plans', 'description')) {
                $cols[] = 'description';
            }
            if ($cols) {
                $table->dropColumn($cols);
            }
        });
    }
};
