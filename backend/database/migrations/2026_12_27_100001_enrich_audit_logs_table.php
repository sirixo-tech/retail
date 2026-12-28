<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        Schema::table('audit_logs', function (Blueprint $table): void {
            if (! Schema::hasColumn('audit_logs', 'store_id')) {
                $table->uuid('store_id')->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'request_id')) {
                $table->string('request_id', 64)->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'actor_role')) {
                $table->string('actor_role', 64)->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'channel')) {
                $table->string('channel', 32)->nullable();
            }
        });

        // Additive composite indexes guarded for idempotency across SQLite & PostgreSQL 16.
        // Never performs UPDATE/DELETE on audit_logs (preserves PG append-only immutability trigger).
        $driver = DB::getDriverName();
        if (in_array($driver, ['pgsql', 'sqlite'], true)) {
            if (! $this->hasCompositeIndex('audit_logs', ['tenant_id', 'created_at'])) {
                DB::statement('CREATE INDEX IF NOT EXISTS "audit_logs_tenant_created_at_idx" ON "audit_logs" ("tenant_id", "created_at")');
            }
            if (! $this->hasCompositeIndex('audit_logs', ['tenant_id', 'store_id', 'created_at'])) {
                DB::statement('CREATE INDEX IF NOT EXISTS "audit_logs_tenant_store_created_at_idx" ON "audit_logs" ("tenant_id", "store_id", "created_at")');
            }
        } else {
            Schema::table('audit_logs', function (Blueprint $table): void {
                if (! $this->hasCompositeIndex('audit_logs', ['tenant_id', 'created_at'])) {
                    $table->index(['tenant_id', 'created_at'], 'audit_logs_tenant_created_at_idx');
                }
                if (! $this->hasCompositeIndex('audit_logs', ['tenant_id', 'store_id', 'created_at'])) {
                    $table->index(['tenant_id', 'store_id', 'created_at'], 'audit_logs_tenant_store_created_at_idx');
                }
            });
        }
    }

    public function down(): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }

        $driver = DB::getDriverName();
        if (in_array($driver, ['pgsql', 'sqlite'], true)) {
            DB::statement('DROP INDEX IF EXISTS "audit_logs_tenant_store_created_at_idx"');
            DB::statement('DROP INDEX IF EXISTS "audit_logs_tenant_created_at_idx"');
        } else {
            Schema::table('audit_logs', function (Blueprint $table): void {
                if (Schema::hasIndex('audit_logs', 'audit_logs_tenant_store_created_at_idx')) {
                    $table->dropIndex('audit_logs_tenant_store_created_at_idx');
                }
                if (Schema::hasIndex('audit_logs', 'audit_logs_tenant_created_at_idx')) {
                    $table->dropIndex('audit_logs_tenant_created_at_idx');
                }
            });
        }

        Schema::table('audit_logs', function (Blueprint $table): void {
            foreach (['channel', 'actor_role', 'request_id', 'store_id'] as $col) {
                if (Schema::hasColumn('audit_logs', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }

    /**
     * @param  list<string>  $columns
     */
    private function hasCompositeIndex(string $table, array $columns): bool
    {
        try {
            $indexes = Schema::getIndexes($table);
            foreach ($indexes as $index) {
                $idxCols = $index['columns'] ?? [];
                if ($idxCols === $columns) {
                    return true;
                }
            }
        } catch (Throwable) {
            return false;
        }

        return false;
    }
};
