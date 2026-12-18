<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('stores')) {
            return;
        }

        DB::table('stores')->orderBy('id')->chunk(200, function ($stores) {
            foreach ($stores as $store) {
                $settings = is_string($store->settings) ? json_decode($store->settings, true) : $store->settings;
                if (! is_array($settings)) {
                    continue;
                }
                $online = $settings['online_store'] ?? null;
                if (! is_array($online)) {
                    continue;
                }

                $changed = false;
                $storeTheme = strtolower((string) ($online['basics']['storeTheme'] ?? ''));
                if (str_contains($storeTheme, 'fashion') || str_contains($storeTheme, 'atelier')) {
                    $online['basics']['storeTheme'] = 'Counter — Modern Retail (Default)';
                    $changed = true;
                }

                $activeTheme = strtolower((string) ($online['themeConfig']['activeTheme'] ?? ''));
                if (str_contains($activeTheme, 'fashion') || str_contains($activeTheme, 'atelier')) {
                    $online['themeConfig']['activeTheme'] = 'Counter — Modern Retail (Default)';
                    $changed = true;
                }

                if ($changed) {
                    $settings['online_store'] = $online;
                    DB::table('stores')->where('id', $store->id)->update([
                        'settings' => json_encode($settings),
                        'updated_at' => now(),
                    ]);
                }
            }
        });
    }

    public function down(): void
    {
        // Safe non-destructive migration; no rollback needed.
    }
};
