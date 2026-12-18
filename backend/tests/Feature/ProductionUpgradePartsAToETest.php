<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class ProductionUpgradePartsAToETest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $itemId;

    private string $supplierId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aarav Mehta',
            'email' => 'owner@mehta.store',
            'password' => 'first-pass-1',
            'business_name' => 'Mehta Retail',
            'slug' => 'mehta',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@mehta.store',
            'password' => 'first-pass-1',
            'slug' => 'mehta',
        ])->assertOk();
        $this->changeRequiredPassword();

        $this->itemId = (string) Str::uuid();
        DB::table('store_items')->insert([
            'id' => $this->itemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name_override' => 'Basmati Rice 5kg',
            'sku' => 'RICE-5KG',
            'cost_paise' => 40000,
            'track_stock' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $sup = $this->postJson('/api/v1/suppliers', [
            'name' => 'AgriDirect Suppliers',
            'phone' => '9876509876',
            'email' => 'agri@direct.test',
        ])->assertCreated();
        $this->supplierId = (string) $sup->json('data.id');
    }

    public function test_destination_aware_grn_for_inhouse_vs_outsourced_warehouses_and_idempotency(): void
    {
        // 1. Create an Outsourced Warehouse (accepts_online_orders = false)
        $outWhRes = $this->postJson('/api/v1/stores', [
            'name' => 'Central Outsourced Depot',
            'location_role' => 'warehouse',
            'accepts_online_orders' => false,
            'city' => 'Bangalore',
        ])->assertCreated();
        $outWhId = (string) $outWhRes->json('data.id');
        $this->assertSame('warehouse', DB::table('stores')->where('id', $outWhId)->value('location_role'));
        $this->assertFalse((bool) DB::table('stores')->where('id', $outWhId)->value('accepts_online_orders'));

        // 2. Create an In-House Warehouse linked to the retail store
        $inWhRes = $this->postJson('/api/v1/stores', [
            'name' => 'Mehta In-House Hub',
            'location_role' => 'warehouse',
            'linked_store_ids' => [$this->storeId],
            'accepts_online_orders' => true,
            'city' => 'Bangalore',
        ])->assertCreated();
        $inWhId = (string) $inWhRes->json('data.id');
        $this->assertTrue(DB::table('warehouse_store_links')->where('warehouse_id', $inWhId)->where('store_id', $this->storeId)->exists());

        // 3. PO -> GRN for Outsourced Warehouse: stock lands on outsourced warehouse ONLY (not retail store)
        $poOut = $this->postJson('/api/v1/purchases', [
            'store_id' => $outWhId,
            'supplier_id' => $this->supplierId,
            'status' => 'ordered',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 15, 'cost_paise' => 40000]],
        ])->assertCreated();
        $poOutId = (string) ($poOut->json('data.id') ?? $poOut->json('data.purchase_order.id'));
        $grnUuid = (string) Str::uuid();

        $this->postJson("/api/v1/purchases/{$poOutId}/goods-receipts", [
            'client_uuid' => $grnUuid,
            'lines' => [['store_item_id' => $this->itemId, 'received_qty' => 15]],
        ])->assertCreated();

        // Idempotent retry with same client_uuid must NOT double-post!
        $this->postJson("/api/v1/purchases/{$poOutId}/goods-receipts", [
            'client_uuid' => $grnUuid,
            'lines' => [['store_item_id' => $this->itemId, 'received_qty' => 15]],
        ])->assertOk()->assertJsonPath('data.repeated', true);

        $outStock = (float) DB::table('stock_balances')->where('store_id', $outWhId)->sum('on_hand');
        $retailStockBefore = (float) DB::table('stock_balances')->where('store_id', $this->storeId)->sum('on_hand');
        $this->assertSame(15.0, $outStock);
        $this->assertSame(0.0, $retailStockBefore);

        // 4. PO -> GRN for linked warehouse: Part A4 invariant posts stock into destination warehouse itself (never silently into retail store)
        $poIn = $this->postJson('/api/v1/purchases', [
            'store_id' => $inWhId,
            'supplier_id' => $this->supplierId,
            'status' => 'ordered',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 10, 'cost_paise' => 40000]],
        ])->assertCreated();
        $poInId = (string) ($poIn->json('data.id') ?? $poIn->json('data.purchase_order.id'));

        $this->postJson("/api/v1/purchases/{$poInId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid(),
            'lines' => [['store_item_id' => $this->itemId, 'received_qty' => 10]],
        ])->assertCreated();

        $inWhStock = (float) DB::table('stock_balances')->where('store_id', $inWhId)->sum('on_hand');
        $retailStockAfter = (float) DB::table('stock_balances')->where('store_id', $this->storeId)->sum('on_hand');
        $this->assertSame(10.0, $inWhStock);
        $this->assertSame(0.0, $retailStockAfter);
    }

    public function test_opening_stock_warehouse_deletion_blockers_activity_log_and_reports_reconciliation(): void
    {
        // 1. Unified Opening Stock endpoint posts to target store and records Activity Log
        $this->postJson('/api/v1/inventory/opening-stock', [
            'store_id' => $this->storeId,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 20, 'unit_cost_paise' => 40000]],
        ])->assertCreated()->assertJsonPath('data.posted', 1);

        $this->getJson('/api/v1/inventory/opening-stock?store_id='.$this->storeId)
            ->assertOk()
            ->assertJsonPath('data.total_opening_qty', 20);

        // 2. Create warehouse, put opening stock in it -> deletion MUST be blocked (422)
        $whRes = $this->postJson('/api/v1/stores', [
            'name' => 'Blocker Test Hub',
            'location_role' => 'warehouse',
            'warehouse_kind' => 'outsourced',
        ])->assertCreated();
        $whId = (string) $whRes->json('data.id');

        $this->postJson('/api/v1/inventory/opening-stock', [
            'store_id' => $whId,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 5]],
        ])->assertCreated();

        $this->deleteJson("/api/v1/stores/{$whId}")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'location.delete_blocked');

        // Create an empty warehouse -> owner deletes immediately & can restore
        $emptyWh = $this->postJson('/api/v1/stores', [
            'name' => 'Empty Hub',
            'location_role' => 'warehouse',
            'warehouse_kind' => 'outsourced',
        ])->assertCreated();
        $emptyWhId = (string) $emptyWh->json('data.id');

        $this->deleteJson("/api/v1/stores/{$emptyWhId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        $this->postJson("/api/v1/stores/{$emptyWhId}/restore")
            ->assertOk()
            ->assertJsonPath('data.restored', true);

        // 3. Activity Log returns rich structured entries
        $act = $this->getJson('/api/v1/activity')->assertOk();
        $this->assertGreaterThanOrEqual(3, (int) $act->json('data.meta.total'));

        // 4. Reports reconciliation (no SQL crash on item-ledger/shrinkage, no N× stock multiplication)
        $this->getJson('/api/v1/reports/stock?warehouse='.$this->storeId)
            ->assertOk()
            ->assertJsonPath('data.total_paise', 20 * 40000);

        $this->getJson('/api/v1/reports/item-ledger')->assertOk();
        $this->getJson('/api/v1/reports/inventory/dead-stock')->assertOk();
        $this->getJson('/api/v1/reports/inventory/shrinkage')->assertOk();
    }

    public function test_pos_offline_sync_per_sale_persistence_mrp_tier_and_khata_block(): void
    {
        // Seed active price + open shift + stock on store
        $priceListId = DB::table('price_lists')->where('tenant_id', $this->tenantId)->value('id');
        if (! $priceListId) {
            $priceListId = (string) Str::uuid();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $this->tenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid(),
            'price_list_id' => $priceListId,
            'store_item_id' => $this->itemId,
            'selling_price_paise' => 50000,
            'mrp_paise' => 55000,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/inventory/opening-stock', [
            'store_id' => $this->storeId,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 10]],
        ])->assertCreated();

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 100000,
        ])->assertCreated();

        $validUuid = (string) Str::uuid();
        $khataUuid = (string) Str::uuid();

        // Sync batch containing 1 valid Cash sale using MRP price tier (55000 > 50000!) + 1 blocked Khata sale
        $sync = $this->postJson("/api/v1/stores/{$this->storeId}/sales/sync", [
            'sales' => [
                [
                    'client_uuid' => $validUuid,
                    'provisional_number' => 'OFF-100001',
                    'cash_tender_paise' => 55000,
                    'total_paise' => 55000,
                    'payments' => [['method' => 'cash', 'amount_paise' => 55000]],
                    'lines' => [[
                        'store_item_id' => $this->itemId,
                        'qty' => 1,
                        'unit_price_paise' => 55000,
                        'price_reason' => 'MRP price tier selected at POS',
                    ]],
                ],
                [
                    'client_uuid' => $khataUuid,
                    'provisional_number' => 'OFF-100002',
                    'cash_tender_paise' => 50000,
                    'total_paise' => 50000,
                    'payments' => [['method' => 'khata', 'amount_paise' => 50000]],
                    'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
                ],
            ],
        ])->assertOk();

        $sync->assertJsonPath('data.synced_count', 1);
        $sync->assertJsonPath('data.rejected_count', 1);

        // Offline Sales listing & discard workflow
        $list = $this->getJson('/api/v1/pos/offline-sales')->assertOk();
        $list->assertJsonPath('data.summary.total', 2);
        $list->assertJsonPath('data.summary.synced', 1);
        $list->assertJsonPath('data.summary.rejected', 1);

        $rejectedId = collect($list->json('data.items'))->firstWhere('status', 'rejected')['id'];
        $this->postJson("/api/v1/pos/offline-sales/{$rejectedId}/discard", [
            'reason' => 'Customer paid cash instead',
        ])->assertOk()->assertJsonPath('data.status', 'discarded');
    }

    public function test_report_settings_print_preferences_zero_stock_and_schedule_test_dispatch(): void
    {
        // 1. Save Report Settings including Print & PDF Layout preferences + digest email
        $save = $this->patchJson('/api/v1/reports/settings', [
            'default_range' => '7d',
            'default_export_format' => 'xlsx',
            'include_zero_stock' => true,
            'dead_stock_days' => 45,
            'aging_buckets' => '15,45,90',
            'scheduled_digest_email' => 'ca@retail.test',
            'scheduled_digest_frequency' => 'weekly',
            'print_paper_size' => 'Letter',
            'print_orientation' => 'landscape',
            'print_margins' => 'compact',
            'print_density' => 'compact',
            'print_show_logo' => true,
            'print_show_gstin' => true,
            'print_show_filters' => true,
            'print_repeat_headers' => true,
            'print_show_signatory' => true,
            'print_footer_note' => 'Audited Copy — SelfX',
        ])->assertOk();

        $save->assertJsonPath('data.print_paper_size', 'Letter');
        $save->assertJsonPath('data.print_orientation', 'landscape');
        $save->assertJsonPath('data.print_show_signatory', true);
        $save->assertJsonPath('data.include_zero_stock', true);

        // Verify GET returns the persisted Print & PDF Layout settings
        $this->getJson('/api/v1/reports/settings')
            ->assertOk()
            ->assertJsonPath('data.print_footer_note', 'Audited Copy — SelfX')
            ->assertJsonPath('data.dead_stock_days', 45);

        // Verify scheduled_digest_email synced into report_schedules
        $this->assertDatabaseHas('report_schedules', [
            'tenant_id' => $this->tenantId,
            'email' => 'ca@retail.test',
        ]);

        // 2. Verify include_zero_stock=true returns zero-stock SKU in /api/v1/reports/stock
        $stockRes = $this->getJson('/api/v1/reports/stock')->assertOk();
        $this->assertTrue(
            collect($stockRes->json('data.lines'))->contains(fn ($l) => $l['name'] === 'Basmati Rice 5kg'),
            'Expected zero-stock item to appear when include_zero_stock is enabled'
        );

        // 3. Verify dead-stock respects saved dead_stock_days (45) and inventory-aging respects aging_buckets (15,45,90)
        $this->getJson('/api/v1/reports/inventory/dead-stock')
            ->assertOk()
            ->assertJsonPath('data.days_threshold', 45);

        $this->getJson('/api/v1/reports/inventory/aging')
            ->assertOk()
            ->assertJsonPath('data.buckets.0_30.label', '0 - 15 days')
            ->assertJsonPath('data.buckets.31_60.label', '16 - 45 days');

        // 4. Verify POST /api/v1/reports/schedules/{id}/test executes cleanly
        $scheduleId = DB::table('report_schedules')
            ->where('tenant_id', $this->tenantId)
            ->where('email', 'ca@retail.test')
            ->value('id');

        $this->postJson("/api/v1/reports/schedules/{$scheduleId}/test")
            ->assertOk()
            ->assertJsonPath('data.email', 'ca@retail.test');
    }
}
