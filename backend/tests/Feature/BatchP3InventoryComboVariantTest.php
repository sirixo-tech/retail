<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Actions\CancelOrderOrSale;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Warehouse\Services\FulfillmentWarehouseResolver;
use App\Services\BatchManagementService;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class BatchP3InventoryComboVariantTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{
     *   tenant_id: string,
     *   store: Store,
     *   store_id: string,
     *   store_slug: string,
     *   owner: User,
     *   session: array<string, string>,
     *   price_list_id: string
     * }
     */
    private function bootstrapMerchant(string $slug = 'p3a-mart'): array
    {
        if (! DB::table('features')->where('key', 'module.loyalty')->exists()) {
            $this->seed();
        }

        $email = "owner@{$slug}.test";
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'P3A Owner',
            'email' => $email,
            'password' => 'OwnerPass123!',
            'business_name' => 'P3A Retail Mart',
            'legal_name' => 'P3A Retail Mart',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
            'cycle' => 'monthly',
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);
        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();

        TenantSettings::merge((string) $tenant->id, [
            'direct_store_purchasing' => true,
            'pick_rule' => 'FEFO',
        ]);

        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['pos'] = array_merge(is_array($settings['pos'] ?? null) ? $settings['pos'] : [], [
            'requireOpenShift' => false,
        ]);
        $settings['online_store'] = array_merge(is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [], [
            'basics' => ['enabled' => true],
        ]);
        DB::table('stores')->where('id', $store->id)->update([
            'timezone' => 'Asia/Kolkata',
            'accepts_online_orders' => true,
            'settings' => json_encode($settings),
            'updated_at' => now(),
        ]);
        $store = $store->fresh();

        $priceListId = (string) (DB::table('price_lists')->where('tenant_id', $tenant->id)->where('is_default', true)->value('id') ?: '');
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

        return [
            'tenant_id' => (string) $tenant->id,
            'store' => $store,
            'store_id' => (string) $store->id,
            'store_slug' => (string) $store->public_slug,
            'owner' => $owner->fresh(),
            'session' => ['tenant_id' => (string) $tenant->id, 'active_store_id' => (string) $store->id],
            'price_list_id' => $priceListId,
        ];
    }

    /**
     * @param  list<string>  $permissions
     */
    private function createStaffWithPermissions(string $tenantId, string $email, string $roleName, array $permissions, ?string $storeId = null): User
    {
        $user = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => ucfirst($roleName).' Staff',
            'email' => $email,
            'password' => Hash::make('StaffPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        $roleId = (string) (DB::table('roles')->where('tenant_id', $tenantId)->where('name', $roleName)->value('id') ?: '');
        if ($roleId === '') {
            $roleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $roleId,
                'tenant_id' => $tenantId,
                'name' => $roleName,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $targetStore = $storeId
            ? Store::withoutTenancy()->find($storeId)
            : Store::withoutTenancy()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        if ($targetStore) {
            $stSettings = is_array($targetStore->settings) ? $targetStore->settings : [];
            $roleMap = is_array($stSettings['role_permissions'] ?? null) ? $stSettings['role_permissions'] : [];
            $roleMap[$roleName] = $permissions;
            $stSettings['role_permissions'] = $roleMap;
            DB::table('stores')->where('id', $targetStore->id)->update([
                'settings' => json_encode($stSettings),
                'updated_at' => now(),
            ]);
        }

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $user->id,
            'display_name' => $user->name,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'role_id' => $roleId,
            'model_type' => User::class,
            'model_id' => $user->id,
            'store_id' => $storeId,
            'created_at' => now(),
        ]);

        return $user;
    }

    /**
     * @param  array<string, mixed>  $extra
     */
    private function createWarehouseLocation(string $tenantId, string $name, string $code, string $locationRole = 'warehouse', array $extra = []): Store
    {
        return Store::query()->create(array_merge([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'name' => $name,
            'code' => $code,
            'public_slug' => strtolower($code).'-'.Str::lower(Str::random(4)),
            'location_role' => $locationRole,
            'warehouse_type' => $locationRole === 'dark_store' ? 'dark_store' : 'warehouse',
            'status' => 'active',
            'timezone' => 'Asia/Kolkata',
            'accepts_online_orders' => true,
        ], $extra));
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function createItem(
        string $tenantId,
        string $storeId,
        string $priceListId,
        string $sku,
        string $name,
        int $sellingPaise = 10000,
        int $costPaise = 6000,
        float $onHand = 0.0,
        array $overrides = [],
    ): StoreItem {
        $item = StoreItem::query()->create(array_merge([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => $costPaise,
            'gst_bps' => 500,
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'status' => 'active',
        ], $overrides));

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'price_list_id' => $priceListId,
            'mrp_paise' => max($sellingPaise, $costPaise),
            'selling_price_paise' => $sellingPaise,
            'starts_at' => now()->subMinute(),
            'ends_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $storeId,
            'store_item_id' => $item->id,
            'on_hand' => $onHand,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $item;
    }

    // =========================================================================
    // 1. Batch & Expiry: store_item_id, warehouse manager authz, recall zeroes qty_remaining
    // =========================================================================

    public function test_expiry_report_includes_store_item_id_allows_inventory_view_and_excludes_recalled_or_expired_batches(): void
    {
        $m = $this->bootstrapMerchant('p3a-expiry');
        $item = $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'MILK-EXP-1', 'Farm Milk 1L', 6500, 4000, 30.0, [
            'enable_batch_tracking' => true,
        ]);

        $batchSvc = app(BatchManagementService::class);
        $activeBatchId = $batchSvc->createBatch($item, [
            'batch_number' => 'LOT-ACT-1',
            'expiry_date' => now()->addDays(15)->toDateString(),
            'qty' => 10.0,
            'cost_paise' => 4000,
        ]);
        $recallBatchId = $batchSvc->createBatch($item, [
            'batch_number' => 'LOT-REC-1',
            'expiry_date' => now()->addDays(5)->toDateString(),
            'qty' => 12.0,
            'cost_paise' => 4000,
        ]);
        $todayBatchId = $batchSvc->createBatch($item, [
            'batch_number' => 'LOT-TODAY-0',
            'expiry_date' => now('Asia/Kolkata')->toDateString(),
            'qty' => 3.0,
            'cost_paise' => 4000,
        ]);
        $expiredBatchId = $batchSvc->createBatch($item, [
            'batch_number' => 'LOT-YEST-NEG1',
            'expiry_date' => now('Asia/Kolkata')->subDay()->toDateString(),
            'qty' => 5.0,
            'cost_paise' => 4000,
        ]);

        // Warehouse manager with ONLY inventory.view (NO reports.view) MUST get 200 OK (not 403!)
        $whMgr = $this->createStaffWithPermissions($m['tenant_id'], 'whmgr@p3a-expiry.test', 'wh_viewer', ['inventory.view']);
        $resBefore = $this->actingAs($whMgr)->withSession($m['session'])
            ->getJson('/api/v1/reports/v2/expiry')
            ->assertOk();

        $rowsBefore = collect($resBefore->json('data.rows'))->keyBy('batch_number');
        $this->assertCount(4, $rowsBefore);
        $this->assertSame($item->id, $rowsBefore['LOT-ACT-1']['store_item_id']);
        $this->assertSame($item->id, $rowsBefore['LOT-REC-1']['store_item_id']);
        // Boundary alignment: days_to_expiry === 0 is 0_7 / critical_7d, days_to_expiry === -1 is expired
        $this->assertSame(0, $rowsBefore['LOT-TODAY-0']['days_to_expiry']);
        $this->assertSame('0_7', $rowsBefore['LOT-TODAY-0']['bucket']);
        $this->assertSame(-1, $rowsBefore['LOT-YEST-NEG1']['days_to_expiry']);
        $this->assertSame('expired', $rowsBefore['LOT-YEST-NEG1']['bucket']);

        // Recall LOT-REC-1 -> zeroes qty_remaining, deducts 12 from stock_balances (30 -> 18)
        $batchSvc->recallBatch($m['tenant_id'], $recallBatchId, 'Quality hold', (string) $m['owner']->id);
        $recalledRow = DB::table('stock_batches')->where('id', $recallBatchId)->first();
        $this->assertSame('recalled', $recalledRow->status);
        $this->assertEqualsWithDelta(0.0, (float) $recalledRow->qty_remaining, 0.0001);
        $this->assertEqualsWithDelta(18.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // Double-recall is idempotent -> never double-deducts!
        $batchSvc->recallBatch($m['tenant_id'], $recallBatchId, 'Second recall click', (string) $m['owner']->id);
        $this->assertEqualsWithDelta(18.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // Mark LOT-YEST-NEG1 expired -> zeroes qty_remaining, deducts 5 (18 -> 13)
        $batchSvc->expireSingleBatch($m['tenant_id'], $expiredBatchId, (string) $m['owner']->id);
        $expRow = DB::table('stock_batches')->where('id', $expiredBatchId)->first();
        $this->assertSame('expired', $expRow->status);
        $this->assertEqualsWithDelta(0.0, (float) $expRow->qty_remaining, 0.0001);
        $this->assertEqualsWithDelta(13.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // Reloading /reports/v2/expiry MUST strictly exclude recalled & expired batches!
        $resAfter = $this->actingAs($whMgr)->withSession($m['session'])
            ->getJson('/api/v1/reports/v2/expiry')
            ->assertOk();
        $remainingNums = collect($resAfter->json('data.rows'))->pluck('batch_number')->all();
        $this->assertContains('LOT-ACT-1', $remainingNums);
        $this->assertContains('LOT-TODAY-0', $remainingNums);
        $this->assertNotContains('LOT-REC-1', $remainingNums);
        $this->assertNotContains('LOT-YEST-NEG1', $remainingNums);
        $this->assertNotEmpty($activeBatchId);
        $this->assertNotEmpty($todayBatchId);
    }

    // =========================================================================
    // 2. QuickRestock FEFO Batch Carry-Over + Dark Store in /warehouses
    // =========================================================================

    public function test_quick_restock_moves_fefo_stock_batches_and_warehouses_endpoint_includes_dark_store(): void
    {
        $m = $this->bootstrapMerchant('p3a-fefo');
        $backroom = $this->createWarehouseLocation($m['tenant_id'], 'In-Store Backroom', 'BR1', 'warehouse', [
            'warehouse_type' => 'in_store_hub',
        ]);
        $darkStore = $this->createWarehouseLocation($m['tenant_id'], 'Indiranagar Dark Store', 'DS1', 'dark_store', [
            'warehouse_type' => 'dark_store',
        ]);

        DB::table('warehouse_store_links')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $m['tenant_id'],
            'warehouse_id' => $backroom->id,
            'store_id' => $m['store_id'],
            'priority' => 1,
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Verify GET /api/v1/warehouses includes BOTH warehouse/in_store_hub AND dark_store
        $whList = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/warehouses')
            ->assertOk();
        $whIds = collect($whList->json('data'))->pluck('id')->all();
        $this->assertContains((string) $backroom->id, $whIds);
        $this->assertContains((string) $darkStore->id, $whIds);

        // Seed backroom item with 2 batches: earlier expiry (qty 4) + later expiry (qty 10)
        $whItem = $this->createItem($m['tenant_id'], (string) $backroom->id, $m['price_list_id'], 'YOGURT-500', 'Greek Yogurt', 12000, 7500, 14.0, [
            'enable_batch_tracking' => true,
        ]);
        $batchSvc = app(BatchManagementService::class);
        $expSoon = now()->addDays(10)->toDateString();
        $expLater = now()->addDays(40)->toDateString();

        $soonBatchId = $batchSvc->createBatch($whItem, [
            'batch_number' => 'YOG-SOON',
            'expiry_date' => $expSoon,
            'qty' => 4.0,
            'cost_paise' => 7500,
        ]);
        $laterBatchId = $batchSvc->createBatch($whItem, [
            'batch_number' => 'YOG-LATER',
            'expiry_date' => $expLater,
            'qty' => 10.0,
            'cost_paise' => 7500,
        ]);

        // Quick-restock 7 units to linked retail store -> MUST take 4 from YOG-SOON (depleted) + 3 from YOG-LATER (7 remaining)
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/warehouses/{$backroom->id}/quick-restock", [
                'notes' => 'FEFO shelf restock',
                'lines' => [['store_item_id' => $whItem->id, 'qty' => 7]],
            ])
            ->assertCreated();

        // Source batches updated in strict FEFO order
        $srcSoon = DB::table('stock_batches')->where('id', $soonBatchId)->first();
        $srcLater = DB::table('stock_batches')->where('id', $laterBatchId)->first();
        $this->assertEqualsWithDelta(0.0, (float) $srcSoon->qty_remaining, 0.001);
        $this->assertSame('depleted', $srcSoon->status);
        $this->assertEqualsWithDelta(7.0, (float) $srcLater->qty_remaining, 0.001);
        $this->assertSame('active', $srcLater->status);

        // Destination retail store has corresponding active stock_batches with preserved expiry dates!
        $destItem = StoreItem::query()->where('store_id', $m['store_id'])->where('sku', 'YOGURT-500')->first();
        $this->assertNotNull($destItem);
        $destBatches = DB::table('stock_batches')->where('store_item_id', $destItem->id)->get()->keyBy('batch_number');
        $this->assertTrue($destBatches->has('YOG-SOON'));
        $this->assertTrue($destBatches->has('YOG-LATER'));
        $this->assertEqualsWithDelta(4.0, (float) $destBatches['YOG-SOON']->qty_remaining, 0.001);
        $this->assertSame($expSoon, substr((string) $destBatches['YOG-SOON']->expiry_date, 0, 10));
        $this->assertEqualsWithDelta(3.0, (float) $destBatches['YOG-LATER']->qty_remaining, 0.001);
        $this->assertSame($expLater, substr((string) $destBatches['YOG-LATER']->expiry_date, 0, 10));
    }

    // =========================================================================
    // 3. Draft PO Negotiated Cost, GRN Landed WAC, Transfer WAC, PostStock::setExactQty,
    //    ReceivePurchase::count Governance, StoreItemController Pagination/Search, Smart Auto Resolver
    // =========================================================================

    public function test_po_negotiated_cost_grn_landed_wac_transfer_wac_exact_qty_notes_count_governance_items_pagination_and_smart_auto(): void
    {
        $m = $this->bootstrapMerchant('p3a-proc');
        $store = $m['store'];
        $wh = $this->createWarehouseLocation($m['tenant_id'], 'Central Hub', 'HUB1', 'warehouse');

        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $m['tenant_id'],
            'name' => 'Apex Foods',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Item in WH: catalog cost 10000 paise, existing on_hand = 10
        $whItem = $this->createItem($m['tenant_id'], (string) $wh->id, $m['price_list_id'], 'COFFEE-1KG', 'Arabica Coffee 1kg', 20000, 10000, 10.0);
        // Item in Retail Store: existing on_hand = 10 @ cost_paise = 12000
        $storeItem = $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'COFFEE-1KG', 'Arabica Coffee 1kg', 20000, 12000, 10.0);
        DB::table('store_item_barcodes')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $storeItem->id,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'value_normalised' => '8901234567893',
            'type' => 'gtin',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $svc = app(ReceivePurchase::class);

        // 3A. Draft PO respects negotiated unit_cost_paise (8000) instead of overwriting with catalog cost (10000)
        $draftRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/purchases', [
                'store_id' => $wh->id,
                'supplier_id' => $supplierId,
                'status' => 'draft',
                'shipping_paise' => 5000, // ₹50 freight
                'lines' => [
                    [
                        'store_item_id' => $whItem->id,
                        'qty' => 10,
                        'unit_cost_paise' => 8000,
                        'discount_paise' => 10000, // ₹100 line discount
                    ],
                ],
            ])
            ->assertCreated();
        $poId = (string) $draftRes->json('data.id');
        $poLine = DB::table('purchase_order_lines')->where('purchase_order_id', $poId)->first();
        $this->assertSame(8000, (int) $poLine->cost_paise, 'Draft PO must preserve negotiated unit_cost_paise instead of catalog 10000.');

        // Update Draft PO with newly negotiated unit_cost_paise = 8500
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->putJson("/api/v1/purchases/{$poId}", [
                'shipping_paise' => 5000,
                'lines' => [
                    [
                        'store_item_id' => $whItem->id,
                        'qty' => 10,
                        'unit_cost_paise' => 8500,
                        'discount_paise' => 10000, // net base = 85000 - 10000 = 75000; + 5000 freight = 80000 -> landed unit cost = 8000!
                    ],
                ],
            ])
            ->assertOk();
        $updatedLine = DB::table('purchase_order_lines')->where('purchase_order_id', $poId)->first();
        $this->assertSame(8500, (int) $updatedLine->cost_paise);

        // 3B. GRN receive includes line discount (-10000) & prorated freight (+5000) in WAC:
        // Existing WH: 10 @ 10000. Incoming GRN: 10 @ landed 8000 => new WH WAC = (10*10000 + 10*8000)/20 = 9000!
        DB::table('purchase_orders')->where('id', $poId)->update(['status' => 'approved']);
        $svc->postGoodsReceipt($wh, $poId, (string) Str::uuid7(), [
            ['store_item_id' => $whItem->id, 'received_qty' => 10],
        ]);
        $whCostAfterGrn = (int) DB::table('store_items')->where('id', $whItem->id)->value('cost_paise');
        $this->assertSame(9000, $whCostAfterGrn, 'GRN WAC must include line discounts and prorated freight.');

        // 3C. Transfer 10 units from WH (cost 9000) to Retail Store (existing 10 @ 12000) -> receiveTransfer WAC = (10*12000 + 10*9000)/20 = 10500!
        $tr = $svc->transfer($wh, $m['store_id'], (string) $whItem->id, 10.0, false);
        $trLineId = (string) DB::table('stock_transfer_lines')->where('transfer_id', $tr['id'])->value('id');
        $svc->receiveTransfer($store, (string) $tr['id'], [
            ['line_id' => $trLineId, 'received_qty' => 10.0],
        ]);
        $storeCostAfterTransfer = (int) DB::table('store_items')->where('id', $storeItem->id)->value('cost_paise');
        $this->assertSame(10500, $storeCostAfterTransfer, 'receiveTransfer must recalculate destination WAC.');

        // 3D. PostStock::setExactQty preserves notes & reason_code on stock_ledger_entries
        app(PostStock::class)->setExactQty(
            item: $storeItem,
            targetOnHand: 18.0,
            reason: 'cycle_count',
            unitCostPaise: 10500,
            referenceType: 'adjustment',
            referenceId: null,
            actorId: (string) $m['owner']->id,
            warehouseHubId: null,
            reasonCode: 'count_correction',
            notes: 'Verified physical shelf count',
        );
        $ledgerRow = DB::table('stock_ledger_entries')
            ->where('store_item_id', $storeItem->id)
            ->where('reason', 'cycle_count')
            ->orderByDesc('created_at')
            ->first();
        $this->assertNotNull($ledgerRow);
        $this->assertSame('count_correction', $ledgerRow->reason_code);
        $this->assertSame('Verified physical shelf count', $ledgerRow->notes);

        // 3E. ReceivePurchase::count() enforces inventory.manual_receive on positive count increase & writes audit/actor metadata
        $adjustOnlyStaff = $this->createStaffWithPermissions($m['tenant_id'], 'adj@p3a-proc.test', 'counter_staff', ['inventory.adjust']);
        $this->actingAs($adjustOnlyStaff)->withSession($m['session'])
            ->postJson("/api/v1/stores/{$m['store_id']}/counts", [
                'notes' => 'Unauthorized positive bump',
                'lines' => [['store_item_id' => $storeItem->id, 'counted_qty' => 25]],
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');

        // Owner (with full permissions) CAN post positive count and actor_id + reason_code + notes are persisted
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$m['store_id']}/counts", [
                'notes' => 'Manager approved count',
                'lines' => [['store_item_id' => $storeItem->id, 'counted_qty' => 22]],
            ])
            ->assertCreated();
        $countLedger = DB::table('stock_ledger_entries')
            ->where('store_item_id', $storeItem->id)
            ->where('reason', 'correction')
            ->orderByDesc('created_at')
            ->first();
        $this->assertNotNull($countLedger);
        $this->assertSame((string) $m['owner']->id, (string) $countLedger->actor_id);
        $this->assertSame('count_correction', $countLedger->reason_code);
        $this->assertSame('Manager approved count', $countLedger->notes);

        // 3F. StoreItemController::index() supports search by barcode/name/sku AND server-side pagination (per_page up to 200)
        $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'TEA-500G', 'Assam Tea 500g', 15000, 9000, 5.0);
        $bcSearch = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/stores/{$m['store_id']}/items?page=1&per_page=150&search=8901234567893")
            ->assertOk();
        $this->assertCount(1, $bcSearch->json('data'));
        $this->assertCount(1, $bcSearch->json('items'));
        $this->assertSame('COFFEE-1KG', $bcSearch->json('data.0.sku'));
        $this->assertSame(150, (int) $bcSearch->json('meta.per_page'));
        $this->assertSame(1, (int) $bcSearch->json('meta.total'));
        $this->assertSame(1, (int) $bcSearch->json('meta.current_page'));
        $this->assertSame(1, (int) $bcSearch->json('meta.last_page'));

        // 3G. FulfillmentWarehouseResolver smart_auto checks eligible online warehouse alongside retail store
        $onlyWhItemInStore = $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'SMART-WH-1', 'Smart Stock Item', 5000, 3000, 0.0);
        $this->createItem($m['tenant_id'], (string) $wh->id, $m['price_list_id'], 'SMART-WH-1', 'Smart Stock Item', 5000, 3000, 19.0);
        TenantSettings::merge($m['tenant_id'], ['online_fulfillment_source' => 'smart_auto']);

        $availSmart = app(FulfillmentWarehouseResolver::class)->availableStockForStorefrontItem($store, $onlyWhItemInStore);
        $this->assertEqualsWithDelta(19.0, $availSmart, 0.001, 'smart_auto must check eligible online warehouse stock alongside retail store.');
    }

    // =========================================================================
    // 4. Real Combo Product BOM End-to-End (POS Sale/Void/Return + Online Reserve/Invoice/Cancel) + sold_by
    // =========================================================================

    public function test_combo_product_bom_pos_deduction_block_void_return_online_reserve_invoice_cancel_and_sold_by_exposure(): void
    {
        $m = $this->bootstrapMerchant('p3a-combo');
        $store = $m['store'];

        // Components: Burger (on_hand=5, expiry-tracked with FEFO batch) & Fries (on_hand=10)
        $burger = $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'COMP-BURGER', 'Classic Burger', 12000, 5000, 5.0, [
            'enable_batch_tracking' => true,
            'details' => ['track_expiry' => true, 'sold_by' => 'unit'],
        ]);
        $burgerBatchId = app(BatchManagementService::class)->createBatch($burger, [
            'batch_number' => 'BRG-LOT-1',
            'expiry_date' => now()->addDays(7)->toDateString(),
            'qty' => 5.0,
            'cost_paise' => 5000,
        ]);
        $fries = $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'COMP-FRIES', 'Crispy Fries', 6000, 2000, 10.0);

        // Combo item itself has on_hand = 0! BOM = 2x Burger + 1x Fries
        $combo = $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'COMBO-MEAL', 'Family Burger Combo', 25000, 0, 0.0, [
            'details' => [
                'product_type' => 'Combo',
                'combo_components' => [
                    ['store_item_id' => $burger->id, 'qty' => 2],
                    ['sku' => 'COMP-FRIES', 'qty' => 1],
                ],
            ],
        ]);

        // Weighted/Loose product for sold_by verification across Storefront & Kiosk
        $looseTomatoes = $this->createItem($m['tenant_id'], $m['store_id'], $m['price_list_id'], 'LOOSE-TOM', 'Fresh Tomatoes', 4000, 2500, 25.0, [
            'details' => ['product_type' => 'Weighted', 'sold_by' => 'weight'],
        ]);

        // 4A. POS Sale of 3 combos needs 6 Burgers (only 5 available) -> BLOCKED with 422 stock.insufficient naming component!
        $blockedRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$m['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 100000,
                'lines' => [['store_item_id' => $combo->id, 'qty' => 3]],
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'stock.insufficient');
        $this->assertStringContainsString('COMP-BURGER', (string) $blockedRes->json('error.message'));
        $this->assertEqualsWithDelta(5.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('on_hand'), 0.001);

        // 4B. POS Sale of 2 combos -> deducts 4 Burgers (5 -> 1) + 2 Fries (10 -> 8) + FEFO batch (5 -> 1)!
        $saleRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$m['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 60000,
                'lines' => [['store_item_id' => $combo->id, 'qty' => 2]],
            ])
            ->assertCreated();
        $saleId = (string) $saleRes->json('data.id');
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(8.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $combo->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_batches')->where('id', $burgerBatchId)->value('qty_remaining'), 0.001);

        $deductNote = DB::table('stock_ledger_entries')
            ->where('store_item_id', $burger->id)
            ->where('reference_id', $saleId)
            ->value('notes');
        $this->assertStringContainsString('Combo component deduction for COMBO-MEAL', (string) $deductNote);

        // 4C. POS ReturnSale (1 of 2 combos) -> restores 2 Burgers (1 -> 3) + 1 Fries (8 -> 9)
        $saleLineId = (string) DB::table('sale_lines')->where('sale_id', $saleId)->value('id');
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/sales/{$saleId}/returns", [
                'reason' => 'Customer changed mind on 1 combo',
                'lines' => [['sale_line_id' => $saleLineId, 'qty' => 1, 'condition' => 'saleable']],
            ])
            ->assertCreated();
        $this->assertEqualsWithDelta(3.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(9.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('on_hand'), 0.001);

        // 4D. Second POS Sale of 1 combo -> VoidSale restores exact component stock (3 -> 1 -> 3 Burgers, 9 -> 8 -> 9 Fries)
        $sale2Id = (string) $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$m['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 30000,
                'lines' => [['store_item_id' => $combo->id, 'qty' => 1]],
            ])
            ->assertCreated()
            ->json('data.id');
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(8.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('on_hand'), 0.001);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/sales/{$sale2Id}/void", ['reason' => 'Wrong ring-up'])
            ->assertOk();
        $this->assertEqualsWithDelta(3.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(9.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('on_hand'), 0.001);

        // 4E. Online PlaceOrder reserves components -> CancelOrderOrSale releases component reserved!
        $placeOrder = app(PlaceOrder::class);
        $order1 = $placeOrder->place(
            store: $store,
            name: 'Priya Shopper',
            phone: '9876543210',
            fulfillment: 'pickup',
            lines: [['store_item_id' => $combo->id, 'qty' => 1]],
            pincode: '560001',
            paymentMethod: 'cod',
        );
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $combo->id)->value('reserved'), 0.001);

        app(CancelOrderOrSale::class)->handle($m['tenant_id'], (string) $order1['id'], (string) $m['owner']->id, ['reason' => 'Buyer cancelled']);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('reserved'), 0.001);

        // 4F. Online PlaceOrder -> InvoiceOrder converts reservation & deducts component on_hand -> Cancel restores component on_hand!
        $order2 = $placeOrder->place(
            store: $store,
            name: 'Arjun Online',
            phone: '9876500001',
            fulfillment: 'pickup',
            lines: [['store_item_id' => $combo->id, 'qty' => 1]],
            pincode: '560001',
            paymentMethod: 'cod',
        );
        $order2Row = DB::table('orders')->where('id', $order2['id'])->first();
        app(InvoiceOrder::class)->create($order2Row);
        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('reserved'), 0.001);
        $this->assertEqualsWithDelta(8.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('on_hand'), 0.001);

        app(CancelOrderOrSale::class)->handle($m['tenant_id'], (string) $order2['id'], (string) $m['owner']->id, ['reason' => 'Post-invoice cancel']);
        $this->assertEqualsWithDelta(3.0, (float) DB::table('stock_balances')->where('store_item_id', $burger->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(9.0, (float) DB::table('stock_balances')->where('store_item_id', $fries->id)->value('on_hand'), 0.001);

        // 4G. Storefront & Kiosk payloads expose sold_by ('weight' vs 'unit') and combo buildable qty
        $sfRes = $this->getJson("/api/v1/public/stores/{$m['store_slug']}/items")->assertOk();
        $sfBySku = collect($sfRes->json('data'))->keyBy('sku');
        $this->assertSame('weight', $sfBySku['LOOSE-TOM']['sold_by']);
        $this->assertSame('unit', $sfBySku['COMP-FRIES']['sold_by']);
        $this->assertEqualsWithDelta(1.0, (float) $sfBySku['COMBO-MEAL']['available_qty'], 0.001); // floor(3/2)=1 buildable combo

        // Pair a Kiosk terminal and verify GET /api/v1/kiosk/bootstrap exposes sold_by ('weight' vs 'unit')
        $kioskCounterId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $kioskCounterId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'name' => 'Kiosk P3A',
            'code' => 'K9',
            'kind' => 'kiosk',
            'pin_hash' => Hash::make('2580'),
            'pairing_code' => '774411',
            'pairing_expires_at' => now()->addMinutes(10),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $kioskToken = (string) $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '774411',
            'device_name' => 'P3A Kiosk',
        ])->assertCreated()->json('data.token');

        $kioskRes = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $kioskProducts = collect($kioskRes->json('data.products'))->keyBy('sku');
        $this->assertSame('weight', $kioskProducts['LOOSE-TOM']['sold_by']);
        $this->assertSame('unit', $kioskProducts['COMP-FRIES']['sold_by']);
        $this->assertEqualsWithDelta(1.0, (float) $kioskProducts['COMBO-MEAL']['available_qty'], 0.001);
        $this->assertNotEmpty($looseTomatoes->id);
    }

    // =========================================================================
    // 5. Atomic Variant Opening Stock Matrix + Full Metadata Propagation (#19, #20)
    // =========================================================================

    public function test_atomic_variant_opening_stock_matrix_and_full_metadata_propagation_across_store_and_warehouse(): void
    {
        $m = $this->bootstrapMerchant('p3a-var');
        $wh = $this->createWarehouseLocation($m['tenant_id'], 'Regional Warehouse', 'RWH1', 'warehouse');

        $sizeGuideId = (string) Str::uuid7();
        if (Schema::hasTable('size_guides')) {
            DB::table('size_guides')->insert([
                'id' => $sizeGuideId,
                'tenant_id' => $m['tenant_id'],
                'name' => 'Mens Tees Chart',
                'columns_json' => json_encode(['Size', 'Chest']),
                'rows_json' => json_encode([['M', '38'], ['L', '40']]),
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $expMStore = now()->addMonths(6)->toDateString();
        $expMWh = now()->addMonths(8)->toDateString();
        $expLStore = now()->addMonths(7)->toDateString();
        $expLWh = now()->addMonths(9)->toDateString();

        $res = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/catalog/own/products', [
                'name' => 'Organic Cotton Polo',
                'sku' => 'POLO-ORG',
                'selling_price_paise' => 79900,
                'mrp_paise' => 99900,
                'cost_paise' => 42000,
                'hsn_code' => '61051010',
                'size_guide_id' => $sizeGuideId,
                'returnable' => true,
                'return_window_days' => 14,
                'tax_rate_bps' => 1200,
                'track_expiry' => true,
                'sold_by' => 'unit',
                'details' => [
                    'fabric' => '100% Organic Cotton',
                    'season_occasion' => 'Summer',
                ],
                'variants' => [
                    [
                        'name' => 'Size M',
                        'sku' => 'POLO-ORG-M',
                        'barcode' => '8901001000018',
                        'selling_price_paise' => 79900,
                        'mrp_paise' => 99900,
                        'cost_paise' => 42000,
                        'opening_allocations' => [
                            ['store_id' => $m['store_id'], 'qty' => 8, 'batch_number' => 'LOT-M-ST', 'expiry_date' => $expMStore],
                            ['store_id' => $wh->id, 'qty' => 25, 'batch_number' => 'LOT-M-WH', 'expiry_date' => $expMWh],
                        ],
                    ],
                    [
                        'name' => 'Size L',
                        'sku' => 'POLO-ORG-L',
                        'barcode' => '8901001000025',
                        'selling_price_paise' => 84900,
                        'mrp_paise' => 109900,
                        'cost_paise' => 44000,
                        'opening_allocations' => [
                            ['store_id' => $m['store_id'], 'qty' => 5, 'batch_number' => 'LOT-L-ST', 'expiry_date' => $expLStore],
                            ['store_id' => $wh->id, 'qty' => 30, 'batch_number' => 'LOT-L-WH', 'expiry_date' => $expLWh],
                        ],
                    ],
                ],
            ])
            ->assertCreated();

        // Response returns ALL created variant items cleanly
        $this->assertCount(2, $res->json('data.created_items'));
        $this->assertCount(2, $res->json('data.variants'));

        // Verify BOTH Variant #1 (M) AND Variant #2 (L) in Retail Store AND cloned in Warehouse
        $storeM = StoreItem::query()->where('store_id', $m['store_id'])->where('sku', 'POLO-ORG-M')->first();
        $storeL = StoreItem::query()->where('store_id', $m['store_id'])->where('sku', 'POLO-ORG-L')->first();
        $whM = StoreItem::query()->where('store_id', $wh->id)->where('sku', 'POLO-ORG-M')->first();
        $whL = StoreItem::query()->where('store_id', $wh->id)->where('sku', 'POLO-ORG-L')->first();

        $this->assertNotNull($storeM);
        $this->assertNotNull($storeL);
        $this->assertNotNull($whM);
        $this->assertNotNull($whL);

        foreach ([$storeM, $storeL, $whM, $whL] as $vItem) {
            $this->assertSame('61051010', (string) $vItem->hsn_code, "HSN must propagate to {$vItem->sku} in store {$vItem->store_id}");
            $this->assertSame($sizeGuideId, (string) $vItem->size_guide_id, "size_guide_id must propagate to {$vItem->sku}");
            $this->assertTrue((bool) $vItem->is_returnable);
            $this->assertSame(14, (int) $vItem->return_window_days);
            $this->assertSame(1200, (int) $vItem->gst_bps);
            $this->assertTrue((bool) $vItem->enable_batch_tracking);
            $this->assertTrue((bool) ($vItem->details['track_expiry'] ?? false));
            $this->assertSame('unit', $vItem->details['sold_by'] ?? null);
            $this->assertSame('100% Organic Cotton', $vItem->details['fabric'] ?? null);
        }

        // Verify per-variant barcodes persisted in BOTH store and warehouse
        $this->assertTrue(DB::table('store_item_barcodes')->where('store_item_id', $storeM->id)->where('value_normalised', '8901001000018')->exists());
        $this->assertTrue(DB::table('store_item_barcodes')->where('store_item_id', $storeL->id)->where('value_normalised', '8901001000025')->exists());
        $this->assertTrue(DB::table('store_item_barcodes')->where('store_item_id', $whM->id)->where('value_normalised', '8901001000018')->exists());
        $this->assertTrue(DB::table('store_item_barcodes')->where('store_item_id', $whL->id)->where('value_normalised', '8901001000025')->exists());

        // Verify exact stock_balances across Retail Store + Warehouse
        $this->assertEqualsWithDelta(8.0, (float) DB::table('stock_balances')->where('store_id', $m['store_id'])->where('store_item_id', $storeM->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(25.0, (float) DB::table('stock_balances')->where('store_id', $wh->id)->where('store_item_id', $whM->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(5.0, (float) DB::table('stock_balances')->where('store_id', $m['store_id'])->where('store_item_id', $storeL->id)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(30.0, (float) DB::table('stock_balances')->where('store_id', $wh->id)->where('store_item_id', $whL->id)->value('on_hand'), 0.001);

        // Verify opening_stock ledger entries created cleanly
        $this->assertTrue(DB::table('stock_ledger_entries')->where('store_item_id', $storeL->id)->where('reason', 'opening_stock')->exists());
        $this->assertTrue(DB::table('stock_ledger_entries')->where('store_item_id', $whL->id)->where('reason', 'opening_stock')->exists());

        // Verify active stock_batches created for BOTH variants in BOTH locations
        $batchStM = DB::table('stock_batches')->where('store_item_id', $storeM->id)->where('batch_number', 'LOT-M-ST')->first();
        $batchWhM = DB::table('stock_batches')->where('store_item_id', $whM->id)->where('batch_number', 'LOT-M-WH')->first();
        $batchStL = DB::table('stock_batches')->where('store_item_id', $storeL->id)->where('batch_number', 'LOT-L-ST')->first();
        $batchWhL = DB::table('stock_batches')->where('store_item_id', $whL->id)->where('batch_number', 'LOT-L-WH')->first();

        $this->assertNotNull($batchStM);
        $this->assertSame('active', $batchStM->status);
        $this->assertEqualsWithDelta(8.0, (float) $batchStM->qty_remaining, 0.001);
        $this->assertSame($expMStore, substr((string) $batchStM->expiry_date, 0, 10));

        $this->assertNotNull($batchWhM);
        $this->assertSame('active', $batchWhM->status);
        $this->assertEqualsWithDelta(25.0, (float) $batchWhM->qty_remaining, 0.001);

        $this->assertNotNull($batchStL);
        $this->assertEqualsWithDelta(5.0, (float) $batchStL->qty_remaining, 0.001);

        $this->assertNotNull($batchWhL);
        $this->assertEqualsWithDelta(30.0, (float) $batchWhL->qty_remaining, 0.001);

        // Backward-compatibility: scalar opening_stock without opening_allocations still works on single product
        $scalarRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/catalog/own/products', [
                'name' => 'Loose Basmati Rice',
                'sku' => 'RICE-LOOSE-1',
                'selling_price_paise' => 11000,
                'mrp_paise' => 12000,
                'cost_paise' => 8000,
                'opening_stock' => 42.5,
                'sold_by' => 'weight',
            ])
            ->assertCreated();
        $scalarId = (string) $scalarRes->json('data.id');
        $this->assertEqualsWithDelta(42.5, (float) DB::table('stock_balances')->where('store_item_id', $scalarId)->value('on_hand'), 0.001);
        $this->assertSame('weight', $scalarRes->json('data.sold_by'));
    }
}
