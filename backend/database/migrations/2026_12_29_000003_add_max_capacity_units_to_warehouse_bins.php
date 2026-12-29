<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('warehouse_bins') && ! Schema::hasColumn('warehouse_bins', 'max_capacity_units')) {
            Schema::table('warehouse_bins', function (Blueprint $table): void {
                $table->integer('max_capacity_units')->nullable();
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('warehouse_bins') && Schema::hasColumn('warehouse_bins', 'max_capacity_units')) {
            Schema::table('warehouse_bins', function (Blueprint $table): void {
                $table->dropColumn('max_capacity_units');
            });
        }
    }
};
