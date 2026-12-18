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
        if (! Schema::hasTable('order_fulfillments')) {
            Schema::create('order_fulfillments', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index('order_fulfillments_tenant_id_idx');
                $table->uuid('order_id')->index('order_fulfillments_order_id_idx');
                $table->uuid('store_id')->index('order_fulfillments_store_id_idx');
                $table->string('fulfillment_number', 64)->unique('order_fulfillments_number_uniq');
                $table->unsignedSmallInteger('leg_index')->default(1);
                $table->string('status', 32)->default('new');
                $table->bigInteger('subtotal_paise')->default(0);
                $table->bigInteger('tax_paise')->default(0);
                $table->bigInteger('total_paise')->default(0);
                $table->decimal('distance_km', 8, 2)->nullable();
                $table->unsignedInteger('eta_minutes')->nullable();
                $table->json('routing_meta')->nullable();
                $table->timestamp('printed_at')->nullable();
                $table->timestamps();

                $table->foreign('order_id')->references('id')->on('orders')->cascadeOnDelete();
                $table->foreign('store_id')->references('id')->on('stores')->restrictOnDelete();
                $table->index(['tenant_id', 'store_id', 'status'], 'order_fulfillments_tenant_store_status_idx');
                $table->index(['order_id', 'leg_index'], 'order_fulfillments_order_leg_idx');
            });
        }

        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('orders', 'is_split_order')) {
                    $table->boolean('is_split_order')->default(false);
                }
                if (! Schema::hasColumn('orders', 'fulfillment_count')) {
                    $table->unsignedSmallInteger('fulfillment_count')->default(1);
                }
            });
        }

        if (Schema::hasTable('order_lines') && ! Schema::hasColumn('order_lines', 'order_fulfillment_id')) {
            Schema::table('order_lines', function (Blueprint $table): void {
                $table->uuid('order_fulfillment_id')->nullable();
                $table->index('order_fulfillment_id', 'order_lines_order_fulfillment_id_idx');
                if (DB::getDriverName() !== 'sqlite') {
                    $table->foreign('order_fulfillment_id', 'order_lines_order_fulfillment_id_foreign')
                        ->references('id')
                        ->on('order_fulfillments')
                        ->nullOnDelete();
                }
            });
        }

        RlsHelper::enableRls('order_fulfillments');
    }

    public function down(): void
    {
        if (Schema::hasTable('order_lines') && Schema::hasColumn('order_lines', 'order_fulfillment_id')) {
            if (DB::getDriverName() !== 'sqlite') {
                try {
                    Schema::table('order_lines', function (Blueprint $table): void {
                        $table->dropForeign('order_lines_order_fulfillment_id_foreign');
                    });
                } catch (Throwable) {
                }
            }

            try {
                Schema::table('order_lines', function (Blueprint $table): void {
                    $table->dropIndex('order_lines_order_fulfillment_id_idx');
                });
            } catch (Throwable) {
            }

            Schema::table('order_lines', function (Blueprint $table): void {
                $table->dropColumn('order_fulfillment_id');
            });
        }

        if (Schema::hasTable('orders')) {
            $dropCols = array_values(array_filter(
                ['fulfillment_count', 'is_split_order'],
                static fn (string $col): bool => Schema::hasColumn('orders', $col)
            ));
            if ($dropCols !== []) {
                Schema::table('orders', function (Blueprint $table) use ($dropCols): void {
                    $table->dropColumn($dropCols);
                });
            }
        }

        RlsHelper::disableRls('order_fulfillments');
        Schema::dropIfExists('order_fulfillments');
    }
};
