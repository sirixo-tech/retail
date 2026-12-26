<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('price_lists')) {
            return;
        }

        Schema::table('price_lists', function (Blueprint $table): void {
            if (! Schema::hasColumn('price_lists', 'starts_at')) {
                $table->timestamp('starts_at')->nullable();
            }
            if (! Schema::hasColumn('price_lists', 'ends_at')) {
                $table->timestamp('ends_at')->nullable();
            }
        });
    }

    public function down(): void
    {
        if (! Schema::hasTable('price_lists')) {
            return;
        }

        Schema::table('price_lists', function (Blueprint $table): void {
            foreach (['ends_at', 'starts_at'] as $col) {
                if (Schema::hasColumn('price_lists', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
