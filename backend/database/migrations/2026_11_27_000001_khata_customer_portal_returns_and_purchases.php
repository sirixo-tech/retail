<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('customers') && ! Schema::hasColumn('customers', 'credit_limit_paise')) {
            Schema::table('customers', function (Blueprint $table): void {
                $table->bigInteger('credit_limit_paise')->nullable()->after('khata_balance_paise');
            });
        }

        if (Schema::hasTable('khata_entries')) {
            Schema::table('khata_entries', function (Blueprint $table): void {
                if (! Schema::hasColumn('khata_entries', 'store_id')) {
                    $table->uuid('store_id')->nullable()->index()->after('tenant_id');
                }
                if (! Schema::hasColumn('khata_entries', 'shift_id')) {
                    $table->uuid('shift_id')->nullable()->after('sale_id');
                }
                if (! Schema::hasColumn('khata_entries', 'payment_method')) {
                    $table->string('payment_method', 32)->nullable()->after('direction');
                }
                if (! Schema::hasColumn('khata_entries', 'reference')) {
                    $table->string('reference', 120)->nullable()->after('note');
                }
                if (! Schema::hasColumn('khata_entries', 'source')) {
                    $table->string('source', 32)->default('console')->after('reference');
                }
                if (! Schema::hasColumn('khata_entries', 'balance_after_paise')) {
                    $table->bigInteger('balance_after_paise')->nullable()->after('amount_paise');
                }
                if (! Schema::hasColumn('khata_entries', 'recorded_by')) {
                    $table->uuid('recorded_by')->nullable()->after('source');
                }
            });
        }

        if (! Schema::hasTable('customer_portal_payments')) {
            Schema::create('customer_portal_payments', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->uuid('customer_id')->index();
                $table->bigInteger('amount_paise');
                $table->string('provider', 40)->default('upi_qr');
                $table->string('payment_method', 32)->default('upi');
                $table->string('reference', 120)->nullable();
                $table->string('status', 24)->default('pending'); // pending | verified | failed
                $table->json('gateway_payload')->nullable();
                $table->uuid('khata_entry_id')->nullable();
                $table->timestamp('verified_at')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('order_returns')) {
            Schema::create('order_returns', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->string('rma_number', 32)->unique();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('order_id')->index();
                $table->uuid('sale_id')->nullable()->index();
                $table->uuid('customer_id')->nullable()->index();
                $table->string('requester_name', 120);
                $table->string('requester_phone', 32);
                $table->string('status', 32)->default('requested'); // requested | approved | rejected | received | inspected | refunded | closed
                $table->string('reason_code', 48);
                $table->text('customer_notes')->nullable();
                $table->json('evidence_urls')->nullable();
                $table->string('refund_method', 32)->default('original_gateway'); // original_gateway | upi | cash | store_credit_khata | bank_transfer
                $table->string('refund_status', 24)->default('pending'); // pending | processing | refunded | failed | none
                $table->bigInteger('refund_amount_paise')->default(0);
                $table->string('refund_reference', 120)->nullable();
                $table->uuid('credit_note_id')->nullable();
                $table->uuid('reviewed_by')->nullable();
                $table->text('review_notes')->nullable();
                $table->uuid('inspected_by')->nullable();
                $table->timestamp('inspected_at')->nullable();
                $table->timestamp('refunded_at')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('order_return_lines')) {
            Schema::create('order_return_lines', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('order_return_id')->index();
                $table->uuid('order_line_id')->nullable();
                $table->uuid('sale_line_id')->nullable();
                $table->uuid('store_item_id')->index();
                $table->string('name_snapshot', 200);
                $table->decimal('qty_requested', 12, 3);
                $table->decimal('qty_approved', 12, 3)->default(0);
                $table->decimal('qty_restocked', 12, 3)->default(0);
                $table->decimal('qty_damaged', 12, 3)->default(0);
                $table->string('disposition', 24)->default('saleable'); // saleable | quarantined | damaged | write_off
                $table->bigInteger('unit_price_paise')->default(0);
                $table->bigInteger('line_refund_paise')->default(0);
                $table->timestamps();
            });
        }

        if (Schema::hasTable('purchase_returns')) {
            Schema::table('purchase_returns', function (Blueprint $table): void {
                if (! Schema::hasColumn('purchase_returns', 'purchase_order_id')) {
                    $table->uuid('purchase_order_id')->nullable()->index()->after('supplier_id');
                }
                if (! Schema::hasColumn('purchase_returns', 'debit_note_number')) {
                    $table->string('debit_note_number', 40)->nullable()->after('purchase_order_id');
                }
                if (! Schema::hasColumn('purchase_returns', 'reason')) {
                    $table->string('reason', 64)->nullable()->after('amount_paise');
                }
                if (! Schema::hasColumn('purchase_returns', 'notes')) {
                    $table->text('notes')->nullable()->after('reason');
                }
                if (! Schema::hasColumn('purchase_returns', 'tax_paise')) {
                    $table->bigInteger('tax_paise')->default(0)->after('amount_paise');
                }
                if (! Schema::hasColumn('purchase_returns', 'batch_number')) {
                    $table->string('batch_number', 80)->nullable()->after('notes');
                }
                if (! Schema::hasColumn('purchase_returns', 'source_condition')) {
                    $table->string('source_condition', 32)->default('saleable')->after('batch_number');
                }
                if (! Schema::hasColumn('purchase_returns', 'created_by')) {
                    $table->uuid('created_by')->nullable()->after('source_condition');
                }
            });
        }

        if (Schema::hasTable('stock_transfers')) {
            Schema::table('stock_transfers', function (Blueprint $table): void {
                if (! Schema::hasColumn('stock_transfers', 'transfer_type')) {
                    $table->string('transfer_type', 32)->default('replenishment')->after('status');
                }
                if (! Schema::hasColumn('stock_transfers', 'return_reason')) {
                    $table->string('return_reason', 120)->nullable()->after('transfer_type');
                }
                if (! Schema::hasColumn('stock_transfers', 'discrepancy_status')) {
                    $table->string('discrepancy_status', 24)->default('none')->after('discrepancy_notes');
                }
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('order_return_lines');
        Schema::dropIfExists('order_returns');
        Schema::dropIfExists('customer_portal_payments');
    }
};
