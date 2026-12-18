<?php

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Exact 5 tables listed in RlsHelper::TENANT_TABLES that lacked a tenant_id column,
     * paired with their parent table and join foreign key for portable backfill.
     *
     * @var array<string, array{parent: string, fk: string, index: string}>
     */
    private const RLS_BACKFILL_SPEC = [
        'sale_lines' => ['parent' => 'sales', 'fk' => 'sale_id', 'index' => 'sale_lines_tenant_id_idx'],
        'order_lines' => ['parent' => 'orders', 'fk' => 'order_id', 'index' => 'order_lines_tenant_id_idx'],
        'deliveries' => ['parent' => 'orders', 'fk' => 'order_id', 'index' => 'deliveries_tenant_id_idx'],
        'print_profiles' => ['parent' => 'stores', 'fk' => 'store_id', 'index' => 'print_profiles_tenant_id_idx'],
        'pairing_sessions' => ['parent' => 'stores', 'fk' => 'store_id', 'index' => 'pairing_sessions_tenant_id_idx'],
    ];

    public function up(): void
    {
        foreach (self::RLS_BACKFILL_SPEC as $tableName => $spec) {
            if (! Schema::hasTable($tableName)) {
                continue;
            }

            if (! Schema::hasColumn($tableName, 'tenant_id')) {
                Schema::table($tableName, function (Blueprint $table) use ($spec) {
                    $table->uuid('tenant_id')->nullable();
                    $table->index('tenant_id', $spec['index']);
                });
            }

            if (Schema::hasTable($spec['parent']) && Schema::hasColumn($spec['parent'], 'tenant_id')) {
                $parent = $spec['parent'];
                $fk = $spec['fk'];
                DB::statement(
                    "UPDATE \"{$tableName}\" "
                    ."SET \"tenant_id\" = (SELECT \"{$parent}\".\"tenant_id\" FROM \"{$parent}\" WHERE \"{$parent}\".\"id\" = \"{$tableName}\".\"{$fk}\") "
                    ."WHERE \"tenant_id\" IS NULL AND \"{$fk}\" IS NOT NULL"
                );
            }
        }

        if (DB::getDriverName() === 'pgsql') {
            RlsHelper::enableAll();
        }
    }

    public function down(): void
    {
        foreach (array_reverse(array_keys(self::RLS_BACKFILL_SPEC)) as $tableName) {
            if (! Schema::hasTable($tableName) || ! Schema::hasColumn($tableName, 'tenant_id')) {
                continue;
            }

            if (DB::getDriverName() === 'pgsql') {
                RlsHelper::disableRls($tableName);
            }

            $indexName = self::RLS_BACKFILL_SPEC[$tableName]['index'];
            Schema::table($tableName, function (Blueprint $table) use ($indexName) {
                $table->dropIndex($indexName);
                $table->dropColumn('tenant_id');
            });
        }
    }
};
