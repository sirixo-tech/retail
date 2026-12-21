<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('tenants')) {
            return;
        }

        $tenants = DB::table('tenants')->get(['id', 'settings']);
        foreach ($tenants as $tenant) {
            $settings = is_string($tenant->settings)
                ? (json_decode($tenant->settings, true) ?: [])
                : (is_array($tenant->settings) ? $tenant->settings : []);

            $profile = is_array($settings['profile'] ?? null) ? $settings['profile'] : [];
            if (($profile['ecommerce_enabled'] ?? true) !== false) {
                continue;
            }

            // Respect tenants whose store explicitly disabled Online Store in settings
            $explicitlyDisabled = false;
            if (Schema::hasTable('stores')) {
                $stores = DB::table('stores')
                    ->where('tenant_id', $tenant->id)
                    ->get(['settings']);
                foreach ($stores as $st) {
                    $stCfg = is_string($st->settings)
                        ? (json_decode($st->settings, true) ?: [])
                        : (is_array($st->settings) ? $st->settings : []);
                    if (is_array($stCfg['online_store']['basics'] ?? null)
                        && array_key_exists('enabled', $stCfg['online_store']['basics'])
                        && $stCfg['online_store']['basics']['enabled'] === false) {
                        $explicitlyDisabled = true;
                        break;
                    }
                }
            }

            if ($explicitlyDisabled) {
                continue;
            }

            $profile['ecommerce_enabled'] = true;
            $settings['profile'] = $profile;

            DB::table('tenants')
                ->where('id', $tenant->id)
                ->update([
                    'settings' => json_encode($settings, JSON_UNESCAPED_UNICODE),
                    'updated_at' => now(),
                ]);
        }
    }

    public function down(): void
    {
        // Data heal migration — intentionally non-destructive on rollback.
    }
};
