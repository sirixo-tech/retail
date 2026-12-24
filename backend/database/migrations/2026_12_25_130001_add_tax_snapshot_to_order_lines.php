<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('order_lines')) {
            Schema::table('order_lines', function (Blueprint $table): void {
                if (! Schema::hasColumn('order_lines', 'gst_bps')) {
                    $table->unsignedInteger('gst_bps')->nullable();
                }
                if (! Schema::hasColumn('order_lines', 'cess_bps')) {
                    $table->unsignedInteger('cess_bps')->nullable();
                }
                if (! Schema::hasColumn('order_lines', 'hsn_snapshot')) {
                    $table->string('hsn_snapshot', 32)->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('order_lines')) {
            Schema::table('order_lines', function (Blueprint $table): void {
                foreach (['gst_bps', 'cess_bps', 'hsn_snapshot'] as $col) {
                    if (Schema::hasColumn('order_lines', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
