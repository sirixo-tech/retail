<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // A12: Remove deprecated general.franchise_store_access_enabled from persisted platform_config_store
        if (Schema::hasTable('platform_config_store')) {
            $row = DB::table('platform_config_store')->where('key', 'selfx_platform_config_v1')->first();
            if ($row && is_string($row->value)) {
                $decoded = json_decode($row->value, true);
                if (is_array($decoded) && isset($decoded['general']['franchise_store_access_enabled'])) {
                    unset($decoded['general']['franchise_store_access_enabled']);
                    DB::table('platform_config_store')
                        ->where('key', 'selfx_platform_config_v1')
                        ->update(['value' => json_encode($decoded), 'updated_at' => now()]);
                }
            }
        }

        // A11: Add google_sub column to users & customers for secure Google OAuth linking
        if (Schema::hasTable('users') && ! Schema::hasColumn('users', 'google_sub')) {
            Schema::table('users', function (Blueprint $table) {
                $table->string('google_sub', 128)->nullable()->index('users_google_sub_idx');
            });
        }
        if (Schema::hasTable('customers') && ! Schema::hasColumn('customers', 'google_sub')) {
            Schema::table('customers', function (Blueprint $table) {
                $table->string('google_sub', 128)->nullable()->index('customers_google_sub_idx');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('users') && Schema::hasColumn('users', 'google_sub')) {
            Schema::table('users', function (Blueprint $table) {
                $table->dropIndex('users_google_sub_idx');
                $table->dropColumn('google_sub');
            });
        }
        if (Schema::hasTable('customers') && Schema::hasColumn('customers', 'google_sub')) {
            Schema::table('customers', function (Blueprint $table) {
                $table->dropIndex('customers_google_sub_idx');
                $table->dropColumn('google_sub');
            });
        }
    }
};
