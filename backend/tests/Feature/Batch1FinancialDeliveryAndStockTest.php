<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Actions\CancelOrderOrSale;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Actions\StorefrontCartQuoteAction;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Tenancy\Models\Store;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class Batch1FinancialDeliveryAndStockTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $slug = 'batch1mart';

    private string $ownerUserId = '';

    private string $itemId = '';

    private string $item2Id = '';

    private string $masterProduct1Id = '';

    private function bootMerchant(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tax5Id = (string) DB::table($this->catalog('tax_classes'))->where('gst_bps', 500)->value('id');
        $tax0Id = (string) DB::table($this->catalog('tax_classes'))->where('gst_bps', 0)->value('id');
        $catId = (string) DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id');

        $p1 = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Premium Basmati 5kg',
            'gtin' => '8901001900011',
            'category_id' => $catId,
            'tax_class_id' => $tax5Id,
            'reference_mrp_paise' => 50000,
            'description' => 'Aged basmati rice 5kg.',
        ])->assertCreated();
        $this->masterProduct1Id = (string) $p1->json('data.id');
        $this->postJson("/api/v1/platform/catalog/products/{$this->masterProduct1Id}/publish")->assertOk();

        $p2 = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Organic Ghee 1L',
            'gtin' => '8901001900028',
            'category_id' => $catId,
            'tax_class_id' => $tax0Id ?: $tax5Id,
            'reference_mrp_paise' => 80000,
            'description' => 'Pure A2 cow ghee 1L.',
        ])->assertCreated();
        $p2Id = (string) $p2->json('data.id');
        $this->postJson("/api/v1/platform/catalog/products/{$p2Id}/publish")->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Priya Nair',
            'email' => 'owner@batch1mart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Batch1 Mart',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@batch1mart.store',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->ownerUserId = (string) DB::table('users')->where('email', 'owner@batch1mart.store')->value('id');

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [
                ['master_product_id' => $this->masterProduct1Id, 'opening_qty' => 20],
                ['master_product_id' => $p2Id, 'opening_qty' => 20],
            ],
        ])->assertOk();

        $items = DB::table('store_items')->where('store_id', $this->storeId)->orderBy('created_at')->get();
        $this->itemId = (string) $items[0]->id;
        $this->item2Id = (string) $items[1]->id;
    }

    public function test_r2_c05_q1_and_r2_m03_pos_wallet_tender_shipping_paise_void_return_and_shiftless_void(): void
    {
        $this->bootMerchant();

        // Enable wallet tender in tenant settings
        TenantSettings::merge($this->tenantId, ['wallet_tender_enabled' => true]);

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        $customerId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Aarav Wallet',
            'phone' => '9876540001',
        ])->assertCreated()->json('data.id');

        // 1. Wallet tender without customer_id -> 422 validation.customer_required_for_wallet
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            'payments' => [['method' => 'wallet', 'amount_paise' => 50000]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.customer_required_for_wallet');

        // 2. Wallet tender with insufficient balance -> 422 conflict.insufficient_wallet_balance & stock unchanged
        $wallets = app(CustomerWalletService::class);
        $wallets->credit($this->tenantId, $customerId, 20000, ['source' => 'manual_topup']);
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'customer_id' => $customerId,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            'payments' => [['method' => 'wallet', 'amount_paise' => 50000]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_wallet_balance');
        $this->assertSame(20000, $wallets->balancePaise($this->tenantId, $customerId));
        $this->assertEqualsWithDelta(20.0, (float) DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('on_hand'), 0.001);

        // 3. Top up wallet and complete POS sale with shipping_paise = 5000 (₹50) + wallet tender
        $wallets->credit($this->tenantId, $customerId, 50000, ['source' => 'manual_topup']); // total 70000
        $saleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'customer_id' => $customerId,
            'shipping_paise' => 5000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            'payments' => [['method' => 'wallet', 'amount_paise' => 55000]],
        ])->assertCreated();

        $saleId = (string) $saleRes->json('data.id');
        $this->assertSame(55000, (int) $saleRes->json('data.total_paise'));
        $this->assertSame(5000, (int) $saleRes->json('data.shipping_paise'));
        $this->assertSame(5000, (int) DB::table('sales')->where('id', $saleId)->value('shipping_paise'));
        $this->assertSame(15000, $wallets->balancePaise($this->tenantId, $customerId));

        // 4. Voiding the wallet-paid POS sale atomically credits back 55000 to customer wallet
        $this->postJson("/api/v1/sales/{$saleId}/void", ['reason' => 'Customer changed mind'])
            ->assertOk()
            ->assertJsonPath('data.status', 'voided')
            ->assertJsonPath('data.wallet_refunded_paise', 55000);
        $this->assertSame(70000, $wallets->balancePaise($this->tenantId, $customerId));

        // 5. Return of a wallet-paid sale credits back wallet cleanly; explicit refund_method='wallet' on cash sale also credits wallet
        $walletSale2 = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'customer_id' => $customerId,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            'payments' => [['method' => 'wallet', 'amount_paise' => 50000]],
        ])->assertCreated();
        $this->assertSame(20000, $wallets->balancePaise($this->tenantId, $customerId));
        $ws2LineId = (string) DB::table('sale_lines')->where('sale_id', $walletSale2->json('data.id'))->value('id');
        $this->postJson('/api/v1/sales/'.$walletSale2->json('data.id').'/returns', [
            'reason' => 'Damaged pack',
            'lines' => [['sale_line_id' => $ws2LineId, 'qty' => 1]],
        ])->assertCreated()
            ->assertJsonPath('data.wallet_credited_paise', 50000);
        $this->assertSame(70000, $wallets->balancePaise($this->tenantId, $customerId));

        // 6. R2-M03: Allow voiding a shiftless sale when store requireOpenShift is false
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/close", ['actual_cash_paise' => 0])->assertOk();
        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['pos']['requireOpenShift'] = false;
        $store->settings = $settings;
        $store->save();

        $shiftlessSale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $shiftlessId = (string) $shiftlessSale->json('data.id');
        $this->assertNull(DB::table('sales')->where('id', $shiftlessId)->value('shift_id'));

        $this->postJson("/api/v1/sales/{$shiftlessId}/void", ['reason' => 'Shiftless void'])
            ->assertOk()
            ->assertJsonPath('data.status', 'voided');

        // When requireOpenShift is toggled back to true, a shiftless sale cannot be voided
        $shiftlessSale2 = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $settings['pos']['requireOpenShift'] = true;
        $store->settings = $settings;
        $store->save();

        $this->postJson('/api/v1/sales/'.$shiftlessSale2->json('data.id').'/void', ['reason' => 'Blocked when shift required'])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.shift_closed');
    }

    public function test_r2_h05_pos_exchange_credits_return_note_and_r2_h14_offline_sync_coupon_and_shipping(): void
    {
        $this->bootMerchant();
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        // Original sale of item1 (₹500 = 50000 paise)
        $orig = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $origSaleId = (string) $orig->json('data.id');
        $origLineId = (string) DB::table('sale_lines')->where('sale_id', $origSaleId)->value('id');

        // 1. Even exchange with cash_tender_paise = 0 MUST succeed using exchange_credit without touching cash drawer!
        $evenEx = $this->postJson("/api/v1/sales/{$origSaleId}/exchange", [
            'reason' => 'Size swap',
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'lines' => [['sale_line_id' => $origLineId, 'qty' => 1]],
            'replacement' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $evenNewSaleId = (string) $evenEx->json('data.sale.id');
        $this->assertSame(50000, (int) $evenEx->json('data.exchange_credit_applied_paise'));
        $this->assertSame(
            50000,
            (int) DB::table('sale_payments')->where('sale_id', $evenNewSaleId)->where('method', 'exchange_credit')->value('amount_paise')
        );
        $this->assertSame(
            0,
            DB::table('sale_payments')->where('sale_id', $evenNewSaleId)->where('method', 'cash')->count()
        );

        // 2. Differential upgrade exchange: return ₹500 item, take ₹800 item2, pay ONLY ₹300 (30000 paise) cash!
        $evenNewLineId = (string) DB::table('sale_lines')->where('sale_id', $evenNewSaleId)->value('id');
        $diffEx = $this->postJson("/api/v1/sales/{$evenNewSaleId}/exchange", [
            'reason' => 'Upgrade to ghee',
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 30000,
            'lines' => [['sale_line_id' => $evenNewLineId, 'qty' => 1]],
            'replacement' => [['store_item_id' => $this->item2Id, 'qty' => 1]],
        ])->assertCreated();
        $diffNewSaleId = (string) $diffEx->json('data.sale.id');
        $this->assertSame(80000, (int) $diffEx->json('data.sale.total_paise'));
        $this->assertSame(
            50000,
            (int) DB::table('sale_payments')->where('sale_id', $diffNewSaleId)->where('method', 'exchange_credit')->value('amount_paise')
        );
        $this->assertSame(
            30000,
            (int) DB::table('sale_payments')->where('sale_id', $diffNewSaleId)->where('method', 'cash')->value('amount_paise')
        );

        // 3. R2-H14: Offline sync forwards coupon_code and shipping_paise cleanly
        $this->postJson('/api/v1/coupons', [
            'code' => 'OFFSYNC100',
            'kind' => 'fixed',
            'value' => 100, // ₹100 = 10000 paise
            'max_redemptions' => 5,
        ])->assertCreated();

        $syncUuid = (string) Str::uuid7();
        $syncRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales/sync", [
            'sales' => [[
                'client_uuid' => $syncUuid,
                'cash_tender_paise' => 45000, // 50000 - 10000 coupon + 5000 shipping = 45000
                'coupon_code' => 'OFFSYNC100',
                'shipping_paise' => 5000,
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ]],
        ])->assertOk();

        $this->assertSame(1, (int) $syncRes->json('data.synced_count'));
        $syncedSale = DB::table('sales')->where('client_uuid', $syncUuid)->first();
        $this->assertNotNull($syncedSale);
        $this->assertSame(10000, (int) $syncedSale->discount_paise);
        $this->assertSame(5000, (int) $syncedSale->shipping_paise);
        $this->assertSame(45000, (int) $syncedSale->total_paise);
        $this->assertSame(1, (int) DB::table('coupons')->where('code', 'OFFSYNC100')->value('redeemed_count'));
    }

    public function test_r2_h06_duplicate_return_lines_and_inspect_refund_caps(): void
    {
        $this->bootMerchant();
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        // 1. POS ReturnSale rejects duplicate sale_line_id exceeding sold qty
        $sale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $saleId = (string) $sale->json('data.id');
        $saleLineId = (string) DB::table('sale_lines')->where('sale_id', $saleId)->value('id');
        $stockBefore = (float) DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('on_hand');

        $this->postJson("/api/v1/sales/{$saleId}/returns", [
            'reason' => 'Duplicate line exploit attempt',
            'lines' => [
                ['sale_line_id' => $saleLineId, 'qty' => 1],
                ['sale_line_id' => $saleLineId, 'qty' => 1],
            ],
        ])->assertStatus(422);
        $this->assertEqualsWithDelta($stockBefore, (float) DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('on_hand'), 0.001);

        // 2. Online OrderReturnController rejects duplicate order_line_id in submission payload
        $order = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Devika',
            '9876541111',
            'delivery',
            [['store_item_id' => $this->itemId, 'qty' => 1]],
            null,
            'cod',
            null,
            ['address' => '100 MG Road']
        );
        $orderId = (string) $order['id'];
        $orderNumber = (string) $order['number'];
        $trackingToken = (string) $order['tracking_token'];
        $orderLineId = (string) DB::table('order_lines')->where('order_id', $orderId)->value('id');

        DB::table('orders')->where('id', $orderId)->update([
            'status' => 'delivered',
            'payment_status' => 'captured',
            'delivered_at' => now(),
        ]);

        // Enable online returns on store
        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['returns'] = [
            'enabled' => true,
            'returnWindowDays' => 7,
            'allowedRequestTypes' => ['return_refund', 'refund_only'],
            'allowedRefundMethods' => ['store_wallet', 'cash', 'upi'],
        ];
        $store->settings = $settings;
        $store->save();

        // Duplicate order_line_id (qty 1 + qty 1 > purchased qty 1) -> 422!
        $this->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
            'tracking_token' => $trackingToken,
            'reason_code' => 'damaged',
            'customer_notes' => 'Duplicate line attempt',
            'refund_method' => 'store_wallet',
            'lines' => [
                ['order_line_id' => $orderLineId, 'qty' => 1],
                ['order_line_id' => $orderLineId, 'qty' => 1],
            ],
        ])->assertStatus(422);

        // Valid return request for qty 1
        $validRet = $this->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
            'tracking_token' => $trackingToken,
            'reason_code' => 'damaged',
            'customer_notes' => 'Pack arrived torn',
            'refund_method' => 'store_wallet',
            'lines' => [
                ['order_line_id' => $orderLineId, 'qty' => 1],
            ],
        ])->assertCreated();
        $returnId = (string) $validRet->json('data.return.id');
        $returnLineId = (string) DB::table('order_return_lines')->where('order_return_id', $returnId)->value('id');

        // 3. inspectAndRefund rejects qty_restocked + qty_damaged > qty_approved!
        $this->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
            'refund_method' => 'cash',
            'lines' => [[
                'line_id' => $returnLineId,
                'qty_restocked' => 1,
                'qty_damaged' => 1,
            ]],
        ])->assertStatus(422);

        // 4. inspectAndRefund subtracts alreadyRefundedPaise (orders.refunded_paise) from maxRefundablePaise!
        DB::table('orders')->where('id', $orderId)->update(['refunded_paise' => 30000]);
        $this->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
            'refund_method' => 'cash',
            'refund_amount_paise' => 25000, // 50000 - 30000 = 20000 remaining max!
            'lines' => [[
                'line_id' => $returnLineId,
                'qty_restocked' => 1,
                'qty_damaged' => 0,
            ]],
        ])->assertStatus(422);

        // Within remaining cap (20000) succeeds!
        $this->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
            'refund_method' => 'cash',
            'refund_amount_paise' => 20000,
            'lines' => [[
                'line_id' => $returnLineId,
                'qty_restocked' => 1,
                'qty_damaged' => 0,
            ]],
        ])->assertOk()
            ->assertJsonPath('data.return.refund_status', 'refunded');
    }

    public function test_r2_h07_cancel_order_invokes_real_gateway_or_wallet_refund_and_never_fakes_refunded(): void
    {
        $this->bootMerchant();

        // Order A: Captured Razorpay prepaid order where gateway refund FAILS
        $orderA = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Rohan',
            '9876542222',
            'delivery',
            [['store_item_id' => $this->itemId, 'qty' => 1]],
            null,
            'razorpay',
            null,
            ['address' => '22 Brigade Rd']
        );
        $orderAId = (string) $orderA['id'];
        DB::table('orders')->where('id', $orderAId)->update([
            'status' => 'accepted',
            'payment_status' => 'captured',
        ]);
        DB::table('payments')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'order_id' => $orderAId,
            'provider' => 'razorpay',
            'mode' => 'live',
            'amount_paise' => 50000,
            'status' => 'captured',
            'provider_reference' => 'pay_rzp_fail_001',
            'capture_token_hash' => hash('sha256', 'tok'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Mock failing PaymentGatewayService
        $failingGateway = $this->createMock(PaymentGatewayService::class);
        $failingGateway->expects($this->once())
            ->method('refundPayment')
            ->willReturn([
                'success' => false,
                'mode' => 'gateway',
                'refund_reference' => '',
                'error' => 'Razorpay 502 upstream gateway error',
            ]);
        $this->app->instance(PaymentGatewayService::class, $failingGateway);

        $failRes = app(CancelOrderOrSale::class)->handle($this->tenantId, $orderAId, $this->ownerUserId, [
            'reason' => 'Out of stock',
            'refund' => true,
        ]);

        $this->assertSame('cancelled', $failRes['status']);
        $this->assertSame('refund_failed', $failRes['refund_status']);
        $this->assertSame('captured', $failRes['payment_status']); // MUST NOT fake 'refunded'!
        $this->assertSame(0, (int) $failRes['refunded_paise']);
        $this->assertStringContainsString('Razorpay 502', (string) ($failRes['refund_error'] ?? ''));

        // Order B: Captured Razorpay prepaid order where gateway refund SUCCEEDS
        $orderB = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Anjali',
            '9876542223',
            'delivery',
            [['store_item_id' => $this->itemId, 'qty' => 1]],
            null,
            'razorpay',
            null,
            ['address' => '23 Brigade Rd']
        );
        $orderBId = (string) $orderB['id'];
        DB::table('orders')->where('id', $orderBId)->update([
            'status' => 'accepted',
            'payment_status' => 'captured',
        ]);
        DB::table('payments')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'order_id' => $orderBId,
            'provider' => 'razorpay',
            'mode' => 'live',
            'amount_paise' => 50000,
            'status' => 'captured',
            'provider_reference' => 'pay_rzp_ok_002',
            'capture_token_hash' => hash('sha256', 'tok2'),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $okGateway = $this->createMock(PaymentGatewayService::class);
        $okGateway->expects($this->once())
            ->method('refundPayment')
            ->willReturn([
                'success' => true,
                'mode' => 'gateway',
                'refund_reference' => 'rfnd_rzp_confirmed_999',
                'error' => null,
            ]);
        $this->app->instance(PaymentGatewayService::class, $okGateway);

        $okRes = app(CancelOrderOrSale::class)->handle($this->tenantId, $orderBId, $this->ownerUserId, [
            'reason' => 'Customer requested cancel',
            'refund' => true,
        ]);

        $this->assertSame('cancelled', $okRes['status']);
        $this->assertSame('refunded', $okRes['refund_status']);
        $this->assertSame('refunded', $okRes['payment_status']);
        $this->assertSame(50000, (int) $okRes['refunded_paise']);
        $this->assertSame('rfnd_rzp_confirmed_999', $okRes['refund_reference']);

        // Order C: Wallet-paid order cancelled with refund=true credits customer_wallets atomically
        $custId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Wallet Buyer',
            'phone' => '9876542224',
        ])->assertCreated()->json('data.id');

        $orderC = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Wallet Buyer',
            '9876542224',
            'delivery',
            [['store_item_id' => $this->itemId, 'qty' => 1]],
            null,
            'cod',
            null,
            ['address' => '24 Brigade Rd', 'authenticated_customer_id' => $custId]
        );
        $orderCId = (string) $orderC['id'];
        DB::table('orders')->where('id', $orderCId)->update([
            'status' => 'accepted',
            'payment_method' => 'wallet',
            'payment_status' => 'captured',
        ]);

        $walletCancel = app(CancelOrderOrSale::class)->handle($this->tenantId, $orderCId, $this->ownerUserId, [
            'reason' => 'Cancelled wallet order',
            'refund' => true,
        ]);

        $this->assertSame('refunded', $walletCancel['refund_status']);
        $this->assertSame('refunded', $walletCancel['payment_status']);
        $this->assertSame(50000, app(CustomerWalletService::class)->balancePaise($this->tenantId, $custId));
    }

    public function test_r2_h08_and_r2_h09_delivery_security_terminal_guards_and_csprng_otp(): void
    {
        $this->bootMerchant();

        // Create a cashier (non-driver) and a real driver
        $cashierUserId = (string) Str::uuid7();
        $cashierProfileId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $cashierUserId,
            'name' => 'Kiran Cashier',
            'email' => 'cashier@batch1mart.store',
            'phone_e164' => '+919876543301',
            'password' => Hash::make('CashierPass!1'),
            'kind' => 'staff',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('staff_profiles')->insert([
            'id' => $cashierProfileId,
            'tenant_id' => $this->tenantId,
            'user_id' => $cashierUserId,
            'display_name' => 'Kiran Cashier',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $cashierRoleId = (string) DB::table('roles')->where('tenant_id', $this->tenantId)->where('name', 'cashier')->value('id');
        if ($cashierRoleId !== '') {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $cashierRoleId,
                'model_id' => $cashierUserId,
                'model_type' => User::class,
                'tenant_id' => $this->tenantId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Create a real delivery driver via DeliveryDesk API
        $driverRes = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Vikram Rider',
            'phone' => '+919876543302',
            'email' => 'rider@batch1mart.store',
            'pin' => 'DriverPass!1',
            'vehicle' => 'Scooter',
        ])->assertCreated();
        $driverProfileId = (string) $driverRes->json('data.id');

        // 1. R2-H08 deleteDriver(): MUST block deactivating Tenant Owner (using a manager actor so it's not just self-check)
        $ownerProfileId = (string) DB::table('staff_profiles')
            ->where('tenant_id', $this->tenantId)
            ->where('user_id', $this->ownerUserId)
            ->value('id');

        $managerUserId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $managerUserId,
            'name' => 'Store Manager',
            'email' => 'manager@batch1mart.store',
            'phone_e164' => '+919876543303',
            'password' => Hash::make('ManagerPass!1'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'user_id' => $managerUserId,
            'display_name' => 'Store Manager',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $mgrRoleId = (string) DB::table('roles')->where('tenant_id', $this->tenantId)->where('name', 'manager')->value('id');
        if ($mgrRoleId === '') {
            $mgrRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $mgrRoleId,
                'tenant_id' => $this->tenantId,
                'name' => 'manager',
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $mgrRoleId,
            'model_id' => $managerUserId,
            'model_type' => User::class,
            'tenant_id' => $this->tenantId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Log in as manager and try to deactivate tenant owner -> 403 permission.denied!
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'manager@batch1mart.store',
            'password' => 'ManagerPass!1',
            'slug' => $this->slug,
        ])->assertOk();

        $this->deleteJson("/api/v1/delivery/drivers/{$ownerProfileId}")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');
        $this->assertSame('active', DB::table('staff_profiles')->where('id', $ownerProfileId)->value('status'));

        // Try to deactivate non-driver cashier -> 422 validation.not_a_driver!
        $this->deleteJson("/api/v1/delivery/drivers/{$cashierProfileId}")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.not_a_driver');
        $this->assertSame('active', DB::table('staff_profiles')->where('id', $cashierProfileId)->value('status'));

        // Log back in as owner for remaining checks
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@batch1mart.store',
            'password' => 'second-pass-1',
            'slug' => $this->slug,
        ])->assertOk();

        // Authenticate driver in Driver PWA
        $driverAuth = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'rider@batch1mart.store',
            'password' => 'DriverPass!1',
        ])->assertOk();
        $driverToken = (string) $driverAuth->json('data.driver_token');

        // 2. Create unassigned delivery order, pickup order, cancelled order, and unpaid order
        $unassignedOrder = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Neha',
            '9876543311',
            'delivery',
            [['store_item_id' => $this->itemId, 'qty' => 1]],
            null,
            'cod',
            null,
            ['address' => '10 Residency Rd']
        );
        $unassignedId = (string) $unassignedOrder['id'];
        $unassignedNum = (string) $unassignedOrder['number'];
        $unassignedTrack = (string) $unassignedOrder['tracking_token'];

        $pickupOrder = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Pickup Guy',
            '9876543312',
            'pickup',
            [['store_item_id' => $this->itemId, 'qty' => 1]],
            null,
            'cod',
            null,
            ['order_source' => 'kiosk']
        );
        $pickupId = (string) $pickupOrder['id'];

        $unpaidOrder = app(PlaceOrder::class)->place(
            Store::query()->findOrFail($this->storeId),
            'Unpaid User',
            '9876543313',
            'delivery',
            [['store_item_id' => $this->itemId, 'qty' => 1]],
            null,
            'razorpay',
            null,
            ['address' => '11 Residency Rd']
        );
        $unpaidId = (string) $unpaidOrder['id'];

        // R2-H08: driverPwaMessages & driverPwaReply MUST block unassigned and pickup orders (403)
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson("/api/v1/driver-pwa/orders/{$unassignedId}/messages")
            ->assertStatus(403);
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/messages", ['body' => 'Snooping'])
            ->assertStatus(403);
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson("/api/v1/driver-pwa/orders/{$pickupId}/messages")
            ->assertStatus(403);

        // R2-H08: driverPwaStatus & updateDeliveryStatus MUST reject pickup, awaiting_payment, and cancelled orders (422)
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$pickupId}/status", ['status' => 'out_for_delivery'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.not_delivery_order');

        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unpaidId}/status", ['status' => 'out_for_delivery'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.unpaid_order');

        $this->postJson("/api/v1/delivery/orders/{$unpaidId}/status", ['status' => 'out_for_delivery'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.unpaid_order');

        $this->postJson("/api/v1/delivery/orders/{$pickupId}/status", ['status' => 'out_for_delivery'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.not_delivery_order');

        DB::table('orders')->where('id', $unpaidId)->update(['status' => 'cancelled']);
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unpaidId}/status", ['status' => 'out_for_delivery'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.terminal_order');
        $this->postJson("/api/v1/delivery/orders/{$unpaidId}/status", ['status' => 'out_for_delivery'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.terminal_order');

        // 3. R2-H09: Assign order -> delivered before out_for_delivery fails (no deterministicOtp fallback!) -> out_for_delivery generates CSPRNG OTP -> customer sees OTP -> driver delivers!
        DB::table('orders')->where('id', $unassignedId)->update(['status' => 'ready']);
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/accept")
            ->assertOk();

        // Messages now allowed for assigned driver!
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/messages", ['body' => 'On my way!'])
            ->assertOk();

        // Attempting delivered BEFORE out_for_delivery (otp_hash empty) -> rejected with 422 validation.otp_not_issued
        $legacyDeterministicGuess = substr((string) preg_replace('/\D+/', '', $unassignedNum.$unassignedId), -4);
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/status", [
                'status' => 'delivered',
                'otp' => $legacyDeterministicGuess,
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.otp_not_issued');

        // Mark out_for_delivery -> real CSPRNG OTP stored hashed in deliveries.otp_hash, NOT leaked to driver!
        $ofdRes = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/status", ['status' => 'out_for_delivery'])
            ->assertOk();
        $this->assertArrayNotHasKey('otp', $ofdRes->json('data') ?? []);
        $this->assertArrayNotHasKey('delivery_otp', $ofdRes->json('data') ?? []);

        $delRow = DB::table('deliveries')->where('order_id', $unassignedId)->first();
        $this->assertNotNull($delRow);
        $this->assertNotEmpty($delRow->otp_hash);

        // Customer tracking (with tracking_token) sees the real OTP
        $trackRes = $this->postJson('/api/v1/public/orders/track', [
            'number' => $unassignedNum,
            'tracking_token' => $unassignedTrack,
        ])->assertOk();
        $customerOtp = (string) $trackRes->json('data.delivery_otp_hint');
        $this->assertMatchesRegularExpression('/^\d{6}$/', $customerOtp);
        $this->assertTrue(hash_equals((string) $delRow->otp_hash, hash_hmac('sha256', $customerOtp, (string) config('app.key'))));

        // Wrong OTP rejected -> valid customer OTP succeeds!
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/status", [
                'status' => 'delivered',
                'otp' => $customerOtp === '111111' ? '222222' : '111111',
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_otp');

        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/status", [
                'status' => 'delivered',
                'otp' => $customerOtp,
            ])->assertOk()
            ->assertJsonPath('data.status', 'delivered');

        // Delivered order is now terminal -> subsequent transition blocked!
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$unassignedId}/status", ['status' => 'failed'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.terminal_order');

        // Deactivating a real delivery driver works cleanly!
        $this->deleteJson("/api/v1/delivery/drivers/{$driverProfileId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);
        $this->assertSame('inactive', DB::table('staff_profiles')->where('id', $driverProfileId)->value('status'));
    }

    public function test_r2_h15_unified_tax_cess_igst_zero_gst_and_zero_round_off_across_quote_order_invoice(): void
    {
        $this->bootMerchant();

        // Configure store in Karnataka (29) with exclusive GST pricing mode and NO default 5% override
        $store = Store::query()->findOrFail($this->storeId);
        $store->state_code = '29';
        $store->gst_pricing_mode = 'exclusive';
        $store->default_gst_bps = 0;
        $store->save();

        // Create two custom items:
        //  (A) Explicit 0% GST item (e.g. Fresh Milk) -> MUST stay 0% GST (never overridden to 5%!)
        //  (B) 18% GST + 12% Cess item (e.g. Aerated Beverage) -> MUST compute IGST 18% + Cess 12% interstate!
        $zeroItem = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Fresh Farm Milk 1L',
            'sku' => 'MILK-ZERO',
            'gst_bps' => 0,
            'cess_bps' => 0,
            'selling_price_paise' => 10000, // ₹100
            'mrp_paise' => 10000,
            'opening_qty' => 20,
        ])->assertCreated();
        $zeroItemId = (string) $zeroItem->json('data.id');
        DB::table('store_items')->where('id', $zeroItemId)->update(['online_visible' => true]);

        $cessItem = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Sparkling Cola 1L',
            'sku' => 'COLA-CESS',
            'gst_bps' => 1800, // 18% GST
            'cess_bps' => 1200, // 12% Cess
            'selling_price_paise' => 10000, // ₹100
            'mrp_paise' => 10000,
            'opening_qty' => 20,
        ])->assertCreated();
        $cessItemId = (string) $cessItem->json('data.id');
        DB::table('store_items')->where('id', $cessItemId)->update(['online_visible' => true]);

        $store->refresh();

        // 1. Verify explicit 0% GST item has 0 tax in Quote, PlaceOrder, AND InvoiceOrder!
        $zeroQuote = app(StorefrontCartQuoteAction::class)->quote(
            store: $store,
            lines: [['store_item_id' => $zeroItemId, 'qty' => 2]],
            buyerState: '29',
        );
        $this->assertSame(0, (int) $zeroQuote['cgst_paise']);
        $this->assertSame(0, (int) $zeroQuote['sgst_paise']);
        $this->assertSame(0, (int) $zeroQuote['igst_paise']);
        $this->assertSame(0, (int) $zeroQuote['cess_paise']);
        $this->assertSame(20000, (int) $zeroQuote['grand_total_paise']);

        // 2. Verify mixed cart (0% item + 18% GST/12% Cess item) for Interstate buyer (Maharashtra 27):
        //    Line 1 (Milk 0%): 10000 -> GST 0, Cess 0, Total 10000
        //    Line 2 (Cola 18% + 12% Cess): 10000 -> IGST 1800, Cess 1200, Total 13000
        //    Grand Total = 23000
        $lines = [
            ['store_item_id' => $zeroItemId, 'qty' => 1],
            ['store_item_id' => $cessItemId, 'qty' => 1],
        ];
        $quote = app(StorefrontCartQuoteAction::class)->quote(
            store: $store,
            lines: $lines,
            buyerState: '27',
        );
        $this->assertTrue((bool) $quote['is_interstate']);
        $this->assertSame(0, (int) $quote['cgst_paise']);
        $this->assertSame(0, (int) $quote['sgst_paise']);
        $this->assertSame(1800, (int) $quote['igst_paise']);
        $this->assertSame(1200, (int) $quote['cess_paise']);
        $this->assertSame(3000, (int) $quote['tax_paise']);
        $this->assertSame(23000, (int) $quote['grand_total_paise']);

        // PlaceOrder with exact same lines + state_code 27
        $placed = app(PlaceOrder::class)->place(
            $store,
            'Interstate Buyer',
            '9876544444',
            'delivery',
            $lines,
            null,
            'cod',
            null,
            ['address' => 'Mumbai', 'state_code' => '27'],
        );
        $this->assertSame($quote['grand_total_paise'], (int) $placed['total_paise']);
        $this->assertSame(1800, (int) ($placed['address_snapshot']['igst_paise'] ?? 0));
        $this->assertSame(1200, (int) ($placed['address_snapshot']['cess_paise'] ?? 0));
        $this->assertSame(0, (int) ($placed['address_snapshot']['cgst_paise'] ?? 0));

        // InvoiceOrder creates Final Tax Invoice with IDENTICAL totals and round_off_paise === 0!
        $orderRow = DB::table('orders')->where('id', $placed['id'])->first();
        $saleId = app(InvoiceOrder::class)->create($orderRow);
        $saleRow = DB::table('sales')->where('id', $saleId)->first();

        $this->assertSame($quote['grand_total_paise'], (int) $saleRow->total_paise);
        $this->assertSame(20000, (int) $saleRow->subtotal_paise);
        $this->assertSame(0, (int) $saleRow->cgst_paise);
        $this->assertSame(0, (int) $saleRow->sgst_paise);
        $this->assertSame(1800, (int) $saleRow->igst_paise);
        $this->assertSame(1200, (int) $saleRow->cess_paise);
        $this->assertSame(0, (int) $saleRow->round_off_paise);
    }

    public function test_r2_h22_accepts_online_orders_guard_and_r2_c11_warehouse_stock_and_serviceability(): void
    {
        $this->bootMerchant();

        // 1. R2-H22: Disable accepts_online_orders on sole retail store -> checkout MUST reject with 422 store_not_accepting_online_orders
        DB::table('stores')->where('id', $this->storeId)->update(['accepts_online_orders' => false]);

        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Blocked Online Shopper',
            'customer_phone' => '9876545555',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 Main Rd',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'store_not_accepting_online_orders');

        // Serviceability endpoint also reports serviceable=false when store does not accept online orders!
        $this->getJson("/api/v1/public/stores/{$this->slug}/serviceability?pincode=560001")
            ->assertOk()
            ->assertJsonPath('data.serviceable', false);

        // Re-enable accepts_online_orders for serviceability & warehouse tests
        DB::table('stores')->where('id', $this->storeId)->update([
            'accepts_online_orders' => true,
            'lat' => 12.9716,
            'lng' => 77.5946,
        ]);

        // 2. Serviceability checks: delivery_zones, serviceable_pincodes, delivery_radius_km
        DB::table('delivery_zones')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'pincode' => '560038',
            'charge_paise' => 4900,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['serviceable_pincodes'] = '560001, 560002';
        $settings['delivery_radius_km'] = 5;
        $settings['online_store']['shipping']['standardDeliveryFee'] = 30;
        $store->settings = $settings;
        $store->save();

        // Matched delivery_zone -> returns zone charge_paise (4900)
        $this->getJson("/api/v1/public/stores/{$this->slug}/serviceability?pincode=560038")
            ->assertOk()
            ->assertJsonPath('data.serviceable', true)
            ->assertJsonPath('data.pincode', '560038')
            ->assertJsonPath('data.delivery_charge_paise', 4900)
            ->assertJsonStructure(['data' => ['serviceable', 'pincode', 'delivery_charge_paise', 'estimated_promise', 'message']]);

        // Matched serviceable_pincodes -> returns standard fee (3000)
        $this->getJson("/api/v1/public/stores/{$this->slug}/serviceability?pincode=560001")
            ->assertOk()
            ->assertJsonPath('data.serviceable', true)
            ->assertJsonPath('data.delivery_charge_paise', 3000);

        // Unmatched pincode -> serviceable: false
        $this->getJson("/api/v1/public/stores/{$this->slug}/serviceability?pincode=400001")
            ->assertOk()
            ->assertJsonPath('data.serviceable', false)
            ->assertJsonPath('data.delivery_charge_paise', 0);

        // Coordinate-only check within 5km radius vs outside 5km radius
        $this->getJson("/api/v1/public/stores/{$this->slug}/serviceability?lat=12.9800&lng=77.6000")
            ->assertOk()
            ->assertJsonPath('data.serviceable', true);
        $this->getJson("/api/v1/public/stores/{$this->slug}/serviceability?lat=13.5000&lng=77.5946")
            ->assertOk()
            ->assertJsonPath('data.serviceable', false);

        // 3. R2-C11: Warehouse fulfillment stock parity in publicItems (retail store on_hand=0, warehouse on_hand=20, reserved=5 => 15!)
        DB::table('stock_balances')->where('store_item_id', $this->itemId)->update(['on_hand' => 0, 'reserved' => 0]);

        $whId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $whId,
            'tenant_id' => $this->tenantId,
            'name' => 'Central Fulfillment Hub',
            'code' => 'WH-01',
            'public_slug' => 'wh-01-batch1',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => true,
            'status' => 'active',
            'is_default' => false,
            'gst_pricing_mode' => 'inclusive',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $retailItem = DB::table('store_items')->where('id', $this->itemId)->first();
        $whItemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $whItemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $whId,
            'master_product_id' => $retailItem->master_product_id,
            'sku' => $retailItem->sku,
            'name_override' => $retailItem->name_override,
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'status' => 'active',
            'gst_bps' => $retailItem->gst_bps ?? 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $whId,
            'store_item_id' => $whItemId,
            'on_hand' => 20,
            'reserved' => 5,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Switch tenant to warehouses fulfillment mode
        TenantSettings::merge($this->tenantId, ['online_fulfillment_source' => 'warehouses']);

        $itemsRes = $this->getJson("/api/v1/public/stores/{$this->slug}/items")->assertOk();
        $matched = collect($itemsRes->json('data'))->firstWhere('id', $this->itemId);
        $this->assertNotNull($matched);
        $this->assertEqualsWithDelta(15.0, (float) $matched['on_hand'], 0.001);
        $this->assertEqualsWithDelta(15.0, (float) $matched['available_qty'], 0.001);
        $this->assertTrue((bool) $matched['in_stock']);

        // 4. R2-C11: Organization storefront /public/organizations/{slug}/items ALSO uses stock_balances (on_hand - reserved) + warehouse parity!
        $orgId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $orgId,
            'name' => 'Batch1 Retail Group',
            'slug' => 'batch1-org-hub',
            'email' => 'org@batch1mart.store',
            'kind' => 'organization',
            'status' => 'active',
            'settings' => json_encode(['storefront' => ['enabled' => true]]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('tenants')->where('id', $this->tenantId)->update(['organization_id' => $orgId]);

        $orgItemsRes = $this->getJson('/api/v1/public/organizations/batch1-org-hub/items')->assertOk();
        $orgMatched = collect($orgItemsRes->json('data'))->firstWhere('id', $this->itemId);
        $this->assertNotNull($orgMatched);
        $this->assertEqualsWithDelta(15.0, (float) $orgMatched['qty_on_hand'], 0.001);
        $this->assertEqualsWithDelta(15.0, (float) $orgMatched['available_qty'], 0.001);
        $this->assertTrue((bool) $orgMatched['in_stock']);
    }

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }
}
