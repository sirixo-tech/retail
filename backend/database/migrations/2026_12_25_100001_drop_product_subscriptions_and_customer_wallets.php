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
        $tablesToDrop = [
            'subscription_runs',
            'subscription_skips',
            'customer_subscriptions',
            'wallet_topup_intents',
            'wallet_transactions',
            'customer_wallets',
        ];

        $isPg = DB::getDriverName() === 'pgsql';

        foreach ($tablesToDrop as $table) {
            if ($isPg) {
                RlsHelper::disableRls($table);
                DB::statement("DROP TABLE IF EXISTS \"{$table}\" CASCADE");
            } else {
                Schema::dropIfExists($table);
            }
        }

        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                foreach (['is_subscribable', 'subscription_discount_bps', 'subscription_frequencies'] as $col) {
                    if (Schema::hasColumn('store_items', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }

    public function down(): void
    {
        $isPg = DB::getDriverName() === 'pgsql';

        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                if (! Schema::hasColumn('store_items', 'is_subscribable')) {
                    $table->boolean('is_subscribable')->default(false);
                }
                if (! Schema::hasColumn('store_items', 'subscription_discount_bps')) {
                    $table->unsignedInteger('subscription_discount_bps')->default(0);
                }
                if (! Schema::hasColumn('store_items', 'subscription_frequencies')) {
                    $table->json('subscription_frequencies')->nullable();
                }
            });
        }

        if (! Schema::hasTable('customer_wallets')) {
            Schema::create('customer_wallets', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('customer_id')->index();
                $table->bigInteger('balance_paise')->default(0);
                $table->timestamps();

                $table->unique(['tenant_id', 'customer_id'], 'customer_wallets_tenant_customer_unique');
            });

            if ($isPg) {
                RlsHelper::enableRls('customer_wallets');
            }
        }

        if (! Schema::hasTable('wallet_transactions')) {
            Schema::create('wallet_transactions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->uuid('wallet_id')->index();
                $table->uuid('customer_id')->index();
                $table->uuid('order_id')->nullable()->index();
                $table->uuid('order_return_id')->nullable()->index();
                $table->string('direction', 16);
                $table->bigInteger('amount_paise');
                $table->bigInteger('balance_after_paise');
                $table->string('source', 32);
                $table->string('reference', 120)->nullable();
                $table->string('note', 255)->nullable();
                $table->uuid('actor_user_id')->nullable();
                $table->timestamp('created_at')->useCurrent();

                $table->index(['tenant_id', 'customer_id', 'created_at'], 'wallet_tx_tenant_customer_created_idx');
            });

            if ($isPg) {
                RlsHelper::enableRls('wallet_transactions');
            }
        }

        if (! Schema::hasTable('customer_subscriptions')) {
            Schema::create('customer_subscriptions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->uuid('customer_id');
                $table->uuid('global_shopper_id')->nullable();
                $table->uuid('store_item_id');
                $table->uuid('address_id')->nullable();
                $table->json('address_snapshot')->nullable();
                $table->decimal('qty', 10, 3)->default(1);
                $table->string('frequency', 24)->default('daily');
                $table->json('custom_days')->nullable();
                $table->string('delivery_slot', 64)->default('06:00-08:00');
                $table->boolean('no_ring_doorstep_drop')->default(true);
                $table->string('status', 24)->default('active');
                $table->date('start_date');
                $table->date('end_date')->nullable();
                $table->date('paused_from')->nullable();
                $table->date('paused_until')->nullable();
                $table->date('next_delivery_date')->nullable();
                $table->bigInteger('unit_price_snapshot_paise')->nullable();
                $table->unsignedInteger('discount_bps')->default(0);
                $table->string('notes', 255)->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'store_id', 'status'], 'cust_subs_tenant_store_status_idx');
                $table->index(['tenant_id', 'customer_id', 'status'], 'cust_subs_tenant_cust_status_idx');
                $table->index(['global_shopper_id', 'status'], 'cust_subs_shopper_status_idx');
            });

            if ($isPg) {
                RlsHelper::enableRls('customer_subscriptions');
            }
        }

        if (! Schema::hasTable('subscription_skips')) {
            Schema::create('subscription_skips', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('subscription_id');
                $table->date('skip_date');
                $table->string('reason', 160)->nullable();
                $table->timestamp('created_at')->useCurrent();

                $table->foreign('subscription_id')->references('id')->on('customer_subscriptions')->cascadeOnDelete();
                $table->unique(['subscription_id', 'skip_date'], 'sub_skips_sub_date_uniq');
                $table->index(['tenant_id', 'skip_date'], 'sub_skips_tenant_date_idx');
            });

            if ($isPg) {
                RlsHelper::enableRls('subscription_skips');
            }
        }

        if (! Schema::hasTable('subscription_runs')) {
            Schema::create('subscription_runs', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->uuid('subscription_id');
                $table->uuid('customer_id');
                $table->date('run_date');
                $table->uuid('order_id')->nullable();
                $table->string('status', 32);
                $table->bigInteger('amount_paise')->default(0);
                $table->string('failure_reason', 255)->nullable();
                $table->timestamp('created_at')->useCurrent();

                $table->foreign('subscription_id')->references('id')->on('customer_subscriptions')->cascadeOnDelete();
                $table->unique(['subscription_id', 'run_date'], 'sub_runs_sub_date_uniq');
                $table->index(['tenant_id', 'store_id', 'run_date', 'status'], 'sub_runs_tenant_store_date_idx');
            });

            if ($isPg) {
                RlsHelper::enableRls('subscription_runs');
            }
        }

        if (! Schema::hasTable('wallet_topup_intents')) {
            Schema::create('wallet_topup_intents', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->uuid('customer_id');
                $table->string('provider', 32)->default('razorpay');
                $table->bigInteger('amount_paise');
                $table->string('status', 24)->default('initiated');
                $table->string('gateway_order_id', 120)->nullable();
                $table->string('gateway_payment_id', 120)->nullable();
                $table->string('reference', 120)->nullable();
                $table->timestamp('verified_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'customer_id', 'status'], 'wallet_topup_tenant_cust_status_idx');
            });

            if ($isPg) {
                RlsHelper::enableRls('wallet_topup_intents');
            }
        }
    }
};
