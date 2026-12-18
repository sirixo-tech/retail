<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('stock_ledger_entries', function (Blueprint $table) {
            if (! Schema::hasColumn('stock_ledger_entries', 'actor_id')) {
                $table->uuid('actor_id')->nullable()->index();
            }
            if (! Schema::hasColumn('stock_ledger_entries', 'warehouse_hub_id')) {
                $table->uuid('warehouse_hub_id')->nullable()->index();
            }
            $table->index(['tenant_id', 'store_id', 'occurred_at'], 'sle_tenant_store_occurred_idx');
        });

        Schema::table('goods_receipts', function (Blueprint $table) {
            if (! Schema::hasColumn('goods_receipts', 'warehouse_hub_id')) {
                $table->uuid('warehouse_hub_id')->nullable()->index();
            }
        });

        // DB-level unique constraint for GRN idempotency (tenant_id, client_uuid)
        $driver = DB::getDriverName();
        if ($driver === 'pgsql') {
            DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS grn_tenant_client_uuid_uq ON goods_receipts (tenant_id, client_uuid) WHERE client_uuid IS NOT NULL');
        } else {
            Schema::table('goods_receipts', function (Blueprint $table) {
                $table->unique(['tenant_id', 'client_uuid'], 'grn_tenant_client_uuid_uq');
            });
        }

        Schema::table('sales', function (Blueprint $table) {
            if (! Schema::hasColumn('sales', 'fulfilling_store_id')) {
                $table->uuid('fulfilling_store_id')->nullable()->index();
            }
        });

        // Backfill sales.fulfilling_store_id from store_id (and orders.allocated_store_id where linked)
        DB::table('sales')->whereNull('fulfilling_store_id')->update([
            'fulfilling_store_id' => DB::raw('store_id'),
        ]);
        if (Schema::hasTable('orders') && Schema::hasColumn('orders', 'sale_id') && Schema::hasColumn('orders', 'allocated_store_id')) {
            $linked = DB::table('orders')
                ->whereNotNull('sale_id')
                ->whereNotNull('allocated_store_id')
                ->get(['sale_id', 'allocated_store_id']);
            foreach ($linked as $row) {
                DB::table('sales')->where('id', $row->sale_id)->update([
                    'fulfilling_store_id' => $row->allocated_store_id,
                ]);
            }
        }
    }

    public function down(): void
    {
        $driver = DB::getDriverName();
        if ($driver === 'pgsql') {
            DB::statement('DROP INDEX IF EXISTS grn_tenant_client_uuid_uq');
        } else {
            Schema::table('goods_receipts', function (Blueprint $table) {
                $table->dropUnique('grn_tenant_client_uuid_uq');
            });
        }

        Schema::table('goods_receipts', function (Blueprint $table) {
            if (Schema::hasColumn('goods_receipts', 'warehouse_hub_id')) {
                $table->dropColumn('warehouse_hub_id');
            }
        });

        Schema::table('stock_ledger_entries', function (Blueprint $table) {
            $table->dropIndex('sle_tenant_store_occurred_idx');
            foreach (['warehouse_hub_id', 'actor_id'] as $col) {
                if (Schema::hasColumn('stock_ledger_entries', $col)) {
                    $table->dropColumn($col);
                }
            }
        });

        Schema::table('sales', function (Blueprint $table) {
            if (Schema::hasColumn('sales', 'fulfilling_store_id')) {
                $table->dropColumn('fulfilling_store_id');
            }
        });
    }
};
