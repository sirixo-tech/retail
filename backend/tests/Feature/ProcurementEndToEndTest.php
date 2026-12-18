<?php

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class ProcurementEndToEndTest extends TestCase
{
    use RefreshDatabase;

    public function test_full_pr_to_rfq_to_supplier_quote_to_po_to_grn_to_damaged_replacement_and_bank_payout(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Vikram Retail',
            'email' => 'owner@procuree2e.store',
            'password' => 'first-pass-1',
            'business_name' => 'Procure E2E Retail',
            'slug' => 'procuree2e',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenant->json('data.id');
        $retailStore = Store::query()->where('tenant_id', $tenantId)->firstOrFail();

        $warehouseId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $warehouseId,
            'tenant_id' => $tenantId,
            'name' => 'Central Hub Warehouse',
            'code' => 'HUB-WH',
            'public_slug' => 'hub-wh',
            'location_role' => 'warehouse',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@procuree2e.store',
            'password' => 'first-pass-1',
            'slug' => 'procuree2e',
        ])->assertOk();
        $this->changeRequiredPassword();

        $item = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $warehouseId,
            'sku' => 'E2E-ATTA-10KG',
            'name_override' => 'Chakki Fresh Atta 10kg',
            'selling_price_paise' => 45000,
            'cost_paise' => 35000,
            'track_stock' => true,
        ]);

        // 1. Onboard supplier with bank details + authenticated Supplier Workspace login
        $supRes = $this->postJson('/api/v1/suppliers', [
            'name' => 'Deccan Flour Mills',
            'email' => 'quotes@deccanflour.in',
            'login_password' => 'DeccanPass#123',
            'whatsapp_number' => '+919845000111',
            'bank_account_holder' => 'Deccan Flour Mills LLP',
            'bank_name' => 'ICICI Bank',
            'bank_account_number' => '000405001234',
            'bank_ifsc' => 'ICIC0000004',
        ])->assertCreated();
        $supplierId = (string) $supRes->json('data.id');

        // 2. Delivery locations API hides retail stores when direct_store_purchasing = false
        $locs = $this->getJson('/api/v1/procurement/delivery-locations')->assertOk();
        $this->assertFalse((bool) $locs->json('data.direct_store_purchasing'));
        $locIds = collect($locs->json('data.locations'))->pluck('id');
        $this->assertTrue($locIds->contains($warehouseId));
        $this->assertFalse($locIds->contains($retailStore->id));

        // 3. Raise Warehouse PR -> Approve in 6-Family Approval Engine
        $prRes = $this->postJson('/api/v1/procurement/requisitions', [
            'store_id' => $warehouseId,
            'requester_scope' => 'warehouse',
            'lines' => [
                ['store_item_id' => $item->id, 'qty' => 10, 'estimated_unit_cost_paise' => 35000],
            ],
        ])->assertCreated();
        $prId = (string) $prRes->json('data.id');
        $approvalId = (string) $prRes->json('data.approval_id');

        $this->postJson("/api/v1/approvals/{$approvalId}/decide", [
            'decision' => 'approved',
        ])->assertOk();

        // 4. Create & Send Manual RFQ to Supplier
        $rfqRes = $this->postJson('/api/v1/procurement/rfqs', [
            'requisition_id' => $prId,
            'supplier_ids' => [$supplierId],
            'expected_delivery_date' => now()->addDays(4)->toDateString(),
            'send_now' => true,
        ])->assertCreated();
        $rfqId = (string) $rfqRes->json('data.id');
        $this->assertSame('sent', $rfqRes->json('data.status'));

        // 5. Record Supplier Quotation (₹340/unit) linked to the approved PR
        $quoteRes = $this->postJson('/api/v1/procurement/quotations', [
            'requisition_id' => $prId,
            'supplier_id' => $supplierId,
            'lead_time_days' => 2,
            'lines' => [
                [
                    'store_item_id' => $item->id,
                    'item_name' => 'Chakki Fresh Atta 10kg',
                    'qty' => 10,
                    'unit_cost_paise' => 34000,
                    'tax_paise' => 0,
                ],
            ],
        ])->assertCreated();
        $quoteId = (string) $quoteRes->json('data.id');
        $this->assertSame(340000, (int) $quoteRes->json('data.total_paise'));

        // 6. Retailer accepts Quote & converts to PO -> due_paise = 0, stock = 0
        $poRes = $this->postJson("/api/v1/procurement/quotations/{$quoteId}/convert-to-po", [
            'store_id' => $warehouseId,
        ])->assertCreated();
        $poId = (string) $poRes->json('data.id');
        $this->assertSame(0, (int) $poRes->json('data.due_paise'));
        $this->assertEqualsWithDelta(0.0, (float) (DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand') ?? 0), 0.001);

        // 7. Authenticated Supplier logs in and dispatches PO via Supplier Workspace
        $tenantSlug = (string) DB::table('tenants')->where('id', $tenantId)->value('slug');
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'quotes@deccanflour.in',
            'password' => 'DeccanPass#123',
            'slug' => $tenantSlug,
        ])->assertOk();

        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'order_confirmed',
        ])->assertOk()->assertJsonPath('data.lifecycle_stage', 'order_confirmed');

        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'dispatched',
            'supplier_delivery_date' => now()->addDays(2)->toDateString(),
            'vehicle_number' => 'KA-01-TR-4455',
            'tracking_number' => 'LR-99881',
        ])->assertOk()->assertJsonPath('data.lifecycle_stage', 'delivery_date_set');

        // Log back in as Retailer Owner for GRN, replacement receipt & bank payout
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@procuree2e.store',
            'password' => 'second-pass-1',
            'slug' => $tenantSlug,
        ])->assertOk();

        // 8. Warehouse posts GRN: 8 good + 2 damaged -> ONLY 8 good add stock & payable (₹2,720)
        $grnRes = $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [
                [
                    'store_item_id' => $item->id,
                    'received_qty' => 8,
                    'exception' => 'damaged',
                    'exception_qty' => 2,
                    'batch_number' => 'DEC-B1',
                    'notes' => '2 water-damaged bags',
                ],
            ],
        ])->assertCreated();
        $grnId = (string) $grnRes->json('data.id');
        $this->assertSame(272000, (int) $grnRes->json('data.good_total_paise'));
        $this->assertSame(68000, (int) $grnRes->json('data.damaged_total_paise'));
        $this->assertEqualsWithDelta(8.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // 9. 2-way Damaged Replacement flow: Retailer requests -> replacement dispatched -> Retailer receives replacement
        $repRes = $this->postJson('/api/v1/procurement/return-replacements', [
            'store_id' => $warehouseId,
            'supplier_id' => $supplierId,
            'store_item_id' => $item->id,
            'purchase_order_id' => $poId,
            'goods_receipt_id' => $grnId,
            'request_type' => 'replacement',
            'qty' => 2,
            'unit_cost_paise' => 34000,
            'reason' => '2 bags wet in transit',
        ])->assertCreated();
        $repId = (string) $repRes->json('data.id');

        // Authenticated supplier acknowledges & dispatches replacement
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'quotes@deccanflour.in',
            'password' => 'DeccanPass#123',
            'slug' => $tenantSlug,
        ])->assertOk();

        $this->postJson("/api/v1/procurement/return-replacements/{$repId}/status", [
            'status' => 'replacement_dispatched',
            'note' => 'Sending 2 fresh replacement bags tomorrow',
        ])->assertOk()->assertJsonPath('data.status', 'replacement_dispatched');

        // Retailer logs back in to receive replacement & settle bank payout
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@procuree2e.store',
            'password' => 'second-pass-1',
            'slug' => $tenantSlug,
        ])->assertOk();

        $this->postJson("/api/v1/procurement/return-replacements/{$repId}/status", [
            'status' => 'replacement_received',
            'note' => 'Received 2 good replacement bags at hub',
        ])->assertOk()->assertJsonPath('data.status', 'replacement_received');

        // Replacement added +2 good units (8 -> 10) and cleared damaged bucket (2 -> 0)
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_condition_buckets')->where('store_item_id', $item->id)->where('condition', 'damaged')->sum('qty'), 0.001);

        // 10. Real bank payout settles GRN payable to ₹0
        $this->postJson("/api/v1/suppliers/{$supplierId}/payments", [
            'amount_paise' => 272000,
            'payment_mode' => 'rtgs',
            'utr_reference' => 'ICICR202612010099',
            'purchase_order_id' => $poId,
        ])->assertCreated()->assertJsonPath('data.due_paise', 0);
    }
}
