<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('stores')) {
            Schema::table('stores', function (Blueprint $table) {
                if (! Schema::hasColumn('stores', 'staff_qr_token')) {
                    $table->string('staff_qr_token', 64)->nullable()->unique();
                }
                if (! Schema::hasColumn('stores', 'staff_qr_rotated_at')) {
                    $table->timestamp('staff_qr_rotated_at')->nullable();
                }
                if (! Schema::hasColumn('stores', 'staff_qr_enabled')) {
                    $table->boolean('staff_qr_enabled')->default(true);
                }
            });

            if (Schema::hasColumn('stores', 'staff_qr_token')) {
                $storeIds = DB::table('stores')
                    ->whereNull('staff_qr_token')
                    ->orWhere('staff_qr_token', '')
                    ->pluck('id');

                foreach ($storeIds as $storeId) {
                    $token = Str::random(32);
                    while (DB::table('stores')->where('staff_qr_token', $token)->exists()) {
                        $token = Str::random(32);
                    }
                    DB::table('stores')
                        ->where('id', $storeId)
                        ->update([
                            'staff_qr_token' => $token,
                            'staff_qr_enabled' => true,
                        ]);
                }
            }
        }

        if (Schema::hasTable('attendance_punches')) {
            Schema::table('attendance_punches', function (Blueprint $table) {
                if (! Schema::hasColumn('attendance_punches', 'store_id')) {
                    $table->uuid('store_id')->nullable()->index();
                }
                if (! Schema::hasColumn('attendance_punches', 'latitude')) {
                    $table->decimal('latitude', 10, 7)->nullable();
                }
                if (! Schema::hasColumn('attendance_punches', 'longitude')) {
                    $table->decimal('longitude', 10, 7)->nullable();
                }
                if (! Schema::hasColumn('attendance_punches', 'device_info')) {
                    $table->string('device_info', 190)->nullable();
                }
            });
        }

        if (Schema::hasTable('hrm_employees')) {
            $driver = DB::getDriverName();
            if ($driver === 'pgsql') {
                if (Schema::hasColumn('hrm_employees', 'portal_password_hash')) {
                    DB::statement('ALTER TABLE hrm_employees ALTER COLUMN portal_password_hash DROP NOT NULL');
                }
                if (Schema::hasColumn('hrm_employees', 'date_of_birth')) {
                    DB::statement('ALTER TABLE hrm_employees ALTER COLUMN date_of_birth DROP NOT NULL');
                }
            } else {
                Schema::table('hrm_employees', function (Blueprint $table) {
                    if (Schema::hasColumn('hrm_employees', 'portal_password_hash')) {
                        $table->string('portal_password_hash')->nullable()->change();
                    }
                    if (Schema::hasColumn('hrm_employees', 'date_of_birth')) {
                        $table->date('date_of_birth')->nullable()->change();
                    }
                });
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('attendance_punches')) {
            try {
                Schema::table('attendance_punches', function (Blueprint $table) {
                    $table->dropIndex('attendance_punches_store_id_index');
                });
            } catch (Throwable) {
            }

            Schema::table('attendance_punches', function (Blueprint $table) {
                foreach (['device_info', 'longitude', 'latitude', 'store_id'] as $col) {
                    if (Schema::hasColumn('attendance_punches', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('stores')) {
            Schema::table('stores', function (Blueprint $table) {
                if (Schema::hasColumn('stores', 'staff_qr_enabled')) {
                    $table->dropColumn('staff_qr_enabled');
                }
                if (Schema::hasColumn('stores', 'staff_qr_rotated_at')) {
                    $table->dropColumn('staff_qr_rotated_at');
                }
                if (Schema::hasColumn('stores', 'staff_qr_token')) {
                    $table->dropUnique(['staff_qr_token']);
                    $table->dropColumn('staff_qr_token');
                }
            });
        }
    }
};
