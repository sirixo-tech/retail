<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('time_slots')) {
            Schema::create('time_slots', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->string('name');
                $table->string('start_time')->default('00:00');
                $table->string('end_time')->default('23:59');
                $table->json('days_of_week')->nullable();
                $table->json('channels')->nullable(); // ["pos", "online"]
                $table->json('category_ids')->nullable();
                $table->integer('sort_order')->default(0);
                $table->boolean('is_active')->default(true);
                $table->timestamps();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('time_slots');
    }
};
