<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('stores', function (Blueprint $table) {
            if (! Schema::hasColumn('stores', 'legal_entity_id')) {
                $table->uuid('legal_entity_id')->nullable()->index();
            }
            if (! Schema::hasColumn('stores', 'primary_warehouse_id')) {
                $table->uuid('primary_warehouse_id')->nullable()->index();
            }
            if (! Schema::hasColumn('stores', 'secondary_warehouse_id')) {
                $table->uuid('secondary_warehouse_id')->nullable()->index();
            }
        });

        if (Schema::hasTable('legal_entities')) {
            Schema::table('legal_entities', function (Blueprint $table) {
                if (! Schema::hasColumn('legal_entities', 'registered_address')) {
                    $table->string('registered_address', 500)->nullable();
                }
                if (! Schema::hasColumn('legal_entities', 'effective_from')) {
                    $table->timestamp('effective_from')->nullable();
                }
                if (! Schema::hasColumn('legal_entities', 'status')) {
                    $table->string('status', 32)->default('active');
                }
            });
        }

        if (Schema::hasTable('vendors')) {
            Schema::table('vendors', function (Blueprint $table) {
                if (! Schema::hasColumn('vendors', 'contact_name')) {
                    $table->string('contact_name', 160)->nullable();
                }
                if (! Schema::hasColumn('vendors', 'email')) {
                    $table->string('email', 160)->nullable();
                }
                if (! Schema::hasColumn('vendors', 'gstin')) {
                    $table->string('gstin', 32)->nullable();
                }
                if (! Schema::hasColumn('vendors', 'pan')) {
                    $table->string('pan', 32)->nullable();
                }
                if (! Schema::hasColumn('vendors', 'kyc_document_ref')) {
                    $table->string('kyc_document_ref', 255)->nullable();
                }
                if (! Schema::hasColumn('vendors', 'kyc_verified')) {
                    $table->boolean('kyc_verified')->default(false);
                }
                if (! Schema::hasColumn('vendors', 'commercial_terms_notes')) {
                    $table->text('commercial_terms_notes')->nullable();
                }
                if (! Schema::hasColumn('vendors', 'approved_by')) {
                    $table->uuid('approved_by')->nullable();
                }
                if (! Schema::hasColumn('vendors', 'approved_at')) {
                    $table->timestamp('approved_at')->nullable();
                }
            });
        }

        if (! Schema::hasTable('vendor_catalog_requests')) {
            Schema::create('vendor_catalog_requests', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('vendor_id')->index();
                $table->uuid('store_item_id')->nullable()->index();
                $table->string('request_type', 40); // new_item, price_change, availability_change
                $table->string('proposed_name', 200)->nullable();
                $table->string('proposed_sku', 80)->nullable();
                $table->bigInteger('proposed_mrp_paise')->nullable();
                $table->bigInteger('proposed_price_paise')->nullable();
                $table->boolean('proposed_is_active')->nullable();
                $table->string('status', 32)->default('pending'); // pending, approved, rejected
                $table->uuid('reviewed_by')->nullable();
                $table->timestamp('reviewed_at')->nullable();
                $table->string('review_note', 500)->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('warehouse_bins')) {
            Schema::create('warehouse_bins', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->string('zone', 80);
                $table->string('aisle', 80)->nullable();
                $table->string('rack', 80)->nullable();
                $table->string('shelf', 80)->nullable();
                $table->string('bin_code', 80);
                $table->string('status', 32)->default('active');
                $table->timestamps();
                $table->unique(['store_id', 'bin_code']);
            });
        }

        if (! Schema::hasTable('warehouse_bin_balances')) {
            Schema::create('warehouse_bin_balances', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('bin_id')->index();
                $table->uuid('store_item_id')->index();
                $table->uuid('batch_id')->nullable();
                $table->decimal('qty', 14, 3)->default(0);
                $table->string('status', 32)->default('available');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('putaway_movements')) {
            Schema::create('putaway_movements', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('goods_receipt_id')->nullable()->index();
                $table->uuid('store_item_id')->index();
                $table->uuid('batch_id')->nullable();
                $table->uuid('bin_id')->index();
                $table->decimal('qty', 14, 3);
                $table->string('scanned_barcode', 120)->nullable();
                $table->string('status', 32)->default('completed');
                $table->uuid('client_uuid');
                $table->uuid('user_id')->nullable();
                $table->string('notes', 500)->nullable();
                $table->timestamps();
                $table->unique(['tenant_id', 'client_uuid']);
            });
        }

        if (! Schema::hasTable('stock_condition_buckets')) {
            Schema::create('stock_condition_buckets', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('store_item_id')->index();
                $table->uuid('batch_id')->nullable();
                $table->string('condition', 32); // damaged, expired, near_expiry, quarantined, write_off
                $table->decimal('qty', 14, 3)->default(0);
                $table->string('reason', 255)->nullable();
                $table->string('reference_type', 60)->nullable();
                $table->uuid('reference_id')->nullable();
                $table->uuid('user_id')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('shelf_stock_locations')) {
            Schema::create('shelf_stock_locations', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('store_item_id')->index();
                $table->string('aisle_label', 80)->nullable();
                $table->string('shelf_label', 80)->nullable();
                $table->decimal('backroom_qty', 14, 3)->default(0);
                $table->decimal('shelf_qty', 14, 3)->default(0);
                $table->decimal('shelf_capacity_qty', 14, 3)->nullable();
                $table->boolean('is_out_of_stock_on_shelf')->default(false);
                $table->timestamps();
                $table->unique(['store_id', 'store_item_id']);
            });
        }

        if (! Schema::hasTable('shelf_replenishment_tasks')) {
            Schema::create('shelf_replenishment_tasks', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->uuid('store_item_id')->index();
                $table->decimal('requested_qty', 14, 3);
                $table->decimal('filled_qty', 14, 3)->default(0);
                $table->string('scanned_barcode', 120)->nullable();
                $table->string('status', 32)->default('open'); // open, filled, out_of_stock, cancelled
                $table->uuid('client_uuid')->nullable();
                $table->uuid('assigned_to')->nullable();
                $table->uuid('completed_by')->nullable();
                $table->timestamp('completed_at')->nullable();
                $table->string('notes', 500)->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('purchase_requisitions')) {
            Schema::create('purchase_requisitions', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->string('number', 60);
                $table->string('requester_scope', 40)->default('store'); // central, regional, warehouse, store
                $table->string('category_name', 120)->nullable();
                $table->bigInteger('estimated_total_paise')->default(0);
                $table->string('status', 32)->default('draft'); // draft, submitted, approved, rejected, converted_to_po, cancelled
                $table->uuid('requested_by')->nullable();
                $table->uuid('approved_by')->nullable();
                $table->timestamp('approved_at')->nullable();
                $table->uuid('converted_purchase_order_id')->nullable();
                $table->text('notes')->nullable();
                $table->string('cancel_reason', 500)->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('purchase_requisition_lines')) {
            Schema::create('purchase_requisition_lines', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('requisition_id')->index();
                $table->uuid('store_item_id')->nullable();
                $table->string('item_name', 200)->nullable();
                $table->decimal('qty', 14, 3);
                $table->bigInteger('estimated_unit_cost_paise')->default(0);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('supplier_quotations')) {
            Schema::create('supplier_quotations', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('requisition_id')->nullable()->index();
                $table->uuid('supplier_id')->index();
                $table->string('quote_number', 80);
                $table->string('status', 32)->default('received'); // received, shortlisted, selected, rejected
                $table->integer('lead_time_days')->nullable();
                $table->bigInteger('freight_paise')->default(0);
                $table->bigInteger('handling_paise')->default(0);
                $table->bigInteger('discount_paise')->default(0);
                $table->bigInteger('tax_paise')->default(0);
                $table->bigInteger('total_paise')->default(0);
                $table->date('valid_until')->nullable();
                $table->text('selection_note')->nullable();
                $table->uuid('selected_by')->nullable();
                $table->timestamp('selected_at')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('supplier_quotation_lines')) {
            Schema::create('supplier_quotation_lines', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('quotation_id')->index();
                $table->uuid('store_item_id')->nullable();
                $table->string('item_name', 200)->nullable();
                $table->decimal('qty', 14, 3);
                $table->bigInteger('unit_cost_paise');
                $table->bigInteger('tax_paise')->default(0);
                $table->bigInteger('discount_paise')->default(0);
                $table->bigInteger('line_total_paise');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('approval_requests')) {
            Schema::create('approval_requests', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->string('family', 40)->index(); // purchases, price_changes, stock_adjustments, transfers, refunds, write_offs
                $table->string('subject_type', 80);
                $table->uuid('subject_id')->nullable();
                $table->bigInteger('amount_paise')->nullable();
                $table->string('status', 32)->default('pending'); // pending, approved, rejected
                $table->text('reason')->nullable();
                $table->uuid('requested_by')->nullable();
                $table->uuid('decided_by')->nullable();
                $table->timestamp('decided_at')->nullable();
                $table->text('decision_note')->nullable();
                $table->json('payload')->nullable();
                $table->timestamps();
            });
        }

        if (Schema::hasTable('stock_transfers')) {
            Schema::table('stock_transfers', function (Blueprint $table) {
                if (! Schema::hasColumn('stock_transfers', 'approved_by')) {
                    $table->uuid('approved_by')->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'approved_at')) {
                    $table->timestamp('approved_at')->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'picked_at')) {
                    $table->timestamp('picked_at')->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'dispatched_at')) {
                    $table->timestamp('dispatched_at')->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'vehicle_number')) {
                    $table->string('vehicle_number', 60)->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'route_name')) {
                    $table->string('route_name', 140)->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'driver_name')) {
                    $table->string('driver_name', 140)->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'driver_phone')) {
                    $table->string('driver_phone', 40)->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'carrier_name')) {
                    $table->string('carrier_name', 140)->nullable();
                }
                if (! Schema::hasColumn('stock_transfers', 'discrepancy_notes')) {
                    $table->text('discrepancy_notes')->nullable();
                }
            });
        }

        if (Schema::hasTable('stock_transfer_lines')) {
            Schema::table('stock_transfer_lines', function (Blueprint $table) {
                if (! Schema::hasColumn('stock_transfer_lines', 'requested_qty')) {
                    $table->decimal('requested_qty', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('stock_transfer_lines', 'approved_qty')) {
                    $table->decimal('approved_qty', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('stock_transfer_lines', 'dispatched_qty')) {
                    $table->decimal('dispatched_qty', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('stock_transfer_lines', 'short_qty')) {
                    $table->decimal('short_qty', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('stock_transfer_lines', 'excess_qty')) {
                    $table->decimal('excess_qty', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('stock_transfer_lines', 'damaged_qty')) {
                    $table->decimal('damaged_qty', 14, 3)->nullable();
                }
                if (! Schema::hasColumn('stock_transfer_lines', 'discrepancy_reason')) {
                    $table->string('discrepancy_reason', 255)->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('approval_requests');
        Schema::dropIfExists('supplier_quotation_lines');
        Schema::dropIfExists('supplier_quotations');
        Schema::dropIfExists('purchase_requisition_lines');
        Schema::dropIfExists('purchase_requisitions');
        Schema::dropIfExists('shelf_replenishment_tasks');
        Schema::dropIfExists('shelf_stock_locations');
        Schema::dropIfExists('stock_condition_buckets');
        Schema::dropIfExists('putaway_movements');
        Schema::dropIfExists('warehouse_bin_balances');
        Schema::dropIfExists('warehouse_bins');
        Schema::dropIfExists('vendor_catalog_requests');
    }
};
