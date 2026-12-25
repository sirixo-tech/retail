<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class OrderCancellationAndWarehouseSdsTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeSlug;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantResponse = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kiran Rao',
            'email' => 'kiran@canceltest.test',
            'password' => 'first-pass-1',
            'business_name' => 'Cancel & Warehouse Test',
            'slug' => 'canceltest',
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->tenantId = (string) $tenantResponse->json('data.id');
        $store = Store::query()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->storeSlug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'kiran@canceltest.test',
            'password' => 'first-pass-1',
            'slug' => 'canceltest',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();
    }

    public function test_online_order_cancel_with_refund_and_cancel_only_keep_audit_and_release_stock(): void
    {
        $itemId = (string) $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Organic Honey 500g',
            'sku' => 'HONEY-500',
            'selling_price_paise' => 35000,
            'opening_qty' => 10,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        // Create Order 1: paid online order -> accepted (reserves qty 2) -> Cancel & refund
        $order1Id = (string) $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Neha Kapoor',
            'customer_phone' => '9876500001',
            'fulfillment' => 'delivery',
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertCreated()->json('data.id');

        DB::table('orders')->where('id', $order1Id)->update([
            'payment_method' => 'upi',
            'payment_status' => 'paid',
        ]);
        $this->postJson("/api/v1/orders/{$order1Id}/transitions", ['to' => 'accepted'])->assertOk();

        // CRIT-17: Paid UPI order invoices immediately on accept (on_hand 10 -> 8, reserved 0) and restocks back to 10 on cancel.
        $onHandBeforeCancel = (float) DB::table('stock_balances')->where('store_item_id', $itemId)->value('on_hand');
        $this->assertEquals(8.0, $onHandBeforeCancel);

        $cancelRefundRes = $this->postJson("/api/v1/orders/{$order1Id}/cancel", [
            'reason' => 'Customer request',
            'comments' => 'Customer ordered wrong jar size',
            'refund' => true,
        ])->assertOk();

        $this->assertEquals('cancelled', $cancelRefundRes->json('data.status'));
        $this->assertEquals('cancelled', $cancelRefundRes->json('data.packing_status'));
        $this->assertEquals('refunded', $cancelRefundRes->json('data.payment_status'));
        $this->assertEquals('refunded', $cancelRefundRes->json('data.refund_status'));
        $this->assertGreaterThan(0, (int) $cancelRefundRes->json('data.refunded_paise'));
        $this->assertEquals('Customer request', $cancelRefundRes->json('data.cancel_reason'));
        $this->assertEquals('Customer ordered wrong jar size', $cancelRefundRes->json('data.cancel_comments'));

        $reservedAfter = (float) DB::table('stock_balances')->where('store_item_id', $itemId)->value('reserved');
        $onHandAfterCancel = (float) DB::table('stock_balances')->where('store_item_id', $itemId)->value('on_hand');
        $this->assertEquals(0.0, $reservedAfter);
        $this->assertEquals(10.0, $onHandAfterCancel);

        $event = DB::table('order_status_events')
            ->where('order_id', $order1Id)
            ->where('to_status', 'cancelled')
            ->first();
        $this->assertNotNull($event);

        // Create Order 2: paid online pickup order -> accepted -> Cancel ONLY (keeps payment on record)
        $order2Id = (string) $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Rohan Das',
            'customer_phone' => '9876500002',
            'fulfillment' => 'delivery',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated()->json('data.id');

        DB::table('orders')->where('id', $order2Id)->update([
            'payment_method' => 'card',
            'payment_status' => 'paid',
        ]);
        $this->postJson("/api/v1/orders/{$order2Id}/transitions", ['to' => 'accepted'])->assertOk();

        $cancelOnlyRes = $this->postJson("/api/v1/orders/{$order2Id}/cancel", [
            'reason' => 'Duplicate order',
            'refund' => false,
        ])->assertOk();

        $this->assertEquals('cancelled', $cancelOnlyRes->json('data.status'));
        $this->assertContains($cancelOnlyRes->json('data.payment_status'), ['paid', 'captured']);
        $this->assertEquals('none', $cancelOnlyRes->json('data.refund_status'));
        $this->assertEquals(0, (int) $cancelOnlyRes->json('data.refunded_paise'));

        // Re-cancelling returns 409 conflict
        $this->postJson("/api/v1/orders/{$order2Id}/cancel", ['refund' => false])->assertStatus(409);
    }

    public function test_pos_counter_sale_cancellation_restores_stock_and_supports_refund_and_keep_payment(): void
    {
        $itemId = (string) $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Cold Brew Bottle',
            'sku' => 'BREW-300',
            'selling_price_paise' => 12000,
            'opening_qty' => 15,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        // Sale 1: cancel & refund
        $sale1Id = (string) $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 24000,
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertCreated()->json('data.id');

        $onHandAfterSale1 = (float) DB::table('stock_balances')->where('store_item_id', $itemId)->value('on_hand');
        $this->assertEquals(13.0, $onHandAfterSale1);

        $refundCancel = $this->postJson("/api/v1/orders/{$sale1Id}/cancel", [
            'reason' => 'Wrong order / mistake',
            'comments' => 'Cash returned at counter',
            'refund' => true,
        ])->assertOk();

        $this->assertEquals('sale', $refundCancel->json('data.kind'));
        $this->assertEquals('cancelled', $refundCancel->json('data.status'));
        $this->assertEquals('cancelled', $refundCancel->json('data.packing_status'));
        $this->assertEquals('refunded', $refundCancel->json('data.payment_status'));
        $this->assertEquals('refunded', $refundCancel->json('data.refund_status'));
        $this->assertEquals(24000, (int) $refundCancel->json('data.refunded_paise'));

        $onHandAfterCancel1 = (float) DB::table('stock_balances')->where('store_item_id', $itemId)->value('on_hand');
        $this->assertEquals(15.0, $onHandAfterCancel1);

        // Sale 2: cancel only (keeps payment on record)
        $sale2Id = (string) $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 12000,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated()->json('data.id');

        $keepPayCancel = $this->postJson("/api/v1/orders/{$sale2Id}/cancel", [
            'reason' => 'Customer request',
            'refund' => false,
        ])->assertOk();

        $this->assertEquals('cancelled', $keepPayCancel->json('data.status'));
        $this->assertEquals('paid', $keepPayCancel->json('data.payment_status'));
        $this->assertEquals('none', $keepPayCancel->json('data.refund_status'));
        $this->assertEquals(0, (int) $keepPayCancel->json('data.refunded_paise'));

        // GET /api/v1/orders returns cancellation fields for counter sales too
        $feed = collect($this->getJson("/api/v1/orders?store_id={$this->storeId}")->assertOk()->json('data'));
        $sale1Row = $feed->firstWhere('id', $sale1Id);
        $sale2Row = $feed->firstWhere('id', $sale2Id);

        $this->assertNotNull($sale1Row);
        $this->assertEquals('cancelled', $sale1Row['packing_status']);
        $this->assertEquals('refunded', $sale1Row['payment_status']);
        $this->assertEquals('Wrong order / mistake', $sale1Row['cancel_reason']);

        $this->assertNotNull($sale2Row);
        $this->assertEquals('cancelled', $sale2Row['packing_status']);
        $this->assertEquals('paid', $sale2Row['payment_status']);
        $this->assertEquals('none', $sale2Row['refund_status']);
    }

    public function test_orders_store_scoping_and_warehouse_routing_source_and_department_filtering(): void
    {
        // Create second branch
        $branch2Id = (string) $this->postJson('/api/v1/stores', [
            'name' => 'South Hub',
            'code' => 'SOUTH',
            'city' => 'Bengaluru',
        ])->assertCreated()->json('data.id');
        $branch2Slug = (string) Store::query()->findOrFail($branch2Id)->public_slug;

        $catId = (string) $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Beverages',
            'code' => 'BEV',
        ])->assertCreated()->json('data.id');

        $itemCat = (string) $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Green Tea Tin',
            'sku' => 'TEA-100',
            'selling_price_paise' => 18000,
            'opening_qty' => 25,
            'category_id' => $catId,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $itemOverride = (string) $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Matcha Powder',
            'sku' => 'MATCHA-1',
            'selling_price_paise' => 42000,
            'opening_qty' => 25,
            'category_id' => $catId,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $itemDefault = (string) $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Uncat Pantry Item',
            'sku' => 'UNCAT-01',
            'selling_price_paise' => 9000,
            'opening_qty' => 25,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $coldDeptId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/warehouse/departments", [
            'name' => 'Chiller Bay',
            'counter_name' => 'Chiller Counter',
            'sort_order' => 2,
            'is_active' => true,
        ])->assertCreated()->json('data.id');

        // Route category Beverages to Main Warehouse (default), but override Matcha Powder to Chiller Bay
        $mainDeptId = (string) collect($this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->json('data.departments'))
            ->firstWhere('is_default', true)['id'];

        $this->putJson("/api/v1/stores/{$this->storeId}/warehouse/routing/bulk", [
            'category_routes' => [['category_id' => $catId, 'department_id' => $mainDeptId]],
            'product_overrides' => [['product_id' => $itemOverride, 'department_id' => $coldDeptId]],
        ])->assertOk();

        $routingRes = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/routing")->assertOk();
        $products = collect($routingRes->json('data.products'))->keyBy('id');

        $this->assertEquals('category', $products[$itemCat]['routing_source']);
        $this->assertEquals('override', $products[$itemOverride]['routing_source']);
        $this->assertEquals('default', $products[$itemDefault]['routing_source']);

        // Order on Store 1 containing Matcha (Chiller Bay)
        $orderStore1Id = (string) $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Store One Buyer',
            'customer_phone' => '9876511111',
            'fulfillment' => 'delivery',
            'lines' => [['store_item_id' => $itemOverride, 'qty' => 1]],
        ])->assertCreated()->json('data.id');

        // Direct order on Store 2 (must NOT leak when querying ?store_id=$this->storeId)
        $orderStore2Id = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderStore2Id,
            'tenant_id' => $this->tenantId,
            'store_id' => $branch2Id,
            'number' => 'ORD-STORE2-001',
            'status' => 'placed',
            'fulfillment' => 'delivery',
            'customer_name' => 'Store Two Buyer',
            'customer_phone' => '9876522222',
            'subtotal_paise' => 10000,
            'delivery_fee_paise' => 0,
            'discount_paise' => 0,
            'total_paise' => 10000,
            'payment_status' => 'unpaid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $scopedOrders = collect($this->getJson("/api/v1/orders?store_id={$this->storeId}")->assertOk()->json('data'));
        $this->assertTrue($scopedOrders->contains('id', $orderStore1Id));
        $this->assertFalse($scopedOrders->contains('id', $orderStore2Id));

        $chillerOrders = collect(
            $this->getJson("/api/v1/orders?store_id={$this->storeId}&department_id={$coldDeptId}")->assertOk()->json('data'),
        );
        $this->assertTrue($chillerOrders->contains('id', $orderStore1Id));
        $this->assertFalse($chillerOrders->contains('id', $orderStore2Id));
    }

    public function test_cleanup_legacy_mock_printers_migration_preserves_user_printers(): void
    {
        $mockId = (string) Str::uuid7();
        $userPrinterId = (string) Str::uuid7();

        DB::table('printers')->insert([
            [
                'id' => $mockId,
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'name' => 'Epson TM-T82III Counter #1',
                'transport' => 'agent',
                'driver' => 'escpos',
                'status' => 'offline',
                'last_heartbeat_at' => null,
                'last_printed_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $userPrinterId,
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'name' => 'Front Counter Thermal',
                'transport' => 'agent',
                'driver' => 'escpos',
                'status' => 'online',
                'last_heartbeat_at' => null,
                'last_printed_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $migration = require database_path('migrations/2026_11_19_180500_cleanup_legacy_mock_printers.php');
        $migration->up();

        $this->assertFalse(DB::table('printers')->where('id', $mockId)->exists());
        $this->assertTrue(DB::table('printers')->where('id', $userPrinterId)->exists());
    }
}
