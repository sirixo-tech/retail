<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('stores')) {
            Schema::table('stores', function (Blueprint $table): void {
                if (! Schema::hasColumn('stores', 'lat')) {
                    $table->decimal('lat', 10, 7)->nullable()->after('pincode');
                }
                if (! Schema::hasColumn('stores', 'lng')) {
                    $table->decimal('lng', 10, 7)->nullable()->after('lat');
                }
            });

            // Unify legacy dark_store role into warehouse
            DB::table('stores')
                ->where('location_role', 'dark_store')
                ->update(['location_role' => 'warehouse', 'updated_at' => now()]);
        }

        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('orders', 'allocated_store_id')) {
                    $table->uuid('allocated_store_id')->nullable()->index()->after('store_id');
                }
            });
        }

        if (Schema::hasTable('tenants')) {
            $tenants = DB::table('tenants')->get(['id', 'settings']);
            foreach ($tenants as $tenant) {
                $settings = is_string($tenant->settings) ? (json_decode($tenant->settings, true) ?: []) : [];
                $profile = is_array($settings['profile'] ?? null) ? $settings['profile'] : [];
                $source = $profile['online_fulfillment_source'] ?? null;
                if ($source === 'dark_stores') {
                    $profile['online_fulfillment_source'] = 'warehouses';
                    $settings['profile'] = $profile;
                    DB::table('tenants')->where('id', $tenant->id)->update(['settings' => json_encode($settings)]);
                } elseif ($source === 'dark_store_then_store') {
                    $profile['online_fulfillment_source'] = 'warehouse_then_store';
                    $settings['profile'] = $profile;
                    DB::table('tenants')->where('id', $tenant->id)->update(['settings' => json_encode($settings)]);
                }
            }
        }

        // Seed popular flag on up to 6 active visible items per store that has no popular items yet
        if (Schema::hasTable('store_items')) {
            $storeIds = DB::table('stores')->pluck('id');
            foreach ($storeIds as $storeId) {
                $items = DB::table('store_items')
                    ->where('store_id', $storeId)
                    ->whereNull('deleted_at')
                    ->where('status', 'active')
                    ->orderBy('created_at')
                    ->get(['id', 'online_visible', 'details']);

                $hasPopular = false;
                foreach ($items as $it) {
                    $details = is_string($it->details) ? (json_decode($it->details, true) ?: []) : [];
                    if (! empty($details['is_popular']) || ! empty($details['featured'])) {
                        $hasPopular = true;
                        break;
                    }
                }
                if ($hasPopular || $items->isEmpty()) {
                    continue;
                }

                $seeded = 0;
                foreach ($items as $it) {
                    if ($seeded >= 6) {
                        break;
                    }
                    if (! $it->online_visible) {
                        continue;
                    }
                    $details = is_string($it->details) ? (json_decode($it->details, true) ?: []) : [];
                    $details['is_popular'] = true;
                    $details['featured'] = true;
                    DB::table('store_items')->where('id', $it->id)->update(['details' => json_encode($details)]);
                    $seeded++;
                }
            }
        }
    }

    public function down(): void
    {
        // Non-destructive unification
    }
};
