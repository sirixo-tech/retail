<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('recommendation_rules')) {
            return;
        }

        $addMinCart = ! Schema::hasColumn('recommendation_rules', 'min_cart_paise');
        $addHeadline = ! Schema::hasColumn('recommendation_rules', 'headline');
        $addHideOos = ! Schema::hasColumn('recommendation_rules', 'hide_out_of_stock');

        if (! $addMinCart && ! $addHeadline && ! $addHideOos) {
            return;
        }

        Schema::table('recommendation_rules', function (Blueprint $table) use ($addMinCart, $addHeadline, $addHideOos): void {
            if ($addMinCart) {
                $table->unsignedBigInteger('min_cart_paise')->nullable();
            }
            if ($addHeadline) {
                $table->string('headline', 120)->nullable();
            }
            if ($addHideOos) {
                $table->boolean('hide_out_of_stock')->default(true);
            }
        });
    }

    public function down(): void
    {
        if (! Schema::hasTable('recommendation_rules')) {
            return;
        }

        $columnsToDrop = array_values(array_filter(
            ['min_cart_paise', 'headline', 'hide_out_of_stock'],
            static fn (string $column): bool => Schema::hasColumn('recommendation_rules', $column),
        ));

        if ($columnsToDrop === []) {
            return;
        }

        Schema::table('recommendation_rules', function (Blueprint $table) use ($columnsToDrop): void {
            $table->dropColumn($columnsToDrop);
        });
    }
};
