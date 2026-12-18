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
        if (! Schema::hasTable('org_warehouse_enrollments')) {
            Schema::create('org_warehouse_enrollments', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('organization_id');
                $table->uuid('org_warehouse_id');
                $table->uuid('member_tenant_id');
                $table->uuid('member_store_id');
                // own_only | org_replenishment | org_online_fulfillment | both
                $table->string('enrollment_mode', 32)->default('org_replenishment');
                $table->unsignedSmallInteger('priority')->default(1);
                // at_cost | cost_plus_markup | wholesale_price
                $table->string('pricing_mode', 24)->default('at_cost');
                $table->integer('markup_bps')->default(0);
                $table->boolean('auto_approve_indents')->default(false);
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->unique(['organization_id', 'org_warehouse_id', 'member_store_id'], 'owe_org_wh_member_uniq');
                $table->index(['organization_id', 'is_active'], 'owe_org_active_idx');
                $table->index(['member_tenant_id', 'member_store_id', 'is_active'], 'owe_member_active_idx');
            });
        }

        if (! Schema::hasTable('org_catalog_items')) {
            Schema::create('org_catalog_items', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('organization_id');
                $table->uuid('org_warehouse_id');
                $table->uuid('org_store_item_id');
                $table->uuid('master_product_id')->nullable();
                $table->string('canonical_sku', 80);
                $table->string('name', 180);
                $table->string('hsn_code', 24)->nullable();
                $table->integer('gst_bps')->default(0);
                $table->bigInteger('cost_paise')->default(0);
                $table->bigInteger('wholesale_price_paise')->default(0);
                $table->bigInteger('mrp_paise')->default(0);
                $table->uuid('org_department_id')->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->unique(['organization_id', 'org_warehouse_id', 'canonical_sku'], 'oci_org_wh_sku_uniq');
                $table->index(['organization_id', 'canonical_sku'], 'oci_org_sku_idx');
            });
        }

        if (! Schema::hasTable('org_stock_indents')) {
            Schema::create('org_stock_indents', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('organization_id');
                $table->uuid('org_warehouse_id');
                $table->uuid('member_tenant_id');
                $table->uuid('member_store_id');
                $table->string('indent_number', 40)->unique();
                // requested | approved | picking | packed | dispatched | received | cancelled
                $table->string('status', 24)->default('requested');
                // delivery_challan | distinct_person_igst | inter_entity_b2b
                $table->string('supply_classification', 32)->default('delivery_challan');
                $table->string('document_number', 60)->nullable();
                $table->string('eway_bill_no', 40)->nullable();
                $table->bigInteger('subtotal_paise')->default(0);
                $table->bigInteger('cgst_paise')->default(0);
                $table->bigInteger('sgst_paise')->default(0);
                $table->bigInteger('igst_paise')->default(0);
                $table->bigInteger('total_paise')->default(0);
                $table->uuid('requested_by_user_id')->nullable();
                $table->uuid('approved_by_user_id')->nullable();
                $table->timestamp('dispatched_at')->nullable();
                $table->timestamp('received_at')->nullable();
                $table->text('notes')->nullable();
                $table->timestamps();

                $table->index(['organization_id', 'status'], 'osi_org_status_idx');
                $table->index(['member_tenant_id', 'status'], 'osi_member_status_idx');
            });
        }

        if (! Schema::hasTable('org_stock_indent_lines')) {
            Schema::create('org_stock_indent_lines', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('indent_id');
                $table->uuid('org_catalog_item_id')->nullable();
                $table->uuid('org_store_item_id');
                $table->uuid('member_store_item_id')->nullable();
                $table->string('sku', 80);
                $table->string('name_snapshot', 180);
                $table->string('hsn_code', 24)->nullable();
                $table->integer('gst_bps')->default(0);
                $table->decimal('requested_qty', 12, 3);
                $table->decimal('dispatched_qty', 12, 3)->default(0);
                $table->decimal('received_qty', 12, 3)->default(0);
                $table->bigInteger('unit_transfer_price_paise')->default(0);
                $table->bigInteger('tax_paise')->default(0);
                $table->bigInteger('line_total_paise')->default(0);
                $table->timestamps();

                $table->foreign('indent_id')->references('id')->on('org_stock_indents')->cascadeOnDelete();
                $table->index('indent_id', 'osil_indent_idx');
            });
        }

        // Phase 1B: Direct-to-customer online fulfillment from Org Central Warehouse + Bill-to-Ship-to metadata
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('orders', 'fulfilling_tenant_id')) {
                    $table->uuid('fulfilling_tenant_id')->nullable()->after('allocated_store_id');
                }
                if (! Schema::hasColumn('orders', 'org_supply_settlement_type')) {
                    $table->string('org_supply_settlement_type', 32)->nullable()->after('fulfilling_tenant_id');
                }
                if (! Schema::hasColumn('orders', 'org_settlement_invoice_no')) {
                    $table->string('org_settlement_invoice_no', 60)->nullable()->after('org_supply_settlement_type');
                }
                if (! Schema::hasColumn('orders', 'org_settlement_total_paise')) {
                    $table->bigInteger('org_settlement_total_paise')->default(0)->after('org_settlement_invoice_no');
                }
            });
        }

        // Dual-party PostgreSQL FORCE RLS on cross-tenant Organization Central Supply tables
        if (DB::getDriverName() === 'pgsql') {
            foreach (['org_warehouse_enrollments', 'org_stock_indents'] as $tbl) {
                if (Schema::hasTable($tbl)) {
                    DB::statement("ALTER TABLE \"{$tbl}\" ENABLE ROW LEVEL SECURITY");
                    DB::statement("ALTER TABLE \"{$tbl}\" FORCE ROW LEVEL SECURITY");
                    DB::statement("DROP POLICY IF EXISTS dual_party_org_isolation ON \"{$tbl}\"");
                    DB::statement(
                        "CREATE POLICY dual_party_org_isolation ON \"{$tbl}\" USING ("
                        ."current_setting('app.bypass_rls', true) = 'on' "
                        ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                        ."AND (organization_id::text = current_setting('app.current_tenant_id', true) "
                        ."OR member_tenant_id::text = current_setting('app.current_tenant_id', true)))"
                        .') WITH CHECK ('
                        ."current_setting('app.bypass_rls', true) = 'on' "
                        ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                        ."AND (organization_id::text = current_setting('app.current_tenant_id', true) "
                        ."OR member_tenant_id::text = current_setting('app.current_tenant_id', true)))"
                        .')'
                    );
                }
            }

            if (Schema::hasTable('org_catalog_items')) {
                DB::statement('ALTER TABLE "org_catalog_items" ENABLE ROW LEVEL SECURITY');
                DB::statement('ALTER TABLE "org_catalog_items" FORCE ROW LEVEL SECURITY');
                DB::statement('DROP POLICY IF EXISTS org_catalog_isolation ON "org_catalog_items"');
                DB::statement(
                    'CREATE POLICY org_catalog_isolation ON "org_catalog_items" USING ('
                    ."current_setting('app.bypass_rls', true) = 'on' "
                    ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                    ."AND organization_id::text = current_setting('app.current_tenant_id', true))"
                    .') WITH CHECK ('
                    ."current_setting('app.bypass_rls', true) = 'on' "
                    ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                    ."AND organization_id::text = current_setting('app.current_tenant_id', true))"
                    .')'
                );
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('orders')) {
            Schema::table('orders', function (Blueprint $table): void {
                foreach (['fulfilling_tenant_id', 'org_supply_settlement_type', 'org_settlement_invoice_no', 'org_settlement_total_paise'] as $col) {
                    if (Schema::hasColumn('orders', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
        Schema::dropIfExists('org_stock_indent_lines');
        Schema::dropIfExists('org_stock_indents');
        Schema::dropIfExists('org_catalog_items');
        Schema::dropIfExists('org_warehouse_enrollments');
    }
};
