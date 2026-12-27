<?php

declare(strict_types=1);

use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('stores') || ! Schema::hasColumn('stores', 'settings')) {
            return;
        }

        $migrate = static function (): void {
            DB::table('stores')
                ->select(['id', 'settings'])
                ->orderBy('id')
                ->chunk(200, static function ($stores): void {
                    foreach ($stores as $store) {
                        if ($store->settings === null || $store->settings === '') {
                            continue;
                        }

                        $settings = is_string($store->settings)
                            ? json_decode($store->settings, true)
                            : (is_array($store->settings) ? $store->settings : null);

                        if (! is_array($settings)) {
                            continue;
                        }

                        if (
                            isset($settings['printer'])
                            && is_array($settings['printer'])
                            && strtolower(trim((string) ($settings['printer']['thermal_logo_mode'] ?? ''))) === 'esc_star_24'
                        ) {
                            $settings['printer']['thermal_logo_mode'] = 'gs_v_0_compact';
                            DB::table('stores')
                                ->where('id', $store->id)
                                ->update([
                                    'settings' => json_encode($settings),
                                    'updated_at' => now(),
                                ]);
                        }
                    }
                });
        };

        if (class_exists(TenantContext::class)) {
            app(TenantContext::class)->withoutTenantScope($migrate);
        } else {
            $migrate();
        }
    }

    public function down(): void
    {
        // Intentional no-op: stores may have subsequently selected their preferred thermal_logo_mode.
    }
};
