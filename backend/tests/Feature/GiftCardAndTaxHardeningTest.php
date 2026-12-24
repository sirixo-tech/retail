<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Actions\CancelOrderOrSale;
use App\Modules\Orders\Actions\CancelUnpaidOrderAction;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Pos\Actions\CompleteCashSale;
use App\Modules\Pos\Models\Sale;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Services\EInvoiceService;
use App\Services\GSTRReportService;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class GiftCardAndTaxHardeningTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{
     *     tenant_id: string,
     *     store: Store,
     *     slug: string,
     *     owner: User,
     *     owner_token: string,
     *     item_id: string,
     *     price_list_id: string
     * }
     */
    private function bootMerchant(string $slug = 'gc-tax-mart', string $gstPricingMode = 'inclusive', int $itemPricePaise = 100000, int $gstBps = 1800): array
    {
        $this->seed();
        $email = "owner@{$slug}.test";
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Merchant Owner',
            'email' => $email,
            'password' => 'Pass!12345',
            'business_name' => ucfirst($slug).' Retail',
            'legal_name' => ucfirst($slug).' Retail Pvt Ltd',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
            'cycle' => 'monthly',
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);
        $ownerToken = $owner->createToken('owner', ['*', 'tenant:'.$tenant->id], now()->addDay())->plainTextToken;

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['basics']['orderAutoConfirm'] = true;
        $settings['online_store']['basics']['storeName'] = ucfirst($slug).' Retail';
        $settings['online_store']['returns'] = [
            'enabled' => true,
            'returnWindowDays' => 7,
            'allowedRequestTypes' => ['return_refund', 'refund_only'],
            'allowedRefundMethods' => ['original_gateway', 'upi', 'bank_transfer'],
            'eligibleOrderStatuses' => ['delivered', 'completed'],
            'requirePhotoEvidence' => false,
            'requireCustomerNote' => false,
        ];
        $store->update([
            'gstin' => '29ABCDE1234F1Z5',
            'state_code' => '29',
            'city' => 'Bengaluru',
            'pincode' => '560038',
            'gst_pricing_mode' => $gstPricingMode,
            'accepts_online_orders' => true,
            'settings' => $settings,
        ]);

        TenantSettings::merge((string) $tenant->id, [
            'ecommerce_enabled' => true,
            'loyalty_enabled' => true,
        ]);

        $now = now();
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => (string) $tenant->id,
            'store_id' => (string) $store->id,
            'sku' => 'GCTAX-001',
            'name_override' => 'Premium Coffee Beans 1kg',
            'gst_bps' => $gstBps,
            'cess_bps' => 0,
            'hsn_code' => '2106',
            'cost_paise' => 50000,
            'status' => 'active',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'is_returnable' => true,
            'return_window_days' => 7,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $priceListId = (string) (DB::table('price_lists')->where('tenant_id', $tenant->id)->value('id') ?: Str::uuid7());
        if (! DB::table('price_lists')->where('id', $priceListId)->exists()) {
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => (string) $tenant->id,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'price_list_id' => $priceListId,
            'store_item_id' => $itemId,
            'selling_price_paise' => $itemPricePaise,
            'mrp_paise' => $itemPricePaise,
            'starts_at' => $now->copy()->subDay(),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => (string) $store->id,
            'store_item_id' => $itemId,
            'on_hand' => 100,
            'reserved' => 0,
            'updated_at' => $now,
        ]);

        return [
            'tenant_id' => (string) $tenant->id,
            'store' => $store->fresh(),
            'slug' => (string) $store->public_slug,
            'owner' => $owner,
            'owner_token' => $ownerToken,
            'item_id' => $itemId,
            'price_list_id' => $priceListId,
        ];
    }

    public function test_gift_card_partial_gateway_payable_unpaid_cancel_restore_100pct_prepaid_and_invoice_split(): void
    {
        $ctx = $this->bootMerchant('gc-gw-mart', 'inclusive', 100000, 1800);
        $tenantId = $ctx['tenant_id'];
        $store = $ctx['store'];
        $slug = $ctx['slug'];
        $ownerToken = $ctx['owner_token'];

        // Enable loyalty (10 pts per ₹100 -> 1 pt per ₹10) and create enrolled customer
        $this->withToken($ownerToken)->putJson('/api/v1/loyalty/program', [
            'enabled' => true,
            'posEnabled' => true,
            'onlineEnabled' => true,
            'earnRupeesPerPoint' => 10,
            'minOrderToEarnRupees' => 0,
            'redeemPaisePerPoint' => 100,
            'minRedeemPoints' => 10,
            'maxRedeemPercent' => 50,
            'maxRedeemRupeesCap' => 0,
            'excludeDiscountedItems' => false,
            'welcomeBonusPoints' => 0,
            'firstOrderBonusPoints' => 0,
            'expiryMonths' => 0,
        ])->assertOk();

        $custId = (string) $this->withToken($ownerToken)->postJson('/api/v1/customers', [
            'name' => 'Meera GiftCard',
            'phone' => '9876541001',
        ])->assertCreated()->json('data.id');
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($custId): void {
            DB::table('customers')->where('id', $custId)->update([
                'loyalty_enrolled_at' => now(),
                'loyalty_points' => 0,
            ]);
        });

        // Configure active Razorpay gateway on store with webhook secret
        $webhookSecret = 'whsec_gc_test_999';
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $store, $webhookSecret): void {
            DB::table('payment_gateways')->updateOrInsert(
                ['store_id' => $store->id, 'provider' => 'razorpay'],
                [
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'mode' => 'test',
                    'status' => 'active',
                    'is_default' => true,
                    'credentials_ciphertext' => Crypt::encryptString(json_encode([
                        'key_id' => 'rzp_test_gc123',
                        'key_secret' => 'rzp_secret_gc123',
                        'config' => ['webhook_secret' => $webhookSecret],
                    ])),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]
            );
        });

        // Issue Gift Card A (₹300 = 30000 paise) and Gift Card B (₹2000 = 200000 paise)
        $gcA = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 30000,
            'recipient_name' => 'Meera Partial',
        ])->assertCreated()->json('data');

        $gcB = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 200000,
            'recipient_name' => 'Meera Full',
        ])->assertCreated()->json('data');

        // Fake Razorpay Payment Link API
        Http::fake([
            'https://api.razorpay.com/v1/payment_links' => Http::response([
                'id' => 'plink_partial_001',
                'short_url' => 'https://rzp.io/i/partial001',
                'status' => 'created',
            ], 200),
            'https://api.razorpay.com/v1/orders' => Http::response([
                'id' => 'order_partial_001',
                'amount' => 70000,
                'currency' => 'INR',
                'status' => 'created',
            ], 200),
        ]);

        // --- M4 BUG 1: Partial Gift Card (₹300) + Razorpay on ₹1,000 order charges ONLY ₹700 (70000 paise)! ---
        $partialRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Meera GiftCard',
            'customer_phone' => '9876541001',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'gift_card_code' => $gcA['code'],
            'address' => '12 MG Road',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();

        $partialOrderId = (string) $partialRes->json('data.id');
        $partialRes->assertJsonPath('data.total_paise', 100000)
            ->assertJsonPath('data.gift_card_discount_paise', 30000)
            ->assertJsonPath('data.payable_total_paise', 70000)
            ->assertJsonPath('data.payment.amount_paise', 70000);

        $paymentRow = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('payments')->where('order_id', $partialOrderId)->first()
        );
        $this->assertNotNull($paymentRow);
        $this->assertSame(70000, (int) $paymentRow->amount_paise, 'Gateway payment row must be net of gift_card_discount_paise');

        // Verify Razorpay webhook with 70000 paise captures cleanly (not rejected against 100000 total_paise!)
        $webhookPayload = json_encode([
            'event' => 'payment_link.paid',
            'payload' => [
                'payment_link' => [
                    'entity' => [
                        'id' => (string) $paymentRow->provider_reference,
                        'amount_paid' => 70000,
                        'status' => 'paid',
                        'notes' => ['order_id' => $partialOrderId],
                    ],
                ],
                'payment' => [
                    'entity' => [
                        'id' => 'pay_rzp_partial_700',
                        'amount' => 70000,
                        'status' => 'captured',
                        'notes' => ['order_id' => $partialOrderId],
                    ],
                ],
            ],
        ]);
        $sig = hash_hmac('sha256', (string) $webhookPayload, $webhookSecret);
        $this->call(
            'POST',
            '/api/v1/public/webhooks/razorpay',
            [],
            [],
            [],
            ['CONTENT_TYPE' => 'application/json', 'HTTP_X_RAZORPAY_SIGNATURE' => $sig],
            (string) $webhookPayload,
        )->assertOk();

        $capturedOrder = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('orders')->where('id', $partialOrderId)->first()
        );
        $this->assertSame('captured', (string) $capturedOrder->payment_status);

        // --- M4 BUG 7: InvoiceOrder splits sale_payments into gift_voucher (30000) + razorpay (70000) ---
        if (empty($capturedOrder->sale_id)) {
            app(TenantContext::class)->actingAsTenant($tenantId, function () use ($capturedOrder): void {
                app(InvoiceOrder::class)->create($capturedOrder);
            });
            $capturedOrder = app(TenantContext::class)->actingAsTenant(
                $tenantId,
                fn () => DB::table('orders')->where('id', $partialOrderId)->first()
            );
        }
        $this->assertNotEmpty($capturedOrder->sale_id);
        $salePayments = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('sale_payments')->where('sale_id', $capturedOrder->sale_id)->get()->keyBy('method')
        );
        $this->assertSame(30000, (int) ($salePayments->get('gift_voucher')->amount_paise ?? 0));
        $this->assertSame(70000, (int) ($salePayments->get('razorpay')->amount_paise ?? 0));

        // --- M4 BUG 4 (Online Cancel): Restores Gift Card (30000) AND caps gateway refund to 70000 (NEVER double-refunds 100000!) ---
        $mockGw = $this->createMock(PaymentGatewayService::class);
        $mockGw->expects($this->once())
            ->method('refundPayment')
            ->with(
                $this->anything(),
                $this->anything(),
                70000,
                $this->anything(),
            )
            ->willReturn([
                'success' => true,
                'mode' => 'gateway',
                'refund_reference' => 'rfnd_partial_700',
                'error' => null,
            ]);
        $this->app->instance(PaymentGatewayService::class, $mockGw);

        $cancelRes = app(TenantContext::class)->actingAsTenant($tenantId, fn () => app(CancelOrderOrSale::class)->handle(
            $tenantId,
            $partialOrderId,
            (string) $ctx['owner']->id,
            ['reason' => 'Cancel partial GC order', 'refund' => true],
        ));
        $this->assertSame('refunded', $cancelRes['refund_status']);
        $this->assertSame(30000, (int) ($cancelRes['gift_card_restored_paise'] ?? 0));
        $this->assertSame(70000, (int) $cancelRes['refunded_paise']);
        $this->assertSame(30000, (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('gift_cards')->where('id', $gcA['id'])->value('balance_paise')
        ));

        // Restore real PaymentGatewayService binding for subsequent calls
        $this->app->forgetInstance(PaymentGatewayService::class);

        // --- M4 BUG 2: CancelUnpaidOrderAction restores Gift Card on abandoned/expired prepaid order ---
        $unpaidOrder = app(TenantContext::class)->actingAsTenant($tenantId, fn () => app(PlaceOrder::class)->place(
            $store->fresh(),
            'Meera Abandoned',
            '9876541002',
            'delivery',
            [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
            null,
            'razorpay',
            null,
            ['address' => '14 MG Road', 'pincode' => '560038', 'gift_card_code' => $gcA['code']],
        ));
        $this->assertSame(0, (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('gift_cards')->where('id', $gcA['id'])->value('balance_paise')
        ));

        app(CancelUnpaidOrderAction::class)->execute((string) $unpaidOrder['id'], 'Payment timed out', 'expired', true);
        $this->assertSame(30000, (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('gift_cards')->where('id', $gcA['id'])->value('balance_paise')
        ));

        // --- M4 BUG 6: 100%-GC-Paid Prepaid Order auto-confirms, earns loyalty, auto-invoices, skips gateway! ---
        $fullRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Meera GiftCard',
            'customer_phone' => '9876541001',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'gift_card_code' => $gcB['code'],
            'address' => '12 MG Road',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();

        $fullOrderId = (string) $fullRes->json('data.id');
        $fullRes->assertJsonPath('data.status', 'accepted')
            ->assertJsonPath('data.payment_status', 'captured')
            ->assertJsonPath('data.gift_card_discount_paise', 100000)
            ->assertJsonPath('data.payable_total_paise', 0);
        $this->assertArrayNotHasKey('payment', $fullRes->json('data'));

        // Loyalty points earned for 100%-GC-paid prepaid order (₹1,000 -> 100 pts)
        $pts = (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('customers')->where('id', $custId)->value('loyalty_points')
        );
        $this->assertSame(100, $pts, '100%-GC-paid prepaid order must earn loyalty points');

        // Auto-invoiced with single gift_voucher sale_payment row
        $fullSaleId = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('orders')->where('id', $fullOrderId)->value('sale_id')
        );
        $this->assertNotEmpty($fullSaleId);
        $fullSp = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('sale_payments')->where('sale_id', $fullSaleId)->get()
        );
        $this->assertCount(1, $fullSp);
        $this->assertSame('gift_voucher', (string) $fullSp[0]->method);
        $this->assertSame(100000, (int) $fullSp[0]->amount_paise);
    }

    public function test_gift_card_cod_due_pos_guard_partial_returns_expiry_kpi_and_staff_lookup(): void
    {
        $ctx = $this->bootMerchant('gc-ops-mart', 'inclusive', 50000, 500);
        $tenantId = $ctx['tenant_id'];
        $store = $ctx['store'];
        $slug = $ctx['slug'];
        $ownerToken = $ctx['owner_token'];

        // --- M4 BUG 5: Default gift_voucher_enabled = true, toggleable, POS rejects blank code ---
        $this->assertTrue(TenantSettings::flag($tenantId, 'gift_voucher_enabled'));
        $this->withToken($ownerToken)->postJson("/api/v1/stores/{$store->id}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        $this->withToken($ownerToken)->postJson("/api/v1/stores/{$store->id}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
            'payments' => [['method' => 'gift_voucher', 'amount_paise' => 50000]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'gift_card.code_required');

        // Issue Gift Card (₹600 = 60000 paise)
        $gcRes = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 60000,
            'recipient_name' => 'Arjun Ops',
        ])->assertCreated()->json('data');

        // --- M4 BUG 3: COD Due subtracts gift_card_discount_paise on Delivery Desk & Driver PWA ---
        $codGc = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 30000,
        ])->assertCreated()->json('data');

        $codOrderRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'COD Partial Buyer',
            'customer_phone' => '9876542001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'gift_card_code' => $codGc['code'],
            'address' => '55 Indiranagar',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]], // ₹1,000 - ₹300 GC = ₹700 COD due
        ])->assertCreated();
        $codOrderId = (string) $codOrderRes->json('data.id');
        $codOrderRes->assertJsonPath('data.total_paise', 100000)
            ->assertJsonPath('data.gift_card_discount_paise', 30000)
            ->assertJsonPath('data.payable_total_paise', 70000);

        $driverRes = $this->withToken($ownerToken)->postJson('/api/v1/delivery/drivers', [
            'name' => 'Raju COD Driver',
            'phone' => '9845099001',
            'email' => 'raju-cod@gc-ops.test',
            'pin' => 'DriverPass!1',
            'vehicle_type' => 'Bike',
        ])->assertCreated();
        $driverStaffId = (string) $driverRes->json('data.id');

        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($codOrderId, $driverStaffId): void {
            DB::table('orders')->where('id', $codOrderId)->update([
                'status' => 'out_for_delivery',
                'delivery_staff_id' => $driverStaffId,
                'updated_at' => now(),
            ]);
        });

        $deskRes = $this->withToken($ownerToken)->getJson('/api/v1/delivery/dashboard')->assertOk();
        $deskOrder = collect($deskRes->json('data.orders'))->firstWhere('id', $codOrderId);
        $this->assertNotNull($deskOrder);
        $this->assertSame(70000, (int) $deskOrder['cod_due_paise'], 'Delivery desk COD due must subtract gift_card_discount_paise');

        $driverAuth = $this->flushHeaders()->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'raju-cod@gc-ops.test',
            'password' => 'DriverPass!1',
        ])->assertOk();
        $driverToken = (string) $driverAuth->json('data.driver_token');

        $feedRes = $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $feedOrder = collect($feedRes->json('data.active_orders'))->firstWhere('id', $codOrderId);
        $this->assertNotNull($feedOrder);
        $this->assertSame(70000, (int) $feedOrder['cod_due_paise'], 'Driver PWA feed COD due must subtract gift_card_discount_paise');

        // --- M4 BUG 8 (POS Partial Return): Mixed ₹600 GC + ₹400 Cash POS sale restores GC accurately on partial returns ---
        $posMixed = $this->withToken($ownerToken)->postJson("/api/v1/stores/{$store->id}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 40000,
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]], // ₹1,000
            'payments' => [
                ['method' => 'gift_voucher', 'amount_paise' => 60000, 'gift_card_code' => $gcRes['code']],
                ['method' => 'cash', 'amount_paise' => 40000],
            ],
        ])->assertCreated();
        $posSaleId = (string) $posMixed->json('data.id');
        $posLineId = (string) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('sale_lines')->where('sale_id', $posSaleId)->value('id')
        );
        $this->assertSame(0, (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('gift_cards')->where('id', $gcRes['id'])->value('balance_paise')
        ));

        // Partial Return 1: qty 1 (50% of ₹1,000) restores proportional 50% of ₹600 Gift Card (₹300 = 30000 paise)
        $this->withToken($ownerToken)->postJson("/api/v1/sales/{$posSaleId}/returns", [
            'reason' => 'Returned 1st unit',
            'lines' => [['sale_line_id' => $posLineId, 'qty' => 1]],
        ])->assertCreated()
            ->assertJsonPath('data.gift_card_restored_paise', 30000);
        $this->assertSame(30000, (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('gift_cards')->where('id', $gcRes['id'])->value('balance_paise')
        ));

        // Partial Return 2: qty 1 (remaining 50%) restores remaining ₹300 to Gift Card (total restored = ₹600, never exceeds redeemed!)
        $this->withToken($ownerToken)->postJson("/api/v1/sales/{$posSaleId}/returns", [
            'reason' => 'Returned 2nd unit',
            'lines' => [['sale_line_id' => $posLineId, 'qty' => 1]],
        ])->assertCreated()
            ->assertJsonPath('data.gift_card_restored_paise', 30000);
        $this->assertSame(60000, (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('gift_cards')->where('id', $gcRes['id'])->value('balance_paise')
        ));

        // --- M4 BUG 8 (Online Order Partial Return): 100%-GC-paid online order restores proportional GC amount ---
        $onlineGc = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 100000,
        ])->assertCreated()->json('data');

        $onlineOrd = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Online Return Buyer',
            'customer_phone' => '9876542009',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'gift_card_code' => $onlineGc['code'],
            'address' => '21 Koramangala',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]], // ₹1,000 covered 100% by GC
        ])->assertCreated();
        $onlineOrdId = (string) $onlineOrd->json('data.id');
        $onlineOrdNum = (string) $onlineOrd->json('data.number');
        $onlineTrackToken = (string) $onlineOrd->json('data.tracking_token');

        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($onlineOrdId): void {
            DB::table('orders')->where('id', $onlineOrdId)->update([
                'status' => 'delivered',
                'delivered_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $rma = $this->postJson("/api/v1/public/stores/{$slug}/orders/{$onlineOrdNum}/returns", [
            'tracking_token' => $onlineTrackToken,
            'reason_code' => 'damaged_item',
            'refund_method' => 'original_gateway',
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();
        $rmaId = (string) $rma->json('data.return.id');
        $rmaLineId = (string) $rma->json('data.lines.0.id');

        $this->withToken($ownerToken)->postJson("/api/v1/order-returns/{$rmaId}/review", ['decision' => 'approve'])->assertOk();
        $this->withToken($ownerToken)->postJson("/api/v1/order-returns/{$rmaId}/inspect-refund", [
            'refund_method' => 'original_gateway',
            'lines' => [['line_id' => $rmaLineId, 'qty_restocked' => 1, 'qty_damaged' => 0, 'disposition' => 'saleable']],
        ])->assertOk()
            ->assertJsonPath('data.return.refund_status', 'refunded')
            ->assertJsonPath('data.gift_card_restored_paise', 50000);
        $this->assertSame(50000, (int) app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('gift_cards')->where('id', $onlineGc['id'])->value('balance_paise')
        ));

        // --- M4 BUG 9: Date-only expires_at = endOfDay(), lazy expiry refresh, 200 OK staff lookup, tenant-wide SQL KPIs ---
        Carbon::setTestNow(Carbon::create(2026, 12, 24, 14, 0, 0, 'Asia/Kolkata'));
        try {
            $todayCard = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards', [
                'initial_amount_paise' => 10000,
                'expires_at' => '2026-12-24', // Date-only: MUST stay valid until 23:59:59!
            ])->assertCreated()->json('data');

            $this->withToken($ownerToken)->postJson('/api/v1/gift-cards/lookup', [
                'code' => $todayCard['code'],
            ])->assertOk()
                ->assertJsonPath('data.valid', true)
                ->assertJsonPath('data.card.status', 'active');

            // Top up todayCard by ₹50 -> tests SQL total_issued_paise includes topups!
            $this->withToken($ownerToken)->postJson("/api/v1/gift-cards/{$todayCard['id']}/topup", [
                'amount_paise' => 5000,
            ])->assertOk();

            // Create an already-expired card (yesterday date-only) -> staff lookup returns 200 OK with lazy-refreshed status='expired'!
            $expiredCard = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards', [
                'initial_amount_paise' => 25000,
                'expires_at' => '2026-12-23',
            ])->assertCreated()->json('data');

            $expLookup = $this->withToken($ownerToken)->postJson('/api/v1/gift-cards/lookup', [
                'code' => $expiredCard['code'],
            ])->assertOk();
            $expLookup->assertJsonPath('data.valid', false)
                ->assertJsonPath('data.card.status', 'expired');
            $this->assertSame('expired', (string) app(TenantContext::class)->actingAsTenant(
                $tenantId,
                fn () => DB::table('gift_cards')->where('id', $expiredCard['id'])->value('status')
            ));

            // Depleted card ($codGc balance = 0) -> staff lookup returns 200 OK with balance_paise = 0!
            $this->withToken($ownerToken)->postJson('/api/v1/gift-cards/lookup', [
                'code' => $codGc['code'],
            ])->assertOk()
                ->assertJsonPath('data.valid', false)
                ->assertJsonPath('data.card.balance_paise', 0);

            // Unknown code -> 404
            $this->withToken($ownerToken)->postJson('/api/v1/gift-cards/lookup', [
                'code' => 'SXGC-NOPE-0000-0000',
            ])->assertStatus(404);

            // Filtered GET /api/v1/gift-cards?status=expired still returns TENANT-WIDE SQL summary aggregates!
            $listRes = $this->withToken($ownerToken)->getJson('/api/v1/gift-cards?status=expired')->assertOk();
            $this->assertCount(1, $listRes->json('data.cards'));
            $summary = $listRes->json('data.summary');
            // Cards issued: gcRes (60000) + codGc (30000) + onlineGc (100000) + todayCard (10000 + 5000 topup) + expiredCard (25000) = 230000
            $this->assertSame(5, (int) $summary['total_cards']);
            $this->assertSame(3, (int) $summary['active_cards']); // gcRes(60k), onlineGc(50k), todayCard(15k)
            $this->assertSame(230000, (int) $summary['total_issued_paise']);
            // Net redeemed: codGc(30k) + onlineGc(100k - 50k restored) + gcRes(60k - 50k - 10k restored) = 80000
            $this->assertSame(80000, (int) $summary['total_redeemed_paise']);
            // Outstanding liability (active non-expired only): gcRes(60k) + onlineGc(50k) + todayCard(15k) = 125000 (excludes expiredCard's 25k!)
            $this->assertSame(125000, (int) $summary['outstanding_liability_paise']);
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_tax_ssot_exclusive_mode_state_normalization_post_tax_loyalty_snapshot_einvoice_and_rcm(): void
    {
        $ctx = $this->bootMerchant('tax-ssot-mart', 'exclusive', 100000, 1800);
        $tenantId = $ctx['tenant_id'];
        $store = $ctx['store'];
        $slug = $ctx['slug'];
        $ownerToken = $ctx['owner_token'];

        // 1. SSOT: Pollute legacy online_store.taxSettings.inclusiveInMrp=true; OrderTaxCalculator MUST ignore it and honor stores.gst_pricing_mode='exclusive'!
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['taxSettings'] = ['inclusiveInMrp' => true, 'defaultCgstPct' => 2.5, 'defaultSgstPct' => 2.5];
        $settings['online_store']['taxRates'] = [['inclusiveInMrp' => true, 'cgstPct' => 2.5, 'sgstPct' => 2.5]];
        $settings['online_store']['shipping'] = ['standardDeliveryFee' => 50]; // ₹50 = 5000 paise untaxed (Q3=A)
        $store->update(['settings' => $settings]);

        $this->assertFalse(app(OrderTaxCalculator::class)->isTaxInclusive($store->fresh()));

        // Storefront publicStore strips retired taxSettings/taxRates and returns real tax_inclusive=false
        $pubStore = $this->getJson("/api/v1/public/stores/{$slug}")->assertOk();
        $pubStore->assertJsonPath('data.tax_inclusive', false)
            ->assertJsonPath('data.gst_pricing_mode', 'exclusive');
        $this->assertArrayNotHasKey('taxSettings', $pubStore->json('data.online_store_settings') ?? []);
        $this->assertArrayNotHasKey('taxRates', $pubStore->json('data.online_store_settings') ?? []);

        // Product detail returns canonical store gst_pricing_mode ('Exclusive'), not stale details['tax_mode']
        $this->withToken($ownerToken)->getJson("/api/v1/catalog/own/products/{$ctx['item_id']}")
            ->assertOk()
            ->assertJsonPath('data.product.tax_mode', 'Exclusive');

        // 2. StoreController normalizes "KA" -> "29" and keeps stores.state_code & settings.tenant.stateCode synced
        $branchRes = $this->withToken($ownerToken)->postJson('/api/v1/stores', [
            'name' => 'Koramangala Branch',
            'state_code' => 'KA',
            'gstin' => '29aabcu9603r1zm',
            'gst_pricing_mode' => 'exclusive',
        ])->assertCreated();
        $branchId = (string) $branchRes->json('data.id');
        $branchRow = Store::withoutTenancy()->findOrFail($branchId);
        $this->assertSame('29', (string) $branchRow->state_code);
        $this->assertSame('29AABCU9603R1ZM', (string) $branchRow->gstin);
        $this->assertSame('29', (string) ($branchRow->settings['tenant']['stateCode'] ?? ''));

        $this->withToken($ownerToken)->putJson("/api/v1/stores/{$branchId}", [
            'state_code' => 'MH',
            'gstin' => '27aabcu9603r1z1',
        ])->assertOk();
        $branchRow->refresh();
        $this->assertSame('27', (string) $branchRow->state_code);
        $this->assertSame('27', (string) ($branchRow->settings['tenant']['stateCode'] ?? ''));

        // 3. POS IGST works even if legacy store row still has state_code = 'KA'
        DB::table('stores')->where('id', $store->id)->update(['state_code' => 'KA']);
        $this->withToken($ownerToken)->postJson("/api/v1/stores/{$store->id}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $mhCustId = (string) $this->withToken($ownerToken)->postJson('/api/v1/customers', [
            'name' => 'Mumbai B2B Corp',
            'phone' => '9876543001',
            'gstin' => '27AABCM1234F1Z5',
        ])->assertCreated()->json('data.id');

        $posQuote = $this->withToken($ownerToken)->postJson("/api/v1/stores/{$store->id}/pos/quote", [
            'customer_id' => $mhCustId,
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertOk();
        $this->assertSame(18000, (int) $posQuote->json('data.igst_paise'), 'POS quote must detect interstate IGST even when store has legacy state_code=KA');
        $this->assertSame(0, (int) $posQuote->json('data.cgst_paise'));
        $this->assertSame(0, (int) $posQuote->json('data.sgst_paise'));

        $igstSaleRes = $this->withToken($ownerToken)->postJson("/api/v1/stores/{$store->id}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'customer_id' => $mhCustId,
            'cash_tender_paise' => 118000,
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();
        $igstSaleId = (string) $igstSaleRes->json('data.id');
        $this->assertSame(18000, (int) $igstSaleRes->json('data.igst_paise'));
        $this->assertSame(0, (int) $igstSaleRes->json('data.cgst_paise'));

        // Restore normalized '29' state_code on primary store
        DB::table('stores')->where('id', $store->id)->update(['state_code' => '29']);

        // 4. Q2=A Post-Tax Loyalty Parity (Quote == PlaceOrder == InvoiceOrder == POS) + Order Line Tax Snapshot (No Invoice Drift!)
        $this->withToken($ownerToken)->putJson('/api/v1/loyalty/program', [
            'enabled' => true,
            'posEnabled' => true,
            'onlineEnabled' => true,
            'earnRupeesPerPoint' => 10,
            'minOrderToEarnRupees' => 0,
            'redeemPaisePerPoint' => 100, // 1 pt = ₹1
            'minRedeemPoints' => 10,
            'maxRedeemPercent' => 50,
            'maxRedeemRupeesCap' => 0,
            'excludeDiscountedItems' => false,
            'welcomeBonusPoints' => 0,
            'firstOrderBonusPoints' => 0,
            'expiryMonths' => 0,
        ])->assertOk();

        $loyalCustId = (string) $this->withToken($ownerToken)->postJson('/api/v1/customers', [
            'name' => 'Priya Loyalty',
            'phone' => '9876543002',
        ])->assertCreated()->json('data.id');
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($loyalCustId): void {
            DB::table('customers')->where('id', $loyalCustId)->update([
                'loyalty_enrolled_at' => now(),
                'loyalty_points' => 500,
            ]);
        });

        // Sign in storefront customer for quote + checkout with 100 loyalty points (₹100 = 10000 paise post-tax!)
        $otpReq = $this->postJson("/api/v1/public/stores/{$slug}/otp", ['phone' => '9876543002', 'name' => 'Priya Loyalty'])->assertOk();
        $otpVerify = $this->postJson("/api/v1/public/stores/{$slug}/otp/verify", [
            'phone' => '9876543002',
            'code' => (string) ($otpReq->json('data.code') ?? $otpReq->json('data.dev_code') ?? $otpReq->json('data.dev_otp')),
            'name' => 'Priya Loyalty',
        ])->assertOk();
        $custToken = (string) ($otpVerify->json('data.customer_session_token') ?? $otpVerify->json('data.token'));

        // Goods: ₹1,000 + 18% GST (₹180 = 18000) = ₹1,180; Loyalty post-tax: -₹100 (10000); Delivery untaxed (Q3=A): +₹50 (5000) => ₹1,130 (113000)
        $quoteRes = $this->withHeader('Authorization', 'Bearer '.$custToken)
            ->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
                'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
                'pincode' => '560038',
                'loyalty_points' => 100,
            ])->assertOk();
        $quoteRes->assertJsonPath('data.tax_inclusive', false)
            ->assertJsonPath('data.tax_paise', 18000)
            ->assertJsonPath('data.cgst_paise', 9000)
            ->assertJsonPath('data.sgst_paise', 9000)
            ->assertJsonPath('data.loyalty_discount_paise', 10000)
            ->assertJsonPath('data.delivery_fee_paise', 5000)
            ->assertJsonPath('data.grand_total_paise', 113000);

        $orderRes = $this->withHeader('Authorization', 'Bearer '.$custToken)
            ->postJson("/api/v1/public/stores/{$slug}/checkout", [
                'customer_name' => 'Priya Loyalty',
                'customer_phone' => '9876543002',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'pincode' => '560038',
                'address' => '42 Indiranagar',
                'loyalty_points' => 100,
                'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
            ])->assertCreated();
        $loyalOrderId = (string) $orderRes->json('data.id');
        $orderRes->assertJsonPath('data.total_paise', 113000);

        // Verify order_lines persisted gst_bps & hsn_snapshot
        $orderLine = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('order_lines')->where('order_id', $loyalOrderId)->first()
        );
        $this->assertSame(1800, (int) $orderLine->gst_bps);
        $this->assertSame('2106', (string) $orderLine->hsn_snapshot);

        // Mutate product GST slab from 18% -> 5% BEFORE invoicing — InvoiceOrder MUST use order_lines snapshot (18%)!
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($ctx): void {
            DB::table('store_items')->where('id', $ctx['item_id'])->update(['gst_bps' => 500, 'hsn_code' => '9999']);
        });

        $invoicedSaleId = app(TenantContext::class)->actingAsTenant($tenantId, function () use ($loyalOrderId) {
            $ord = DB::table('orders')->where('id', $loyalOrderId)->first();

            return app(InvoiceOrder::class)->create($ord);
        });
        $invoicedSale = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('sales')->where('id', $invoicedSaleId)->first()
        );
        $this->assertNotNull($invoicedSale);
        $this->assertSame(9000, (int) $invoicedSale->cgst_paise, 'InvoiceOrder must preserve 18% GST snapshot from order_lines');
        $this->assertSame(9000, (int) $invoicedSale->sgst_paise);
        $this->assertSame(113000, (int) $invoicedSale->total_paise);
        $this->assertSame(0, (int) $invoicedSale->round_off_paise, 'Post-tax loyalty must produce zero round_off drift on InvoiceOrder');

        // Restore 18% GST and confirm POS CompleteCashSale produces identical 18000 tax & 108000 post-tax goods total!
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($ctx): void {
            DB::table('store_items')->where('id', $ctx['item_id'])->update(['gst_bps' => 1800, 'hsn_code' => '2106']);
        });
        $posLoyalSale = $this->withToken($ownerToken)->postJson("/api/v1/stores/{$store->id}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'customer_id' => $loyalCustId,
            'loyalty_points' => 100,
            'cash_tender_paise' => 108000,
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame(9000, (int) $posLoyalSale->json('data.cgst_paise'));
        $this->assertSame(9000, (int) $posLoyalSale->json('data.sgst_paise'));
        $this->assertSame(108000, (int) $posLoyalSale->json('data.total_paise'));

        // 5. EInvoiceService respects enable_einvoice separately from eway_bill_threshold_paise & uses line_total_paise
        $igstSaleModel = Sale::withoutTenancy()->findOrFail($igstSaleId);
        $einvSvc = app(EInvoiceService::class);
        $this->assertFalse($einvSvc->requiresEInvoice($igstSaleModel), 'enable_einvoice=false must disable E-Invoice');

        DB::table('stores')->where('id', $store->id)->update([
            'enable_einvoice' => true,
            'eway_bill_threshold_paise' => 5000000, // ₹50,000 E-Way threshold — B2B sale is only ₹1,180!
            'reverse_charge_default' => true,
        ]);
        $this->assertTrue($einvSvc->requiresEInvoice($igstSaleModel), 'enable_einvoice=true must require E-Invoice for B2B sales regardless of E-Way Bill threshold');
        $payload = $einvSvc->buildInvoicePayload($igstSaleModel);
        $this->assertEqualsWithDelta(1180.0, (float) ($payload['items'][0]['total_amount'] ?? 0), 0.01, 'E-Invoice line total must read line_total_paise');

        // 6. GSTRReportService & InvoicePdfController propagate reverse_charge_default ('rchrg' => 'Y' + PDF RCM notice)
        $b2b = app(TenantContext::class)->actingAsTenant($tenantId, fn () => app(GSTRReportService::class)->getB2BInvoices(
            $tenantId,
            now()->subDay(),
            now()->addDay(),
        ));
        $this->assertNotEmpty($b2b);
        $this->assertSame('Y', $b2b[0]['inv'][0]['rchrg']);

        $pdfRes = $this->withToken($ownerToken)->get("/api/v1/sales/{$igstSaleId}/invoice-pdf")->assertOk();
        $pdfRaw = (string) $pdfRes->getContent();
        $this->assertStringStartsWith('%PDF-', $pdfRaw);
        $this->assertStringContainsString('Reverse Charge Basis: Yes', str_replace("\0", '', $pdfRaw));
    }
}
