<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('platform_apps')) {
            return;
        }

        // Only backfill existing databases that already seeded the original 5 apps.
        // Fresh databases remain empty so PlatformAppController::ensureDefaultsIfEmpty() seeds all 8.
        if (DB::table('platform_apps')->count() === 0) {
            return;
        }

        $now = now();
        $missingDefaults = [
            [
                'key' => 'selfx-customer',
                'name' => 'SelfX Customer Shopping App',
                'tag' => 'System',
                'category' => 'Customer Commerce',
                'description' => 'Branded Android & iOS customer storefront app with live catalog browsing, UPI/COD checkout, loyalty rewards, and real-time order tracking.',
                'is_active' => true,
                'platforms' => json_encode(['android', 'ios']),
                'download_links' => json_encode([]),
                'in_app_updates' => json_encode([]),
                'sort_order' => 6,
                'icon' => 'shopping-bag',
                'color' => '#0ea5e9',
            ],
            [
                'key' => 'selfx-driver',
                'name' => 'SelfX Delivery Driver App',
                'tag' => 'System',
                'category' => 'Delivery & Logistics',
                'description' => 'Turn-by-turn dispatch companion for delivery riders with proof-of-delivery capture, live GPS tracking, and COD settlement.',
                'is_active' => true,
                'platforms' => json_encode(['android', 'ios']),
                'download_links' => json_encode([]),
                'in_app_updates' => json_encode([]),
                'sort_order' => 7,
                'icon' => 'truck',
                'color' => '#8b5cf6',
            ],
            [
                'key' => 'selfx-print-agent',
                'name' => 'SelfX Local Print Agent',
                'tag' => 'System',
                'category' => 'Hardware Bridge',
                'description' => 'Lightweight Windows, macOS & Linux background bridge for silent USB, LAN, and Bluetooth ESC/POS thermal receipt and KOT printing.',
                'is_active' => true,
                'platforms' => json_encode(['windows', 'macos', 'linux']),
                'download_links' => json_encode([]),
                'in_app_updates' => json_encode([]),
                'sort_order' => 8,
                'icon' => 'printer',
                'color' => '#14b8a6',
            ],
        ];

        foreach ($missingDefaults as $app) {
            $exists = DB::table('platform_apps')->where('key', $app['key'])->exists();
            if (! $exists) {
                DB::table('platform_apps')->insert(array_merge([
                    'id' => (string) Str::uuid(),
                    'created_at' => $now,
                    'updated_at' => $now,
                ], $app));
            }
        }
    }

    public function down(): void
    {
        // Additive data migration — preserve operator-configured platform_apps rows on rollback.
    }
};
