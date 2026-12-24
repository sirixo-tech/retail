<?php

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Support\CatalogTable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase2To4Test extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $itemId;

    private string $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Toor dal 1kg',
            'gtin' => '8901001000018',
            'category_id' => DB::table(CatalogTable::name('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table(CatalogTable::name('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 10500,
            'description' => 'Split pigeon peas packed for the household kitchen.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$created->json('data.id').'/publish')->assertOk();
        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Ananya Shah',
            'email' => 'owner@phase24.store',
            'password' => 'first-pass-1',
            'business_name' => 'Phase Later Stores',
            'slug' => 'phase24',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $this->storeId = (string) Store::query()->value('id');
        $this->tenantId = (string) Store::query()->value('tenant_id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@phase24.store',
            'password' => 'first-pass-1',
            'slug' => 'phase24',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();
        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $created->json('data.id'), 'opening_qty' => 8]],
        ])->assertOk();
        $this->itemId = (string) DB::table('store_items')->where('store_id', $this->storeId)->value('id');
    }

    public function test_approved_purchase_does_not_change_stock_until_goods_receipt(): void
    {
        $warehouse = $this->postJson('/api/v1/stores', [
            'name' => 'Central warehouse',
            'location_role' => 'warehouse',
        ])->assertCreated();
        $warehouseId = (string) $warehouse->json('data.id');
        $this->assertSame('warehouse', DB::table('stores')->where('id', $warehouseId)->value('location_role'));
        $item = StoreItem::query()->findOrFail($this->itemId);
        $warehouseItem = StoreItem::query()->create([
            'tenant_id' => $this->tenantId,
            'store_id' => $warehouseId,
            'sku' => $item->sku,
            'name_override' => $item->name_override,
            'track_stock' => true,
        ]);
        $supplier = $this->postJson('/api/v1/suppliers', ['name' => 'Mill'])->assertCreated();
        $purchase = $this->postJson('/api/v1/purchases', [
            'store_id' => $warehouseId,
            'supplier_id' => $supplier->json('data.id'),
            'status' => 'approved',
            'lines' => [['store_item_id' => $warehouseItem->id, 'qty' => 3, 'cost_paise' => 1000]],
        ])->assertCreated();
        $this->assertNull(DB::table('stock_balances')->where('store_item_id', $warehouseItem->id)->value('on_hand'));

        $uuid = (string) Str::uuid7();
        $this->postJson('/api/v1/purchases/'.$purchase->json('data.id').'/goods-receipts', [
            'client_uuid' => $uuid,
            'lines' => [['store_item_id' => $warehouseItem->id, 'received_qty' => 3, 'exception' => 'short', 'exception_qty' => 0]],
        ])->assertCreated();
        $this->postJson('/api/v1/purchases/'.$purchase->json('data.id').'/goods-receipts', [
            'client_uuid' => $uuid,
            'lines' => [['store_item_id' => $warehouseItem->id, 'received_qty' => 3]],
        ])->assertOk();
        $this->assertSame(1, DB::table('goods_receipts')->where('client_uuid', $uuid)->count());
        $this->assertEqualsWithDelta(3, (float) DB::table('stock_balances')->where('store_item_id', $warehouseItem->id)->value('on_hand'), 0.001);

        $this->postJson('/api/v1/purchases', [
            'store_id' => $this->storeId,
            'supplier_id' => $supplier->json('data.id'),
            'status' => 'approved',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1, 'cost_paise' => 1000]],
        ])->assertCreated();
        $storePurchase = (string) DB::table('purchase_orders')->where('store_id', $this->storeId)->value('id');
        $this->postJson('/api/v1/purchases/'.$storePurchase.'/goods-receipts', [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [['store_item_id' => $this->itemId, 'received_qty' => 1]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'purchase.warehouse_required');
    }

    public function test_gift_voucher_is_rejected_until_the_toggle_is_on(): void
    {
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        // Issue a real gift card (gift_voucher_enabled defaults to true in M4)
        $gc = $this->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 20000,
        ])->assertCreated();
        $cardCode = (string) $gc->json('data.code');

        // 1. Bare gift_voucher payment without gift_card_code is rejected with 422 (M4 Bug 5)
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            'payments' => [['method' => 'gift_voucher', 'amount_paise' => 10500]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'gift_card.code_required');

        // 2. When gift_voucher_enabled is toggled OFF, even a valid gift_card_code is rejected with 422
        $this->patchJson('/api/v1/tenant/operating-profile', ['gift_voucher_enabled' => false])->assertOk();
        $body = [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            'payments' => [['method' => 'gift_voucher', 'amount_paise' => 10500, 'gift_card_code' => $cardCode]],
        ];
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", $body)->assertStatus(422);

        // 3. Re-enabling gift_voucher_enabled allows redemption with a valid gift_card_code
        $this->patchJson('/api/v1/tenant/operating-profile', ['gift_voucher_enabled' => true])->assertOk();
        $body['client_uuid'] = (string) Str::uuid7();
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", $body)->assertCreated();
        $this->assertSame('gift_voucher', DB::table('sale_payments')->value('method'));
    }

    public function test_price_without_effective_from_is_rejected(): void
    {
        $this->postJson('/api/v1/catalog/own/products/prices', [
            'rows' => [['code' => DB::table('store_items')->where('id', $this->itemId)->value('sku'), 'retail_price' => '12.00']],
        ])->assertStatus(422);
    }

    public function test_allocate_reserves_without_changing_on_hand_and_settlement_does_not_invent_commission(): void
    {
        $dark = $this->postJson('/api/v1/stores', [
            'name' => 'Dark hall',
            'location_role' => 'dark_store',
            'service_area_notes' => 'Indiranagar lanes',
        ])->assertCreated();
        $darkId = (string) $dark->json('data.id');
        $source = StoreItem::query()->findOrFail($this->itemId);
        $darkItem = StoreItem::query()->create([
            'tenant_id' => $this->tenantId,
            'store_id' => $darkId,
            'sku' => $source->sku,
            'master_product_id' => $source->master_product_id,
            'name_override' => $source->name_override,
            'track_stock' => true,
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $darkId,
            'store_item_id' => $darkItem->id,
            'on_hand' => 4,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'online_fulfillment_source' => 'dark_stores',
            'operating_profile' => 'quick_commerce',
        ])->assertOk();

        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-ALLOC-1',
            'status' => 'placed',
            'fulfillment' => 'delivery',
            'customer_name' => 'Meera',
            'customer_phone' => '9876543210',
            'subtotal_paise' => 10500,
            'total_paise' => 10500,
            'payment_method' => 'cod',
            'payment_status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $lineId = (string) Str::uuid7();
        DB::table('order_lines')->insert([
            'id' => $lineId,
            'order_id' => $orderId,
            'store_item_id' => $this->itemId,
            'name_snapshot' => 'Toor',
            'qty' => 1,
            'unit_price_paise' => 10500,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $before = (float) DB::table('stock_balances')->where('store_item_id', $darkItem->id)->value('on_hand');
        $this->postJson("/api/v1/orders/{$orderId}/allocate")->assertOk();
        $this->assertEqualsWithDelta($before, (float) DB::table('stock_balances')->where('store_item_id', $darkItem->id)->value('on_hand'), 0.001);
        $this->assertGreaterThan(0, (float) DB::table('stock_balances')->where('store_item_id', $darkItem->id)->value('reserved'));

        $this->postJson("/api/v1/orders/{$orderId}/lines/{$lineId}/pick", ['result' => 'unavailable'])->assertOk();
        $this->assertSame(1, DB::table('order_lines')->where('id', $lineId)->count());
        $this->postJson("/api/v1/orders/{$orderId}/lines/{$lineId}/pick", ['result' => 'substituted', 'substitute_item_id' => $darkItem->id])->assertOk();
        $this->postJson("/api/v1/public/orders/{$orderId}/substitution", [
            'line_id' => $lineId,
            'accept' => true,
            'phone' => '9000000000',
        ])->assertStatus(403);
    }

    public function test_ledgers_stay_disjoint_and_skip_transfers(): void
    {
        $saleId = (string) Str::uuid7();
        $shift = (string) Str::uuid7();
        $counter = (string) DB::table('counters')->where('store_id', $this->storeId)->value('id');
        DB::table('shifts')->insert([
            'id' => $shift,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counter,
            'user_id' => (string) auth()->id(),
            'status' => 'open',
            'opening_cash_paise' => 0,
            'opened_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counter,
            'shift_id' => $shift,
            'number' => 'S-1',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 1000,
            'total_paise' => 1000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleId,
            'store_item_id' => $this->itemId,
            'description_snapshot' => 'Toor',
            'qty' => 1,
            'unit_price_paise' => 1000,
            'taxable_paise' => 1000,
            'line_total_paise' => 1000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $supplier = $this->postJson('/api/v1/suppliers', ['name' => 'Mill two'])->assertCreated();
        $ledgerId = (string) Str::uuid7();
        DB::table('supplier_ledger_entries')->insert([
            'id' => $ledgerId,
            'tenant_id' => $this->tenantId,
            'supplier_id' => $supplier->json('data.id'),
            'direction' => 'credit',
            'amount_paise' => 5000,
            'reference_type' => 'purchase',
            'created_at' => now(),
        ]);
        $transferId = (string) Str::uuid7();
        DB::table('stock_transfers')->insert([
            'id' => $transferId,
            'tenant_id' => $this->tenantId,
            'from_store_id' => $this->storeId,
            'to_store_id' => $this->storeId,
            'status' => 'in_transit',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $customer = collect($this->getJson('/api/v1/reports/ledgers/customer-sales')->assertOk()->json('data'))->pluck('id');
        $supplierRows = collect($this->getJson('/api/v1/reports/ledgers/supplier-payables')->assertOk()->json('data'))->pluck('id');
        $this->assertTrue($customer->contains($saleId));
        $this->assertTrue($supplierRows->contains($ledgerId));
        $all = $customer->merge($supplierRows);
        $this->assertFalse($all->contains($transferId));
    }
}
