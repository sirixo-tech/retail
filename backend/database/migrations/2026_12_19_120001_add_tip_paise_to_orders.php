<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('orders') || Schema::hasColumn('orders', 'tip_paise')) {
            return;
        }

        Schema::table('orders', function (Blueprint $table): void {
            $table->bigInteger('tip_paise')->default(0);
        });
    }

    public function down(): void
    {
        if (! Schema::hasTable('orders') || ! Schema::hasColumn('orders', 'tip_paise')) {
            return;
        }

        Schema::table('orders', function (Blueprint $table): void {
            $table->dropColumn('tip_paise');
        });
    }
};
