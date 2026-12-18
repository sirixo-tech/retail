<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('counters')) {
            Schema::table('counters', function (Blueprint $table): void {
                if (! Schema::hasColumn('counters', 'auto_lock_enabled')) {
                    $table->boolean('auto_lock_enabled')->default(false);
                }
                if (! Schema::hasColumn('counters', 'auto_lock_minutes')) {
                    $table->unsignedSmallInteger('auto_lock_minutes')->default(5);
                }
            });
        }

        if (Schema::hasTable('tenant_categories')) {
            Schema::table('tenant_categories', function (Blueprint $table): void {
                if (! Schema::hasColumn('tenant_categories', 'translations')) {
                    $table->json('translations')->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('counters')) {
            Schema::table('counters', function (Blueprint $table): void {
                $dropCols = [];
                if (Schema::hasColumn('counters', 'auto_lock_enabled')) {
                    $dropCols[] = 'auto_lock_enabled';
                }
                if (Schema::hasColumn('counters', 'auto_lock_minutes')) {
                    $dropCols[] = 'auto_lock_minutes';
                }
                if ($dropCols !== []) {
                    $table->dropColumn($dropCols);
                }
            });
        }

        if (Schema::hasTable('tenant_categories')) {
            Schema::table('tenant_categories', function (Blueprint $table): void {
                if (Schema::hasColumn('tenant_categories', 'translations')) {
                    $table->dropColumn('translations');
                }
            });
        }
    }
};
