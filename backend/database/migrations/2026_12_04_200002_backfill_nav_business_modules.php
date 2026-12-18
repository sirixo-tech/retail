<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('platform_module_states')) {
            return;
        }

        $modules = config('modules_nav.modules', []);
        $now = now();
        foreach ($modules as $mod) {
            $key = (string) ($mod['key'] ?? '');
            if ($key === '') {
                continue;
            }
            $exists = DB::table('platform_module_states')->where('module_key', $key)->exists();
            if (! $exists) {
                DB::table('platform_module_states')->insert([
                    'module_key' => $key,
                    'global_enabled' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        // Safe backfill: do not delete module states on rollback.
    }
};
