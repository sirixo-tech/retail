<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('stores', function (Blueprint $table) {
            if (! Schema::hasColumn('stores', 'warehouse_kind')) {
                $table->string('warehouse_kind', 24)->nullable()->index();
            }
            if (! Schema::hasColumn('stores', 'linked_store_id')) {
                $table->uuid('linked_store_id')->nullable()->index();
            }
            if (! Schema::hasColumn('stores', 'accepts_online_orders')) {
                $table->boolean('accepts_online_orders')->default(true)->index();
            }
        });

        // Backfill from stores.settings JSON for existing warehouses
        $defaultWhIds = DB::table('tenants')
            ->get(['id', 'settings'])
            ->map(function ($t) {
                $s = is_string($t->settings) ? json_decode($t->settings, true) : (array) $t->settings;

                return $s['profile']['default_fulfillment_warehouse_id'] ?? null;
            })
            ->filter()
            ->all();

        $warehouses = DB::table('stores')
            ->where('location_role', 'warehouse')
            ->get(['id', 'settings']);

        foreach ($warehouses as $wh) {
            $settings = is_string($wh->settings) ? json_decode($wh->settings, true) : (array) $wh->settings;
            $kind = $settings['warehouse_kind'] ?? null;
            $linkedId = $settings['linked_store_id'] ?? null;
            if (! in_array($kind, ['in_house', 'outsourced'], true)) {
                $kind = $linkedId ? 'in_house' : 'outsourced';
            }
            $acceptsOnline = isset($settings['accepts_online_orders'])
                ? (bool) $settings['accepts_online_orders']
                : ($kind === 'in_house' || in_array($wh->id, $defaultWhIds, true));

            DB::table('stores')->where('id', $wh->id)->update([
                'warehouse_kind' => $kind,
                'linked_store_id' => $linkedId ?: null,
                'accepts_online_orders' => $acceptsOnline,
            ]);
        }
    }

    public function down(): void
    {
        Schema::table('stores', function (Blueprint $table) {
            foreach (['accepts_online_orders', 'linked_store_id', 'warehouse_kind'] as $col) {
                if (Schema::hasColumn('stores', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
