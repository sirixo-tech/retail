<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('stock_transfers') && ! Schema::hasColumn('stock_transfers', 'fleet_trip_id')) {
            Schema::table('stock_transfers', function (Blueprint $table): void {
                $table->uuid('fleet_trip_id')->nullable()->index('stock_transfers_fleet_trip_idx');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('stock_transfers') && Schema::hasColumn('stock_transfers', 'fleet_trip_id')) {
            Schema::table('stock_transfers', function (Blueprint $table): void {
                try {
                    $table->dropIndex('stock_transfers_fleet_trip_idx');
                } catch (Throwable) {
                }
                $table->dropColumn('fleet_trip_id');
            });
        }
    }
};
