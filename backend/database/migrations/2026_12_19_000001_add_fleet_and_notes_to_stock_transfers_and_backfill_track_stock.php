<?php

declare(strict_types=1);

use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('stock_transfers')) {
            Schema::table('stock_transfers', function (Blueprint $table): void {
                if (! Schema::hasColumn('stock_transfers', 'fleet_vehicle_id')) {
                    $table->uuid('fleet_vehicle_id')->nullable()->index('stock_transfers_fleet_vehicle_idx');
                }
                if (! Schema::hasColumn('stock_transfers', 'driver_id')) {
                    $table->uuid('driver_id')->nullable()->index('stock_transfers_driver_idx');
                }
                if (! Schema::hasColumn('stock_transfers', 'notes')) {
                    $table->text('notes')->nullable();
                }
            });
        }

        // Image 14 "Service" backfill (#11):
        // Physical items accidentally flagged with track_stock = false (or legacy always_in_stock)
        // whose details.type / details.product_type is NOT a service product are restored to track_stock = true.
        if (Schema::hasTable('store_items') && Schema::hasColumn('store_items', 'track_stock')) {
            $serviceTypes = ['service', 'service product'];
            $hasDetails = Schema::hasColumn('store_items', 'details');

            app(TenantContext::class)->withoutTenantScope(function () use ($serviceTypes, $hasDetails): void {
                $selectCols = $hasDetails ? ['id', 'details'] : ['id'];

                DB::table('store_items')
                    ->select($selectCols)
                    ->where('track_stock', false)
                    ->orderBy('id')
                    ->chunkById(200, function ($rows) use ($serviceTypes, $hasDetails): void {
                        foreach ($rows as $row) {
                            $details = [];
                            if ($hasDetails && $row->details !== null) {
                                if (is_string($row->details)) {
                                    $decoded = json_decode($row->details, true);
                                    if (is_array($decoded)) {
                                        $details = $decoded;
                                    }
                                } elseif (is_array($row->details)) {
                                    $details = $row->details;
                                }
                            }

                            $type = strtolower(trim((string) ($details['type'] ?? '')));
                            $productType = strtolower(trim((string) ($details['product_type'] ?? '')));

                            if (in_array($type, $serviceTypes, true) || in_array($productType, $serviceTypes, true)) {
                                continue;
                            }

                            $update = ['track_stock' => true];
                            if ($hasDetails && array_key_exists('always_in_stock', $details)) {
                                unset($details['always_in_stock']);
                                $update['details'] = $details !== [] ? json_encode($details) : null;
                            }

                            DB::table('store_items')
                                ->where('id', $row->id)
                                ->update($update);
                        }
                    }, 'id');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('stock_transfers')) {
            Schema::table('stock_transfers', function (Blueprint $table): void {
                if (Schema::hasColumn('stock_transfers', 'fleet_vehicle_id')) {
                    try {
                        $table->dropIndex('stock_transfers_fleet_vehicle_idx');
                    } catch (Throwable) {
                    }
                    $table->dropColumn('fleet_vehicle_id');
                }
                if (Schema::hasColumn('stock_transfers', 'driver_id')) {
                    try {
                        $table->dropIndex('stock_transfers_driver_idx');
                    } catch (Throwable) {
                    }
                    $table->dropColumn('driver_id');
                }
                if (Schema::hasColumn('stock_transfers', 'notes')) {
                    $table->dropColumn('notes');
                }
            });
        }
    }
};
