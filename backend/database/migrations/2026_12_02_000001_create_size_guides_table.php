<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('size_guides')) {
            Schema::create('size_guides', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('name', 160);
                $table->text('image_url')->nullable();
                $table->text('columns_json')->nullable();
                $table->text('rows_json')->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();
            });
        }

        if (Schema::hasTable('store_items') && ! Schema::hasColumn('store_items', 'size_guide_id')) {
            Schema::table('store_items', function (Blueprint $table) {
                $table->uuid('size_guide_id')->nullable()->index();
            });
        }
    }

    public function down(): void
    {
        // Forward-only safe migration
    }
};
