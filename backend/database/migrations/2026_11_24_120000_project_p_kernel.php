<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tenants', function (Blueprint $table) {
            if (! Schema::hasColumn('tenants', 'operating_profile')) {
                $table->string('operating_profile')->default('supermarket');
            }
        });

        Schema::table('stores', function (Blueprint $table) {
            if (! Schema::hasColumn('stores', 'location_role')) {
                $table->string('location_role')->default('store');
            }
            if (! Schema::hasColumn('stores', 'service_area_notes')) {
                $table->text('service_area_notes')->nullable();
            }
        });

        Schema::table('store_items', function (Blueprint $table) {
            if (! Schema::hasColumn('store_items', 'ownership_class')) {
                $table->string('ownership_class')->nullable();
            }
            if (! Schema::hasColumn('store_items', 'vendor_id')) {
                $table->uuid('vendor_id')->nullable();
            }
        });

        if (! Schema::hasTable('vendors')) {
            Schema::create('vendors', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('name');
                $table->string('phone')->nullable();
                $table->string('status')->default('active');
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('legal_entities')) {
            Schema::create('legal_entities', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('name');
                $table->string('gstin')->nullable();
                $table->string('state')->nullable();
                $table->string('region')->nullable();
                $table->string('city')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('vendor_payments')) {
            Schema::create('vendor_payments', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('vendor_id')->index();
                $table->uuid('client_uuid');
                $table->bigInteger('amount_paise');
                $table->string('note')->nullable();
                $table->timestamps();
                $table->unique(['tenant_id', 'client_uuid']);
            });
        }

        Schema::table('goods_receipts', function (Blueprint $table) {
            if (! Schema::hasColumn('goods_receipts', 'tenant_id')) {
                $table->uuid('tenant_id')->nullable()->index();
            }
            if (! Schema::hasColumn('goods_receipts', 'client_uuid')) {
                $table->uuid('client_uuid')->nullable();
            }
        });
        Schema::table('goods_receipt_lines', function (Blueprint $table) {
            if (! Schema::hasColumn('goods_receipt_lines', 'exception')) {
                $table->string('exception')->nullable();
            }
            if (! Schema::hasColumn('goods_receipt_lines', 'exception_qty')) {
                $table->decimal('exception_qty', 14, 3)->nullable();
            }
        });
        Schema::table('purchase_orders', function (Blueprint $table) {
            if (! Schema::hasColumn('purchase_orders', 'cancel_reason')) {
                $table->string('cancel_reason', 500)->nullable();
            }
        });
        Schema::table('order_lines', function (Blueprint $table) {
            if (! Schema::hasColumn('order_lines', 'pick_result')) {
                $table->string('pick_result')->nullable();
            }
            if (! Schema::hasColumn('order_lines', 'substitute_item_id')) {
                $table->uuid('substitute_item_id')->nullable();
            }
            if (! Schema::hasColumn('order_lines', 'substitution_decision')) {
                $table->string('substitution_decision')->nullable();
            }
        });
        Schema::table('orders', function (Blueprint $table) {
            if (! Schema::hasColumn('orders', 'allocated_store_id')) {
                $table->uuid('allocated_store_id')->nullable();
            }
        });
        Schema::table('stock_transfers', function (Blueprint $table) {
            if (! Schema::hasColumn('stock_transfers', 'client_uuid')) {
                $table->uuid('client_uuid')->nullable();
            }
        });

        if (Schema::hasColumn('store_items', 'ownership_class')) {
            DB::table('store_items')->whereNull('ownership_class')->update(['ownership_class' => 'company_purchased']);
        }
        if (Schema::hasColumn('stores', 'location_role')) {
            DB::table('stores')->whereNull('location_role')->orWhere('location_role', '')->update(['location_role' => 'store']);
        }

        $defaults = [
            'vendor_owned_enabled' => false,
            'ecommerce_enabled' => true,
            'gift_voucher_enabled' => false,
            'wallet_tender_enabled' => false,
            'online_fulfillment_source' => 'stores',
            'direct_store_purchasing' => false,
            'inhouse_delivery_enabled' => null,
            'outsourced_delivery_enabled' => null,
            'service_area' => null,
            'promise_time_minutes' => null,
            'vendor_commission_percent' => null,
            'vendor_settlement_cycle' => null,
            'return_window' => null,
            'reservation_expiry' => null,
            'approval_amount_paise' => null,
            'valuation_method' => null,
            'pick_rule' => null,
            'delivery_providers' => [],
        ];
        foreach (DB::table('tenants')->get(['id', 'settings']) as $tenant) {
            $settings = is_string($tenant->settings) ? json_decode($tenant->settings, true) : [];
            if (! is_array($settings)) {
                $settings = [];
            }
            $profile = is_array($settings['profile'] ?? null) ? $settings['profile'] : [];
            $settings['profile'] = array_merge($defaults, $profile);
            DB::table('tenants')->where('id', $tenant->id)->update([
                'operating_profile' => 'supermarket',
                'settings' => json_encode($settings),
            ]);
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('vendor_payments');
        Schema::dropIfExists('legal_entities');
        Schema::dropIfExists('vendors');
    }
};
