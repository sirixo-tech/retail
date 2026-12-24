<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('customer_feedback')) {
            return;
        }

        $addDeliveryRating = ! Schema::hasColumn('customer_feedback', 'delivery_rating');
        $addReply = ! Schema::hasColumn('customer_feedback', 'merchant_reply');
        $addRepliedAt = ! Schema::hasColumn('customer_feedback', 'merchant_replied_at');

        if ($addDeliveryRating || $addReply || $addRepliedAt) {
            Schema::table('customer_feedback', function (Blueprint $table) use ($addDeliveryRating, $addReply, $addRepliedAt): void {
                if ($addDeliveryRating) {
                    $table->unsignedTinyInteger('delivery_rating')->nullable();
                }
                if ($addReply) {
                    $table->text('merchant_reply')->nullable();
                }
                if ($addRepliedAt) {
                    $table->timestamp('merchant_replied_at')->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (! Schema::hasTable('customer_feedback')) {
            return;
        }

        Schema::table('customer_feedback', function (Blueprint $table): void {
            foreach (['delivery_rating', 'merchant_reply', 'merchant_replied_at'] as $col) {
                if (Schema::hasColumn('customer_feedback', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
