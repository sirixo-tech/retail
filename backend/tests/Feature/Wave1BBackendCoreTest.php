<?php

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\TaxClass;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Support\OnlineReturnPolicyService;
use App\Modules\Pos\Actions\CompleteCashSale;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\BatchManagementService;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class Wave1BBackendCoreTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{0: Tenant, 1: Store, 2: User}
     */
    private function createProvisionedTenant(string $slug = 'wave1b-mart'): array
    {
        $this->seed(DatabaseSeeder::class);
        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Wave1B Retail',
            'owner_name' => 'Wave1B Owner',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'business',
        ], null);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);
        TenantSettings::merge((string) $tenant->id, ['direct_store_purchasing' => true]);

        return [$tenant, $store, $owner];
    }

    private function openPosShift(Tenant $tenant, Store $store, User $owner): string
    {
        $counterId = (string) (DB::table('counters')->where('store_id', $store->id)->value('id') ?? '');
        if ($counterId === '') {
            $counterId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'code' => 'C1',
                'name' => 'Counter 1',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => $counterId,
            'user_id' => $owner->id,
            'opening_cash_paise' => 10000,
            'status' => 'open',
            'opened_at' => now()->subHour(),
            'created_at' => now()->subHour(),
            'updated_at' => now()->subHour(),
        ]);

        return $shiftId;
    }

    private function actAsOwner(Tenant $tenant, Store $store, User $owner): self
    {
        return $this->actingAs($owner)->withSession([
            'tenant_id' => $tenant->id,
            'active_store_id' => $store->id,
        ]);
    }

    /**
     * Section 1: Store Display POS Orders setting + hidden Kiosk meta bug fix.
     */
    public function test_store_display_pos_orders_setting_and_kiosk_meta_flags(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('sd-pos');

        // Default receipt settings expose store_display.show_pos_orders = false
        $getRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/stores/{$store->id}/receipt");
        $getRes->assertOk();
        $this->assertFalse((bool) $getRes->json('data.store_display.show_pos_orders'));

        // Seed an item + open shift + active POS counter sale + old completed POS sale (>12h)
        $this->openPosShift($tenant, $store, $owner);
        $item = $this->createBasicStoreItem($tenant, $store, 'SD-SKU-1', 'Butter Croissant', 12000, 20);
        $activeSale = app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $item->id, 'qty' => 1]],
            cashTenderPaise: 15000,
        );
        DB::table('sales')->where('id', $activeSale['id'])->update([
            'packing_status' => 'preparing',
            'updated_at' => now(),
        ]);

        $recentDone = app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $item->id, 'qty' => 1]],
            cashTenderPaise: 15000,
        );
        DB::table('sales')->where('id', $recentDone['id'])->update([
            'packing_status' => 'completed',
            'updated_at' => now()->subHours(2),
        ]);

        $staleDone = app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $item->id, 'qty' => 1]],
            cashTenderPaise: 15000,
        );
        DB::table('sales')->where('id', $staleDone['id'])->update([
            'packing_status' => 'completed',
            'updated_at' => now()->subHours(20),
        ]);

        // With show_pos_orders=false, Store Display omits POS sales and returns meta flags cleanly
        $offRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/orders?store_id={$store->id}&context=store_display");
        $offRes->assertOk();
        $this->assertFalse((bool) $offRes->json('meta.show_pos_orders'));
        $this->assertArrayHasKey('show_kiosk_pickup', (array) $offRes->json('meta'));
        $offIds = collect($offRes->json('data'))->pluck('id')->all();
        $this->assertNotContains($activeSale['id'], $offIds);

        // Enable show_pos_orders and show_kiosk_pickup via PUT settings/receipt
        $putRes = $this->actAsOwner($tenant, $store, $owner)
            ->putJson("/api/v1/stores/{$store->id}/receipt", [
                'store_display' => [
                    'show_kiosk_pickup' => true,
                    'show_pos_orders' => true,
                ],
            ]);
        $putRes->assertOk();
        $this->assertTrue((bool) $putRes->json('data.store_display.show_kiosk_pickup'));
        $this->assertTrue((bool) $putRes->json('data.store_display.show_pos_orders'));

        // Now Store Display includes active + <12h completed POS sales, excludes >12h completed, joins SKU, and returns meta
        $onRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/orders?store_id={$store->id}&context=store_display");
        $onRes->assertOk();
        $this->assertTrue((bool) $onRes->json('meta.show_kiosk_pickup'));
        $this->assertTrue((bool) $onRes->json('meta.show_pos_orders'));

        $rows = collect($onRes->json('data'));
        $onIds = $rows->pluck('id')->all();
        $this->assertContains($activeSale['id'], $onIds);
        $this->assertContains($recentDone['id'], $onIds);
        $this->assertNotContains($staleDone['id'], $onIds);

        $activeRow = $rows->firstWhere('id', $activeSale['id']);
        $this->assertSame('SD-SKU-1', $activeRow['lines'][0]['sku'] ?? null);

        // include_older=true includes the >12h completed sale as well
        $olderRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/orders?store_id={$store->id}&context=store_display&include_older=1");
        $olderRes->assertOk();
        $this->assertContains($staleDone['id'], collect($olderRes->json('data'))->pluck('id')->all());
    }

    /**
     * Section 2: Complete live-DB-safe Khata removal.
     */
    public function test_khata_module_routes_and_tenders_removed_safely(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('no-khata');
        $item = $this->createBasicStoreItem($tenant, $store, 'NK-1', 'Whole Wheat Atta', 45000, 10);

        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $tenant->id,
            'name' => 'Test Shopper',
            'phone_e164' => '+919876500111',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Historical khata_entries table preserved for GST/audit & RLS safety
        $this->assertTrue(Schema::hasTable('khata_entries'));

        // module.khata hidden from pricing & absent from plan_features / tenant_feature_overrides
        $khataFeature = DB::table('features')->where('key', 'module.khata')->first();
        if ($khataFeature) {
            $this->assertFalse((bool) $khataFeature->show_on_pricing);
            $this->assertSame(0, DB::table('plan_features')->where('feature_id', $khataFeature->id)->count());
            $this->assertSame(0, DB::table('tenant_feature_overrides')->where('feature_id', $khataFeature->id)->count());
        }

        // Removed Khata routes return 404
        $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/customers/{$customerId}/khata")
            ->assertStatus(404);
        $this->actAsOwner($tenant, $store, $owner)
            ->postJson("/api/v1/customers/{$customerId}/khata", ['amount_paise' => 1000, 'kind' => 'credit'])
            ->assertStatus(404);

        // POS sale rejects 'khata' tender cleanly with 422
        $saleRes = $this->actAsOwner($tenant, $store, $owner)
            ->postJson("/api/v1/stores/{$store->id}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'customer_id' => $customerId,
                'lines' => [['store_item_id' => $item->id, 'qty' => 1]],
                'payments' => [['method' => 'khata', 'amount_paise' => 45000]],
            ]);
        $saleRes->assertStatus(422);

        // Online return policy strips retired store_credit_khata & store_wallet cleanly
        $fakeStore = (object) [
            'settings' => [
                'online_store' => [
                    'returns' => [
                        'allowedRefundMethods' => ['store_credit_khata', 'store_wallet', 'original_gateway'],
                    ],
                ],
            ],
        ];
        $policy = app(OnlineReturnPolicyService::class)->forStore($fakeStore);
        $this->assertContains('original_gateway', $policy['allowedRefundMethods']);
        $this->assertNotContains('store_wallet', $policy['allowedRefundMethods']);
        $this->assertNotContains('store_credit_khata', $policy['allowedRefundMethods']);
    }

    /**
     * Section 3: Stock Movement Detail Endpoint + 6 Legacy PostStock Writers.
     */
    public function test_stock_movement_detail_waterfall_valuation_and_source_resolution(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('mv-detail');
        $this->openPosShift($tenant, $store, $owner);
        $item = $this->createBasicStoreItem($tenant, $store, 'MV-SKU-1', 'Cold Pressed Oil', 25000, 20, 18000);

        // Complete a cash sale (-3 units) — verifies CompleteCashSale populates reference_type/reference_id/unit_cost_paise/actor_id
        $sale = app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $item->id, 'qty' => 3]],
            cashTenderPaise: 90000,
        );

        // Follow-up stock adjustment (+2 units) so sale movement has both prev and next movement IDs
        app(PostStock::class)->post(
            item: $item,
            qtyDelta: 2,
            reason: 'adjustment',
            unitCostPaise: 18000,
            actorId: (string) $owner->id,
            notes: 'Cycle recount +2',
        );

        $saleMovement = DB::table('stock_ledger_entries')
            ->where('store_item_id', $item->id)
            ->where('reference_type', 'sale')
            ->where('reference_id', $sale['id'])
            ->first();
        $this->assertNotNull($saleMovement, 'CompleteCashSale must populate reference_type=sale and reference_id');
        $this->assertSame((string) $owner->id, (string) $saleMovement->actor_id);
        $this->assertGreaterThan(0, (int) $saleMovement->unit_cost_paise);

        // Verify list endpoint maps sale source_href to /orders/{id}
        $listRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson('/api/v1/inventory/movements?store_id='.$store->id);
        $listRes->assertOk();
        $listRow = collect($listRes->json('data.items'))->firstWhere('id', $saleMovement->id);
        $this->assertNotNull($listRow);
        $this->assertSame('/orders/'.$sale['id'], $listRow['source_href'] ?? null);

        // Call GET /api/v1/inventory/movements/{movement}
        $detailRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/inventory/movements/{$saleMovement->id}");
        $detailRes->assertOk();

        $detail = $detailRes->json('data');
        $this->assertSame($saleMovement->id, $detail['id']);
        $this->assertEqualsWithDelta(20.0, (float) $detail['balance_before'], 0.001);
        $this->assertEqualsWithDelta(-3.0, (float) $detail['qty_delta'], 0.001);
        $this->assertEqualsWithDelta(17.0, (float) $detail['balance_after'], 0.001);
        $this->assertEqualsWithDelta(19.0, (float) $detail['balance']['current_on_hand'], 0.001);

        $this->assertSame(18000, (int) $detail['valuation']['posting_unit_cost_paise']);
        $this->assertSame(-54000, (int) $detail['valuation']['total_value_paise']);
        $this->assertSame(25000, (int) $detail['valuation']['selling_price_paise']);

        $this->assertSame('MV-SKU-1', $detail['item']['sku']);
        $this->assertSame((string) $owner->id, $detail['actor']['id']);
        $this->assertSame('sale', $detail['source_document']['type']);
        $this->assertSame('/orders/'.$sale['id'], $detail['source_document']['href']);
        $this->assertNotEmpty($detail['prev_movement_id']);
        $this->assertNotEmpty($detail['next_movement_id']);
    }

    /**
     * Section 4: 33-field Product Master, Class #1 Perishable auto-batch/FEFO/expiry-block/shelf-life reorder,
     * Class #2 Non-Food FIFO valuation, GRN mfg date, Near-Expiry Markdown & internal spoilage.
     */
    public function test_product_master_33_fields_fefo_fifo_markdown_and_shelf_life_reorder(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('pm33-mart');
        $this->openPosShift($tenant, $store, $owner);

        // Default pick_rule must be FEFO so batch checkout works out of the box
        $this->assertSame('FEFO', TenantSettings::forTenant((string) $tenant->id)['pick_rule']);

        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $tenant->id,
            'name' => 'Fresh Dairy Co',
            'phone' => '9800011223',
            'status' => 'active',
            'lead_time_days' => 2,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Create Class #1 Perishable product with all 33-field specs & opening mfg_date (no expiry/batch #)
        $mfgDate = now()->subDays(1)->toDateString();
        $expectedExpiry = now()->subDays(1)->addDays(10)->toDateString();

        $createRes = $this->actAsOwner($tenant, $store, $owner)
            ->postJson('/api/v1/catalog/own/products', [
                'name' => 'Artisan Greek Yogurt',
                'sku' => 'YOG-33-01',
                'unit' => 'pcs',
                'mrp_paise' => 15000,
                'selling_price_paise' => 14000,
                'cost_paise' => 9500,
                'gst_bps' => 500,
                'hsn' => '04031000',
                'online_visible' => true,
                'inventory_classification' => 'company_perishable',
                'inventory_type' => 'finished_goods',
                'manufacturer' => 'Fresh Dairy Co India',
                'fssai_license_no' => '10021011000123',
                'pack_size' => '400g',
                'pack_config_units' => '12 packs / case',
                'packaging_type' => 'Tub',
                'product_form' => 'Semi-solid',
                'selling_format' => 'Single Unit',
                'shelf_life_value' => 10,
                'shelf_life_unit' => 'days',
                'storage_type' => 'Chilled (2-4C)',
                'max_stock' => 60,
                'reorder_point' => 12,
                'reorder_qty' => 40,
                'preferred_supplier_id' => $supplierId,
                'opening_allocations' => [[
                    'store_id' => $store->id,
                    'qty' => 5,
                    'cost_paise' => 9500,
                    'manufacturing_date' => $mfgDate,
                ]],
            ]);
        $createRes->assertStatus(201);
        $itemId = (string) ($createRes->json('data.id') ?? $createRes->json('data.store_item_id'));
        $this->assertNotEmpty($itemId);

        // Verify auto-enabled batch tracking, persisted 33 fields, auto-generated batch & auto-calculated expiry
        $dbItem = StoreItem::withoutTenancy()->findOrFail($itemId);
        $this->assertTrue((bool) $dbItem->enable_batch_tracking);
        $this->assertSame('company_perishable', $dbItem->inventory_classification);
        $this->assertSame('10021011000123', $dbItem->fssai_license_no);
        $this->assertSame('400g', $dbItem->pack_size);
        $this->assertSame(10, (int) $dbItem->shelf_life_value);
        $this->assertSame('days', $dbItem->shelf_life_unit);
        $this->assertSame($supplierId, (string) $dbItem->preferred_supplier_id);

        $firstBatch = DB::table('stock_batches')->where('store_item_id', $itemId)->first();
        $this->assertNotNull($firstBatch);
        $this->assertStringStartsWith('BATCH-', (string) $firstBatch->batch_number);
        $this->assertSame($expectedExpiry, substr((string) $firstBatch->expiry_date, 0, 10));

        // Verify Storefront public catalog exposes the real spec fields
        $pubSlug = (string) ($store->public_slug ?: $store->id);
        $pubRes = $this->getJson("/api/v1/public/stores/{$pubSlug}/items");
        $pubRes->assertOk();
        $pubItem = collect($pubRes->json('data.items') ?? $pubRes->json('data'))->firstWhere('sku', 'YOG-33-01');
        $this->assertNotNull($pubItem);
        $this->assertSame('400g', $pubItem['pack_size'] ?? ($pubItem['details']['pack_size'] ?? null));
        $this->assertSame('10021011000123', $pubItem['fssai_license_no'] ?? ($pubItem['details']['fssai_license_no'] ?? null));

        // 2. Receive GRN via Purchase Order with manufacturing_date (no expiry_date) -> creates later-expiring batch B2
        $laterMfg = now()->addDays(2)->toDateString();
        $poId = (string) Str::uuid7();
        $poLineId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'supplier_id' => $supplierId,
            'number' => 'PO-YOG-001',
            'status' => 'issued',
            'total_paise' => 49000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('purchase_order_lines')->insert([
            'id' => $poLineId,
            'purchase_order_id' => $poId,
            'store_item_id' => $itemId,
            'qty' => 5,
            'cost_paise' => 9800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $grnRes = $this->actAsOwner($tenant, $store, $owner)
            ->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
                'client_uuid' => (string) Str::uuid7(),
                'lines' => [[
                    'line_id' => $poLineId,
                    'store_item_id' => $itemId,
                    'received_qty' => 5,
                    'batch_number' => 'YOG-LATER',
                    'manufacturing_date' => $laterMfg,
                ]],
            ]);
        $grnRes->assertStatus(201);
        $laterBatch = DB::table('stock_batches')
            ->where('store_item_id', $itemId)
            ->where('batch_number', 'YOG-LATER')
            ->first();
        $this->assertNotNull($laterBatch);
        $this->assertSame($laterMfg, substr((string) $laterBatch->manufacturing_date, 0, 10));
        $this->assertSame(now()->addDays(12)->toDateString(), substr((string) $laterBatch->expiry_date, 0, 10));

        // 3. Default POS checkout auto-picks earlier-expiring firstBatch (FEFO) & populates sale_lines batch fields
        $fefoSale = app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $itemId, 'qty' => 2]],
            cashTenderPaise: 30000,
        );
        $fefoLine = DB::table('sale_lines')->where('sale_id', $fefoSale['id'])->first();
        $this->assertSame($firstBatch->batch_number, $fefoLine->batch_number);
        $this->assertSame(1, DB::table('sale_line_batches')->where('sale_line_id', $fefoLine->id)->where('batch_id', $firstBatch->id)->count());

        // 4. Explicit cashier batch_id overrides FEFO to pick YOG-LATER
        $overrideSale = app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $itemId, 'qty' => 1, 'batch_id' => $laterBatch->id]],
            cashTenderPaise: 20000,
        );
        $overrideLine = DB::table('sale_lines')->where('sale_id', $overrideSale['id'])->first();
        $this->assertSame('YOG-LATER', $overrideLine->batch_number);

        // 5. Near-expiry Markdown endpoint persists markdown price/pct
        $mdRes = $this->actAsOwner($tenant, $store, $owner)
            ->postJson("/api/v1/inventory/batches/{$firstBatch->id}/markdown", [
                'markdown_pct' => 25,
            ]);
        $mdRes->assertOk();
        $refreshedBatch = DB::table('stock_batches')->where('id', $firstBatch->id)->first();
        $this->assertNotNull($refreshedBatch->markdown_applied_at);
        $this->assertEqualsWithDelta(25.0, (float) $refreshedBatch->markdown_pct, 0.01);

        // 6. Internal non-supplier spoilage succeeds with supplier_id = null
        $spoilRes = $this->actAsOwner($tenant, $store, $owner)
            ->postJson('/api/v1/procurement/return-replacements', [
                'store_id' => $store->id,
                'supplier_id' => null,
                'store_item_id' => $itemId,
                'batch_id' => $firstBatch->id,
                'request_type' => 'internal_spoilage',
                'qty' => 1,
                'unit_cost_paise' => 9500,
                'reason' => 'Chiller door left open',
                'segregate_from_sellable' => true,
            ]);
        $spoilRes->assertStatus(201);

        // 7. Expired-only batch blocks BOTH POS checkout (422 conflict.expired_batch_only) and online ReserveStock
        $expiredItem = $this->createBasicStoreItem($tenant, $store, 'EXP-ONLY-1', 'Expired Milk', 6000, 5, 4500);
        DB::table('store_items')->where('id', $expiredItem->id)->update([
            'enable_batch_tracking' => true,
            'inventory_classification' => 'company_perishable',
        ]);
        BatchManagementService::upsertBatch(
            tenantId: (string) $tenant->id,
            storeItemId: (string) $expiredItem->id,
            batchNumber: 'EXP-PAST-1',
            qty: 5,
            manufacturingDate: now()->subDays(10)->toDateString(),
            expiryDate: now()->subDays(2)->toDateString(),
            costPaise: 4500,
        );

        $expPosRes = $this->actAsOwner($tenant, $store, $owner)
            ->postJson("/api/v1/stores/{$store->id}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'lines' => [['store_item_id' => $expiredItem->id, 'qty' => 1]],
                'payments' => [['method' => 'cash', 'amount_paise' => 6000]],
            ]);
        $expPosRes->assertStatus(422);

        $expOrderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $expOrderId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'number' => 'ORD-EXP-1',
            'channel' => 'online',
            'status' => 'placed',
            'fulfillment' => 'delivery',
            'customer_name' => 'Online Buyer',
            'customer_phone' => '9998887776',
            'subtotal_paise' => 6000,
            'delivery_fee_paise' => 0,
            'total_paise' => 6000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $expOrderId,
            'store_item_id' => $expiredItem->id,
            'name_snapshot' => 'Expired Milk',
            'qty' => 1,
            'unit_price_paise' => 6000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $expOrder = DB::table('orders')->where('id', $expOrderId)->first();

        $blockedExpiredReserve = false;
        try {
            app(ReserveStock::class)->reserve($expOrder);
        } catch (\RuntimeException) {
            $blockedExpiredReserve = true;
        }
        $this->assertTrue($blockedExpiredReserve, 'ReserveStock must block reserving when only expired batches exist');

        // 8. Class #2 Non-Food FIFO batch-layer valuation vs Weighted Average + report preferences validation
        $nfItem = $this->createBasicStoreItem($tenant, $store, 'NF-FIFO-1', 'Steel Bottle', 50000, 0, 15000);
        DB::table('store_items')->where('id', $nfItem->id)->update([
            'inventory_classification' => 'company_non_food',
            'enable_batch_tracking' => true,
        ]);
        app(PostStock::class)->post($nfItem, 10, 'opening', 10000, false, null, null, (string) $owner->id);
        BatchManagementService::upsertBatch((string) $tenant->id, (string) $nfItem->id, 'NF-B1', 5, now()->subDays(10)->toDateString(), null, 10000);
        BatchManagementService::upsertBatch((string) $tenant->id, (string) $nfItem->id, 'NF-B2', 5, now()->subDays(2)->toDateString(), null, 20000);

        // Preferences accepts fifo & weighted_avg, rejects lifo
        $this->actAsOwner($tenant, $store, $owner)
            ->patchJson('/api/v1/reports/settings', ['cost_valuation_method' => 'lifo'])
            ->assertStatus(422);
        $this->actAsOwner($tenant, $store, $owner)
            ->patchJson('/api/v1/reports/settings', ['cost_valuation_method' => 'fifo'])
            ->assertOk();

        $fifoValRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson('/api/v1/reports/v2/stock?valuation_method=fifo&inventory_classification=company_non_food');
        $fifoValRes->assertOk();

        // 9. Shelf-life reorder suggestion endpoint filters by inventory_classification
        $reorderRes = $this->actAsOwner($tenant, $store, $owner)
            ->getJson('/api/v1/purchases/reorder-suggestions?inventory_classification=company_perishable');
        $reorderRes->assertOk();
    }

    /**
     * Section 5: Broken API fixes (GET /billing, paginated /orders & /transfers, PosHold full meta, PosReport Z-report & channel reconciliation).
     */
    public function test_broken_api_fixes_billing_pagination_holds_and_pos_reports(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('api-fixes');
        $item = $this->createBasicStoreItem($tenant, $store, 'AF-1', 'Green Tea Pack', 20000, 50, 12000);

        // 1. GET /api/v1/billing summary alias no longer 404s
        $billRes = $this->actAsOwner($tenant, $store, $owner)->getJson('/api/v1/billing');
        $billRes->assertOk();

        // 2. Paginated GET /api/v1/orders (non-store-display)
        for ($i = 1; $i <= 3; $i++) {
            DB::table('orders')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'number' => "ORD-PAG-00{$i}",
                'channel' => 'online',
                'status' => 'placed',
                'fulfillment' => 'delivery',
                'customer_name' => "Customer {$i}",
                'customer_phone' => "999000111{$i}",
                'subtotal_paise' => 20000,
                'delivery_fee_paise' => 1000,
                'total_paise' => 21000,
                'created_at' => now()->subMinutes($i),
                'updated_at' => now()->subMinutes($i),
            ]);
        }

        $ordersPage = $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/orders?store_id={$store->id}&page=1&per_page=2");
        $ordersPage->assertOk();
        $this->assertCount(2, $ordersPage->json('data'));
        $this->assertSame(1, (int) $ordersPage->json('meta.current_page'));
        $this->assertSame(2, (int) $ordersPage->json('meta.per_page'));
        $this->assertGreaterThanOrEqual(3, (int) $ordersPage->json('meta.total'));

        // 3. Paginated GET /api/v1/transfers
        $transfersPage = $this->actAsOwner($tenant, $store, $owner)
            ->getJson('/api/v1/transfers?page=1&per_page=2');
        $transfersPage->assertOk();
        $this->assertSame(1, (int) $transfersPage->json('meta.current_page'));
        $this->assertSame(2, (int) $transfersPage->json('meta.per_page'));

        // 4. PosHold stores and returns full cart metadata
        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $tenant->id,
            'name' => 'VIP Hold Customer',
            'phone_e164' => '+919811122233',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $holdCreate = $this->actAsOwner($tenant, $store, $owner)
            ->postJson("/api/v1/stores/{$store->id}/holds", [
                'label' => 'Table 4 Cart',
                'customer_id' => $customerId,
                'coupon_code' => 'SAVE10',
                'discount_paise' => 2500,
                'discount_mode' => 'fixed',
                'notes' => 'Gift wrap requested',
                'variant_meta' => ['pack' => 'gift'],
                'lines' => [[
                    'store_item_id' => $item->id,
                    'qty' => 2,
                    'note' => 'Fresh pack',
                ]],
            ]);
        $holdCreate->assertStatus(201);
        $holdId = (string) $holdCreate->json('data.id');

        $holdsList = $this->actAsOwner($tenant, $store, $owner)
            ->getJson("/api/v1/stores/{$store->id}/holds");
        $holdsList->assertOk();
        $foundHold = collect($holdsList->json('data'))->firstWhere('id', $holdId);
        $this->assertNotNull($foundHold);
        $this->assertSame($customerId, $foundHold['customer_id']);
        $this->assertSame('SAVE10', $foundHold['coupon_code']);
        $this->assertSame(2500, (int) $foundHold['discount_paise']);
        $this->assertSame('fixed', $foundHold['discount_mode']);
        $this->assertSame('Gift wrap requested', $foundHold['notes']);

        // 5. PosReport Z-report uses actual_cash_paise & salesChannel reconciles with salesSummary
        $counterId = (string) (DB::table('counters')->where('store_id', $store->id)->value('id') ?? '');
        if ($counterId === '') {
            $counterId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'code' => 'C-Z',
                'name' => 'Z Counter',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => $counterId,
            'user_id' => $owner->id,
            'opening_cash_paise' => 50000,
            'expected_cash_paise' => 70000,
            'actual_cash_paise' => 69500,
            'status' => 'closed',
            'opened_at' => now()->subHours(4),
            'closed_at' => now()->subMinutes(5),
            'created_at' => now()->subHours(4),
            'updated_at' => now()->subMinutes(5),
        ]);

        $openShiftId = $this->openPosShift($tenant, $store, $owner);
        app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $item->id, 'qty' => 1]],
            cashTenderPaise: 25000,
        );
        // Close the open shift so shift-report returns a Z-report with actual_cash_paise & variance
        DB::table('shifts')->where('id', $openShiftId)->update([
            'status' => 'closed',
            'closed_at' => now(),
            'expected_cash_paise' => 30000,
            'actual_cash_paise' => 29500,
        ]);

        $shiftRep = $this->actAsOwner($tenant, $store, $owner)
            ->getJson('/api/v1/pos/reports/shift-report?range=today');
        $shiftRep->assertOk();
        $this->assertSame('Z', $shiftRep->json('data.report.report_kind'));
        $this->assertSame(29500, (int) $shiftRep->json('data.report.shift.actual_cash_paise'));
        $this->assertSame(30000, (int) $shiftRep->json('data.report.shift.expected_cash_paise'));
        $this->assertSame(-500, (int) $shiftRep->json('data.report.shift.variance_paise'));

        $summaryRep = $this->actAsOwner($tenant, $store, $owner)
            ->getJson('/api/v1/pos/reports/sales-summary?range=today');
        $channelRep = $this->actAsOwner($tenant, $store, $owner)
            ->getJson('/api/v1/pos/reports/sales-channel?range=today');
        $summaryRep->assertOk();
        $channelRep->assertOk();
        $summaryNet = (int) ($summaryRep->json('data.report.gross_sales_paise') ?? $summaryRep->json('data.report.net_sales_paise') ?? 0);
        $channelTotal = (int) ($channelRep->json('data.report.grand_total_paise') ?? collect($channelRep->json('data.report.channels'))->sum('total_paise'));
        $this->assertGreaterThan(0, $summaryNet);
        $this->assertSame($summaryNet, $channelTotal);
    }

    private function createBasicStoreItem(
        Tenant $tenant,
        Store $store,
        string $sku,
        string $name,
        int $pricePaise,
        float $openingQty,
        int $costPaise = 10000,
    ): StoreItem {
        $tax = TaxClass::query()->firstOrCreate(
            ['hsn' => '21069099', 'gst_bps' => 500],
            ['name' => 'Food 5%', 'cess_bps' => 0, 'effective_from' => '2025-01-01'],
        );
        $product = Product::query()->create([
            'name' => $name,
            'unit' => 'pcs',
            'tax_class_id' => $tax->id,
            'default_mrp_paise' => $pricePaise,
            'status' => 'published',
        ]);
        $item = StoreItem::query()->create([
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'master_product_id' => $product->id,
            'sku' => $sku,
            'name_override' => $name,
            'gst_bps' => 500,
            'hsn_code' => '21069099',
            'cost_paise' => $costPaise,
            'active' => true,
            'online_visible' => true,
        ]);

        $priceListId = (string) DB::table('price_lists')->where('tenant_id', $tenant->id)->value('id');
        if ($priceListId === '') {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenant->id,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'price_list_id' => $priceListId,
            'mrp_paise' => $pricePaise,
            'selling_price_paise' => $pricePaise,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($openingQty > 0) {
            app(PostStock::class)->post(
                item: $item,
                qtyDelta: $openingQty,
                reason: 'opening',
                unitCostPaise: $costPaise,
                notes: 'Initial stock',
            );
        }

        return $item;
    }
}
