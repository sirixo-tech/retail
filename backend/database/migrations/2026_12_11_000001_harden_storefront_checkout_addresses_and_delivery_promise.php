<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('customer_addresses')) {
            Schema::table('customer_addresses', function (Blueprint $table): void {
                if (! Schema::hasColumn('customer_addresses', 'label')) {
                    $table->string('label', 32)->default('Home');
                }
                if (! Schema::hasColumn('customer_addresses', 'recipient_name')) {
                    $table->string('recipient_name', 120)->nullable();
                }
                if (! Schema::hasColumn('customer_addresses', 'recipient_phone')) {
                    $table->string('recipient_phone', 24)->nullable();
                }
                if (! Schema::hasColumn('customer_addresses', 'line2')) {
                    $table->string('line2', 255)->nullable();
                }
                if (! Schema::hasColumn('customer_addresses', 'landmark')) {
                    $table->string('landmark', 180)->nullable();
                }
                if (! Schema::hasColumn('customer_addresses', 'state')) {
                    $table->string('state', 100)->nullable();
                }
                if (! Schema::hasColumn('customer_addresses', 'latitude')) {
                    $table->decimal('latitude', 10, 7)->nullable();
                }
                if (! Schema::hasColumn('customer_addresses', 'longitude')) {
                    $table->decimal('longitude', 10, 7)->nullable();
                }
                if (! Schema::hasColumn('customer_addresses', 'is_default')) {
                    $table->boolean('is_default')->default(false);
                }
                if (! Schema::hasColumn('customer_addresses', 'deleted_at')) {
                    $table->timestamp('deleted_at')->nullable();
                }
            });
        }

        if (! Schema::hasTable('customer_sessions')) {
            Schema::create('customer_sessions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->uuid('customer_id')->index();
                $table->char('token_hash', 64)->unique();
                $table->string('auth_provider', 24)->default('otp');
                $table->string('user_agent', 255)->nullable();
                $table->string('ip_address', 45)->nullable();
                $table->timestamp('last_used_at')->nullable();
                $table->timestamp('expires_at');
                $table->timestamp('revoked_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'customer_id', 'revoked_at'], 'idx_customer_sessions_active');
            });
        }

        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('orders', 'customer_id')) {
                    $table->uuid('customer_id')->nullable()->index();
                }
                if (! Schema::hasColumn('orders', 'coupon_id')) {
                    $table->uuid('coupon_id')->nullable();
                }
                if (! Schema::hasColumn('orders', 'coupon_code')) {
                    $table->string('coupon_code', 40)->nullable();
                }
                if (! Schema::hasColumn('orders', 'loyalty_points_redeemed')) {
                    $table->unsignedInteger('loyalty_points_redeemed')->default(0);
                }
                if (! Schema::hasColumn('orders', 'loyalty_points_earned')) {
                    $table->unsignedInteger('loyalty_points_earned')->default(0);
                }
                if (! Schema::hasColumn('orders', 'loyalty_settled_at')) {
                    $table->timestamp('loyalty_settled_at')->nullable();
                }
                if (! Schema::hasColumn('orders', 'payment_expires_at')) {
                    $table->timestamp('payment_expires_at')->nullable()->index();
                }
                if (! Schema::hasColumn('orders', 'delivery_promise_mode')) {
                    $table->string('delivery_promise_mode', 16)->default('minutes');
                }
                if (! Schema::hasColumn('orders', 'estimated_delivery_start_date')) {
                    $table->date('estimated_delivery_start_date')->nullable();
                }
                if (! Schema::hasColumn('orders', 'estimated_delivery_date')) {
                    $table->date('estimated_delivery_date')->nullable();
                }
                if (! Schema::hasColumn('orders', 'estimated_delivery_label')) {
                    $table->string('estimated_delivery_label', 120)->nullable();
                }
                if (! Schema::hasColumn('orders', 'estimated_delivery_note')) {
                    $table->string('estimated_delivery_note', 240)->nullable();
                }
                if (! Schema::hasColumn('orders', 'estimated_delivery_updated_at')) {
                    $table->timestamp('estimated_delivery_updated_at')->nullable();
                }
                if (! Schema::hasColumn('orders', 'estimated_delivery_updated_by')) {
                    $table->uuid('estimated_delivery_updated_by')->nullable();
                }
            });
        }

        if (Schema::hasTable('coupons')) {
            Schema::table('coupons', function (Blueprint $table): void {
                if (! Schema::hasColumn('coupons', 'description')) {
                    $table->string('description', 240)->nullable();
                }
                if (! Schema::hasColumn('coupons', 'per_customer_limit')) {
                    $table->unsignedInteger('per_customer_limit')->nullable();
                }
            });
        }

        if (! Schema::hasTable('coupon_redemptions')) {
            Schema::create('coupon_redemptions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('coupon_id')->index();
                $table->uuid('order_id')->unique();
                $table->uuid('customer_id')->nullable()->index();
                $table->string('customer_phone', 24)->nullable();
                $table->unsignedInteger('discount_paise')->default(0);
                $table->string('status', 16)->default('reserved');
                $table->timestamps();

                $table->index(['tenant_id', 'coupon_id', 'status'], 'idx_coupon_redemptions_lookup');
            });
        }

        if (Schema::hasTable('payments')) {
            Schema::table('payments', function (Blueprint $table): void {
                if (! Schema::hasColumn('payments', 'provider_payment_id')) {
                    $table->string('provider_payment_id', 128)->nullable();
                }
                if (! Schema::hasColumn('payments', 'failure_code')) {
                    $table->string('failure_code', 64)->nullable();
                }
                if (! Schema::hasColumn('payments', 'failure_reason')) {
                    $table->string('failure_reason', 255)->nullable();
                }
                if (! Schema::hasColumn('payments', 'failed_at')) {
                    $table->timestamp('failed_at')->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('coupon_redemptions');
        Schema::dropIfExists('customer_sessions');
    }
};
