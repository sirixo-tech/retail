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
        $driver = DB::getDriverName();

        // 1. Allow role-free HRM hiring (hrm_employees.role_name nullable, default null)
        if (Schema::hasTable('hrm_employees') && Schema::hasColumn('hrm_employees', 'role_name')) {
            if ($driver === 'pgsql') {
                DB::statement('ALTER TABLE "hrm_employees" ALTER COLUMN "role_name" DROP NOT NULL');
                DB::statement('ALTER TABLE "hrm_employees" ALTER COLUMN "role_name" DROP DEFAULT');
            } else {
                Schema::table('hrm_employees', function (Blueprint $table): void {
                    $table->string('role_name', 60)->nullable()->default(null)->change();
                });
            }
        }

        // 2. Shift clock-out lock & grace policy columns on hrm_office_shifts
        if (Schema::hasTable('hrm_office_shifts')) {
            Schema::table('hrm_office_shifts', function (Blueprint $table): void {
                if (! Schema::hasColumn('hrm_office_shifts', 'min_shift_minutes')) {
                    $table->integer('min_shift_minutes')->nullable();
                }
                if (! Schema::hasColumn('hrm_office_shifts', 'early_clockout_grace_minutes')) {
                    $table->integer('early_clockout_grace_minutes')->default(15);
                }
                if (! Schema::hasColumn('hrm_office_shifts', 'lock_clockout_until_shift_end')) {
                    $table->boolean('lock_clockout_until_shift_end')->default(true);
                }
            });
        }

        // 3. Attendance punch duration, overtime, override audit, and auto-checkout columns
        if (Schema::hasTable('attendance_punches')) {
            Schema::table('attendance_punches', function (Blueprint $table): void {
                if (! Schema::hasColumn('attendance_punches', 'worked_minutes')) {
                    $table->integer('worked_minutes')->nullable();
                }
                if (! Schema::hasColumn('attendance_punches', 'overtime_minutes')) {
                    $table->integer('overtime_minutes')->default(0);
                }
                if (! Schema::hasColumn('attendance_punches', 'break_minutes')) {
                    $table->integer('break_minutes')->default(0);
                }
                if (! Schema::hasColumn('attendance_punches', 'early_checkout_approved_by')) {
                    $table->uuid('early_checkout_approved_by')->nullable();
                }
                if (! Schema::hasColumn('attendance_punches', 'early_checkout_reason')) {
                    $table->string('early_checkout_reason', 255)->nullable();
                }
                if (! Schema::hasColumn('attendance_punches', 'auto_checked_out')) {
                    $table->boolean('auto_checked_out')->default(false);
                }
            });

            // 4. Deduplicate any legacy concurrent open punches before adding partial unique index
            if (in_array($driver, ['pgsql', 'sqlite'], true)) {
                $duplicates = DB::table('attendance_punches')
                    ->select('tenant_id', 'user_id')
                    ->whereNull('punched_out_at')
                    ->groupBy('tenant_id', 'user_id')
                    ->havingRaw('COUNT(*) > 1')
                    ->get();

                foreach ($duplicates as $dup) {
                    $openIds = DB::table('attendance_punches')
                        ->where('tenant_id', $dup->tenant_id)
                        ->where('user_id', $dup->user_id)
                        ->whereNull('punched_out_at')
                        ->orderByDesc('punched_in_at')
                        ->orderByDesc('id')
                        ->pluck('id');

                    $staleIds = $openIds->slice(1)->values()->all();
                    if ($staleIds !== []) {
                        DB::table('attendance_punches')
                            ->whereIn('id', $staleIds)
                            ->update([
                                'punched_out_at' => DB::raw('punched_in_at'),
                                'worked_minutes' => 0,
                                'overtime_minutes' => 0,
                                'auto_checked_out' => true,
                                'notes' => 'Auto-closed duplicate open punch during migration',
                                'updated_at' => now(),
                            ]);
                    }
                }

                DB::statement(
                    'CREATE UNIQUE INDEX IF NOT EXISTS "attendance_punches_open_tenant_user_uniq" ON "attendance_punches" ("tenant_id", "user_id") WHERE "punched_out_at" IS NULL'
                );
            }
        }
    }

    public function down(): void
    {
        $driver = DB::getDriverName();

        if (Schema::hasTable('attendance_punches')) {
            if (in_array($driver, ['pgsql', 'sqlite'], true)) {
                DB::statement('DROP INDEX IF EXISTS "attendance_punches_open_tenant_user_uniq"');
            }

            Schema::table('attendance_punches', function (Blueprint $table): void {
                foreach ([
                    'auto_checked_out',
                    'early_checkout_reason',
                    'early_checkout_approved_by',
                    'break_minutes',
                    'overtime_minutes',
                    'worked_minutes',
                ] as $col) {
                    if (Schema::hasColumn('attendance_punches', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('hrm_office_shifts')) {
            Schema::table('hrm_office_shifts', function (Blueprint $table): void {
                foreach ([
                    'lock_clockout_until_shift_end',
                    'early_clockout_grace_minutes',
                    'min_shift_minutes',
                ] as $col) {
                    if (Schema::hasColumn('hrm_office_shifts', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
