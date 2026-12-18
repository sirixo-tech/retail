<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class SupplierPurchaseLifecyclePhase5Test extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $tenantId;

    private string $itemId;

    private string $supplierId;

    private string $supplierEmail = 'vendor@freshmart.test';

    private string $supplierPass = 'VendorPass#123';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Rohan Verma',
            'email' => 'owner@verma.store',
            'password' => 'first-pass-1',
            'business_name' => 'Verma Mart',
            'slug' => 'verma',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;
        DB::table('stores')->where('id', $this->storeId)->update(['location_role' => 'warehouse']);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@verma.store',
            'password' => 'first-pass-1',
            'slug' => 'verma',
        ])->assertOk();
        $this->changeRequiredPassword();

        // Seed a product with authoritative cost_paise = 10000 (Rs. 100)
        $this->itemId = (string) Str::uuid();
        DB::table('store_items')->insert([
            'id' => $this->itemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name_override' => 'Artisan Bread',
            'sku' => '18960777',
            'cost_paise' => 10000,
            'track_stock' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Create supplier with portal login credentials
        $sup = $this->postJson('/api/v1/suppliers', [
            'name' => 'FreshMart Distributors',
            'phone' => '9876501234',
            'email' => $this->supplierEmail,
            'login_password' => $this->supplierPass,
        ])->assertCreated();

        $this->supplierId = (string) $sup->json('data.id');
    }

    public function test_full_7_stage_lifecycle_readonly_cost_edit_po_delivery_qr_and_role_guards(): void
    {
        // 0. All-products catalog search returns retailer's product
        $cat = $this->getJson('/api/v1/purchases/catalog?q=Bread')->assertOk();
        $this->assertSame($this->itemId, $cat->json('data.items.0.id'));
        $this->assertSame(10000, (int) $cat->json('data.items.0.cost_paise'));

        // 1. Retailer creates PO (attempting to tamper cost_paise to 1 -> server enforces 10000!)
        $poRes = $this->postJson('/api/v1/purchases', [
            'store_id' => $this->storeId,
            'supplier_id' => $this->supplierId,
            'status' => 'quotation_requested',
            'order_reference' => 'REF-2026-01',
            'lines' => [
                ['store_item_id' => $this->itemId, 'qty' => 5, 'cost_paise' => 1],
            ],
        ])->assertCreated();

        $poId = (string) ($poRes->json('data.id') ?? $poRes->json('data.purchase_order.id'));
        $this->assertNotEmpty($poId);

        // Verify read-only Net Unit Cost was enforced (5 * 10000 = 50000)
        $line = DB::table('purchase_order_lines')->where('purchase_order_id', $poId)->first();
        $this->assertSame(10000, (int) $line->cost_paise);
        $this->assertSame(50000, (int) $line->subtotal_paise);

        // Verify Edit Purchase works while in po_created (changing qty 5 -> 8, cost stays 10000)
        $this->putJson("/api/v1/purchases/{$poId}", [
            'order_reference' => 'REF-2026-01-EDITED',
            'lines' => [
                ['store_item_id' => $this->itemId, 'qty' => 8, 'discount_paise' => 0, 'tax_bps' => 0],
            ],
        ])->assertOk()
            ->assertJsonPath('data.total_paise', 80000);

        // Retailer CANNOT create a quotation (strictly supplier-only -> 403)
        $this->postJson('/api/v1/supplier-workspace/quotations', [
            'purchase_order_id' => $poId,
            'lines' => [
                ['store_item_id' => $this->itemId, 'item_name' => 'Artisan Bread', 'qty' => 8, 'unit_cost_paise' => 9500],
            ],
        ])->assertStatus(403);

        // Switch session to Supplier
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $this->supplierEmail,
            'password' => $this->supplierPass,
            'slug' => 'verma',
        ])->assertOk();

        // Supplier can view PO detail without 403
        $this->getJson("/api/v1/supplier-workspace/orders/{$poId}")
            ->assertOk()
            ->assertJsonPath('data.order.lifecycle_stage', 'po_created');

        // Verify Supplier orders list includes delivery_qr_enabled boolean
        $this->getJson('/api/v1/supplier-workspace/orders')
            ->assertOk()
            ->assertJsonPath('data.delivery_qr_enabled', true);

        // 2. Supplier creates and sends Quotation -> lifecycle_stage = quotation_sent
        $qRes = $this->postJson('/api/v1/supplier-workspace/quotations', [
            'purchase_order_id' => $poId,
            'expected_delivery_date' => '2026-12-10',
            'lines' => [
                ['store_item_id' => $this->itemId, 'item_name' => 'Artisan Bread', 'qty' => 8, 'unit_cost_paise' => 9500],
            ],
        ])->assertCreated();
        $quoteId = (string) $qRes->json('data.id');
        $this->assertSame('quotation_sent', DB::table('purchase_orders')->where('id', $poId)->value('lifecycle_stage'));

        // Switch back to Retailer to download Quotation PDF & Accept Quotation
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@verma.store',
            'password' => 'second-pass-1',
            'slug' => 'verma',
        ])->assertOk();

        // Download real Quotation PDF & PO PDF
        $pdfRes = $this->get("/api/v1/supplier-workspace/quotations/{$quoteId}/pdf")->assertOk();
        $this->assertStringStartsWith('%PDF-', (string) $pdfRes->getContent());

        // Verify Retailer list endpoint includes additive latest_quotation_* fields
        $listRes = $this->getJson('/api/v1/purchases')->assertOk();
        $this->assertSame($quoteId, $listRes->json('data.purchases.0.latest_quotation_id'));
        $this->assertNotEmpty($listRes->json('data.purchases.0.latest_quotation_number'));

        // 3. Retailer accepts quotation -> quotation_accepted
        $this->postJson("/api/v1/supplier-workspace/quotations/{$quoteId}/accept")->assertOk();
        $this->assertSame('quotation_accepted', DB::table('purchase_orders')->where('id', $poId)->value('lifecycle_stage'));

        // Switch to Supplier for stages 4, 5, 6
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $this->supplierEmail,
            'password' => $this->supplierPass,
            'slug' => 'verma',
        ])->assertOk();

        // 4. Supplier confirms order -> order_confirmed
        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'order_confirmed',
        ])->assertOk()
            ->assertJsonPath('data.lifecycle_stage', 'order_confirmed');

        // 5. Supplier sets delivery date (and updates it again) -> delivery_date_set
        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/delivery-date", [
            'delivery_date' => '2026-12-12',
            'note' => 'Scheduled truck #1',
        ])->assertOk()
            ->assertJsonPath('data.lifecycle_stage', 'delivery_date_set');

        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/delivery-date", [
            'delivery_date' => '2026-12-13',
            'note' => 'Updated ETA by 1 day',
        ])->assertOk()
            ->assertJsonPath('data.supplier_delivery_date', '2026-12-13');

        // 6. Supplier marks delivered -> order_delivered + generates delivery_qr_token!
        $deliv = $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'delivered',
        ])->assertOk()
            ->assertJsonPath('data.lifecycle_stage', 'order_delivered');

        $qrToken = (string) $deliv->json('data.delivery_qr_token');
        $this->assertStringStartsWith('GRN-', $qrToken);

        // Switch back to Retailer: scan Delivery QR -> opens GRN & accept GRN!
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@verma.store',
            'password' => 'second-pass-1',
            'slug' => 'verma',
        ])->assertOk();

        $this->getJson("/api/v1/purchases/grn-by-qr/{$qrToken}")
            ->assertOk()
            ->assertJsonPath('data.purchase_order.id', $poId);

        // 7. Retailer accepts GRN -> moves to payment_clearance!
        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid(),
            'lines' => [
                ['store_item_id' => $this->itemId, 'received_qty' => 8],
            ],
        ])->assertCreated();

        $this->assertSame('payment_clearance', DB::table('purchase_orders')->where('id', $poId)->value('lifecycle_stage'));

        // Verify immutable audit trail logged every transition
        $logCount = DB::table('purchase_order_status_logs')->where('purchase_order_id', $poId)->count();
        $this->assertGreaterThanOrEqual(7, $logCount);
    }
}
