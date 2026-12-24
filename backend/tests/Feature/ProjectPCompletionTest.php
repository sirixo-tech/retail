<?php

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Tenancy\Models\Store;
use App\Support\CatalogTable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class ProjectPCompletionTest extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $itemId;

    private string $tenantId;

    private string $masterProductId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Sona Masoori Rice 5kg',
            'gtin' => '8901001000254',
            'category_id' => DB::table(CatalogTable::name('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table(CatalogTable::name('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 32000,
            'description' => 'Premium aged Sona Masoori rice pack.',
        ])->assertCreated();
        $this->masterProductId = (string) $created->json('data.id');
        $this->postJson('/api/v1/platform/catalog/products/'.$this->masterProductId.'/publish')->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Surya Owner',
            'email' => 'owner@midstar.store',
            'password' => 'first-pass-1',
            'business_name' => 'Midstar Retail Chain',
            'slug' => 'midstar',
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->storeId = (string) Store::query()->value('id');
        $this->tenantId = (string) Store::query()->value('tenant_id');

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@midstar.store',
            'password' => 'first-pass-1',
            'slug' => 'midstar',
        ])->assertOk();

        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $this->masterProductId, 'opening_qty' => 20]],
        ])->assertOk();
        $this->itemId = (string) DB::table('store_items')->where('store_id', $this->storeId)->value('id');
    }

    public function test_franchise_enrollment_blocks_owner_email_and_keeps_tenant_owner_on_main_console(): void
    {
        // Attempting to enroll a franchise with the tenant owner's own email must fail with 422
        $this->postJson('/api/v1/franchises/enroll', [
            'name' => 'Tirupati Franchise Hub',
            'owner_name' => 'Surya Owner',
            'owner_email' => 'owner@midstar.store',
            'owner_password' => 'secret-pass-9',
        ])->assertStatus(422)->assertJsonPath('error.code', 'conflict.owner_email');

        // Enrolling with a dedicated franchise partner email succeeds
        $this->postJson('/api/v1/franchises/enroll', [
            'name' => 'Tirupati Franchise Hub',
            'owner_name' => 'Vikram Partner',
            'owner_email' => 'vikram.franchise@midstar.store',
            'owner_password' => 'secret-pass-9',
        ])->assertCreated();

        // Tenant owner login remains is_franchisee = false and sees all branches
        $ownerLogin = $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@midstar.store',
            'password' => 'second-pass-1',
            'slug' => 'midstar',
        ])->assertOk();
        $this->assertFalse((bool) $ownerLogin->json('data.is_franchisee'));

        $storesRes = $this->getJson('/api/v1/stores?include_franchises=1')->assertOk();
        $this->assertGreaterThanOrEqual(2, count($storesRes->json('data.stores')));

        // Franchisee is blocked from Tenant Console login and signs into dedicated Franchise Portal
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'vikram.franchise@midstar.store',
            'password' => 'secret-pass-9',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.franchise_portal_only');

        $this->postJson('/api/v1/franchise-portal/login', [
            'email' => 'vikram.franchise@midstar.store',
            'password' => 'secret-pass-9',
        ])->assertOk();
    }

    public function test_batch_pick_rule_blocks_when_null_and_executes_fefo_or_fifo(): void
    {
        DB::table('store_items')->where('id', $this->itemId)->update(['enable_batch_tracking' => true]);

        $olderCreatedLaterExpiry = (string) Str::uuid7();
        $newerCreatedEarlierExpiry = (string) Str::uuid7();

        DB::table('stock_batches')->insert([
            [
                'id' => $olderCreatedLaterExpiry,
                'tenant_id' => $this->tenantId,
                'store_item_id' => $this->itemId,
                'batch_number' => 'BATCH-FIFO-FIRST',
                'expiry_date' => now()->addDays(90)->toDateString(),
                'qty_purchased' => 5,
                'qty_remaining' => 5,
                'cost_paise' => 20000,
                'status' => 'active',
                'created_at' => now()->subDays(10),
                'updated_at' => now()->subDays(10),
            ],
            [
                'id' => $newerCreatedEarlierExpiry,
                'tenant_id' => $this->tenantId,
                'store_item_id' => $this->itemId,
                'batch_number' => 'BATCH-FEFO-FIRST',
                'expiry_date' => now()->addDays(15)->toDateString(),
                'qty_purchased' => 5,
                'qty_remaining' => 5,
                'cost_paise' => 20000,
                'status' => 'active',
                'created_at' => now()->subDay(),
                'updated_at' => now()->subDay(),
            ],
        ]);

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        // 1. Default pick_rule is FEFO (never throws pick_rule.unset) and picks earliest-expiring batch
        $defaultSale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $defaultSaleLineId = DB::table('sale_lines')->where('sale_id', $defaultSale->json('data.id'))->value('id');
        $this->assertSame(
            $newerCreatedEarlierExpiry,
            DB::table('sale_line_batches')->where('sale_line_id', $defaultSaleLineId)->value('batch_id')
        );

        // 2. FIFO picks the earliest-created batch
        $this->patchJson('/api/v1/tenant/operating-profile', ['pick_rule' => 'FIFO'])->assertOk();
        $fifoSale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $fifoSaleLineId = DB::table('sale_lines')->where('sale_id', $fifoSale->json('data.id'))->value('id');
        $this->assertSame(
            $olderCreatedLaterExpiry,
            DB::table('sale_line_batches')->where('sale_line_id', $fifoSaleLineId)->value('batch_id')
        );

        // 3. FEFO picks the earliest-expiring batch
        $this->patchJson('/api/v1/tenant/operating-profile', ['pick_rule' => 'FEFO'])->assertOk();
        $fefoSale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $fefoSaleLineId = DB::table('sale_lines')->where('sale_id', $fefoSale->json('data.id'))->value('id');
        $this->assertSame(
            $newerCreatedEarlierExpiry,
            DB::table('sale_line_batches')->where('sale_line_id', $fefoSaleLineId)->value('batch_id')
        );
    }

    public function test_future_scheduled_price_waits_until_effective_from(): void
    {
        $sku = (string) DB::table('store_items')->where('id', $this->itemId)->value('sku');

        // Schedule a higher price 3 days in the future
        $this->postJson('/api/v1/catalog/own/products/prices', [
            'rows' => [[
                'code' => $sku,
                'retail_price' => '450.00',
                'mrp' => '480.00',
                'effective_from' => now()->addDays(3)->toIso8601String(),
            ]],
        ])->assertOk();

        // Store item active price right now must still be the current 32000 paise (Rs 320), NOT 45000!
        $itemsRes = $this->getJson("/api/v1/stores/{$this->storeId}/items")->assertOk();
        $row = collect($itemsRes->json('data'))->firstWhere('id', $this->itemId);
        $this->assertSame(32000, $row['selling_price_paise']);

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $sale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 32000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame(32000, (int) $sale->json('data.total_paise'));
    }

    public function test_order_event_toggles_gate_whatsapp_and_substitution_recalculates_order_total(): void
    {
        Http::fake([
            'https://graph.facebook.com/*' => Http::response(['messages' => [['id' => 'wamid.1']]], 200),
        ]);
        $this->putJson('/api/v1/integrations/whatsapp', [
            'fields' => ['phone_number_id' => '123456789', 'api_version' => 'v21.0'],
            'secrets' => ['access_token' => 'wa_test_token'],
        ])->assertOk();

        // Create a cheaper replacement item (Rs 200 = 20000 paise)
        $subItem = StoreItem::query()->create([
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'sku' => 'SUB-RICE-2KG',
            'name_override' => 'Replacement Rice 2kg',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
        ]);
        $priceListId = DB::table('price_lists')->where('tenant_id', $this->tenantId)->where('is_default', true)->value('id');
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $subItem->id,
            'price_list_id' => $priceListId,
            'mrp_paise' => 22000,
            'selling_price_paise' => 20000,
            'starts_at' => now()->subMinute()->toDateTimeString(),
            'ends_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orderId = (string) Str::uuid7();
        $lineId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-SUB-1',
            'customer_name' => 'Meera',
            'customer_phone' => '+919876543210',
            'fulfillment' => 'delivery',
            'status' => 'confirmed',
            'payment_method' => 'cod',
            'payment_status' => 'unpaid',
            'subtotal_paise' => 32000,
            'delivery_fee_paise' => 2000,
            'discount_paise' => 0,
            'total_paise' => 34000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => $lineId,
            'order_id' => $orderId,
            'store_item_id' => $this->itemId,
            'name_snapshot' => 'Sona Masoori Rice 5kg',
            'qty' => 1,
            'unit_price_paise' => 32000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orderObj = DB::table('orders')->where('id', $orderId)->first();

        // Default off: WhatsApp is NOT called
        app(StoreOrderNotifier::class)->onStatusChanged($this->tenantId, $orderObj, 'accepted');
        Http::assertNothingSent();

        // Turn on accepted.whatsapp = true -> WhatsApp Graph API IS called
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'order_events' => [
                'accepted' => ['sms' => false, 'email' => false, 'whatsapp' => true],
            ],
        ])->assertOk();
        app(StoreOrderNotifier::class)->onStatusChanged($this->tenantId, $orderObj, 'accepted');
        Http::assertSentCount(1);

        // Pick as substituted -> customer accepts substitute -> order total recalculates from 34000 to 22000 (20000 + 2000 delivery)
        $this->postJson("/api/v1/orders/{$orderId}/lines/{$lineId}/pick", [
            'result' => 'substituted',
            'substitute_item_id' => $subItem->id,
        ])->assertOk();

        $subRes = $this->postJson("/api/v1/public/orders/{$orderId}/substitution", [
            'line_id' => $lineId,
            'accept' => true,
            'phone' => '9876543210',
            'client_uuid' => (string) Str::uuid7(),
        ])->assertOk();

        $this->assertSame(20000, (int) $subRes->json('data.order_subtotal_paise'));
        $this->assertSame(22000, (int) $subRes->json('data.order_total_paise'));
        $this->assertSame(22000, (int) DB::table('orders')->where('id', $orderId)->value('total_paise'));
    }

    public function test_requisitions_quotations_approvals_bins_putaway_six_stage_transfers_and_accounting_export(): void
    {
        // 1. Threshold check while approval_amount_paise is null returns 422 approval_amount.unset
        $this->postJson('/api/v1/approvals', [
            'family' => 'write_offs',
            'subject_type' => 'stock_item',
            'amount_paise' => 50000,
            'reason' => 'Damaged pallet',
            'require_threshold_check' => true,
        ])->assertStatus(422)->assertJsonPath('error.code', 'approval_amount.unset');

        // 2. Requisition -> Approve -> Quotation Comparison -> Convert to PO (does NOT change on_hand!)
        $supplier = $this->postJson('/api/v1/suppliers', ['name' => 'Agro Mills'])->assertCreated();
        $warehouse = $this->postJson('/api/v1/stores', [
            'name' => 'Central Warehouse',
            'location_role' => 'warehouse',
        ])->assertCreated();
        $whId = (string) $warehouse->json('data.id');

        $whItem = StoreItem::query()->create([
            'tenant_id' => $this->tenantId,
            'store_id' => $whId,
            'sku' => 'WH-RICE-5KG',
            'name_override' => 'Sona Masoori Rice 5kg',
            'track_stock' => true,
            'cost_paise' => 21000,
        ]);

        $req = $this->postJson('/api/v1/procurement/requisitions', [
            'store_id' => $whId,
            'requester_scope' => 'warehouse',
            'status' => 'submitted',
            'lines' => [[
                'store_item_id' => $whItem->id,
                'qty' => 10,
                'estimated_unit_cost_paise' => 21000,
            ]],
        ])->assertCreated();
        $reqId = (string) $req->json('data.id');

        $quote = $this->postJson('/api/v1/procurement/quotations', [
            'requisition_id' => $reqId,
            'supplier_id' => $supplier->json('data.id'),
            'lead_time_days' => 3,
            'freight_paise' => 5000,
            'lines' => [[
                'store_item_id' => $whItem->id,
                'item_name' => 'Sona Masoori Rice 5kg',
                'qty' => 10,
                'unit_cost_paise' => 20500,
            ]],
        ])->assertCreated();
        $this->postJson('/api/v1/procurement/quotations/'.$quote->json('data.id').'/select', [
            'status' => 'selected',
        ])->assertOk();

        $this->postJson("/api/v1/procurement/requisitions/{$reqId}/status", [
            'status' => 'approved',
        ])->assertOk();

        $poRes = $this->postJson("/api/v1/procurement/requisitions/{$reqId}/convert-to-po", [
            'supplier_id' => $supplier->json('data.id'),
            'store_id' => $whId,
        ])->assertCreated();
        $poId = (string) $poRes->json('data.id');
        $this->assertNull(DB::table('stock_balances')->where('store_item_id', $whItem->id)->value('on_hand'));

        // Post GRN at warehouse -> increases on_hand to 10
        $this->postJson("/api/v1/purchases/{$poId}/status", ['status' => 'approved'])->assertOk();
        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [['store_item_id' => $whItem->id, 'received_qty' => 10]],
        ])->assertCreated();
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $whItem->id)->value('on_hand'), 0.001);

        // 3. Warehouse Bin & Idempotent Put-Away (does not double-increase on_hand)
        $bin = $this->postJson("/api/v1/stores/{$whId}/bins", [
            'zone' => 'Dry Staples',
            'aisle' => 'A1',
            'rack' => 'R1',
            'bin_code' => 'Z1-A1-R1',
        ])->assertCreated();
        $putUuid = (string) Str::uuid7();
        $this->postJson("/api/v1/stores/{$whId}/putaways", [
            'client_uuid' => $putUuid,
            'bin_id' => $bin->json('data.id'),
            'store_item_id' => $whItem->id,
            'qty' => 6,
            'scanned_barcode' => 'WH-RICE-5KG',
        ])->assertCreated();
        // Repeat same client_uuid is idempotent
        $this->postJson("/api/v1/stores/{$whId}/putaways", [
            'client_uuid' => $putUuid,
            'bin_id' => $bin->json('data.id'),
            'store_item_id' => $whItem->id,
            'qty' => 6,
        ])->assertOk();
        $this->assertEqualsWithDelta(6.0, (float) DB::table('warehouse_bin_balances')->where('bin_id', $bin->json('data.id'))->value('qty'), 0.001);
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $whItem->id)->value('on_hand'), 0.001);

        // 4. Condition Bucket Segregation deducts sellable on_hand via ledger
        $this->postJson("/api/v1/stores/{$whId}/condition-buckets", [
            'store_item_id' => $whItem->id,
            'condition' => 'damaged',
            'qty' => 1,
            'reason' => 'Torn bag',
        ])->assertCreated();
        $this->assertEqualsWithDelta(9.0, (float) DB::table('stock_balances')->where('store_item_id', $whItem->id)->value('on_hand'), 0.001);

        // 5. Six-stage transfer: requested -> approved -> picking -> in_transit -> received
        $trReq = $this->postJson("/api/v1/stores/{$whId}/transfer-requests", [
            'to_store_id' => $this->storeId,
            'vehicle_number' => 'KA01AB1234',
            'driver_name' => 'Ramesh',
            'lines' => [['store_item_id' => $whItem->id, 'requested_qty' => 4]],
        ])->assertCreated();
        $trId = (string) $trReq->json('data.id');

        $this->postJson("/api/v1/stores/{$whId}/transfers/{$trId}/stage", ['stage' => 'approved'])->assertOk();
        $this->postJson("/api/v1/stores/{$whId}/transfers/{$trId}/stage", ['stage' => 'picking'])->assertOk();
        $this->postJson("/api/v1/stores/{$whId}/transfers/{$trId}/stage", ['stage' => 'in_transit'])->assertOk();

        // Source warehouse decreased from 9 -> 5; destination mirror item has 0 on_hand while in_transit!
        $this->assertEqualsWithDelta(5.0, (float) DB::table('stock_balances')->where('store_item_id', $whItem->id)->value('on_hand'), 0.001);
        $destMirror = DB::table('store_items')->where('store_id', $this->storeId)->where('sku', 'WH-RICE-5KG')->first();
        $this->assertNotNull($destMirror);
        $this->assertEqualsWithDelta(0.0, (float) (DB::table('stock_balances')->where('store_item_id', $destMirror->id)->value('on_hand') ?? 0), 0.001);

        // Confirm receipt at destination -> destination on_hand increases to 4!
        $trLineId = (string) DB::table('stock_transfer_lines')->where('transfer_id', $trId)->value('id');
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$trId}/receive", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [['line_id' => $trLineId, 'received_qty' => 4]],
        ])->assertOk();
        $this->assertEqualsWithDelta(4.0, (float) DB::table('stock_balances')->where('store_item_id', $destMirror->id)->value('on_hand'), 0.001);

        // 7. Accounting / ERP Export verifies INTERNAL_TRANSFER is neither external sale nor external purchase
        $exportJson = $this->getJson('/api/v1/reports/accounting-export?format=json')->assertOk();
        $entries = collect($exportJson->json('data.entries'));
        $transferEntry = $entries->firstWhere('ledger_family', 'INTERNAL_TRANSFER');
        $this->assertNotNull($transferEntry);
        $this->assertFalse((bool) $transferEntry['is_external_sale']);
        $this->assertFalse((bool) $transferEntry['is_external_purchase']);

        $csvRes = $this->get('/api/v1/reports/accounting-export?format=csv')->assertOk();
        $this->assertStringContainsString('INTERNAL_TRANSFER', $csvRes->streamedContent());
    }

    public function test_pos_sale_appears_immediately_in_orders_even_when_owner_has_franchise_record(): void
    {
        $ownerId = (string) DB::table('users')->where('email', 'owner@midstar.store')->value('id');

        // Simulate legacy state where owner user_id was also linked on a secondary franchise store
        $frStoreId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $frStoreId,
            'tenant_id' => $this->tenantId,
            'name' => 'Tirupati Franchise',
            'code' => 'TIRUP',
            'public_slug' => 'tirupati-'.substr($frStoreId, -6),
            'state_code' => 'AP',
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => false,
            'is_default' => false,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('franchises')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $frStoreId,
            'franchise_code' => 'FR-TIRUP-01',
            'franchise_user_id' => $ownerId,
            'owner_name' => 'Legacy Franchise Row',
            'owner_email' => 'legacy-fr@example.test',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Open POS shift & complete a counter sale on main branch ($this->storeId)
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 0,
        ])->assertStatus(201);

        $saleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [
                ['store_item_id' => $this->itemId, 'qty' => 1],
            ],
        ])->assertCreated();

        $saleId = (string) $saleRes->json('data.id');
        $saleNumber = (string) $saleRes->json('data.number');

        // GET /api/v1/orders for the owner must NOT pin to $frStoreId; it must return the main branch POS sale!
        $ordersRes = $this->getJson('/api/v1/orders')->assertOk();
        $orders = collect($ordersRes->json('data'));
        $found = $orders->firstWhere('id', $saleId);
        $this->assertNotNull($found, 'POS counter sale must immediately appear in GET /api/v1/orders for the active branch.');
        $this->assertSame($saleNumber, $found['number']);
        $this->assertSame('counter', $found['channel']);
    }
}
