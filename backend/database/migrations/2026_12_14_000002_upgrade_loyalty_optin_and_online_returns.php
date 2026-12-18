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
        $driver = DB::getDriverName();

        // 1. customers.loyalty_enrolled_at + backfill existing loyalty members
        if (Schema::hasTable('customers')) {
            Schema::table('customers', function (Blueprint $table): void {
                if (! Schema::hasColumn('customers', 'loyalty_enrolled_at')) {
                    $table->timestamp('loyalty_enrolled_at')->nullable();
                }
            });

            if (Schema::hasColumn('customers', 'loyalty_enrolled_at')) {
                $tsExpr = $driver === 'pgsql'
                    ? 'COALESCE(updated_at, created_at, NOW())'
                    : 'COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)';

                if (Schema::hasTable('loyalty_entries')) {
                    DB::statement("
                        UPDATE customers
                        SET loyalty_enrolled_at = {$tsExpr}
                        WHERE loyalty_enrolled_at IS NULL
                          AND (
                              loyalty_points > 0
                              OR EXISTS (
                                  SELECT 1 FROM loyalty_entries
                                  WHERE loyalty_entries.customer_id = customers.id
                              )
                          )
                    ");
                } else {
                    DB::statement("
                        UPDATE customers
                        SET loyalty_enrolled_at = {$tsExpr}
                        WHERE loyalty_enrolled_at IS NULL
                          AND loyalty_points > 0
                    ");
                }
            }
        }

        // 2. orders.delivered_at + backfill completed/delivered/picked_up orders
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('orders', 'delivered_at')) {
                    $table->timestamp('delivered_at')->nullable();
                }
            });

            if (Schema::hasColumn('orders', 'delivered_at')) {
                DB::statement("
                    UPDATE orders
                    SET delivered_at = COALESCE(updated_at, created_at)
                    WHERE delivered_at IS NULL
                      AND status IN ('delivered', 'picked_up', 'completed')
                ");
            }
        }

        // 3. order_returns: tenant-scoped unique RMA number, request_type, restocked_at, wider reason_code
        if (Schema::hasTable('order_returns')) {
            if ($driver === 'pgsql') {
                DB::statement('ALTER TABLE order_returns DROP CONSTRAINT IF EXISTS order_returns_rma_number_unique');
                DB::statement('DROP INDEX IF EXISTS order_returns_rma_number_unique');
                DB::statement('ALTER TABLE order_returns ALTER COLUMN reason_code TYPE VARCHAR(120)');
            } else {
                try {
                    DB::statement('DROP INDEX IF EXISTS order_returns_rma_number_unique');
                } catch (Throwable) {
                }
            }

            Schema::table('order_returns', function (Blueprint $table): void {
                if (! Schema::hasColumn('order_returns', 'request_type')) {
                    $table->string('request_type', 24)->default('return_refund');
                }
                if (! Schema::hasColumn('order_returns', 'restocked_at')) {
                    $table->timestamp('restocked_at')->nullable();
                }
            });

            $hasCompositeUnique = false;
            if ($driver === 'pgsql') {
                $hasCompositeUnique = DB::table('pg_indexes')
                    ->where('tablename', 'order_returns')
                    ->where('indexname', 'order_returns_tenant_rma_unique')
                    ->exists();
            } elseif ($driver === 'sqlite') {
                $indexes = DB::select("PRAGMA index_list('order_returns')");
                foreach ($indexes as $idx) {
                    if (($idx->name ?? '') === 'order_returns_tenant_rma_unique') {
                        $hasCompositeUnique = true;
                        break;
                    }
                }
            }

            if (! $hasCompositeUnique) {
                Schema::table('order_returns', function (Blueprint $table): void {
                    $table->unique(['tenant_id', 'rma_number'], 'order_returns_tenant_rma_unique');
                });
            }
        }

        // 4. store_items: is_returnable + return_window_days
        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                if (! Schema::hasColumn('store_items', 'is_returnable')) {
                    $table->boolean('is_returnable')->default(true);
                }
                if (! Schema::hasColumn('store_items', 'return_window_days')) {
                    $table->unsignedSmallInteger('return_window_days')->nullable();
                }
            });
        }

        // 5. customer_wallets + RLS
        if (! Schema::hasTable('customer_wallets')) {
            Schema::create('customer_wallets', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('customer_id')->index();
                $table->bigInteger('balance_paise')->default(0);
                $table->timestamps();

                $table->unique(['tenant_id', 'customer_id'], 'customer_wallets_tenant_customer_unique');
            });

            if ($driver === 'pgsql') {
                RlsHelper::enableRls('customer_wallets');
            }
        }

        // 6. wallet_transactions + RLS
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

            if ($driver === 'pgsql') {
                RlsHelper::enableRls('wallet_transactions');
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('wallet_transactions');
        Schema::dropIfExists('customer_wallets');

        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                foreach (['is_returnable', 'return_window_days'] as $col) {
                    if (Schema::hasColumn('store_items', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('order_returns')) {
            if (DB::getDriverName() === 'pgsql') {
                DB::statement('ALTER TABLE order_returns DROP CONSTRAINT IF EXISTS order_returns_tenant_rma_unique');
                DB::statement('DROP INDEX IF EXISTS order_returns_tenant_rma_unique');
            } else {
                try {
                    DB::statement('DROP INDEX IF EXISTS order_returns_tenant_rma_unique');
                } catch (Throwable) {
                }
            }

            Schema::table('order_returns', function (Blueprint $table): void {
                foreach (['request_type', 'restocked_at'] as $col) {
                    if (Schema::hasColumn('order_returns', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('orders') && Schema::hasColumn('orders', 'delivered_at')) {
            Schema::table('orders', function (Blueprint $table): void {
                $table->dropColumn('delivered_at');
            });
        }

        if (Schema::hasTable('customers') && Schema::hasColumn('customers', 'loyalty_enrolled_at')) {
            Schema::table('customers', function (Blueprint $table): void {
                $table->dropColumn('loyalty_enrolled_at');
            });
        }
    }
};
