<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1. Legal entities: state_code, pan, cin
        if (Schema::hasTable('legal_entities')) {
            Schema::table('legal_entities', function (Blueprint $table) {
                if (! Schema::hasColumn('legal_entities', 'state_code')) {
                    $table->string('state_code', 10)->nullable()->after('state');
                }
                if (! Schema::hasColumn('legal_entities', 'pan')) {
                    $table->string('pan', 20)->nullable()->after('gstin');
                }
                if (! Schema::hasColumn('legal_entities', 'cin')) {
                    $table->string('cin', 30)->nullable()->after('pan');
                }
            });
        }

        // 2. Ledger-level multi-ownership on stock_balances & stock_ledger_entries
        if (Schema::hasTable('stock_balances')) {
            Schema::table('stock_balances', function (Blueprint $table) {
                if (! Schema::hasColumn('stock_balances', 'ownership_class')) {
                    $table->string('ownership_class', 32)->default('company_purchased')->after('on_hand');
                }
                if (! Schema::hasColumn('stock_balances', 'vendor_id')) {
                    $table->uuid('vendor_id')->nullable()->after('ownership_class');
                }
            });
        }

        if (Schema::hasTable('stock_ledger_entries')) {
            Schema::table('stock_ledger_entries', function (Blueprint $table) {
                if (! Schema::hasColumn('stock_ledger_entries', 'ownership_class')) {
                    $table->string('ownership_class', 32)->default('company_purchased');
                }
                if (! Schema::hasColumn('stock_ledger_entries', 'vendor_id')) {
                    $table->uuid('vendor_id')->nullable();
                }
            });
        }

        // 3. Unified Supplier (= Vendor) consignment commission columns + portal password hash
        if (Schema::hasTable('suppliers')) {
            Schema::table('suppliers', function (Blueprint $table) {
                if (! Schema::hasColumn('suppliers', 'commission_mode')) {
                    $table->string('commission_mode', 24)->default('percent'); // percent | fixed | category_tier
                }
                if (! Schema::hasColumn('suppliers', 'commission_bps')) {
                    $table->unsignedInteger('commission_bps')->default(0); // e.g. 1000 = 10.00%
                }
                if (! Schema::hasColumn('suppliers', 'commission_fixed_paise')) {
                    $table->bigInteger('commission_fixed_paise')->default(0);
                }
                if (! Schema::hasColumn('suppliers', 'category_commission_rules')) {
                    $table->json('category_commission_rules')->nullable();
                }
                if (! Schema::hasColumn('suppliers', 'portal_password_hash')) {
                    $table->string('portal_password_hash')->nullable();
                }
            });
        }

        // 4. Support Tickets: SLA response & resolution tracking
        if (Schema::hasTable('support_tickets')) {
            Schema::table('support_tickets', function (Blueprint $table) {
                if (! Schema::hasColumn('support_tickets', 'first_response_at')) {
                    $table->timestamp('first_response_at')->nullable();
                }
                if (! Schema::hasColumn('support_tickets', 'sla_first_response_due_at')) {
                    $table->timestamp('sla_first_response_due_at')->nullable();
                }
                if (! Schema::hasColumn('support_tickets', 'sla_resolution_due_at')) {
                    $table->timestamp('sla_resolution_due_at')->nullable();
                }
                if (! Schema::hasColumn('support_tickets', 'sla_breached_at')) {
                    $table->timestamp('sla_breached_at')->nullable();
                }
            });
        }

        // 5. Customer portal password support
        if (Schema::hasTable('customers')) {
            Schema::table('customers', function (Blueprint $table) {
                if (! Schema::hasColumn('customers', 'portal_password_hash')) {
                    $table->string('portal_password_hash')->nullable();
                }
            });
        }

        // 6. Staff profiles: driver online shift toggle + external self-registration approval
        if (Schema::hasTable('staff_profiles')) {
            Schema::table('staff_profiles', function (Blueprint $table) {
                if (! Schema::hasColumn('staff_profiles', 'driver_is_online')) {
                    $table->boolean('driver_is_online')->default(true);
                }
                if (! Schema::hasColumn('staff_profiles', 'driver_source')) {
                    $table->string('driver_source', 24)->default('staff'); // staff | external
                }
                if (! Schema::hasColumn('staff_profiles', 'driver_approval_status')) {
                    $table->string('driver_approval_status', 24)->default('approved'); // pending | approved | rejected
                }
                if (! Schema::hasColumn('staff_profiles', 'driver_vehicle_type')) {
                    $table->string('driver_vehicle_type', 40)->nullable();
                }
                if (! Schema::hasColumn('staff_profiles', 'driver_vehicle_number')) {
                    $table->string('driver_vehicle_number', 40)->nullable();
                }
                if (! Schema::hasColumn('staff_profiles', 'driver_license_number')) {
                    $table->string('driver_license_number', 60)->nullable();
                }
            });
        }

        // 7. 3-Way Supplier Invoice Verification (PO vs GRN vs Invoice)
        if (! Schema::hasTable('supplier_invoices')) {
            Schema::create('supplier_invoices', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('supplier_id')->index();
                $table->uuid('purchase_order_id')->nullable()->index();
                $table->uuid('goods_receipt_id')->nullable()->index();
                $table->string('invoice_number', 80);
                $table->date('invoice_date');
                $table->bigInteger('billed_subtotal_paise')->default(0);
                $table->bigInteger('billed_tax_paise')->default(0);
                $table->bigInteger('billed_total_paise')->default(0);
                $table->bigInteger('grn_expected_paise')->default(0);
                $table->bigInteger('variance_paise')->default(0);
                $table->string('match_status', 32)->default('pending'); // matched | variance_flagged | approved | rejected
                $table->json('line_variances')->nullable();
                $table->text('notes')->nullable();
                $table->uuid('verified_by')->nullable();
                $table->timestamp('verified_at')->nullable();
                $table->timestamps();
                $table->unique(['tenant_id', 'supplier_id', 'invoice_number'], 'sup_inv_tenant_num_uniq');
            });
        }

        // 8. Accounting Period Postings & Reversal Lock
        if (! Schema::hasTable('accounting_postings')) {
            Schema::create('accounting_postings', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->date('period_from');
                $table->date('period_to');
                $table->string('export_format', 32)->default('tally_xml');
                $table->unsignedInteger('voucher_count')->default(0);
                $table->bigInteger('total_debit_paise')->default(0);
                $table->bigInteger('total_credit_paise')->default(0);
                $table->boolean('is_locked')->default(true);
                $table->uuid('posted_by')->nullable();
                $table->timestamp('posted_at');
                $table->timestamp('unlocked_at')->nullable();
                $table->text('unlock_reason')->nullable();
                $table->timestamps();
            });
        }

        // 9. Immutable Rider Earnings & COD Remittance Ledger
        if (! Schema::hasTable('rider_earnings_ledger')) {
            Schema::create('rider_earnings_ledger', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('driver_user_id')->index();
                $table->uuid('order_id')->nullable()->index();
                $table->string('entry_type', 32); // delivery_fee | bonus | cod_collected | cod_remitted | payout
                $table->bigInteger('amount_paise')->default(0);
                $table->string('status', 24)->default('posted'); // posted | settled
                $table->string('reference', 120)->nullable();
                $table->text('notes')->nullable();
                $table->timestamp('created_at')->useCurrent();
            });
        }

        // 10. Unified Portal OTP Codes (hashed, short-lived, across all 5 portals)
        if (! Schema::hasTable('portal_otp_codes')) {
            Schema::create('portal_otp_codes', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('portal', 32)->index(); // staff | franchise | supplier | customer | driver
                $table->string('identifier', 190)->index(); // normalized phone or email
                $table->uuid('tenant_id')->nullable()->index();
                $table->string('otp_hash', 128);
                $table->unsignedTinyInteger('attempts')->default(0);
                $table->timestamp('expires_at')->index();
                $table->timestamp('consumed_at')->nullable();
                $table->timestamp('created_at')->useCurrent();
            });
        }

        // 11. Coupons: BOGO / Combo / Cart-rule columns
        if (Schema::hasTable('coupons')) {
            Schema::table('coupons', function (Blueprint $table) {
                if (! Schema::hasColumn('coupons', 'buy_qty')) {
                    $table->unsignedInteger('buy_qty')->nullable();
                }
                if (! Schema::hasColumn('coupons', 'get_qty')) {
                    $table->unsignedInteger('get_qty')->nullable();
                }
                if (! Schema::hasColumn('coupons', 'min_order_paise')) {
                    $table->bigInteger('min_order_paise')->default(0);
                }
                if (! Schema::hasColumn('coupons', 'max_discount_paise')) {
                    $table->bigInteger('max_discount_paise')->nullable();
                }
                if (! Schema::hasColumn('coupons', 'applies_to_pos')) {
                    $table->boolean('applies_to_pos')->default(true);
                }
                if (! Schema::hasColumn('coupons', 'rule_json')) {
                    $table->json('rule_json')->nullable();
                }
            });
        }

        // 12. PostgreSQL Production Hardening: Enable RLS on ALL Project P tables + Audit Log Immutability Trigger
        if (DB::getDriverName() === 'pgsql') {
            $tables = array_unique(array_merge(RlsHelper::TENANT_TABLES, [
                'support_tickets',
                'support_ticket_messages',
                'supplier_invoices',
                'accounting_postings',
                'rider_earnings_ledger',
            ]));
            foreach ($tables as $t) {
                if (Schema::hasTable($t) && Schema::hasColumn($t, 'tenant_id')) {
                    RlsHelper::enableRls($t);
                }
            }

            if (Schema::hasTable('audit_logs')) {
                DB::unprepared(<<<'SQL'
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only and immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
SQL);
            }
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() === 'pgsql' && Schema::hasTable('audit_logs')) {
            DB::unprepared('DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;');
            DB::unprepared('DROP FUNCTION IF EXISTS prevent_audit_log_mutation();');
        }
        Schema::dropIfExists('portal_otp_codes');
        Schema::dropIfExists('rider_earnings_ledger');
        Schema::dropIfExists('accounting_postings');
        Schema::dropIfExists('supplier_invoices');
    }
};
