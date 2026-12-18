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
        if (! Schema::hasTable('recommendation_rules')) {
            Schema::create('recommendation_rules', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index('recommendation_rules_tenant_id_idx');
                $table->uuid('store_id')->index('recommendation_rules_store_id_idx');
                $table->string('title', 140)->nullable();
                $table->string('trigger_type', 24)->default('always');
                $table->uuid('trigger_item_id')->nullable()->index('recommendation_rules_trigger_item_id_idx');
                $table->uuid('trigger_category_id')->nullable()->index('recommendation_rules_trigger_category_id_idx');
                $table->string('rule_kind', 24)->default('upsell');
                $table->json('suggested_item_ids');
                $table->json('channels');
                $table->boolean('is_active')->default(true);
                $table->integer('priority')->default(100);
                $table->timestamps();

                $table->foreign('store_id', 'recommendation_rules_store_id_foreign')
                    ->references('id')
                    ->on('stores')
                    ->cascadeOnDelete();

                if (DB::getDriverName() !== 'sqlite') {
                    $table->foreign('trigger_item_id', 'recommendation_rules_trigger_item_id_foreign')
                        ->references('id')
                        ->on('store_items')
                        ->nullOnDelete();
                    $table->foreign('trigger_category_id', 'recommendation_rules_trigger_category_id_foreign')
                        ->references('id')
                        ->on('tenant_categories')
                        ->nullOnDelete();
                }

                $table->index(['tenant_id', 'store_id', 'is_active'], 'recommendation_rules_tenant_store_active_idx');
                $table->index(['store_id', 'trigger_type'], 'recommendation_rules_store_trigger_idx');
            });
        }

        if (Schema::hasTable('store_items') && ! Schema::hasColumn('store_items', 'sort_order')) {
            Schema::table('store_items', function (Blueprint $table): void {
                $table->integer('sort_order')->default(0);
                $table->index(['store_id', 'sort_order'], 'store_items_store_sort_order_idx');
            });
        }

        RlsHelper::enableRls('recommendation_rules');
    }

    public function down(): void
    {
        if (Schema::hasTable('store_items') && Schema::hasColumn('store_items', 'sort_order')) {
            try {
                Schema::table('store_items', function (Blueprint $table): void {
                    $table->dropIndex('store_items_store_sort_order_idx');
                });
            } catch (Throwable) {
            }

            Schema::table('store_items', function (Blueprint $table): void {
                $table->dropColumn('sort_order');
            });
        }

        RlsHelper::disableRls('recommendation_rules');
        Schema::dropIfExists('recommendation_rules');
    }
};
