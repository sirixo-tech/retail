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
        // 1. Pack 2: Promotions Engine (BOGO / Buy X Get Y / Slab / Bundle / Happy Hour / Cart Threshold)
        if (! Schema::hasTable('promotions')) {
            Schema::create('promotions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->string('name', 160);
                $table->string('code', 40)->nullable();
                // bogo|buy_x_get_y|slab_discount|bundle_price|happy_hour|cart_threshold_freebie
                $table->string('promo_type', 32)->default('bogo');
                $table->json('channels')->nullable();
                $table->json('store_ids')->nullable();
                // item|category|brand|any
                $table->string('buy_scope', 24)->default('any');
                $table->json('buy_target_ids')->nullable();
                $table->decimal('buy_qty', 10, 3)->default(1);
                // item|category|brand|same|any
                $table->string('get_scope', 24)->default('same');
                $table->json('get_target_ids')->nullable();
                $table->decimal('get_qty', 10, 3)->default(1);
                $table->unsignedInteger('get_discount_bps')->default(10000);
                $table->json('slab_tiers_json')->nullable();
                $table->bigInteger('min_cart_paise')->default(0);
                $table->bigInteger('max_discount_paise')->nullable();
                $table->json('days_of_week')->nullable();
                $table->string('start_time', 8)->nullable();
                $table->string('end_time', 8)->nullable();
                $table->timestamp('starts_at')->nullable();
                $table->timestamp('ends_at')->nullable();
                $table->integer('priority')->default(10);
                $table->boolean('stackable')->default(false);
                $table->boolean('is_active')->default(true);
                $table->unsignedInteger('redemption_count')->default(0);
                $table->timestamps();

                $table->index(['tenant_id', 'is_active', 'priority'], 'promotions_tenant_active_prio_idx');
                $table->index(['tenant_id', 'code'], 'promotions_tenant_code_idx');
            });
        }

        // 2. Pack 2: Multi-Tier Price Lists & Bulk Quantity Pricing (Channel & B2B/Bulk only)
        if (Schema::hasTable('price_lists')) {
            Schema::table('price_lists', function (Blueprint $table): void {
                if (! Schema::hasColumn('price_lists', 'channel')) {
                    $table->string('channel', 24)->default('all');
                }
                if (! Schema::hasColumn('price_lists', 'priority')) {
                    $table->integer('priority')->default(10);
                }
                if (! Schema::hasColumn('price_lists', 'is_active')) {
                    $table->boolean('is_active')->default(true);
                }
                if (! Schema::hasColumn('price_lists', 'description')) {
                    $table->text('description')->nullable();
                }
            });
        }

        if (Schema::hasTable('store_item_prices')) {
            Schema::table('store_item_prices', function (Blueprint $table): void {
                if (! Schema::hasColumn('store_item_prices', 'min_qty')) {
                    $table->decimal('min_qty', 12, 3)->default(1);
                }
            });
            if (in_array(DB::getDriverName(), ['pgsql', 'sqlite'], true)) {
                DB::statement('CREATE INDEX IF NOT EXISTS sip_item_list_minqty_idx ON store_item_prices (store_item_id, price_list_id, min_qty)');
            } else {
                Schema::table('store_item_prices', function (Blueprint $table): void {
                    $table->index(['store_item_id', 'price_list_id', 'min_qty'], 'sip_item_list_minqty_idx');
                });
            }
        }

        if (Schema::hasTable('customers') && ! Schema::hasColumn('customers', 'price_list_id')) {
            Schema::table('customers', function (Blueprint $table): void {
                $table->uuid('price_list_id')->nullable()->index('customers_price_list_idx');
            });
        }

        if (Schema::hasTable('customer_segments') && ! Schema::hasColumn('customer_segments', 'price_list_id')) {
            Schema::table('customer_segments', function (Blueprint $table): void {
                $table->uuid('price_list_id')->nullable();
            });
        }

        // 3. Pack 2: Persistent Verified Product Reviews & Moderation
        if (! Schema::hasTable('product_reviews')) {
            Schema::create('product_reviews', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->uuid('store_item_id');
                $table->uuid('customer_id')->nullable();
                $table->uuid('global_shopper_id')->nullable();
                $table->uuid('order_id')->nullable();
                $table->boolean('is_verified_purchase')->default(false);
                $table->unsignedTinyInteger('rating');
                $table->string('title', 160)->nullable();
                $table->text('body')->nullable();
                $table->json('photo_urls')->nullable();
                // published|pending|hidden
                $table->string('status', 20)->default('published');
                $table->text('merchant_reply')->nullable();
                $table->timestamp('merchant_replied_at')->nullable();
                $table->unsignedInteger('helpful_count')->default(0);
                $table->timestamps();

                $table->index(['tenant_id', 'store_item_id', 'status'], 'product_reviews_tenant_item_status_idx');
                $table->index(['store_id', 'store_item_id', 'status', 'created_at'], 'product_reviews_store_item_pub_idx');
            });
        }

        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                if (! Schema::hasColumn('store_items', 'avg_rating')) {
                    $table->decimal('avg_rating', 3, 2)->default(0);
                }
                if (! Schema::hasColumn('store_items', 'review_count')) {
                    $table->unsignedInteger('review_count')->default(0);
                }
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

        // 4. Pack 3: Multi-Branch Gift Cards / Store Credit Vouchers
        if (! Schema::hasTable('gift_cards')) {
            Schema::create('gift_cards', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->string('code', 32);
                $table->string('pin_hash', 128)->nullable();
                $table->bigInteger('initial_amount_paise');
                $table->bigInteger('balance_paise');
                $table->string('recipient_name', 120)->nullable();
                $table->string('recipient_phone', 32)->nullable();
                $table->string('recipient_email', 160)->nullable();
                $table->uuid('customer_id')->nullable();
                $table->uuid('issued_store_id')->nullable();
                // active|depleted|expired|cancelled
                $table->string('status', 24)->default('active');
                $table->timestamp('expires_at')->nullable();
                $table->uuid('issued_by')->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();

                $table->unique(['tenant_id', 'code'], 'gift_cards_tenant_code_uniq');
                $table->index(['code'], 'gift_cards_code_idx');
                $table->index(['tenant_id', 'status'], 'gift_cards_tenant_status_idx');
                $table->index(['tenant_id', 'customer_id'], 'gift_cards_tenant_customer_idx');
            });
        }

        if (! Schema::hasTable('gift_card_transactions')) {
            Schema::create('gift_card_transactions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('gift_card_id');
                // issue|topup|redeem|refund_restore|expire|void
                $table->string('type', 24);
                $table->bigInteger('amount_paise');
                $table->bigInteger('balance_after_paise');
                $table->uuid('sale_id')->nullable();
                $table->uuid('order_id')->nullable();
                $table->uuid('store_id')->nullable();
                $table->uuid('actor_user_id')->nullable();
                $table->string('note', 255)->nullable();
                $table->timestamp('created_at')->useCurrent();

                $table->foreign('gift_card_id')->references('id')->on('gift_cards')->cascadeOnDelete();
                $table->index(['tenant_id', 'gift_card_id', 'created_at'], 'gct_tenant_card_created_idx');
                $table->index(['tenant_id', 'sale_id'], 'gct_tenant_sale_idx');
                $table->index(['tenant_id', 'order_id'], 'gct_tenant_order_idx');
            });
        }

        // 5. Pack 3: Indian E-Way Bill columns on stock_transfers and sales
        foreach (['stock_transfers', 'sales'] as $docTable) {
            if (Schema::hasTable($docTable)) {
                Schema::table($docTable, function (Blueprint $table) use ($docTable): void {
                    if (! Schema::hasColumn($docTable, 'eway_bill_no')) {
                        $table->string('eway_bill_no', 40)->nullable();
                    }
                    if (! Schema::hasColumn($docTable, 'eway_bill_valid_until')) {
                        $table->timestamp('eway_bill_valid_until')->nullable();
                    }
                    if (! Schema::hasColumn($docTable, 'transporter_id')) {
                        $table->string('transporter_id', 40)->nullable();
                    }
                    if (! Schema::hasColumn($docTable, 'transporter_name')) {
                        $table->string('transporter_name', 120)->nullable();
                    }
                    if (! Schema::hasColumn($docTable, 'transport_mode')) {
                        $table->string('transport_mode', 20)->nullable();
                    }
                    if (! Schema::hasColumn($docTable, 'approx_distance_km')) {
                        $table->unsignedInteger('approx_distance_km')->nullable();
                    }
                });
            }
        }

        // Orders additions (no-ring OTP flag + gift card & promo discount tracking)
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('orders', 'otp_required')) {
                    $table->boolean('otp_required')->default(true);
                }
                if (! Schema::hasColumn('orders', 'gift_card_discount_paise')) {
                    $table->bigInteger('gift_card_discount_paise')->default(0);
                }
                if (! Schema::hasColumn('orders', 'promo_discount_paise')) {
                    $table->bigInteger('promo_discount_paise')->default(0);
                }
            });
        }

        // 6. Pack 3: Daily Essentials / Milk Subscriptions + Wallet Top-Up Intents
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
                // daily|alternate_days|weekdays|weekends|custom_days|weekly
                $table->string('frequency', 24)->default('daily');
                $table->json('custom_days')->nullable();
                $table->string('delivery_slot', 64)->default('06:00-08:00');
                $table->boolean('no_ring_doorstep_drop')->default(true);
                // active|paused|cancelled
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
                // generated|skipped|insufficient_wallet|out_of_stock|failed
                $table->string('status', 32);
                $table->bigInteger('amount_paise')->default(0);
                $table->string('failure_reason', 255)->nullable();
                $table->timestamp('created_at')->useCurrent();

                $table->foreign('subscription_id')->references('id')->on('customer_subscriptions')->cascadeOnDelete();
                $table->unique(['subscription_id', 'run_date'], 'sub_runs_sub_date_uniq');
                $table->index(['tenant_id', 'store_id', 'run_date', 'status'], 'sub_runs_tenant_store_date_idx');
            });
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
        }

        if (DB::getDriverName() === 'pgsql') {
            foreach ([
                'promotions',
                'product_reviews',
                'gift_cards',
                'gift_card_transactions',
                'customer_subscriptions',
                'subscription_skips',
                'subscription_runs',
                'wallet_topup_intents',
            ] as $tbl) {
                if (Schema::hasTable($tbl)) {
                    RlsHelper::enableRls($tbl);
                }
            }
        }
    }

    public function down(): void
    {
        if (in_array(DB::getDriverName(), ['pgsql', 'sqlite'], true)) {
            DB::statement('DROP INDEX IF EXISTS sip_item_list_minqty_idx');
        }
        Schema::dropIfExists('wallet_topup_intents');
        Schema::dropIfExists('subscription_runs');
        Schema::dropIfExists('subscription_skips');
        Schema::dropIfExists('customer_subscriptions');
        Schema::dropIfExists('gift_card_transactions');
        Schema::dropIfExists('gift_cards');
        Schema::dropIfExists('product_reviews');
        Schema::dropIfExists('promotions');
    }
};
