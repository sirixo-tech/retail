<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('customer_feedback')) {
            return;
        }

        $addOrderId = ! Schema::hasColumn('customer_feedback', 'order_id');
        $addTags = ! Schema::hasColumn('customer_feedback', 'tags');
        $addUpdatedAt = ! Schema::hasColumn('customer_feedback', 'updated_at');

        if ($addOrderId || $addTags || $addUpdatedAt) {
            Schema::table('customer_feedback', function (Blueprint $table) use ($addOrderId, $addTags, $addUpdatedAt): void {
                if ($addOrderId) {
                    $table->uuid('order_id')->nullable();
                    $table->index(['tenant_id', 'order_id'], 'customer_feedback_tenant_order_idx');
                }
                if ($addTags) {
                    $table->json('tags')->nullable();
                }
                if ($addUpdatedAt) {
                    $table->timestamp('updated_at')->nullable();
                }
            });
        }

        if (DB::getDriverName() === 'pgsql' && Schema::hasColumn('customer_feedback', 'comment')) {
            DB::statement('ALTER TABLE customer_feedback ALTER COLUMN comment TYPE text');
        }
    }

    public function down(): void
    {
        if (! Schema::hasTable('customer_feedback')) {
            return;
        }

        Schema::table('customer_feedback', function (Blueprint $table): void {
            if (Schema::hasColumn('customer_feedback', 'order_id')) {
                try {
                    $table->dropIndex('customer_feedback_tenant_order_idx');
                } catch (Throwable) {
                }
                $table->dropColumn('order_id');
            }
            if (Schema::hasColumn('customer_feedback', 'tags')) {
                $table->dropColumn('tags');
            }
            if (Schema::hasColumn('customer_feedback', 'updated_at')) {
                $table->dropColumn('updated_at');
            }
        });
    }
};
