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
        if (Schema::hasTable('print_jobs') && ! Schema::hasColumn('print_jobs', 'expires_at')) {
            Schema::table('print_jobs', function (Blueprint $table): void {
                $table->timestamp('expires_at')->nullable()->after('next_retry_at');
            });

            $driver = DB::getDriverName();
            try {
                if ($driver === 'pgsql' || $driver === 'sqlite') {
                    DB::statement('CREATE INDEX IF NOT EXISTS "print_jobs_status_expires_at_idx" ON "print_jobs" ("status", "expires_at")');
                } else {
                    Schema::table('print_jobs', function (Blueprint $table): void {
                        $table->index(['status', 'expires_at'], 'print_jobs_status_expires_at_idx');
                    });
                }
            } catch (Throwable) {
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('print_jobs') && Schema::hasColumn('print_jobs', 'expires_at')) {
            try {
                Schema::table('print_jobs', function (Blueprint $table): void {
                    $table->dropIndex('print_jobs_status_expires_at_idx');
                });
            } catch (Throwable) {
            }

            Schema::table('print_jobs', function (Blueprint $table): void {
                $table->dropColumn('expires_at');
            });
        }
    }
};
