<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('stock_transfer_lines')) {
            return;
        }

        Schema::table('stock_transfer_lines', function (Blueprint $table): void {
            if (! Schema::hasColumn('stock_transfer_lines', 'batch_id')) {
                $table->uuid('batch_id')->nullable()->index();
            }
            if (! Schema::hasColumn('stock_transfer_lines', 'batch_number')) {
                $table->string('batch_number', 100)->nullable();
            }
            if (! Schema::hasColumn('stock_transfer_lines', 'expiry_date')) {
                $table->date('expiry_date')->nullable();
            }
            if (! Schema::hasColumn('stock_transfer_lines', 'manufacturing_date')) {
                $table->date('manufacturing_date')->nullable();
            }
            if (! Schema::hasColumn('stock_transfer_lines', 'batch_allocations_json')) {
                $table->text('batch_allocations_json')->nullable();
            }
        });
    }

    public function down(): void
    {
        if (! Schema::hasTable('stock_transfer_lines')) {
            return;
        }

        Schema::table('stock_transfer_lines', function (Blueprint $table): void {
            if (Schema::hasColumn('stock_transfer_lines', 'batch_id')) {
                try {
                    $table->dropIndex(['batch_id']);
                } catch (Throwable) {
                }
            }
            $cols = array_values(array_filter([
                'batch_id',
                'batch_number',
                'expiry_date',
                'manufacturing_date',
                'batch_allocations_json',
            ], fn (string $c): bool => Schema::hasColumn('stock_transfer_lines', $c)));

            if ($cols !== []) {
                $table->dropColumn($cols);
            }
        });
    }
};
