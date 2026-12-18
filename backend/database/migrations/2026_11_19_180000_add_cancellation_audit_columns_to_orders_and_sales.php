<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('orders', 'cancel_reason')) {
                    $table->string('cancel_reason', 160)->nullable();
                }
                if (! Schema::hasColumn('orders', 'cancel_comments')) {
                    $table->text('cancel_comments')->nullable();
                }
                if (! Schema::hasColumn('orders', 'cancelled_by')) {
                    $table->uuid('cancelled_by')->nullable();
                }
                if (! Schema::hasColumn('orders', 'cancelled_at')) {
                    $table->timestamp('cancelled_at')->nullable();
                }
                if (! Schema::hasColumn('orders', 'refund_status')) {
                    $table->string('refund_status', 32)->default('none');
                }
                if (! Schema::hasColumn('orders', 'refunded_paise')) {
                    $table->bigInteger('refunded_paise')->default(0);
                }
                if (! Schema::hasColumn('orders', 'refunded_at')) {
                    $table->timestamp('refunded_at')->nullable();
                }
            });
        }

        if (Schema::hasTable('sales')) {
            Schema::table('sales', function (Blueprint $table): void {
                if (! Schema::hasColumn('sales', 'cancel_reason')) {
                    $table->string('cancel_reason', 160)->nullable();
                }
                if (! Schema::hasColumn('sales', 'cancel_comments')) {
                    $table->text('cancel_comments')->nullable();
                }
                if (! Schema::hasColumn('sales', 'cancelled_by')) {
                    $table->uuid('cancelled_by')->nullable();
                }
                if (! Schema::hasColumn('sales', 'cancelled_at')) {
                    $table->timestamp('cancelled_at')->nullable();
                }
                if (! Schema::hasColumn('sales', 'refund_status')) {
                    $table->string('refund_status', 32)->default('none');
                }
                if (! Schema::hasColumn('sales', 'refunded_paise')) {
                    $table->bigInteger('refunded_paise')->default(0);
                }
                if (! Schema::hasColumn('sales', 'refunded_at')) {
                    $table->timestamp('refunded_at')->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                $cols = array_filter(
                    ['cancel_reason', 'cancel_comments', 'cancelled_by', 'cancelled_at', 'refund_status', 'refunded_paise', 'refunded_at'],
                    fn (string $c) => Schema::hasColumn('orders', $c),
                );
                if ($cols !== []) {
                    $table->dropColumn($cols);
                }
            });
        }

        if (Schema::hasTable('sales')) {
            Schema::table('sales', function (Blueprint $table): void {
                $cols = array_filter(
                    ['cancel_reason', 'cancel_comments', 'cancelled_by', 'cancelled_at', 'refund_status', 'refunded_paise', 'refunded_at'],
                    fn (string $c) => Schema::hasColumn('sales', $c),
                );
                if ($cols !== []) {
                    $table->dropColumn($cols);
                }
            });
        }
    }
};
