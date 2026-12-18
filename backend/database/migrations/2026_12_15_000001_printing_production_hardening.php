<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('print_jobs')) {
            return;
        }

        Schema::table('print_jobs', function (Blueprint $table): void {
            if (! Schema::hasColumn('print_jobs', 'order_id')) {
                $table->uuid('order_id')->nullable()->after('sale_id');
            }
            if (! Schema::hasColumn('print_jobs', 'department_id')) {
                $table->uuid('department_id')->nullable()->after('order_id');
            }
            if (! Schema::hasColumn('print_jobs', 'printer_id')) {
                $table->uuid('printer_id')->nullable()->after('department_id');
            }
            if (! Schema::hasColumn('print_jobs', 'sequence')) {
                $table->smallInteger('sequence')->default(1)->after('printer_id');
            }
            if (! Schema::hasColumn('print_jobs', 'next_retry_at')) {
                $table->timestamp('next_retry_at')->nullable()->after('retry_count');
            }
            if (! Schema::hasColumn('print_jobs', 'trigger_source')) {
                $table->string('trigger_source', 32)->nullable()->after('purpose');
            }
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('CREATE INDEX IF NOT EXISTS "print_jobs_agent_poll_idx" ON "print_jobs" ("store_id", "status", "printer_id", "next_retry_at", "created_at")');
            DB::statement('CREATE INDEX IF NOT EXISTS "print_jobs_order_dedup_idx" ON "print_jobs" ("store_id", "order_id", "department_id", "purpose")');
        } else {
            try {
                Schema::table('print_jobs', function (Blueprint $table): void {
                    $table->index(
                        ['store_id', 'status', 'printer_id', 'next_retry_at', 'created_at'],
                        'print_jobs_agent_poll_idx'
                    );
                });
            } catch (Throwable) {
                // Index already exists
            }

            try {
                Schema::table('print_jobs', function (Blueprint $table): void {
                    $table->index(
                        ['store_id', 'order_id', 'department_id', 'purpose'],
                        'print_jobs_order_dedup_idx'
                    );
                });
            } catch (Throwable) {
                // Index already exists
            }
        }
    }

    public function down(): void
    {
        if (! Schema::hasTable('print_jobs')) {
            return;
        }

        if (DB::getDriverName() === 'pgsql') {
            DB::statement('DROP INDEX IF EXISTS "print_jobs_agent_poll_idx"');
            DB::statement('DROP INDEX IF EXISTS "print_jobs_order_dedup_idx"');
        } else {
            try {
                Schema::table('print_jobs', function (Blueprint $table): void {
                    $table->dropIndex('print_jobs_agent_poll_idx');
                });
            } catch (Throwable) {
            }

            try {
                Schema::table('print_jobs', function (Blueprint $table): void {
                    $table->dropIndex('print_jobs_order_dedup_idx');
                });
            } catch (Throwable) {
            }
        }

        Schema::table('print_jobs', function (Blueprint $table): void {
            $cols = ['order_id', 'department_id', 'printer_id', 'sequence', 'next_retry_at', 'trigger_source'];
            $toDrop = array_values(array_filter($cols, static fn (string $c): bool => Schema::hasColumn('print_jobs', $c)));
            if ($toDrop !== []) {
                $table->dropColumn($toDrop);
            }
        });
    }
};
