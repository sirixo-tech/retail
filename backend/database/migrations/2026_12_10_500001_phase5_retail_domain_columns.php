<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                if (! Schema::hasColumn('store_items', 'plu_code')) {
                    $table->string('plu_code', 16)->nullable();
                    $table->index(['tenant_id', 'plu_code'], 'store_items_tenant_plu_idx');
                }
                if (! Schema::hasColumn('store_items', 'hsn_code')) {
                    $table->string('hsn_code', 16)->nullable();
                    $table->index('hsn_code', 'store_items_hsn_idx');
                }
                if (! Schema::hasColumn('store_items', 'cess_bps')) {
                    $table->unsignedSmallInteger('cess_bps')->default(0);
                }
                if (! Schema::hasColumn('store_items', 'reorder_qty')) {
                    $table->decimal('reorder_qty', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'max_stock')) {
                    $table->decimal('max_stock', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('store_items', 'food_meta')) {
                    $table->json('food_meta')->nullable();
                }
            });
        }

        if (Schema::hasTable('store_item_barcodes')) {
            Schema::table('store_item_barcodes', function (Blueprint $table): void {
                if (! Schema::hasColumn('store_item_barcodes', 'symbology')) {
                    $table->string('symbology', 24)->default('EAN13');
                }
                if (! Schema::hasColumn('store_item_barcodes', 'pack_qty')) {
                    $table->decimal('pack_qty', 12, 3)->default(1);
                }
            });
        }

        if (Schema::hasTable('stock_ledger_entries')) {
            Schema::table('stock_ledger_entries', function (Blueprint $table): void {
                if (! Schema::hasColumn('stock_ledger_entries', 'reason_code')) {
                    $table->string('reason_code', 40)->nullable();
                    $table->index('reason_code', 'sle_reason_code_idx');
                }
                if (! Schema::hasColumn('stock_ledger_entries', 'notes')) {
                    $table->text('notes')->nullable();
                }
            });
        }

        if (Schema::hasTable('stock_batches')) {
            Schema::table('stock_batches', function (Blueprint $table): void {
                if (! Schema::hasColumn('stock_batches', 'recalled_at')) {
                    $table->timestamp('recalled_at')->nullable();
                }
                if (! Schema::hasColumn('stock_batches', 'recall_reason')) {
                    $table->string('recall_reason', 300)->nullable();
                }
            });
        }

        if (Schema::hasTable('purchase_orders')) {
            Schema::table('purchase_orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('purchase_orders', 'price_locked_at')) {
                    $table->timestamp('price_locked_at')->nullable();
                }
            });
        }

        if (Schema::hasTable('print_jobs')) {
            Schema::table('print_jobs', function (Blueprint $table): void {
                if (! Schema::hasColumn('print_jobs', 'claimed_at')) {
                    $table->timestamp('claimed_at')->nullable();
                }
                if (! Schema::hasColumn('print_jobs', 'claimed_by_agent')) {
                    $table->string('claimed_by_agent', 120)->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('print_jobs')) {
            Schema::table('print_jobs', function (Blueprint $table): void {
                foreach (['claimed_at', 'claimed_by_agent'] as $col) {
                    if (Schema::hasColumn('print_jobs', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('purchase_orders') && Schema::hasColumn('purchase_orders', 'price_locked_at')) {
            Schema::table('purchase_orders', function (Blueprint $table): void {
                $table->dropColumn('price_locked_at');
            });
        }

        if (Schema::hasTable('stock_batches')) {
            Schema::table('stock_batches', function (Blueprint $table): void {
                foreach (['recalled_at', 'recall_reason'] as $col) {
                    if (Schema::hasColumn('stock_batches', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('stock_ledger_entries')) {
            Schema::table('stock_ledger_entries', function (Blueprint $table): void {
                if (Schema::hasColumn('stock_ledger_entries', 'reason_code')) {
                    $table->dropIndex('sle_reason_code_idx');
                    $table->dropColumn('reason_code');
                }
                if (Schema::hasColumn('stock_ledger_entries', 'notes')) {
                    $table->dropColumn('notes');
                }
            });
        }

        if (Schema::hasTable('store_item_barcodes')) {
            Schema::table('store_item_barcodes', function (Blueprint $table): void {
                foreach (['symbology', 'pack_qty'] as $col) {
                    if (Schema::hasColumn('store_item_barcodes', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table): void {
                if (Schema::hasColumn('store_items', 'plu_code')) {
                    $table->dropIndex('store_items_tenant_plu_idx');
                    $table->dropColumn('plu_code');
                }
                if (Schema::hasColumn('store_items', 'hsn_code')) {
                    $table->dropIndex('store_items_hsn_idx');
                    $table->dropColumn('hsn_code');
                }
                foreach (['cess_bps', 'reorder_qty', 'max_stock', 'food_meta'] as $col) {
                    if (Schema::hasColumn('store_items', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
