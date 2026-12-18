<?php

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('franchise_plans')) {
            Schema::create('franchise_plans', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('name', 120);
                $table->string('code', 60);
                $table->text('description')->nullable();
                $table->string('billing_cycle', 24)->default('monthly'); // monthly | yearly | quarterly
                $table->bigInteger('price_paise')->default(0);
                $table->bigInteger('setup_fee_paise')->default(0);
                $table->bigInteger('security_deposit_paise')->default(0);
                $table->integer('royalty_bps')->default(500); // 5.00%
                $table->integer('marketing_fee_bps')->default(100); // 1.00%
                $table->decimal('territory_radius_km', 6, 2)->default(5.0);
                $table->json('features')->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->unique(['tenant_id', 'code'], 'franchise_plans_tenant_code_unique');
                $table->index(['tenant_id', 'is_active']);
            });
        }

        if (! Schema::hasTable('franchises')) {
            Schema::create('franchises', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->unique();
                $table->uuid('franchise_user_id')->nullable()->index();
                $table->uuid('franchise_plan_id')->nullable()->index();
                $table->string('franchise_code', 40);
                $table->string('status', 32)->default('active'); // active | pending_verification | suspended
                $table->string('owner_name', 140);
                $table->string('owner_email', 180)->index();
                $table->string('owner_phone', 32)->nullable();
                $table->string('legal_entity_name', 180)->nullable();
                $table->string('gstin', 24)->nullable();
                $table->string('pan_number', 24)->nullable();
                $table->string('aadhaar_or_gov_id', 60)->nullable();
                $table->string('trade_license_number', 80)->nullable();
                $table->decimal('latitude', 10, 7)->nullable();
                $table->decimal('longitude', 10, 7)->nullable();
                $table->text('map_url')->nullable();
                $table->string('territory_name', 140)->nullable();
                $table->decimal('territory_radius_km', 6, 2)->default(5.0);
                $table->string('billing_cycle', 24)->default('monthly');
                $table->bigInteger('plan_fee_paise')->default(0);
                $table->bigInteger('setup_fee_paise')->default(0);
                $table->bigInteger('security_deposit_paise')->default(0);
                $table->integer('royalty_bps')->default(0);
                $table->date('agreement_start_date')->nullable();
                $table->date('agreement_end_date')->nullable();
                $table->date('next_billing_date')->nullable();
                $table->json('proofs')->nullable();
                $table->text('notes')->nullable();
                $table->json('metadata')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'status']);
                $table->unique(['tenant_id', 'franchise_code'], 'franchises_tenant_code_unique');
            });
        }

        if (! Schema::hasTable('franchise_payments')) {
            Schema::create('franchise_payments', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('franchise_id')->index();
                $table->uuid('store_id')->index();
                $table->string('invoice_number', 60);
                $table->string('type', 40)->default('plan_subscription'); // plan_subscription | setup_fee | security_deposit | royalty | maintenance | stock_supply | custom
                $table->string('title', 180);
                $table->text('description')->nullable();
                $table->string('period_label', 80)->nullable();
                $table->bigInteger('amount_paise')->default(0);
                $table->bigInteger('tax_paise')->default(0);
                $table->bigInteger('total_paise')->default(0);
                $table->string('status', 32)->default('pending'); // pending | paid | overdue | waived
                $table->string('payment_method', 40)->nullable();
                $table->string('gateway_provider', 40)->nullable();
                $table->string('gateway_reference', 160)->nullable();
                $table->date('due_date')->nullable();
                $table->timestamp('paid_at')->nullable();
                $table->json('metadata')->nullable();
                $table->timestamps();

                $table->index(['franchise_id', 'status']);
                $table->index(['tenant_id', 'status']);
            });
        }

        if (! Schema::hasTable('franchise_maintenance_logs')) {
            Schema::create('franchise_maintenance_logs', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('franchise_id')->index();
                $table->uuid('store_id')->index();
                $table->string('ticket_number', 60);
                $table->string('category', 50)->default('equipment'); // equipment | pos_hardware | branding | store_audit | hvac_electrical | software | compliance
                $table->string('priority', 24)->default('medium'); // low | medium | high | critical
                $table->string('title', 180);
                $table->text('description')->nullable();
                $table->string('status', 32)->default('open'); // open | in_progress | scheduled | resolved | closed
                $table->string('reported_by', 32)->default('franchisee'); // franchisee | franchisor
                $table->string('assigned_to', 120)->nullable();
                $table->bigInteger('estimated_cost_paise')->default(0);
                $table->bigInteger('actual_cost_paise')->default(0);
                $table->date('scheduled_date')->nullable();
                $table->timestamp('resolved_at')->nullable();
                $table->json('attachments')->nullable();
                $table->text('resolution_notes')->nullable();
                $table->timestamps();

                $table->index(['franchise_id', 'status']);
                $table->index(['tenant_id', 'status']);
            });
        }

        RlsHelper::enableRls('franchise_plans');
        RlsHelper::enableRls('franchises');
        RlsHelper::enableRls('franchise_payments');
        RlsHelper::enableRls('franchise_maintenance_logs');
    }

    public function down(): void
    {
        RlsHelper::disableRls('franchise_maintenance_logs');
        RlsHelper::disableRls('franchise_payments');
        RlsHelper::disableRls('franchises');
        RlsHelper::disableRls('franchise_plans');

        Schema::dropIfExists('franchise_maintenance_logs');
        Schema::dropIfExists('franchise_payments');
        Schema::dropIfExists('franchises');
        Schema::dropIfExists('franchise_plans');
    }
};
