<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Exact 35 tenant-scoped tables audited in Appendix C that lacked a leading tenant_id index.
     *
     * @var list<string>
     */
    private const MISSING_TENANT_INDEX_TABLES = [
        'billing_invoices',
        'billing_utrs',
        'cms_pages',
        'counters',
        'customer_addresses',
        'customer_feedback',
        'daily_store_metrics',
        'delivery_messages',
        'delivery_partner_settings',
        'delivery_zones',
        'impersonation_tickets',
        'integration_logs',
        'invoice_series',
        'khata_entries',
        'loyalty_entries',
        'model_has_roles',
        'payment_gateways',
        'payments',
        'phone_otps',
        'pos_holds',
        'pos_quick_keys',
        'print_jobs',
        'purchase_returns',
        'report_schedules',
        'saved_reports',
        'shift_cash_movements',
        'shifts',
        'stock_counts',
        'stock_reservations',
        'stock_transfers',
        'store_items',
        'storefronts',
        'supplier_ledger_entries',
        'supplier_payments',
        'webhook_endpoints',
    ];

    public function up(): void
    {
        // 1. Ensure UNIQUE(store_item_id, store_id) exists on stock_balances
        if (Schema::hasTable('stock_balances') && ! $this->hasUniqueOn('stock_balances', ['store_item_id', 'store_id'])) {
            // Deduplicate any stale duplicate rows before adding unique constraint
            $duplicates = DB::table('stock_balances')
                ->select('store_item_id', 'store_id', DB::raw('COUNT(*) as cnt'))
                ->groupBy('store_item_id', 'store_id')
                ->havingRaw('COUNT(*) > 1')
                ->get();

            foreach ($duplicates as $dup) {
                $rows = DB::table('stock_balances')
                    ->where('store_item_id', $dup->store_item_id)
                    ->where('store_id', $dup->store_id)
                    ->orderByDesc('updated_at')
                    ->get();

                $keep = $rows->first();
                if ($keep) {
                    $dropIds = $rows->skip(1)->pluck('id')->all();
                    if ($dropIds !== []) {
                        DB::table('stock_balances')->whereIn('id', $dropIds)->delete();
                    }
                }
            }

            Schema::table('stock_balances', function (Blueprint $table) {
                $table->unique(['store_item_id', 'store_id'], 'stock_balances_item_store_uniq');
            });
        }

        // 2. Leading tenant_id indexes on all 35 missing tenant tables
        foreach (self::MISSING_TENANT_INDEX_TABLES as $tableName) {
            if (! Schema::hasTable($tableName) || ! Schema::hasColumn($tableName, 'tenant_id')) {
                continue;
            }
            $indexName = "p1_{$tableName}_tenant_id_idx";
            if (! $this->hasIndexNamed($tableName, $indexName) && ! $this->hasLeadingColumnIndex($tableName, 'tenant_id')) {
                Schema::table($tableName, function (Blueprint $table) use ($indexName) {
                    $table->index('tenant_id', $indexName);
                });
            }
        }

        // 3. High-traffic composite scale indexes
        $composites = [
            ['store_items', ['tenant_id', 'store_id', 'status'], 'p1_store_items_tenant_store_status_idx'],
            ['orders', ['tenant_id', 'store_id', 'created_at'], 'p1_orders_tenant_store_created_idx'],
            ['payments', ['tenant_id', 'order_id', 'status'], 'p1_payments_tenant_order_status_idx'],
            ['stock_ledger_entries', ['tenant_id', 'store_item_id', 'occurred_at'], 'p1_stock_ledger_tenant_item_occ_idx'],
        ];

        foreach ($composites as [$tableName, $cols, $indexName]) {
            if (! Schema::hasTable($tableName) || $this->hasIndexNamed($tableName, $indexName)) {
                continue;
            }
            $allColsPresent = true;
            foreach ($cols as $col) {
                if (! Schema::hasColumn($tableName, $col)) {
                    $allColsPresent = false;
                    break;
                }
            }
            if ($allColsPresent) {
                Schema::table($tableName, function (Blueprint $table) use ($cols, $indexName) {
                    $table->index($cols, $indexName);
                });
            }
        }

        // 4. New core tables for Phases 3–5 (Idempotency, Opening Stock Excel Import, Delivery Time Slots, Digital License Keys)
        if (! Schema::hasTable('idempotency_keys')) {
            Schema::create('idempotency_keys', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->nullable();
                $table->uuid('actor_id')->nullable();
                $table->string('scope', 64);
                $table->string('idempotency_key', 160);
                $table->string('request_hash', 64);
                $table->unsignedSmallInteger('response_status')->nullable();
                $table->longText('response_body')->nullable();
                $table->timestamp('locked_at')->nullable();
                $table->timestamp('expires_at');
                $table->timestamps();

                $table->unique(['tenant_id', 'scope', 'idempotency_key'], 'idem_tenant_scope_key_uniq');
                $table->index(['scope', 'idempotency_key'], 'idem_scope_key_idx');
                $table->index('expires_at', 'idem_expires_at_idx');
            });
        }

        if (! Schema::hasTable('opening_stock_imports')) {
            Schema::create('opening_stock_imports', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->uuid('created_by')->nullable();
                $table->string('import_type', 24)->default('single'); // single | variant
                $table->string('policy', 24)->default('all_or_nothing'); // all_or_nothing | skip_invalid
                $table->string('filename', 255);
                $table->string('file_hash', 64)->nullable();
                $table->string('status', 32)->default('preview'); // preview | queued | processing | completed | failed | reversed
                $table->unsignedInteger('total_rows')->default(0);
                $table->unsignedInteger('valid_rows')->default(0);
                $table->unsignedInteger('imported_rows')->default(0);
                $table->unsignedInteger('failed_rows')->default(0);
                $table->decimal('total_qty', 14, 3)->default(0);
                $table->bigInteger('total_value_paise')->default(0);
                $table->json('summary_json')->nullable();
                $table->timestamp('committed_at')->nullable();
                $table->timestamp('reversed_at')->nullable();
                $table->uuid('reversed_by')->nullable();
                $table->text('reversal_reason')->nullable();
                $table->timestamps();

                $table->index('tenant_id', 'osi_tenant_idx');
                $table->index(['tenant_id', 'store_id', 'created_at'], 'osi_tenant_store_created_idx');
                $table->index('file_hash', 'osi_file_hash_idx');
            });
        }

        if (! Schema::hasTable('opening_stock_import_rows')) {
            Schema::create('opening_stock_import_rows', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('import_id');
                $table->unsignedInteger('row_number');
                $table->string('product_code', 120)->nullable();
                $table->string('variant_code', 120)->nullable();
                $table->uuid('store_item_id')->nullable();
                $table->decimal('qty', 14, 3)->default(0);
                $table->bigInteger('unit_cost_paise')->nullable();
                $table->string('batch_number', 80)->nullable();
                $table->date('expiry_date')->nullable();
                $table->string('bin_code', 80)->nullable();
                $table->string('status', 24)->default('pending'); // valid | invalid | imported | skipped | reversed
                $table->string('error_code', 64)->nullable();
                $table->text('error_message')->nullable();
                $table->uuid('ledger_entry_id')->nullable();
                $table->uuid('reversal_ledger_entry_id')->nullable();
                $table->timestamps();

                $table->index('tenant_id', 'osir_tenant_idx');
                $table->index(['import_id', 'row_number'], 'osir_import_row_idx');
                $table->index('store_item_id', 'osir_store_item_idx');
            });
        }

        if (! Schema::hasTable('delivery_time_slots')) {
            Schema::create('delivery_time_slots', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->string('fulfillment_type', 24)->default('delivery'); // delivery | pickup | both
                $table->string('label', 100);
                $table->unsignedTinyInteger('day_of_week')->nullable(); // 0=Sun..6=Sat; null = every day
                $table->string('start_time', 8); // HH:MM
                $table->string('end_time', 8);   // HH:MM
                $table->unsignedInteger('max_orders')->default(20);
                $table->unsignedInteger('cutoff_minutes')->default(30);
                $table->unsignedInteger('min_lead_minutes')->default(30);
                $table->boolean('is_active')->default(true);
                $table->integer('sort_order')->default(0);
                $table->timestamps();

                $table->index('tenant_id', 'dts_tenant_idx');
                $table->index(['tenant_id', 'store_id', 'is_active'], 'dts_tenant_store_active_idx');
            });
        }

        if (! Schema::hasTable('delivery_slot_exceptions')) {
            Schema::create('delivery_slot_exceptions', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id');
                $table->uuid('slot_id')->nullable();
                $table->date('exception_date');
                $table->string('action', 24)->default('close'); // close | override_capacity
                $table->unsignedInteger('override_max_orders')->nullable();
                $table->string('reason', 200)->nullable();
                $table->timestamps();

                $table->index('tenant_id', 'dse_tenant_idx');
                $table->index(['store_id', 'exception_date'], 'dse_store_date_idx');
                $table->index('slot_id', 'dse_slot_idx');
            });
        }

        if (! Schema::hasTable('product_license_keys')) {
            Schema::create('product_license_keys', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id')->nullable();
                $table->uuid('store_item_id');
                $table->text('key_ciphertext');
                $table->string('key_hash', 64);
                $table->string('key_last4', 8)->nullable();
                $table->string('batch_label', 100)->nullable();
                $table->string('status', 24)->default('available'); // available | reserved | sold | revoked | expired
                $table->uuid('sale_id')->nullable();
                $table->uuid('order_id')->nullable();
                $table->uuid('customer_id')->nullable();
                $table->timestamp('expires_at')->nullable();
                $table->timestamp('allocated_at')->nullable();
                $table->timestamp('revoked_at')->nullable();
                $table->string('revoke_reason', 240)->nullable();
                $table->uuid('actor_id')->nullable();
                $table->timestamps();

                $table->unique(['tenant_id', 'key_hash'], 'plk_tenant_hash_uniq');
                $table->index(['tenant_id', 'store_item_id', 'status'], 'plk_tenant_item_status_idx');
                $table->index('sale_id', 'plk_sale_idx');
                $table->index('order_id', 'plk_order_idx');
                $table->index('customer_id', 'plk_customer_idx');
                $table->index('expires_at', 'plk_expires_at_idx');
            });
        }

        // 5. Additive columns for Digital License Keys, Delivery Slots & 3-Way Match Invoices
        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table) {
                if (! Schema::hasColumn('store_items', 'is_digital_license')) {
                    $table->boolean('is_digital_license')->default(false);
                }
                if (! Schema::hasColumn('store_items', 'license_pool_low_threshold')) {
                    $table->unsignedInteger('license_pool_low_threshold')->default(5);
                }
            });
        }

        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table) {
                if (! Schema::hasColumn('orders', 'delivery_slot_id')) {
                    $table->uuid('delivery_slot_id')->nullable();
                    $table->index('delivery_slot_id', 'p1_orders_delivery_slot_idx');
                }
                if (! Schema::hasColumn('orders', 'delivery_slot_date')) {
                    $table->date('delivery_slot_date')->nullable();
                }
            });
        }

        if (Schema::hasTable('supplier_invoices')) {
            Schema::table('supplier_invoices', function (Blueprint $table) {
                if (! Schema::hasColumn('supplier_invoices', 'po_expected_paise')) {
                    $table->bigInteger('po_expected_paise')->default(0);
                }
                if (! Schema::hasColumn('supplier_invoices', 'payment_status')) {
                    $table->string('payment_status', 24)->default('unpaid'); // unpaid | partial | paid
                }
                if (! Schema::hasColumn('supplier_invoices', 'paid_at')) {
                    $table->timestamp('paid_at')->nullable();
                }
                if (! Schema::hasColumn('supplier_invoices', 'override_reason')) {
                    $table->text('override_reason')->nullable();
                }
            });
        }

        // 6. PostgreSQL-only strict integrity: append-only stock_ledger_entries trigger + ON DELETE RESTRICT FKs
        if (DB::getDriverName() === 'pgsql') {
            if (Schema::hasTable('stock_ledger_entries')) {
                DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION prevent_stock_ledger_mutation()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'stock_ledger_entries is immutable and append-only; insert a compensating entry instead.'
        USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_ledger_immutable ON stock_ledger_entries;
CREATE TRIGGER trg_stock_ledger_immutable
    BEFORE UPDATE OR DELETE ON stock_ledger_entries
    FOR EACH ROW
    EXECUTE FUNCTION prevent_stock_ledger_mutation();
SQL);
            }

            $fkSpecs = [
                ['stock_ledger_entries', 'fk_p1_stock_ledger_store_item', 'store_item_id', 'store_items', 'id'],
                ['stock_balances', 'fk_p1_stock_balances_store_item', 'store_item_id', 'store_items', 'id'],
                ['sale_lines', 'fk_p1_sale_lines_sale', 'sale_id', 'sales', 'id'],
                ['order_lines', 'fk_p1_order_lines_order', 'order_id', 'orders', 'id'],
            ];

            foreach ($fkSpecs as [$table, $constraint, $col, $refTable, $refCol]) {
                if (! Schema::hasTable($table) || ! Schema::hasTable($refTable)) {
                    continue;
                }
                DB::unprepared(<<<SQL
DO \$\$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '{$constraint}') THEN
        ALTER TABLE "{$table}"
            ADD CONSTRAINT "{$constraint}"
            FOREIGN KEY ("{$col}") REFERENCES "{$refTable}" ("{$refCol}")
            ON DELETE RESTRICT NOT VALID;
    END IF;
END \$\$;
SQL);
            }
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() === 'pgsql') {
            DB::unprepared('DROP TRIGGER IF EXISTS trg_stock_ledger_immutable ON stock_ledger_entries;');
            DB::unprepared('DROP FUNCTION IF EXISTS prevent_stock_ledger_mutation();');

            foreach ([
                ['stock_ledger_entries', 'fk_p1_stock_ledger_store_item'],
                ['stock_balances', 'fk_p1_stock_balances_store_item'],
                ['sale_lines', 'fk_p1_sale_lines_sale'],
                ['order_lines', 'fk_p1_order_lines_order'],
            ] as [$table, $constraint]) {
                if (Schema::hasTable($table)) {
                    DB::unprepared("ALTER TABLE \"{$table}\" DROP CONSTRAINT IF EXISTS \"{$constraint}\";");
                }
            }
        }

        if (Schema::hasTable('supplier_invoices')) {
            Schema::table('supplier_invoices', function (Blueprint $table) {
                $drop = array_values(array_filter(
                    ['po_expected_paise', 'payment_status', 'paid_at', 'override_reason'],
                    fn ($col) => Schema::hasColumn('supplier_invoices', $col)
                ));
                if ($drop !== []) {
                    $table->dropColumn($drop);
                }
            });
        }

        if (Schema::hasTable('orders')) {
            if ($this->hasIndexNamed('orders', 'p1_orders_delivery_slot_idx')) {
                Schema::table('orders', function (Blueprint $table) {
                    $table->dropIndex('p1_orders_delivery_slot_idx');
                });
            }
            Schema::table('orders', function (Blueprint $table) {
                $drop = array_values(array_filter(
                    ['delivery_slot_id', 'delivery_slot_date'],
                    fn ($col) => Schema::hasColumn('orders', $col)
                ));
                if ($drop !== []) {
                    $table->dropColumn($drop);
                }
            });
        }

        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table) {
                $drop = array_values(array_filter(
                    ['is_digital_license', 'license_pool_low_threshold'],
                    fn ($col) => Schema::hasColumn('store_items', $col)
                ));
                if ($drop !== []) {
                    $table->dropColumn($drop);
                }
            });
        }

        Schema::dropIfExists('product_license_keys');
        Schema::dropIfExists('delivery_slot_exceptions');
        Schema::dropIfExists('delivery_time_slots');
        Schema::dropIfExists('opening_stock_import_rows');
        Schema::dropIfExists('opening_stock_imports');
        Schema::dropIfExists('idempotency_keys');

        foreach ([
            ['store_items', 'p1_store_items_tenant_store_status_idx'],
            ['orders', 'p1_orders_tenant_store_created_idx'],
            ['payments', 'p1_payments_tenant_order_status_idx'],
            ['stock_ledger_entries', 'p1_stock_ledger_tenant_item_occ_idx'],
        ] as [$tableName, $indexName]) {
            if (Schema::hasTable($tableName) && $this->hasIndexNamed($tableName, $indexName)) {
                Schema::table($tableName, function (Blueprint $table) use ($indexName) {
                    $table->dropIndex($indexName);
                });
            }
        }

        foreach (self::MISSING_TENANT_INDEX_TABLES as $tableName) {
            $indexName = "p1_{$tableName}_tenant_id_idx";
            if (Schema::hasTable($tableName) && $this->hasIndexNamed($tableName, $indexName)) {
                Schema::table($tableName, function (Blueprint $table) use ($indexName) {
                    $table->dropIndex($indexName);
                });
            }
        }

        if (Schema::hasTable('stock_balances') && $this->hasIndexNamed('stock_balances', 'stock_balances_item_store_uniq')) {
            Schema::table('stock_balances', function (Blueprint $table) {
                $table->dropUnique('stock_balances_item_store_uniq');
            });
        }
    }

    private function hasIndexNamed(string $table, string $indexName): bool
    {
        $driver = DB::getDriverName();
        if ($driver === 'sqlite') {
            $rows = DB::select("PRAGMA index_list(\"{$table}\")");
            foreach ($rows as $row) {
                if ((string) $row->name === $indexName) {
                    return true;
                }
            }

            return false;
        }
        if ($driver === 'pgsql') {
            return DB::table('pg_indexes')
                ->where('tablename', $table)
                ->where('indexname', $indexName)
                ->exists();
        }

        return false;
    }

    private function hasLeadingColumnIndex(string $table, string $column): bool
    {
        $driver = DB::getDriverName();
        if ($driver === 'sqlite') {
            $indexes = DB::select("PRAGMA index_list(\"{$table}\")");
            foreach ($indexes as $idx) {
                $info = DB::select("PRAGMA index_info(\"{$idx->name}\")");
                if (! empty($info) && (string) $info[0]->name === $column) {
                    return true;
                }
            }

            return false;
        }
        if ($driver === 'pgsql') {
            $rows = DB::select(
                'SELECT indexdef FROM pg_indexes WHERE tablename = ?',
                [$table]
            );
            foreach ($rows as $row) {
                if (preg_match('/\(\s*"?'.preg_quote($column, '/').'"?(?:\s*,|\s*\))/i', (string) $row->indexdef)) {
                    return true;
                }
            }

            return false;
        }

        return false;
    }

    /**
     * @param  list<string>  $columns
     */
    private function hasUniqueOn(string $table, array $columns): bool
    {
        $driver = DB::getDriverName();
        if ($driver === 'sqlite') {
            $indexes = DB::select("PRAGMA index_list(\"{$table}\")");
            foreach ($indexes as $idx) {
                if (! (bool) $idx->unique) {
                    continue;
                }
                $info = DB::select("PRAGMA index_info(\"{$idx->name}\")");
                $cols = array_map(fn ($r) => (string) $r->name, $info);
                if ($cols === $columns) {
                    return true;
                }
            }

            return false;
        }
        if ($driver === 'pgsql') {
            $needle = implode(', ', $columns);
            $rows = DB::select(
                'SELECT indexdef FROM pg_indexes WHERE tablename = ? AND indexdef ILIKE \'CREATE UNIQUE INDEX%\'',
                [$table]
            );
            foreach ($rows as $row) {
                $norm = str_replace('"', '', (string) $row->indexdef);
                if (stripos($norm, "({$needle})") !== false) {
                    return true;
                }
            }

            return false;
        }

        return false;
    }
};
