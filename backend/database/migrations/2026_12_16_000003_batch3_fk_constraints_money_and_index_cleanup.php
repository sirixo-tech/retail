<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * PR-3A (`DB-05`, `DB-09`, `DB-10`):
 *  - Upgrades `coupons.value` and `coupon_redemptions.discount_paise` from 32-bit INTEGER to 64-bit BIGINT on PostgreSQL.
 *  - Drops redundant non-unique duplicate indexes (`CONCURRENTLY`) on catalog & e_invoices.
 *  - Casts `orders.delivery_staff_id` to native UUID on PostgreSQL.
 *  - Adds online `NOT VALID` -> `VALIDATE CONSTRAINT` foreign keys across core transactional parent-child edges.
 */
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        // 1. DB-09: Upgrade coupon monetary columns from 32-bit INTEGER to 64-bit BIGINT
        if (Schema::hasTable('coupons') && Schema::hasColumn('coupons', 'value')) {
            DB::statement('ALTER TABLE coupons ALTER COLUMN value TYPE BIGINT');
        }
        if (Schema::hasTable('coupon_redemptions') && Schema::hasColumn('coupon_redemptions', 'discount_paise')) {
            DB::statement('ALTER TABLE coupon_redemptions ALTER COLUMN discount_paise TYPE BIGINT');
        }

        // 2. DB-10: Drop redundant non-unique duplicate indexes online
        foreach ([
            'catalog.idx_catalog_products_status_category',
            'catalog.idx_catalog_identifiers_value_normalised',
            'public.e_invoices_irn_index',
        ] as $dupIdx) {
            try {
                DB::statement("DROP INDEX CONCURRENTLY IF EXISTS {$dupIdx}");
            } catch (Throwable) {
            }
        }

        // 3. DB-05: Cast orders.delivery_staff_id from VARCHAR(36) to native UUID (scrubbing any invalid non-UUIDs first)
        if (Schema::hasTable('orders') && Schema::hasColumn('orders', 'delivery_staff_id')) {
            $colType = DB::table('information_schema.columns')
                ->where('table_schema', 'public')
                ->where('table_name', 'orders')
                ->where('column_name', 'delivery_staff_id')
                ->value('data_type');
            if ($colType && strtolower((string) $colType) !== 'uuid') {
                DB::statement(<<<'SQL'
                    UPDATE orders
                    SET delivery_staff_id = NULL
                    WHERE delivery_staff_id IS NOT NULL
                      AND delivery_staff_id::text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                SQL);
                DB::statement('ALTER TABLE orders ALTER COLUMN delivery_staff_id TYPE UUID USING delivery_staff_id::uuid');
            }
        }

        // 4. DB-05: Add online NOT VALID FKs on core parent-child edges and validate online where clean
        $fks = [
            ['sale_lines', 'fk_sale_lines_sale_id', 'sale_id', 'sales', 'id', 'CASCADE'],
            ['sale_payments', 'fk_sale_payments_sale_id', 'sale_id', 'sales', 'id', 'CASCADE'],
            ['order_lines', 'fk_order_lines_order_id', 'order_id', 'orders', 'id', 'CASCADE'],
            ['purchase_order_lines', 'fk_po_lines_po_id', 'purchase_order_id', 'purchase_orders', 'id', 'CASCADE'],
            ['goods_receipt_lines', 'fk_grn_lines_grn_id', 'goods_receipt_id', 'goods_receipts', 'id', 'CASCADE'],
            ['stock_transfer_lines', 'fk_transfer_lines_transfer_id', 'transfer_id', 'stock_transfers', 'id', 'CASCADE'],
            ['stock_balances', 'fk_stock_balances_store_item_id', 'store_item_id', 'store_items', 'id', 'CASCADE'],
            ['stock_balances', 'fk_stock_balances_store_id', 'store_id', 'stores', 'id', 'CASCADE'],
        ];

        foreach ($fks as [$table, $name, $col, $refTable, $refCol, $onDelete]) {
            if (! Schema::hasTable($table) || ! Schema::hasColumn($table, $col) || ! Schema::hasTable($refTable)) {
                continue;
            }
            $exists = DB::table('pg_constraint')->where('conname', $name)->exists();
            if (! $exists) {
                try {
                    DB::statement("ALTER TABLE {$table} ADD CONSTRAINT {$name} FOREIGN KEY ({$col}) REFERENCES {$refTable} ({$refCol}) ON DELETE {$onDelete} NOT VALID");
                } catch (Throwable) {
                    continue;
                }
            }
            try {
                DB::statement("ALTER TABLE {$table} VALIDATE CONSTRAINT {$name}");
            } catch (Throwable) {
                // Keep NOT VALID enforced for all new writes if legacy orphan rows exist
            }
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        foreach ([
            ['sale_lines', 'fk_sale_lines_sale_id'],
            ['sale_payments', 'fk_sale_payments_sale_id'],
            ['order_lines', 'fk_order_lines_order_id'],
            ['purchase_order_lines', 'fk_po_lines_po_id'],
            ['goods_receipt_lines', 'fk_grn_lines_grn_id'],
            ['stock_transfer_lines', 'fk_transfer_lines_transfer_id'],
            ['stock_balances', 'fk_stock_balances_store_item_id'],
            ['stock_balances', 'fk_stock_balances_store_id'],
        ] as [$table, $name]) {
            if (Schema::hasTable($table)) {
                DB::statement("ALTER TABLE {$table} DROP CONSTRAINT IF EXISTS {$name}");
            }
        }
    }
};
