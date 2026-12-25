<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class LoyaltyJoinAndOnlineReturnsFlowTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $slug = 'loyalmart';

    private string $returnableItemId = '';

    private string $nonReturnableItemId = '';

    private function bootPrimaryStore(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Rohan Mehta',
            'email' => 'owner@loyalmart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Loyal Mart',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();

        $store = Store::query()->where('public_slug', $this->slug)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->loginAsPrimaryOwner('first-pass-1');
        $this->changeRequiredPassword();
        $this->enableStorefront();

        // Create returnable item (custom 5-day return window, ₹500 = 50000 paise)
        $prod1 = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Cotton Kurta Set',
            'sku' => 'KURTA-001',
            'selling_price_paise' => 50000,
            'mrp_paise' => 60000,
            'cost_paise' => 25000,
            'opening_qty' => 20,
            'online_visible' => true,
            'is_returnable' => true,
            'return_window_days' => 5,
        ])->assertCreated();
        $this->returnableItemId = (string) $prod1->json('data.id');
        $this->assertTrue((bool) $prod1->json('data.is_returnable'));
        $this->assertSame(5, $prod1->json('data.return_window_days'));

        // Create non-returnable item (₹200 = 20000 paise)
        $prod2 = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Fresh Milk 1L',
            'sku' => 'MILK-001',
            'selling_price_paise' => 20000,
            'mrp_paise' => 20000,
            'cost_paise' => 14000,
            'opening_qty' => 20,
            'online_visible' => true,
            'is_returnable' => false,
        ])->assertCreated();
        $this->nonReturnableItemId = (string) $prod2->json('data.id');
        $this->assertFalse((bool) $prod2->json('data.is_returnable'));
    }

    private function loginAsPrimaryOwner(string $password = 'second-pass-1'): void
    {
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@loyalmart.store',
            'password' => $password,
            'slug' => $this->slug,
        ])->assertOk();
    }

    /**
     * @return array{customer_id: string, token: string, phone: string}
     */
    private function signInStorefrontCustomer(string $phone, string $name = 'Priya Nair'): array
    {
        $otpRes = $this->postJson("/api/v1/public/stores/{$this->slug}/otp", [
            'phone' => $phone,
        ])->assertOk();
        $code = (string) $otpRes->json('data.dev_otp');

        $verifyRes = $this->postJson("/api/v1/public/stores/{$this->slug}/otp/verify", [
            'phone' => $phone,
            'code' => $code,
        ])->assertOk();

        $token = (string) $verifyRes->json('data.customer_session_token');
        $customerId = (string) $verifyRes->json('data.customer.id');

        $this->withHeader('X-Customer-Session-Token', $token)
            ->putJson("/api/v1/public/stores/{$this->slug}/customer/profile", [
                'name' => $name,
                'email' => strtolower(str_replace(' ', '.', $name)).'@example.com',
            ])->assertOk();

        return [
            'customer_id' => $customerId,
            'token' => $token,
            'phone' => $phone,
        ];
    }

    public function test_loyalty_off_blocks_join_and_awards_zero_points_while_loyalty_on_enforces_optin_join_tiers_and_ledger(): void
    {
        $this->bootPrimaryStore();

        // 1. Turn Loyalty OFF via Console program endpoint
        $this->putJson('/api/v1/loyalty/program', [
            'enabled' => false,
            'posEnabled' => false,
            'onlineEnabled' => false,
            'programName' => 'Loyal Club',
            'earnRupeesPerPoint' => 10,
            'minOrderToEarnRupees' => 0,
            'redeemPaisePerPoint' => 100,
            'minRedeemPoints' => 10,
            'maxRedeemPercent' => 50,
            'maxRedeemRupeesCap' => 0,
            'excludeDiscountedItems' => false,
            'welcomeBonusPoints' => 150,
            'firstOrderBonusPoints' => 50,
            'expiryMonths' => 12,
            'tiersEnabled' => true,
            'tiers' => [
                ['key' => 'bronze', 'name' => 'Bronze', 'minLifetimePoints' => 0, 'multiplier' => 1.0],
                ['key' => 'silver', 'name' => 'Silver', 'minLifetimePoints' => 100, 'multiplier' => 1.5],
                ['key' => 'gold', 'name' => 'Gold', 'minLifetimePoints' => 500, 'multiplier' => 2.0],
            ],
        ])->assertOk();

        // Public store reports loyalty disabled
        $this->getJson("/api/v1/public/stores/{$this->slug}")
            ->assertOk()
            ->assertJsonPath('data.online_store_settings.loyalty.enabled', false)
            ->assertJsonPath('data.online_store_settings.loyalty.onlineEnabled', false);

        // Log out staff so storefront requests run cleanly as customer
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $cust = $this->signInStorefrontCustomer('9876543211', 'Priya Nair');

        // Joining when loyalty is OFF must fail with 422
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/customer/loyalty/join")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'loyalty.disabled');

        // Placing an online order while loyalty is OFF awards 0 points
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'customer_name' => 'Priya Nair',
                'customer_phone' => $cust['phone'],
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address' => '15 Jubilee Hills',
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 2]],
            ])->assertCreated();

        $this->assertSame(0, (int) DB::table('customers')->where('id', $cust['customer_id'])->value('loyalty_points'));
        $this->assertSame(0, DB::table('loyalty_entries')->where('customer_id', $cust['customer_id'])->count());

        // 2. Turn Loyalty ON with Welcome Bonus (150), First-Order Bonus (50) — legacy tiers payload is accepted but forced OFF (flat 1.0x)
        $this->loginAsPrimaryOwner();
        $this->putJson('/api/v1/loyalty/program', [
            'enabled' => true,
            'posEnabled' => true,
            'onlineEnabled' => true,
            'programName' => 'Loyal Club',
            'earnRupeesPerPoint' => 10,
            'minOrderToEarnRupees' => 0,
            'redeemPaisePerPoint' => 100,
            'minRedeemPoints' => 10,
            'maxRedeemPercent' => 50,
            'maxRedeemRupeesCap' => 0,
            'excludeDiscountedItems' => false,
            'welcomeBonusPoints' => 150,
            'firstOrderBonusPoints' => 50,
            'expiryMonths' => 12,
            'tiersEnabled' => true,
            'tiers' => [
                ['key' => 'bronze', 'name' => 'Bronze', 'minLifetimePoints' => 0, 'multiplier' => 1.0],
                ['key' => 'silver', 'name' => 'Silver', 'minLifetimePoints' => 100, 'multiplier' => 1.5],
                ['key' => 'gold', 'name' => 'Gold', 'minLifetimePoints' => 500, 'multiplier' => 2.0],
            ],
        ])->assertOk()
            ->assertJsonPath('data.program.tiersEnabled', false)
            ->assertJsonPath('data.program.tiers', []);
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Newly logged-in customer sees enabled=true, enrolled=false, points=0, tier=null
        $meBefore = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/me")
            ->assertOk();
        $meBefore->assertJsonPath('data.loyalty.enabled', true)
            ->assertJsonPath('data.loyalty.enrolled', false)
            ->assertJsonPath('data.loyalty.points', 0)
            ->assertJsonPath('data.loyalty.tiers_enabled', false)
            ->assertJsonPath('data.loyalty.tier', null);

        // Even with loyalty ON, an order BEFORE opt-in enrollment awards 0 points!
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'customer_name' => 'Priya Nair',
                'customer_phone' => $cust['phone'],
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address' => '15 Jubilee Hills',
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertCreated();
        $this->assertSame(0, (int) DB::table('customers')->where('id', $cust['customer_id'])->value('loyalty_points'));

        // Explicit Join awards welcomeBonusPoints (150) immediately; VIP tiers remain disabled (tier=null)
        $join1 = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/customer/loyalty/join")
            ->assertOk();
        $join1->assertJsonPath('data.enrolled', true)
            ->assertJsonPath('data.welcome_bonus_awarded', 150)
            ->assertJsonPath('data.points', 150)
            ->assertJsonPath('data.cash_value_paise', 15000)
            ->assertJsonPath('data.tiers_enabled', false)
            ->assertJsonPath('data.tiers', [])
            ->assertJsonPath('data.tier', null)
            ->assertJsonPath('data.next_tier', null);

        // 2nd Join call is strictly idempotent (0 duplicate welcome bonus!)
        $join2 = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/customer/loyalty/join")
            ->assertOk();
        $join2->assertJsonPath('data.enrolled', true)
            ->assertJsonPath('data.already_enrolled', true)
            ->assertJsonPath('data.welcome_bonus_awarded', 0)
            ->assertJsonPath('data.points', 150);

        // Place ₹1,000 (2 x ₹500) COD online order -> CRIT-23: COD earns points ONLY on delivery!
        $placedOrdId = (string) $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'customer_name' => 'Priya Nair',
                'customer_phone' => $cust['phone'],
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'address' => '15 Jubilee Hills',
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 2]],
            ])->assertCreated()->json('data.id');

        // Before delivery, COD order must NOT have credited earn points yet (welcome 150 pts only)
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/loyalty")
            ->assertOk()
            ->assertJsonPath('data.points', 150);

        // Deliver the COD order via canonical transitions (as owner) -> triggers Base 100 pts + 50 first-order bonus = +150 pts!
        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $this->loginAsPrimaryOwner();
        foreach (['accepted', 'packing', 'ready', 'out_for_delivery'] as $st) {
            $this->postJson("/api/v1/orders/{$placedOrdId}/transitions", ['to' => $st])->assertOk();
        }
        $otpEnc = DB::table('deliveries')->where('order_id', $placedOrdId)->value('otp_encrypted');
        $deliveryOtp = $otpEnc ? Crypt::decryptString((string) $otpEnc) : null;
        $this->postJson("/api/v1/orders/{$placedOrdId}/transitions", array_filter([
            'to' => 'delivered',
            'otp' => $deliveryOtp,
            'delivery_code' => $deliveryOtp,
        ]))->assertOk();
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Total balance must be 150 (welcome) + 100 (flat 1.0x earn) + 50 (first-order) = 300 pts (₹300 = 30000 paise)
        $loyaltyRes = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/loyalty")
            ->assertOk();
        $loyaltyRes->assertJsonPath('data.enrolled', true)
            ->assertJsonPath('data.points', 300)
            ->assertJsonPath('data.cash_value_paise', 30000)
            ->assertJsonPath('data.lifetime_earned', 300)
            ->assertJsonPath('data.tiers_enabled', false)
            ->assertJsonPath('data.tier', null)
            ->assertJsonPath('data.next_tier', null);
        $this->assertCount(3, $loyaltyRes->json('data.history'));

        // Verify /customer/me and /public/stores/{slug}/loyalty match identically
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/me")
            ->assertOk()
            ->assertJsonPath('data.loyalty.points', 300)
            ->assertJsonPath('data.loyalty.tier', null)
            ->assertJsonPath('data.loyalty.next_tier', null);

        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/loyalty")
            ->assertOk()
            ->assertJsonPath('data.points', 300)
            ->assertJsonPath('data.cash_value_paise', 30000)
            ->assertJsonPath('data.tier', null)
            ->assertJsonPath('data.next_tier', null);

        // Verify Console CustomerController::show sums earn + bonus & returns loyalty_enrolled_at
        $this->loginAsPrimaryOwner();
        $custShow = $this->getJson("/api/v1/customers/{$cust['customer_id']}")->assertOk();
        $custShow->assertJsonPath('data.loyalty_points', 300)
            ->assertJsonPath('data.loyalty_tier', null);
        $this->assertNotNull($custShow->json('data.loyalty_enrolled_at'));
    }

    public function test_online_returns_policy_guardrails_review_idempotent_restock_wallet_and_multi_tenant_rma(): void
    {
        Storage::fake('public');
        $this->bootPrimaryStore();

        // Verify public items expose is_returnable and return_window_days
        $pubItems = $this->getJson("/api/v1/public/stores/{$this->slug}/items")->assertOk();
        $itemsById = collect($pubItems->json('data'))->keyBy('id');
        $this->assertTrue((bool) $itemsById[$this->returnableItemId]['is_returnable']);
        $this->assertSame(5, $itemsById[$this->returnableItemId]['return_window_days']);
        $this->assertFalse((bool) $itemsById[$this->nonReturnableItemId]['is_returnable']);

        // Create a ₹100 flat coupon to verify discount proration on partial returns
        $this->postJson('/api/v1/coupons', [
            'code' => 'FLAT100',
            'kind' => 'fixed',
            'value' => 100,
            'min_order_rupees' => 500,
        ])->assertCreated();

        // Default returns policy is OFF
        $this->getJson("/api/v1/public/stores/{$this->slug}")
            ->assertOk()
            ->assertJsonPath('data.online_store_settings.returns.enabled', false);

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Unauthenticated evidence upload & unauthenticated return listing MUST both return 401 (no PII leak!)
        $this->post("/api/v1/public/stores/{$this->slug}/returns/evidence", [
            'file' => UploadedFile::fake()->image('unauth.png', 100, 100),
        ])->assertStatus(401);
        $this->getJson("/api/v1/public/stores/{$this->slug}/returns")->assertStatus(401);

        $cust = $this->signInStorefrontCustomer('9876543222', 'Ananya Verma');

        // Place an order containing 2x returnable (₹1000) + 1x non-returnable (₹200) with ₹100 coupon => subtotal 120000, discount 10000, total 110000
        $placed = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
                'customer_name' => 'Ananya Verma',
                'customer_phone' => $cust['phone'],
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'coupon_code' => 'FLAT100',
                'address' => '22 Koramangala',
                'lines' => [
                    ['store_item_id' => $this->returnableItemId, 'qty' => 2],
                    ['store_item_id' => $this->nonReturnableItemId, 'qty' => 1],
                ],
            ])->assertCreated();
        $orderId = (string) $placed->json('data.id');
        $orderNumber = (string) $placed->json('data.number');

        // Mark order delivered via DB for policy testing
        DB::table('orders')->where('id', $orderId)->update([
            'status' => 'delivered',
            'delivered_at' => now(),
            'payment_status' => 'captured',
        ]);

        // 3. Online Returns OFF blocks return request with 422 (never 500!)
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Damaged or defective item',
                'customer_notes' => 'Tear on sleeve',
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'return.invalid');

        // 4. Enable Online Returns with strict guardrails (requirePhotoEvidence=true, requireCustomerNote=true, returnWindowDays=7)
        $this->loginAsPrimaryOwner();
        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'online_store_settings' => [
                'returns' => [
                    'enabled' => true,
                    'returnWindowDays' => 7,
                    'allowedRequestTypes' => ['return_refund', 'refund_only', 'replacement'],
                    'allowedRefundMethods' => ['original_gateway', 'upi'],
                    'eligibleOrderStatuses' => ['delivered', 'completed'],
                    'requirePhotoEvidence' => true,
                    'requireCustomerNote' => true,
                    'autoRestockOnApprove' => true,
                ],
            ],
        ])->assertOk();
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // 4a. Ineligible status ('ready') -> 422
        DB::table('orders')->where('id', $orderId)->update(['status' => 'ready']);
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Damaged or defective item',
                'customer_notes' => 'Issue',
                'evidence_urls' => ['/api/v1/public/asset/storage/returns/test.png'],
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertStatus(422);

        // 4b. Expired return window (delivered 10 days ago > 5-day item window) -> 422
        DB::table('orders')->where('id', $orderId)->update([
            'status' => 'delivered',
            'delivered_at' => now()->subDays(10),
        ]);
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Damaged or defective item',
                'customer_notes' => 'Too late',
                'evidence_urls' => ['/api/v1/public/asset/storage/returns/test.png'],
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertStatus(422);

        // Reset delivered_at to now
        DB::table('orders')->where('id', $orderId)->update(['delivered_at' => now()]);

        // 4c. Non-returnable product -> 422
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Expired or spoiled product',
                'customer_notes' => 'Spoiled milk',
                'evidence_urls' => ['/api/v1/public/asset/storage/returns/test.png'],
                'lines' => [['store_item_id' => $this->nonReturnableItemId, 'qty' => 1]],
            ])->assertStatus(422);

        // 4d. Missing required photo evidence -> 422
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Damaged or defective item',
                'customer_notes' => 'No photo uploaded',
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertStatus(422);

        // 4e. Missing required customer note -> 422
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Damaged or defective item',
                'customer_notes' => '   ',
                'evidence_urls' => ['/api/v1/public/asset/storage/returns/test.png'],
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertStatus(422);

        // Upload photo evidence (cleared header+cookie -> 401, authenticated -> 201)
        $fakePhoto = UploadedFile::fake()->image('damage-proof.png', 200, 200);
        $this->flushHeaders();
        $this->withCookie(StorefrontCustomerAuthService::COOKIE_NAME, '')
            ->post("/api/v1/public/stores/{$this->slug}/returns/evidence", ['file' => $fakePhoto])
            ->assertStatus(401);

        $uploadRes = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->post("/api/v1/public/stores/{$this->slug}/returns/evidence", [
                'file' => UploadedFile::fake()->image('damage-proof.png', 200, 200),
            ])->assertCreated();
        $evidenceUrl = (string) $uploadRes->json('data.url');
        $this->assertStringStartsWith('/api/v1/public/asset/storage/returns/', $evidenceUrl);

        // 5. Valid customer return request for 1 qty of returnable item (prorated discount: 50000 - round(10000 * 50000/120000) = 50000 - 4167 = 45833)
        $ret1 = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Damaged or defective item',
                'request_type' => 'return_refund',
                'refund_method' => 'upi',
                'customer_notes' => 'Stitching came loose on collar',
                'evidence_urls' => [$evidenceUrl],
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertCreated();
        $ret1Id = (string) $ret1->json('data.return.id');
        $ret1Rma = (string) $ret1->json('data.return.rma_number');
        $this->assertSame('requested', $ret1->json('data.return.status'));
        $this->assertSame('pending', $ret1->json('data.return.refund_status'));
        $this->assertSame('RMA-00001', $ret1Rma);
        $this->assertSame(45833, (int) $ret1->json('data.return.refund_amount_paise'));

        // Unauthenticated GET .../returns without phone/session MUST return 401!
        $this->flushHeaders();
        $this->withCookie(StorefrontCustomerAuthService::COOKIE_NAME, '')
            ->getJson("/api/v1/public/stores/{$this->slug}/returns")
            ->assertStatus(401);

        // Authenticated GET .../returns shows RMA
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/returns")
            ->assertOk()
            ->assertJsonPath('data.0.rma_number', 'RMA-00001')
            ->assertJsonPath('data.0.evidence_urls.0', $evidenceUrl);

        // Console GET /api/v1/order-returns + show + GET /api/v1/orders/{id}
        $this->loginAsPrimaryOwner();
        $this->getJson('/api/v1/order-returns')
            ->assertOk()
            ->assertJsonPath('data.returns.0.id', $ret1Id)
            ->assertJsonPath('data.summary.total', 1)
            ->assertJsonPath('data.summary.requested', 1)
            ->assertJsonPath('data.policy.enabled', true);

        $this->getJson("/api/v1/order-returns/{$ret1Id}")
            ->assertOk()
            ->assertJsonPath('data.return.rma_number', 'RMA-00001')
            ->assertJsonPath('data.policy.returnWindowDays', 7);

        $this->getJson("/api/v1/orders/{$orderId}")
            ->assertOk()
            ->assertJsonPath('data.returns.0.rma_number', 'RMA-00001')
            ->assertJsonPath('data.refund_method', 'upi');

        // 6a. Store Owner Reject MUST require review_notes (422 if missing)
        $this->postJson("/api/v1/order-returns/{$ret1Id}/review", [
            'decision' => 'reject',
        ])->assertStatus(422);

        $this->postJson("/api/v1/order-returns/{$ret1Id}/review", [
            'decision' => 'reject',
            'review_notes' => 'Blurry photo, please re-upload clear image',
        ])->assertOk()
            ->assertJsonPath('data.status', 'rejected')
            ->assertJsonPath('data.refund_status', 'none');

        // 6b. Customer submits fresh return request -> Store Owner Approves -> Inspect & Refund
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $ret2 = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->postJson("/api/v1/public/stores/{$this->slug}/orders/{$orderNumber}/returns", [
                'reason_code' => 'Damaged or defective item',
                'request_type' => 'return_refund',
                'refund_method' => 'upi',
                'customer_notes' => 'Uploaded sharp photo of defect',
                'evidence_urls' => [$evidenceUrl],
                'lines' => [['store_item_id' => $this->returnableItemId, 'qty' => 1]],
            ])->assertCreated();
        $ret2Id = (string) $ret2->json('data.return.id');
        $ret2LineId = (string) $ret2->json('data.lines.0.id');
        $this->assertSame('RMA-00002', $ret2->json('data.return.rma_number'));

        $this->loginAsPrimaryOwner();
        $this->postJson("/api/v1/order-returns/{$ret2Id}/review", [
            'decision' => 'approve',
            'review_notes' => 'Approved for UPI refund upon inspection',
        ])->assertOk()->assertJsonPath('data.status', 'approved');

        // Attempt original_gateway refund on a COD order MUST return 422 (never fabricate RFND-)
        $this->postJson("/api/v1/order-returns/{$ret2Id}/inspect-refund", [
            'refund_method' => 'original_gateway',
        ])->assertStatus(422)->assertJsonPath('error.code', 'refund.no_online_payment');

        // Inspect & Refund via UPI
        $stockBefore = (float) DB::table('stock_balances')->where('store_item_id', $this->returnableItemId)->value('on_hand');

        $refundRes = $this->postJson("/api/v1/order-returns/{$ret2Id}/inspect-refund", [
            'refund_method' => 'upi',
            'notes' => 'Verified item condition and restocked 1 unit',
            'lines' => [[
                'line_id' => $ret2LineId,
                'qty_restocked' => 1,
                'qty_damaged' => 0,
                'disposition' => 'saleable',
            ]],
        ])->assertOk();

        $refundRes->assertJsonPath('data.return.status', 'refunded')
            ->assertJsonPath('data.return.refund_status', 'refunded')
            ->assertJsonPath('data.return.refund_amount_paise', 45833);
        $this->assertNotNull($refundRes->json('data.return.restocked_at'));

        // Stock increased by exactly 1 unit
        $stockAfter = (float) DB::table('stock_balances')->where('store_item_id', $this->returnableItemId)->value('on_hand');
        $this->assertEqualsWithDelta($stockBefore + 1.0, $stockAfter, 0.001);

        // Simulate a failed gateway retry scenario: revert status to 'inspected' keeping restocked_at set, then retry inspect-refund -> stock must remain strictly idempotent!
        DB::table('order_returns')->where('id', $ret2Id)->update([
            'status' => 'inspected',
            'refund_status' => 'failed',
        ]);
        $this->postJson("/api/v1/order-returns/{$ret2Id}/inspect-refund", [
            'refund_method' => 'upi',
            'lines' => [[
                'line_id' => $ret2LineId,
                'qty_restocked' => 1,
                'qty_damaged' => 0,
                'disposition' => 'saleable',
            ]],
        ])->assertOk()->assertJsonPath('data.return.refund_status', 'refunded');

        // Stock MUST NOT double-restock!
        $stockAfterRetry = (float) DB::table('stock_balances')->where('store_item_id', $this->returnableItemId)->value('on_hand');
        $this->assertEqualsWithDelta($stockAfter, $stockAfterRetry, 0.001);

        // Order refund_status updated to partially_refunded (since 45833 < 110000)
        $orderRow = DB::table('orders')->where('id', $orderId)->first();
        $this->assertSame('partially_refunded', $orderRow->refund_status);
        $this->assertSame(45833, (int) $orderRow->refunded_paise);

        // Verify customer endpoints reflect refund cleanly & retired wallet endpoint returns 404
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/returns")
            ->assertOk()
            ->assertJsonPath('data.0.rma_number', 'RMA-00002')
            ->assertJsonPath('data.0.status', 'refunded');

        $custOrders = $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/orders")
            ->assertOk();
        $custOrders->assertJsonPath('data.orders.0.returns.0.rma_number', 'RMA-00002')
            ->assertJsonPath('data.orders.0.returns.0.return_number', 'RMA-00002')
            ->assertJsonPath('data.orders.0.returns.0.status', 'refunded')
            ->assertJsonPath('data.orders.0.refund_status', 'partially_refunded')
            ->assertJsonPath('data.orders.0.return_eligibility.eligible', true);

        $this->withHeader('X-Customer-Session-Token', $cust['token'])
            ->getJson("/api/v1/public/stores/{$this->slug}/customer/wallet")
            ->assertNotFound();

        // 7. Multi-Tenant RMA Uniqueness: Second distinct tenant ALSO creates RMA-00001 with ZERO unique collision!
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Dev Kapoor',
            'email' => 'owner@secondmart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Second Mart',
            'slug' => 'secondmart',
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();

        $store2 = Store::query()->withoutGlobalScopes()->where('public_slug', 'secondmart')->firstOrFail();
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@secondmart.store',
            'password' => 'first-pass-1',
            'slug' => 'secondmart',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->putJson("/api/v1/stores/{$store2->id}/receipt", [
            'online_store_settings' => [
                'returns' => [
                    'enabled' => true,
                    'returnWindowDays' => 7,
                    'allowedRequestTypes' => ['return_refund', 'replacement'],
                    'allowedRefundMethods' => ['upi'],
                    'eligibleOrderStatuses' => ['delivered', 'completed'],
                    'requirePhotoEvidence' => false,
                    'requireCustomerNote' => false,
                ],
            ],
        ])->assertOk();

        $t2ItemId = (string) $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Ceramic Mug',
            'sku' => 'MUG-001',
            'selling_price_paise' => 30000,
            'opening_qty' => 10,
            'online_visible' => true,
            'is_returnable' => true,
        ])->assertCreated()->json('data.id');

        $t2OrderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $t2OrderId,
            'tenant_id' => $store2->tenant_id,
            'store_id' => $store2->id,
            'allocated_store_id' => $store2->id,
            'number' => 'ORD-T2-001',
            'status' => 'delivered',
            'delivered_at' => now(),
            'fulfillment' => 'delivery',
            'channel' => 'online',
            'customer_name' => 'Kiran',
            'customer_phone' => '9876500112',
            'payment_method' => 'cod',
            'payment_status' => 'captured',
            'subtotal_paise' => 30000,
            'total_paise' => 30000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $store2->tenant_id,
            'order_id' => $t2OrderId,
            'store_item_id' => $t2ItemId,
            'name_snapshot' => 'Ceramic Mug',
            'qty' => 1,
            'unit_price_paise' => 30000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $t2Ret = $this->postJson('/api/v1/public/stores/secondmart/orders/ORD-T2-001/returns', [
            'phone' => '9876500112',
            'reason_code' => 'Damaged or defective item',
            'request_type' => 'replacement',
            'lines' => [['store_item_id' => $t2ItemId, 'qty' => 1]],
        ])->assertCreated();

        // Both Tenant 1 and Tenant 2 cleanly generated RMA-00001!
        $this->assertSame('RMA-00001', $t2Ret->json('data.return.rma_number'));
        $this->assertSame('replacement', $t2Ret->json('data.return.request_type'));
        $this->assertSame(0, (int) $t2Ret->json('data.return.refund_amount_paise'));

        // Replacement completes cleanly with status=closed, refund_status=none, refund_amount_paise=0
        $t2RetId = (string) $t2Ret->json('data.return.id');
        $this->postJson("/api/v1/order-returns/{$t2RetId}/review", ['decision' => 'approve'])->assertOk();
        $this->postJson("/api/v1/order-returns/{$t2RetId}/inspect-refund", [
            'refund_method' => 'none',
        ])->assertOk()
            ->assertJsonPath('data.return.status', 'closed')
            ->assertJsonPath('data.return.refund_status', 'none')
            ->assertJsonPath('data.return.refund_amount_paise', 0);
    }
}
