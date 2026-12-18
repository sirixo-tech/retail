<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table) {
                if (! Schema::hasColumn('store_items', 'is_available')) {
                    $table->boolean('is_available')->default(true);
                }
                if (! Schema::hasColumn('store_items', 'translations')) {
                    $table->json('translations')->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('store_items')) {
            Schema::table('store_items', function (Blueprint $table) {
                $drops = array_values(array_filter(
                    ['is_available', 'translations'],
                    fn (string $col): bool => Schema::hasColumn('store_items', $col)
                ));
                if ($drops !== []) {
                    $table->dropColumn($drops);
                }
            });
        }
    }
};
