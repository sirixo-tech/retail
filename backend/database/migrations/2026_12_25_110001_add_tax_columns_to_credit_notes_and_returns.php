<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Wave P1 (CRIT-19): Additive statutory GST tax columns on `sale_credit_notes`
 * and `order_returns` so GST Credit Notes (Sec 34) & GSTR-1 CDNR/CDNUR carry
 * exact taxable, CGST, SGST, IGST, and Cess breakdowns without mutating
 * historical records.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('sale_credit_notes')) {
            Schema::table('sale_credit_notes', function (Blueprint $table): void {
                if (! Schema::hasColumn('sale_credit_notes', 'subtotal_paise')) {
                    $table->bigInteger('subtotal_paise')->default(0);
                }
                if (! Schema::hasColumn('sale_credit_notes', 'taxable_paise')) {
                    $table->bigInteger('taxable_paise')->default(0);
                }
                if (! Schema::hasColumn('sale_credit_notes', 'tax_paise')) {
                    $table->bigInteger('tax_paise')->default(0);
                }
                if (! Schema::hasColumn('sale_credit_notes', 'cgst_paise')) {
                    $table->bigInteger('cgst_paise')->default(0);
                }
                if (! Schema::hasColumn('sale_credit_notes', 'sgst_paise')) {
                    $table->bigInteger('sgst_paise')->default(0);
                }
                if (! Schema::hasColumn('sale_credit_notes', 'igst_paise')) {
                    $table->bigInteger('igst_paise')->default(0);
                }
                if (! Schema::hasColumn('sale_credit_notes', 'cess_paise')) {
                    $table->bigInteger('cess_paise')->default(0);
                }
                if (! Schema::hasColumn('sale_credit_notes', 'gst_bps')) {
                    $table->integer('gst_bps')->nullable();
                }
            });
        }

        if (Schema::hasTable('store_items') && Schema::hasColumn('store_items', 'gst_bps')) {
            // Decision D5: allow nullable store_items.gst_bps so blank/null inherits catalog tax class -> stores.default_gst_bps,
            // while explicit 0 means 0% GST exempt. Non-destructive: all existing rows keep their current value.
            Schema::table('store_items', function (Blueprint $table): void {
                $table->integer('gst_bps')->nullable()->change();
            });
        }

        if (Schema::hasTable('order_returns')) {
            Schema::table('order_returns', function (Blueprint $table): void {
                if (! Schema::hasColumn('order_returns', 'subtotal_paise')) {
                    $table->bigInteger('subtotal_paise')->default(0);
                }
                if (! Schema::hasColumn('order_returns', 'taxable_paise')) {
                    $table->bigInteger('taxable_paise')->default(0);
                }
                if (! Schema::hasColumn('order_returns', 'tax_paise')) {
                    $table->bigInteger('tax_paise')->default(0);
                }
                if (! Schema::hasColumn('order_returns', 'cgst_paise')) {
                    $table->bigInteger('cgst_paise')->default(0);
                }
                if (! Schema::hasColumn('order_returns', 'sgst_paise')) {
                    $table->bigInteger('sgst_paise')->default(0);
                }
                if (! Schema::hasColumn('order_returns', 'igst_paise')) {
                    $table->bigInteger('igst_paise')->default(0);
                }
                if (! Schema::hasColumn('order_returns', 'cess_paise')) {
                    $table->bigInteger('cess_paise')->default(0);
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('sale_credit_notes')) {
            $cols = array_values(array_filter(
                ['subtotal_paise', 'taxable_paise', 'tax_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'gst_bps'],
                static fn (string $c): bool => Schema::hasColumn('sale_credit_notes', $c)
            ));
            if ($cols !== []) {
                Schema::table('sale_credit_notes', static function (Blueprint $table) use ($cols): void {
                    $table->dropColumn($cols);
                });
            }
        }

        if (Schema::hasTable('order_returns')) {
            $cols = array_values(array_filter(
                ['subtotal_paise', 'taxable_paise', 'tax_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise'],
                static fn (string $c): bool => Schema::hasColumn('order_returns', $c)
            ));
            if ($cols !== []) {
                Schema::table('order_returns', static function (Blueprint $table) use ($cols): void {
                    $table->dropColumn($cols);
                });
            }
        }
    }
};
