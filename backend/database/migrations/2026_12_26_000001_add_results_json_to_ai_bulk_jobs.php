<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('ai_bulk_jobs') && ! Schema::hasColumn('ai_bulk_jobs', 'results_json')) {
            Schema::table('ai_bulk_jobs', function (Blueprint $table) {
                $table->json('results_json')->nullable()->after('errors_json');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('ai_bulk_jobs') && Schema::hasColumn('ai_bulk_jobs', 'results_json')) {
            Schema::table('ai_bulk_jobs', function (Blueprint $table) {
                $table->dropColumn('results_json');
            });
        }
    }
};
