<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Allow PostgreSQL `CREATE INDEX CONCURRENTLY` to run online without blocking writes.
     */
    public $withinTransaction = false;

    /**
     * Hot query & join indexes (DB-06 / PERF-11 / DB-34 / DB-52 / FLOW-07).
     *
     * Each entry: [table, index_name, required_columns, columns_sql]
     *
     * @var list<array{0: string, 1: string, 2: list<string>, 3: string}>
     */
    private const HOT_INDEXES = [
        ['orders', 'perf_orders_allocated_store_status_created_idx', ['allocated_store_id', 'status', 'created_at'], '"allocated_store_id", "status", "created_at"'],
        ['sale_payments', 'perf_sale_payments_sale_id_idx', ['sale_id'], '"sale_id"'],
        ['order_lines', 'perf_order_lines_order_id_idx', ['order_id'], '"order_id"'],
        ['sale_lines', 'perf_sale_lines_store_item_id_idx', ['store_item_id'], '"store_item_id"'],
        ['payments', 'perf_payments_provider_ref_idx', ['provider', 'provider_reference'], '"provider", "provider_reference"'],
        ['store_item_prices', 'perf_store_item_prices_item_starts_idx', ['store_item_id', 'starts_at'], '"store_item_id", "starts_at" DESC'],
        ['print_jobs', 'perf_print_jobs_store_status_created_idx', ['store_id', 'status', 'created_at'], '"store_id", "status", "created_at"'],
        ['users', 'perf_users_phone_e164_idx', ['phone_e164'], '"phone_e164"'],
        ['stores', 'perf_stores_public_slug_idx', ['public_slug'], '"public_slug"'],
        ['stores', 'perf_stores_public_slug_lower_idx', ['public_slug'], 'LOWER("public_slug")'],
        ['sales', 'perf_sales_customer_id_idx', ['customer_id'], '"customer_id"'],
        ['sales', 'perf_sales_shift_id_idx', ['shift_id'], '"shift_id"'],
        ['purchase_order_lines', 'perf_po_lines_po_id_idx', ['purchase_order_id'], '"purchase_order_id"'],
        ['goods_receipt_lines', 'perf_grn_lines_grn_id_idx', ['goods_receipt_id'], '"goods_receipt_id"'],
        ['stock_transfer_lines', 'perf_transfer_lines_transfer_id_idx', ['transfer_id'], '"transfer_id"'],
        ['sale_return_lines', 'perf_return_lines_return_id_idx', ['sale_return_id'], '"sale_return_id"'],
    ];

    public function up(): void
    {
        $driver = DB::getDriverName();

        foreach (self::HOT_INDEXES as [$table, $indexName, $requiredColumns, $columnsSql]) {
            if (! $this->tableAndColumnsExist($table, $requiredColumns)) {
                continue;
            }

            // Skip redundant non-functional index on stores.public_slug if an index already covers it
            if ($indexName === 'perf_stores_public_slug_idx' && $this->hasExistingIndexNamed($table, 'stores_public_slug_unique')) {
                continue;
            }

            $this->createIndexOnline($driver, $table, $indexName, $columnsSql);
        }

        // DB-41: Convert full unique constraints on soft-deletable tables to PostgreSQL partial unique indexes
        // so soft-deleted SKUs, store codes/slugs, customer phones, and tenant slugs can be reused cleanly.
        if ($driver === 'pgsql') {
            $partialUniques = [
                ['store_items', 'store_items_store_id_sku_unique', 'store_items_store_id_sku_active_unique', ['store_id', 'sku', 'deleted_at'], '"store_id", "sku"'],
                ['stores', 'stores_tenant_id_code_unique', 'stores_tenant_id_code_active_unique', ['tenant_id', 'code', 'deleted_at'], '"tenant_id", "code"'],
                ['stores', 'stores_public_slug_unique', 'stores_public_slug_active_unique', ['public_slug', 'deleted_at'], '"public_slug"'],
                ['customers', 'customers_tenant_id_phone_e164_unique', 'customers_tenant_id_phone_e164_active_unique', ['tenant_id', 'phone_e164', 'deleted_at'], '"tenant_id", "phone_e164"'],
                ['tenants', 'tenants_slug_unique', 'tenants_slug_active_unique', ['slug', 'deleted_at'], '"slug"'],
            ];

            foreach ($partialUniques as [$table, $legacyName, $partialName, $cols, $colsSql]) {
                if (! $this->tableAndColumnsExist($table, $cols)) {
                    continue;
                }

                DB::statement("CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS \"{$partialName}\" ON \"{$table}\" ({$colsSql}) WHERE \"deleted_at\" IS NULL");
                DB::statement("ALTER TABLE \"{$table}\" DROP CONSTRAINT IF EXISTS \"{$legacyName}\"");
                DB::statement("DROP INDEX CONCURRENTLY IF EXISTS \"{$legacyName}\"");
            }
        }
    }

    public function down(): void
    {
        $driver = DB::getDriverName();

        foreach (array_reverse(self::HOT_INDEXES) as [$table, $indexName]) {
            if (! Schema::hasTable($table)) {
                continue;
            }

            $this->dropIndexOnline($driver, $indexName);
        }

        if ($driver === 'pgsql') {
            $partialUniques = [
                ['store_items', 'store_items_store_id_sku_unique', 'store_items_store_id_sku_active_unique', ['store_id', 'sku'], '"store_id", "sku"'],
                ['stores', 'stores_tenant_id_code_unique', 'stores_tenant_id_code_active_unique', ['tenant_id', 'code'], '"tenant_id", "code"'],
                ['stores', 'stores_public_slug_unique', 'stores_public_slug_active_unique', ['public_slug'], '"public_slug"'],
                ['customers', 'customers_tenant_id_phone_e164_unique', 'customers_tenant_id_phone_e164_active_unique', ['tenant_id', 'phone_e164'], '"tenant_id", "phone_e164"'],
                ['tenants', 'tenants_slug_unique', 'tenants_slug_active_unique', ['slug'], '"slug"'],
            ];

            foreach ($partialUniques as [$table, $legacyName, $partialName, $cols, $colsSql]) {
                if (! $this->tableAndColumnsExist($table, $cols)) {
                    continue;
                }

                DB::statement("DROP INDEX CONCURRENTLY IF EXISTS \"{$partialName}\"");
                DB::statement("CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS \"{$legacyName}\" ON \"{$table}\" ({$colsSql})");
            }
        }
    }

    /**
     * @param  list<string>  $columns
     */
    private function tableAndColumnsExist(string $table, array $columns): bool
    {
        if (! Schema::hasTable($table)) {
            return false;
        }

        foreach ($columns as $column) {
            if (! Schema::hasColumn($table, $column)) {
                return false;
            }
        }

        return true;
    }

    private function hasExistingIndexNamed(string $table, string $indexName): bool
    {
        try {
            return Schema::hasIndex($table, $indexName);
        } catch (Throwable) {
            return false;
        }
    }

    private function createIndexOnline(string $driver, string $table, string $indexName, string $columnsSql): void
    {
        if ($driver === 'pgsql') {
            DB::statement("CREATE INDEX CONCURRENTLY IF NOT EXISTS \"{$indexName}\" ON \"{$table}\" ({$columnsSql})");

            return;
        }

        if ($driver === 'sqlite') {
            DB::statement("CREATE INDEX IF NOT EXISTS \"{$indexName}\" ON \"{$table}\" ({$columnsSql})");

            return;
        }

        try {
            DB::statement("CREATE INDEX \"{$indexName}\" ON \"{$table}\" ({$columnsSql})");
        } catch (Throwable) {
            // Index already exists or functional index unsupported on fallback driver
        }
    }

    private function dropIndexOnline(string $driver, string $indexName): void
    {
        if ($driver === 'pgsql') {
            DB::statement("DROP INDEX CONCURRENTLY IF EXISTS \"{$indexName}\"");

            return;
        }

        if ($driver === 'sqlite') {
            DB::statement("DROP INDEX IF EXISTS \"{$indexName}\"");

            return;
        }

        try {
            DB::statement("DROP INDEX IF EXISTS \"{$indexName}\"");
        } catch (Throwable) {
        }
    }
};
