<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('suppliers')) {
            Schema::table('suppliers', function (Blueprint $table) {
                $cols = [
                    'legal_name' => fn () => $table->string('legal_name', 200)->nullable(),
                    'trade_name' => fn () => $table->string('trade_name', 160)->nullable(),
                    'supplier_code' => fn () => $table->string('supplier_code', 40)->nullable()->index(),
                    'category' => fn () => $table->string('category', 100)->nullable(),
                    'status' => fn () => $table->string('status', 30)->default('active'),
                    'tax_registration_type' => fn () => $table->string('tax_registration_type', 40)->nullable(),
                    'pan' => fn () => $table->string('pan', 20)->nullable(),
                    'msme_number' => fn () => $table->string('msme_number', 40)->nullable(),
                    'fssai_number' => fn () => $table->string('fssai_number', 40)->nullable(),
                    'website' => fn () => $table->string('website', 255)->nullable(),
                    'contact_name' => fn () => $table->string('contact_name', 140)->nullable(),
                    'contact_designation' => fn () => $table->string('contact_designation', 100)->nullable(),
                    'alternate_phone' => fn () => $table->string('alternate_phone', 25)->nullable(),
                    'whatsapp_number' => fn () => $table->string('whatsapp_number', 25)->nullable(),
                    'accounts_email' => fn () => $table->string('accounts_email', 160)->nullable(),
                    'address_line1' => fn () => $table->string('address_line1', 255)->nullable(),
                    'address_line2' => fn () => $table->string('address_line2', 255)->nullable(),
                    'city' => fn () => $table->string('city', 100)->nullable(),
                    'state' => fn () => $table->string('state', 100)->nullable(),
                    'postal_code' => fn () => $table->string('postal_code', 20)->nullable(),
                    'country' => fn () => $table->string('country', 80)->nullable()->default('India'),
                    'dispatch_address' => fn () => $table->string('dispatch_address', 500)->nullable(),
                    'min_order_paise' => fn () => $table->bigInteger('min_order_paise')->nullable(),
                    'currency' => fn () => $table->string('currency', 10)->default('INR'),
                    'preferred_notify_channel' => fn () => $table->string('preferred_notify_channel', 30)->default('email'),
                    'bank_account_holder' => fn () => $table->string('bank_account_holder', 180)->nullable(),
                    'bank_name' => fn () => $table->string('bank_name', 140)->nullable(),
                    'bank_branch' => fn () => $table->string('bank_branch', 140)->nullable(),
                    'bank_account_number' => fn () => $table->string('bank_account_number', 60)->nullable(),
                    'bank_ifsc' => fn () => $table->string('bank_ifsc', 20)->nullable(),
                    'bank_account_type' => fn () => $table->string('bank_account_type', 30)->nullable(),
                    'upi_id' => fn () => $table->string('upi_id', 120)->nullable(),
                    'swift_code' => fn () => $table->string('swift_code', 20)->nullable(),
                ];
                foreach ($cols as $col => $add) {
                    if (! Schema::hasColumn('suppliers', $col)) {
                        $add();
                    }
                }
            });

            if (Schema::hasColumn('suppliers', 'credit_limit_paise')) {
                Schema::table('suppliers', function (Blueprint $table) {
                    $table->dropColumn('credit_limit_paise');
                });
            }
        }

        if (Schema::hasTable('supplier_payments')) {
            Schema::table('supplier_payments', function (Blueprint $table) {
                $cols = [
                    'payment_mode' => fn () => $table->string('payment_mode', 30)->default('bank_transfer'),
                    'utr_reference' => fn () => $table->string('utr_reference', 120)->nullable(),
                    'paid_from_account' => fn () => $table->string('paid_from_account', 160)->nullable(),
                    'bank_snapshot_json' => fn () => $table->text('bank_snapshot_json')->nullable(),
                    'paid_at' => fn () => $table->timestamp('paid_at')->nullable(),
                    'purchase_order_id' => fn () => $table->uuid('purchase_order_id')->nullable()->index(),
                    'goods_receipt_id' => fn () => $table->uuid('goods_receipt_id')->nullable()->index(),
                    'debit_note_id' => fn () => $table->uuid('debit_note_id')->nullable(),
                    'notes' => fn () => $table->string('notes', 500)->nullable(),
                    'created_by' => fn () => $table->uuid('created_by')->nullable(),
                ];
                foreach ($cols as $col => $add) {
                    if (! Schema::hasColumn('supplier_payments', $col)) {
                        $add();
                    }
                }
            });
        }

        if (! Schema::hasTable('purchase_rfqs')) {
            Schema::create('purchase_rfqs', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('requisition_id')->nullable()->index();
                $table->uuid('store_id')->index();
                $table->string('rfq_number', 40)->index();
                $table->string('title', 200)->nullable();
                $table->string('status', 30)->default('draft');
                $table->string('send_mode', 20)->default('manual');
                $table->uuid('delivery_location_id')->nullable();
                $table->date('expected_delivery_date')->nullable();
                $table->timestamp('response_deadline')->nullable();
                $table->text('notes')->nullable();
                $table->text('lines_json')->nullable();
                $table->timestamp('sent_at')->nullable();
                $table->uuid('created_by')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('purchase_rfq_suppliers')) {
            Schema::create('purchase_rfq_suppliers', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('rfq_id')->index();
                $table->uuid('supplier_id')->index();
                $table->string('status', 30)->default('invited');
                $table->text('notified_channels_json')->nullable();
                $table->timestamp('sent_at')->nullable();
                $table->timestamp('viewed_at')->nullable();
                $table->timestamp('responded_at')->nullable();
                $table->uuid('quotation_id')->nullable();
                $table->string('decline_reason', 300)->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('supplier_return_replacements')) {
            Schema::create('supplier_return_replacements', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('supplier_id')->index();
                $table->uuid('purchase_order_id')->nullable()->index();
                $table->uuid('goods_receipt_id')->nullable()->index();
                $table->uuid('store_item_id')->index();
                $table->string('return_number', 40)->index();
                $table->string('request_type', 20)->default('return');
                $table->string('status', 40)->default('requested');
                $table->decimal('qty', 14, 3);
                $table->bigInteger('unit_cost_paise')->default(0);
                $table->bigInteger('total_paise')->default(0);
                $table->string('reason', 500)->nullable();
                $table->string('debit_note_number', 60)->nullable();
                $table->bigInteger('debit_note_paise')->default(0);
                $table->uuid('replacement_grn_id')->nullable();
                $table->text('supplier_notes')->nullable();
                $table->text('timeline_json')->nullable();
                $table->uuid('created_by')->nullable();
                $table->timestamps();
            });
        }

        if (Schema::hasTable('supplier_quotations')) {
            Schema::table('supplier_quotations', function (Blueprint $table) {
                $cols = [
                    'rfq_id' => fn () => $table->uuid('rfq_id')->nullable()->index(),
                    'submitted_by_source' => fn () => $table->string('submitted_by_source', 30)->default('supplier_portal'),
                    'expected_delivery_date' => fn () => $table->date('expected_delivery_date')->nullable(),
                    'payment_terms' => fn () => $table->string('payment_terms', 100)->nullable(),
                    'notes' => fn () => $table->text('notes')->nullable(),
                    'lines_json' => fn () => $table->text('lines_json')->nullable(),
                    'converted_purchase_order_id' => fn () => $table->uuid('converted_purchase_order_id')->nullable(),
                ];
                foreach ($cols as $col => $add) {
                    if (! Schema::hasColumn('supplier_quotations', $col)) {
                        $add();
                    }
                }
            });
        }

        if (Schema::hasTable('purchase_orders')) {
            Schema::table('purchase_orders', function (Blueprint $table) {
                $cols = [
                    'requisition_id' => fn () => $table->uuid('requisition_id')->nullable()->index(),
                    'quotation_id' => fn () => $table->uuid('quotation_id')->nullable()->index(),
                    'rfq_id' => fn () => $table->uuid('rfq_id')->nullable(),
                    'expected_delivery_date' => fn () => $table->date('expected_delivery_date')->nullable(),
                    'supplier_status' => fn () => $table->string('supplier_status', 30)->default('pending_acceptance'),
                    'supplier_accepted_at' => fn () => $table->timestamp('supplier_accepted_at')->nullable(),
                    'supplier_dispatched_at' => fn () => $table->timestamp('supplier_dispatched_at')->nullable(),
                    'dispatch_tracking_ref' => fn () => $table->string('dispatch_tracking_ref', 160)->nullable(),
                    'vehicle_number' => fn () => $table->string('vehicle_number', 60)->nullable(),
                    'good_received_paise' => fn () => $table->bigInteger('good_received_paise')->default(0),
                    'debit_note_paise' => fn () => $table->bigInteger('debit_note_paise')->default(0),
                ];
                foreach ($cols as $col => $add) {
                    if (! Schema::hasColumn('purchase_orders', $col)) {
                        $add();
                    }
                }
            });
        }

        if (Schema::hasTable('goods_receipts')) {
            Schema::table('goods_receipts', function (Blueprint $table) {
                $cols = [
                    'grn_number' => fn () => $table->string('grn_number', 40)->nullable()->index(),
                    'good_total_paise' => fn () => $table->bigInteger('good_total_paise')->default(0),
                    'damaged_total_paise' => fn () => $table->bigInteger('damaged_total_paise')->default(0),
                    'received_by' => fn () => $table->uuid('received_by')->nullable(),
                    'approved_by' => fn () => $table->uuid('approved_by')->nullable(),
                    'approved_at' => fn () => $table->timestamp('approved_at')->nullable(),
                    'notes' => fn () => $table->text('notes')->nullable(),
                ];
                foreach ($cols as $col => $add) {
                    if (! Schema::hasColumn('goods_receipts', $col)) {
                        $add();
                    }
                }
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('supplier_return_replacements');
        Schema::dropIfExists('purchase_rfq_suppliers');
        Schema::dropIfExists('purchase_rfqs');
    }
};
