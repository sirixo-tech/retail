<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Support\OnlineReturnPolicyService;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Modules\Pos\Services\PinPolicyService;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\PlatformConfig;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Tests\TestCase;

class ProductionAuditBackendFixesTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
    }

    private function bootStore(string $slug, string $ownerEmail = 'owner@audit.test', ?string $businessName = null): array
    {
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Audit Owner',
            'email' => $ownerEmail,
            'password' => 'OwnerPass#123',
            'business_name' => $businessName ?? ('Audit Mart '.$slug),
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ], null);

        $tenantId = (string) $tenant->id;
        $owner = User::query()->where('email', $ownerEmail)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        /** @var Store $store */
        $store = app(TenantContext::class)->withoutTenantScope(
            fn () => Store::withoutGlobalScopes()->where('tenant_id', $tenantId)->firstOrFail()
        );
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($store, $slug): void {
            $store->update([
                'public_slug' => $slug,
                'status' => 'active',
                'accepts_online_orders' => true,
                'timezone' => 'Asia/Kolkata',
                'default_gst_bps' => 1800,
                'gst_pricing_mode' => 'inclusive',
                'state_code' => '29',
                'lat' => 12.9716,
                'lng' => 77.5946,
                'settings' => array_replace_recursive(is_array($store->settings) ? $store->settings : [], [
                    'pos' => [
                        'requireOpenShift' => true,
                        'enableDiscount' => true,
                    ],
                    'online_store' => [
                        'basics' => [
                            'enabled' => true,
                            'guestCheckout' => true,
                            'phoneSignIn' => true,
                            'storeName' => 'Audit Store '.$slug,
                            'storeUrlPath' => $slug,
                        ],
                        'loyalty' => [
                            'enabled' => true,
                            'onlineEnabled' => true,
                            'posEnabled' => true,
                            'redeemPaisePerPoint' => 100,
                            'minRedeemPoints' => 1,
                        ],
                        'returns' => [
                            'enabled' => true,
                            'returnWindowDays' => 7,
                            'allowedRequestTypes' => ['return_refund', 'refund_only'],
                            'allowedRefundMethods' => ['store_wallet', 'original_gateway', 'upi'],
                            'eligibleOrderStatuses' => ['delivered', 'picked_up', 'completed'],
                        ],
                    ],
                ]),
            ]);
        });

        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $store): void {
            DB::table('delivery_zones')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'pincode' => '560038',
                'charge_paise' => 3000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            if (! DB::table('invoice_series')->where('store_id', $store->id)->exists()) {
                DB::table('invoice_series')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'prefix' => 'INV',
                    'next_number' => 1,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });

        return [
            'owner' => $owner,
            'tenant_id' => $tenantId,
            'store' => $store->fresh(),
            'store_id' => (string) $store->id,
            'slug' => $slug,
        ];
    }

    private function createItem(string $tenantId, string $storeId, string $sku, string $name, int $pricePaise, int $gstBps = 500, int $cessBps = 0, float $stock = 50.0): string
    {
        return app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $storeId, $sku, $name, $pricePaise, $gstBps, $cessBps, $stock): string {
            $itemId = (string) Str::uuid7();
            DB::table('store_items')->insert([
                'id' => $itemId,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'sku' => $sku,
                'name_override' => $name,
                'gst_bps' => $gstBps,
                'cess_bps' => $cessBps,
                'cost_paise' => (int) round($pricePaise * 0.6),
                'status' => 'active',
                'online_visible' => true,
                'is_available' => true,
                'track_stock' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $priceListId = DB::table('price_lists')->where('tenant_id', $tenantId)->where('is_default', true)->value('id');
            if (! $priceListId) {
                $priceListId = (string) Str::uuid7();
                DB::table('price_lists')->insert([
                    'id' => $priceListId,
                    'tenant_id' => $tenantId,
                    'name' => 'Default',
                    'is_default' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $itemId,
                'price_list_id' => (string) $priceListId,
                'mrp_paise' => $pricePaise,
                'selling_price_paise' => $pricePaise,
                'starts_at' => now()->subDay(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $storeId,
                'store_item_id' => $itemId,
                'on_hand' => $stock,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $itemId;
        });
    }

    private function createStaffWithPermissions(string $tenantId, string $storeId, string $email, string $roleName, array $permissions): array
    {
        $user = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => ucfirst($roleName).' Staff',
            'email' => $email,
            'phone_e164' => '+9198'.random_int(10000000, 99999999),
            'password' => Hash::make('StaffPass#123'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        $staffId = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $storeId, $user, $staffId, $roleName, $permissions): void {
            DB::table('staff_profiles')->insert([
                'id' => $staffId,
                'tenant_id' => $tenantId,
                'user_id' => $user->id,
                'display_name' => $user->name,
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $roleId = DB::table('roles')
                ->where('tenant_id', $tenantId)
                ->where('name', $roleName)
                ->value('id');
            if (! $roleId) {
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

            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => (string) $roleId,
                'model_type' => User::class,
                'model_id' => $user->id,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $token = $user->createToken('test-staff', array_merge($permissions, ['tenant:'.$tenantId, 'store:'.$storeId]), now()->addDay())->plainTextToken;

        return ['user' => $user, 'staff_id' => $staffId, 'token' => $token];
    }

    private function createDriver(string $tenantId, string $storeId, string $email, string $phone10): array
    {
        $staff = $this->createStaffWithPermissions($tenantId, $storeId, $email, 'delivery', ['orders.view', 'orders.delivery']);
        $staff['user']->update(['phone_e164' => '+91'.$phone10]);

        $authRes = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => $email,
            'password' => 'StaffPass#123',
        ])->assertOk();

        return [
            'user' => $staff['user'],
            'staff_id' => $staff['staff_id'],
            'token' => (string) $authRes->json('data.driver_token'),
            'expires_at' => $authRes->json('data.expires_at'),
        ];
    }

    private function pairPosTerminal(array $ctx, string $code = 'POS1'): array
    {
        $ownerToken = $ctx['owner']->createToken('owner', ['*', 'tenant:'.$ctx['tenant_id']], now()->addDay())->plainTextToken;
        $termRes = $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/terminals", [
                'name' => 'Counter '.$code,
                'code' => $code,
                'kind' => 'pos',
            ])->assertCreated();
        $terminalId = (string) $termRes->json('data.id');

        $genRes = $this->postJson('/api/v1/public/terminal-pairings')->assertOk();
        $code6 = (string) $genRes->json('data.raw_code');
        $pollToken = (string) $genRes->json('data.token');

        $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/terminals/{$terminalId}/pair", [
                'code' => $code6,
                'device_name' => 'Audit POS Tablet',
            ])->assertOk();

        $claimRes = $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $code6,
            'token' => $pollToken,
            'device_name' => 'Audit POS Tablet',
            'platform' => 'android',
        ])->assertOk();

        return [
            'terminal_id' => $terminalId,
            'token' => (string) $claimRes->json('data.token'),
            'expires_at' => $claimRes->json('data.expires_at'),
            'owner_token' => $ownerToken,
        ];
    }

    /**
     * F-01: Unverified GlobalShopper register & PUT /shopper/me MUST NOT hijack existing tenant customers/orders/OTP.
     */
    public function test_f01_unverified_global_shopper_cannot_hijack_existing_tenant_customer_or_orders(): void
    {
        $ctx = $this->bootStore('f01-mart', 'owner.f01@audit.test');
        $itemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'F01-SKU', 'Victim Basmati', 45000);

        // Victim already has a tenant customer profile & an existing order with wallet/loyalty balance
        $victimCustId = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx, $victimCustId): void {
            DB::table('customers')->insert([
                'id' => $victimCustId,
                'tenant_id' => $ctx['tenant_id'],
                'name' => 'Victim Priya',
                'phone_e164' => '+919900112233',
                'email' => 'victim.priya@example.com',
                'loyalty_points' => 500,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $victimOrderRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Victim Priya',
            'customer_phone' => '9900112233',
            'address' => '12 MG Road',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $victimOrderId = (string) $victimOrderRes->json('data.id');

        // Attacker registers with victim's phone WITHOUT verifying SMS OTP
        $attackerReg = $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Attacker Mallik',
            'email' => 'attacker.f01@example.com',
            'password' => 'AttackPass#2026',
            'phone' => '9900112233',
        ])->assertCreated();
        $attackerToken = (string) $attackerReg->json('data.token');
        $attackerReg->assertJsonPath('data.shopper.phone_verified', false);

        // 1. Attacker hitting /customer/me gets an isolated customer UUID — NOT victim's customer or 500 loyalty points!
        $meRes = $this->withToken($attackerToken)
            ->getJson("/api/v1/public/stores/{$ctx['slug']}/customer/me")
            ->assertOk();
        $this->assertNotSame($victimCustId, (string) $meRes->json('data.customer.id'));
        $this->assertSame(0, (int) $meRes->json('data.customer.loyalty_points'));

        // 2. Attacker calling /shopper/orders MUST NOT see victim's order!
        $ordersRes = $this->withToken($attackerToken)
            ->getJson('/api/v1/public/shopper/orders')
            ->assertOk();
        $seenIds = collect($ordersRes->json('data.orders'))->pluck('id')->all();
        $this->assertNotContains($victimOrderId, $seenIds);

        // 3. Attacker calling PUT /shopper/me trying to switch phone without OTP -> 422 auth.otp_required
        $this->withToken($attackerToken)
            ->putJson('/api/v1/public/shopper/me', [
                'name' => 'Attacker Mallik',
                'phone' => '9900119999',
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'auth.otp_required');

        // 4. Attacker calling PUT /shopper/me trying to hijack victim's tenant customer email -> 409 conflict.email_in_use
        $this->withToken($attackerToken)
            ->putJson('/api/v1/public/shopper/me', [
                'name' => 'Attacker Mallik',
                'email' => 'victim.priya@example.com',
            ])->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.email_in_use');
    }

    /**
     * F-02: Email-only Customer Portal customer with empty/null phone MUST NOT dump cross-tenant customers.
     */
    public function test_f02_customer_portal_empty_phone_cannot_dump_cross_tenant_customers(): void
    {
        $ctxA = $this->bootStore('f02-store-a', 'owner.f02a@audit.test');
        $ctxB = $this->bootStore('f02-store-b', 'owner.f02b@audit.test');

        $emailOnlyCustA = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($ctxA['tenant_id'], function () use ($ctxA, $emailOnlyCustA): void {
            DB::table('customers')->insert([
                'id' => $emailOnlyCustA,
                'tenant_id' => $ctxA['tenant_id'],
                'name' => 'Email Only Shopper',
                'phone_e164' => null,
                'email' => 'nophone@tenant-a.test',
                'portal_password_hash' => Hash::make('PortalPass#123'),
                'loyalty_points' => 10,
                'khata_balance_paise' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $secretCustB = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($ctxB['tenant_id'], function () use ($ctxB, $secretCustB): void {
            DB::table('customers')->insert([
                'id' => $secretCustB,
                'tenant_id' => $ctxB['tenant_id'],
                'name' => 'Confidential Tenant B VIP',
                'phone_e164' => '+919111222333',
                'email' => 'vip@tenant-b.test',
                'loyalty_points' => 9999,
                'khata_balance_paise' => 500000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $loginRes = $this->postJson('/api/v1/customer-portal/login', [
            'email' => 'nophone@tenant-a.test',
            'password' => 'PortalPass#123',
            'store_slug' => $ctxA['slug'],
        ])->assertOk();
        $portalToken = (string) $loginRes->json('data.token');

        $dashRes = $this->withHeaders(['X-Customer-Portal-Token' => $portalToken])
            ->getJson('/api/v1/customer-portal/dashboard')
            ->assertOk();

        $accounts = $dashRes->json('data.accounts');
        $this->assertCount(1, $accounts);
        $this->assertSame($emailOnlyCustA, (string) $accounts[0]['customer_id']);
        $this->assertSame($ctxA['tenant_id'], (string) $accounts[0]['tenant_id']);
        $this->assertNotContains($secretCustB, array_column($accounts, 'customer_id'));
    }

    /**
     * F-03 & F-08: Offline /sales/sync blocks unauthorized ₹0 price tampering AND allows 'other' tender method.
     */
    public function test_f03_offline_sync_rejects_unauthorized_price_override_and_allows_other_payment_method(): void
    {
        $ctx = $this->bootStore('f03-mart', 'owner.f03@audit.test');
        $itemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'F03-GOLD', 'Premium Ghee 1L', 85000);
        $cashier = $this->createStaffWithPermissions($ctx['tenant_id'], $ctx['store_id'], 'cashier.f03@audit.test', 'cashier', ['pos.sell', 'pos.shift']);

        $this->withToken($cashier['token'])
            ->postJson("/api/v1/stores/{$ctx['store_id']}/shifts/open", ['opening_cash_paise' => 50000])
            ->assertCreated();

        $tamperedUuid = (string) Str::uuid7();
        $otherMethodUuid = (string) Str::uuid7();

        $syncRes = $this->withToken($cashier['token'])
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales/sync", [
                'sales' => [
                    [
                        'client_uuid' => $tamperedUuid,
                        'cash_tender_paise' => 0,
                        'lines' => [
                            ['store_item_id' => $itemId, 'qty' => 1, 'unit_price_paise' => 0, 'price_reason' => 'freebie'],
                        ],
                    ],
                    [
                        'client_uuid' => $otherMethodUuid,
                        'cash_tender_paise' => 0,
                        'payments' => [
                            ['method' => 'other', 'amount_paise' => 85000],
                        ],
                        'lines' => [
                            ['store_item_id' => $itemId, 'qty' => 1],
                        ],
                    ],
                ],
            ])->assertOk();

        $syncRes->assertJsonPath('data.synced_count', 1)
            ->assertJsonPath('data.rejected_count', 1);

        $results = collect($syncRes->json('data.results'))->keyBy('client_uuid');
        $this->assertSame('rejected', $results[$tamperedUuid]['status']);
        $this->assertSame('permission.price_override_denied', $results[$tamperedUuid]['rejection_code']);
        $this->assertSame('synced', $results[$otherMethodUuid]['status']);

        $offlineRow = app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('offline_sales')->where('client_uuid', $tamperedUuid)->first()
        );
        $this->assertSame('rejected', $offlineRow->status);
        $this->assertNull($offlineRow->sale_id);
        $this->assertSame('permission.price_override_denied', $offlineRow->rejection_code);
    }

    /**
     * F-04 & F-09: Counter sale cancellation via /orders/{saleId}/cancel enforces pos.void & PIN policy,
     * AND IdempotencyMiddleware does NOT cache 401 auth.pin_required responses.
     */
    public function test_f04_and_f09_cancel_counter_sale_enforces_pos_void_and_idempotency_never_caches_401(): void
    {
        $ctx = $this->bootStore('f04-mart', 'owner.f04@audit.test');
        $itemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'F04-SKU', 'Coffee Tin', 20000);
        $cashier = $this->createStaffWithPermissions($ctx['tenant_id'], $ctx['store_id'], 'cashier.f04@audit.test', 'cashier', ['pos.sell', 'pos.shift', 'orders.manage']);
        $terminal = $this->pairPosTerminal($ctx, 'P04');

        // Enable supervisor PIN policy for voids
        $settings = is_array($ctx['store']->settings) ? $ctx['store']->settings : [];
        $settings['tenant']['requirePinForVoid'] = true;
        $settings['pos']['supervisor_pin_hash'] = Hash::make('2468');
        $ctx['store']->update(['settings' => $settings]);

        $this->withToken($terminal['owner_token'])
            ->postJson("/api/v1/stores/{$ctx['store_id']}/shifts/open", ['opening_cash_paise' => 10000])
            ->assertCreated();

        $saleRes = $this->withToken($cashier['token'])
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 20000,
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])->assertCreated();
        $saleId = (string) $saleRes->json('data.id');

        // 1. Plain pos.sell + orders.manage cashier CANNOT cancel counter sale (missing pos.void) -> 403
        $this->withToken($cashier['token'])
            ->postJson("/api/v1/orders/{$saleId}/cancel", ['reason' => 'Unauthorized void'])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');

        // 2. Paired TerminalDevice token CANNOT cancel counter sale -> 403
        $this->withToken($terminal['token'])
            ->postJson("/api/v1/orders/{$saleId}/cancel", ['reason' => 'Device void attempt'])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');

        // 3. Owner calling /sales/{id}/void WITH Idempotency-Key but WITHOUT PIN -> 401 auth.pin_required
        $idemKey = 'void-retry-'.Str::uuid7();
        $this->withToken($terminal['owner_token'])
            ->withHeader('Idempotency-Key', $idemKey)
            ->postJson("/api/v1/sales/{$saleId}/void", ['reason' => 'Customer changed mind'])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.pin_required');

        // 4. Retrying with EXACT SAME Idempotency-Key + Supervisor PIN MUST succeed (F-09: 401 was NOT cached!)
        $this->withToken($terminal['owner_token'])
            ->withHeader('Idempotency-Key', $idemKey)
            ->withHeader('X-Cashier-Pin', '2468')
            ->postJson("/api/v1/sales/{$saleId}/void", ['reason' => 'Customer changed mind'])
            ->assertOk()
            ->assertJsonPath('data.status', 'voided');

        // 5. Verify PIN policy is also enforced on /orders/{saleId2}/cancel for owner
        $this->flushHeaders();
        $sale2Id = (string) $this->withToken($cashier['token'])
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 20000,
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])->assertCreated()->json('data.id');

        $this->flushHeaders();
        $this->withToken($terminal['owner_token'])
            ->postJson("/api/v1/orders/{$sale2Id}/cancel", ['reason' => 'Missing pin'])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.pin_required');

        $this->withToken($terminal['owner_token'])
            ->withHeader('X-Cashier-Pin', '2468')
            ->postJson("/api/v1/orders/{$sale2Id}/cancel", ['reason' => 'Authorized cancel'])
            ->assertOk()
            ->assertJsonPath('data.status', 'cancelled');
    }

    /**
     * F-05, F-18, F-19, F-40, F-41: Driver hijack block, server-side COD ledger, token refresh 60s grace,
     * forward-only OTP preservation, fleet stop regression guard, tips in earnings, directions optimize=false.
     */
    public function test_f05_f18_f19_f40_f41_driver_security_cod_ledger_grace_window_and_idempotency(): void
    {
        $ctx = $this->bootStore('f05-mart', 'owner.f05@audit.test');
        $itemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'F05-ITEM', 'Organic Honey', 50000);
        $driver = $this->createDriver($ctx['tenant_id'], $ctx['store_id'], 'driver.f05@audit.test', '9845100200');
        $this->assertNotEmpty($driver['expires_at']);

        // Place an unpaid COD delivery order with tip = 2500
        $orderRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Riya COD',
            'customer_phone' => '9876540001',
            'address' => '44 Indiranagar',
            'pincode' => '560038',
            'tip_paise' => 2500,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $orderId = (string) $orderRes->json('data.id');
        $orderNumber = (string) $orderRes->json('data.number');
        $trackToken = (string) $orderRes->json('data.tracking_token');
        $expectedTotalPaise = (int) $orderRes->json('data.total_paise'); // 50000 + 3000 + 2500 = 55500

        // F-05: Unassigned driver CANNOT hijack a 'placed' order via /status -> 403 auth.forbidden
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", ['status' => 'out_for_delivery'])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.forbidden');

        // Move order to 'ready', driver accepts via /accept
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($orderId): void {
            DB::table('orders')->where('id', $orderId)->update(['status' => 'ready', 'updated_at' => now()]);
        });
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/accept")
            ->assertOk();

        // Mark out_for_delivery -> captures original OTP hash
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", ['status' => 'out_for_delivery'])
            ->assertOk();
        $firstOtpHash = (string) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('deliveries')->where('order_id', $orderId)->value('otp_hash')
        );

        // F-19: Replaying out_for_delivery MUST be idempotent and preserve exact otp_hash!
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", ['status' => 'out_for_delivery'])
            ->assertOk();
        $secondOtpHash = (string) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('deliveries')->where('order_id', $orderId)->value('otp_hash')
        );
        $this->assertSame($firstOtpHash, $secondOtpHash);

        // Get OTP via verified tracking token
        $otp = (string) $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackToken,
        ])->assertOk()->json('data.delivery_otp_hint');

        // F-05: Driver attempts COD cash theft by sending cod_collected_paise: 0 -> server MUST ignore and book full total_paise!
        $deliverRes = $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'delivered',
                'otp' => $otp,
                'cod_collected_paise' => 0,
            ])->assertOk();
        $deliverRes->assertJsonPath('data.cod_collected_paise', $expectedTotalPaise);

        $codLedgerAmt = (int) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('rider_earnings_ledger')->where('order_id', $orderId)->where('entry_type', 'cod_collected')->value('amount_paise')
        );
        $this->assertSame($expectedTotalPaise, $codLedgerAmt);

        // F-05b: Already-paid COD order (payment_status = 'captured') books ₹0 COD debt (no phantom debt)
        $prepaidCodRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Already Paid Customer',
            'customer_phone' => '9876540002',
            'address' => '45 Indiranagar',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $paidOrderId = (string) $prepaidCodRes->json('data.id');
        $paidOrderNum = (string) $prepaidCodRes->json('data.number');
        $paidTrackTok = (string) $prepaidCodRes->json('data.tracking_token');

        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($paidOrderId): void {
            DB::table('orders')->where('id', $paidOrderId)->update(['status' => 'ready', 'payment_status' => 'captured', 'updated_at' => now()]);
        });
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])->postJson("/api/v1/driver-pwa/orders/{$paidOrderId}/accept")->assertOk();
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])->postJson("/api/v1/driver-pwa/orders/{$paidOrderId}/status", ['status' => 'out_for_delivery'])->assertOk();
        $paidOtp = (string) $this->postJson('/api/v1/public/orders/track', ['number' => $paidOrderNum, 'tracking_token' => $paidTrackTok])->assertOk()->json('data.delivery_otp_hint');
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/orders/{$paidOrderId}/status", ['status' => 'delivered', 'otp' => $paidOtp])
            ->assertOk()
            ->assertJsonPath('data.cod_collected_paise', 0);

        $phantomCod = app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('rider_earnings_ledger')->where('order_id', $paidOrderId)->where('entry_type', 'cod_collected')->exists()
        );
        $this->assertFalse($phantomCod);

        // F-41: Feed statistics.earnings_paise includes delivery_fee + tip_paise; ledger summary ignores voided rows
        $feedRes = $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $this->assertSame(2500, (int) $feedRes->json('data.statistics.tips_paise'));
        $this->assertSame(
            (int) $feedRes->json('data.statistics.delivery_fees_paise') + 2500,
            (int) $feedRes->json('data.statistics.earnings_paise'),
        );

        // F-41: Directions defaults optimize = false (preserves [store, customer] order without reordering)
        $dirRes = $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson('/api/v1/driver-pwa/directions', [
                'origin_lat' => 12.9716,
                'origin_lng' => 77.5946,
                'stops' => [
                    ['lat' => 13.0500, 'lng' => 77.6500],
                    ['lat' => 12.9720, 'lng' => 77.5950],
                ],
            ])->assertOk();
        $this->assertSame([0, 1], $dirRes->json('data.ordered_indices'));

        // F-18: Driver token refresh is idempotent within 60s and grants 60s grace window on superseded token
        $oldDriverToken = $driver['token'];
        $ref1 = $this->withHeader('Authorization', 'Bearer '.$oldDriverToken)->postJson('/api/v1/driver-pwa/token/refresh')->assertOk();
        $ref2 = $this->withHeader('Authorization', 'Bearer '.$oldDriverToken)->postJson('/api/v1/driver-pwa/token/refresh')->assertOk();
        $this->assertSame((string) $ref1->json('data.token'), (string) $ref2->json('data.token'));
        $this->withHeader('Authorization', 'Bearer '.$oldDriverToken)->getJson('/api/v1/driver-pwa/me')->assertOk();

        $this->travel(61)->seconds();
        $this->withHeader('Authorization', 'Bearer '.$oldDriverToken)->getJson('/api/v1/driver-pwa/me')->assertStatus(401);
        $this->withHeader('Authorization', 'Bearer '.(string) $ref1->json('data.token'))->getJson('/api/v1/driver-pwa/me')->assertOk();
    }

    /**
     * F-10, F-11, F-17, F-29: Shift close with empty denominations [], reject order refunds wallet + releases coupon,
     * unified signed invoice_url downloads 200 PDF, POS orders.pick RBAC & out_for_delivery -> ready recall.
     */
    public function test_f10_f11_f17_f29_shift_close_reject_refund_invoice_pdf_and_recall(): void
    {
        $ctx = $this->bootStore('f10-mart', 'owner.f10@audit.test');
        $itemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'F10-SKU', 'Dry Fruits Box', 40000, 500, 0, 10.0);
        $ownerToken = $ctx['owner']->createToken('owner', ['*', 'tenant:'.$ctx['tenant_id']], now()->addDay())->plainTextToken;
        $posCashier = $this->createStaffWithPermissions($ctx['tenant_id'], $ctx['store_id'], 'pick.f29@audit.test', 'cashier', ['pos.sell', 'pos.shift']);

        // F-10: Open and close shift with empty denominations: []
        $this->withToken($ownerToken)->postJson("/api/v1/stores/{$ctx['store_id']}/shifts/open", ['opening_cash_paise' => 50000])->assertCreated();
        $this->withToken($ownerToken)->postJson("/api/v1/stores/{$ctx['store_id']}/shifts/close", [
            'actual_cash_paise' => 50000,
            'denominations' => [],
        ])->assertOk()->assertJsonPath('data.status', 'closed');

        // Enable wallet tender + create coupon + verified global shopper with wallet balance
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx): void {
            \App\Support\TenantSettings::merge($ctx['tenant_id'], ['wallet_tender_enabled' => true]);
            DB::table('coupons')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ctx['tenant_id'],
                'code' => 'REJECT50',
                'kind' => 'fixed',
                'value' => 50,
                'status' => 'active',
                'max_redemptions' => 10,
                'redeemed_count' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $otpReq = $this->postJson('/api/v1/public/shopper/otp/request', ['phone' => '9876501122'])->assertOk();
        $shopperVerify = $this->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => '9876501122',
            'otp' => (string) $otpReq->json('data.dev_otp'),
            'name' => 'Kiran Wallet',
        ])->assertOk();
        $gssToken = (string) $shopperVerify->json('data.token');

        $custId = (string) $this->withToken($gssToken)
            ->getJson("/api/v1/public/stores/{$ctx['slug']}/customer/me")
            ->assertOk()
            ->json('data.customer.id');

        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx, $custId): void {
            DB::table('customer_wallets')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ctx['tenant_id'],
                'customer_id' => $custId,
                'balance_paise' => 200000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $orderRes = $this->withToken($gssToken)
            ->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
                'fulfillment' => 'delivery',
                'payment_method' => 'wallet',
                'coupon_code' => 'REJECT50',
                'customer_name' => 'Kiran Wallet',
                'customer_phone' => '9876501122',
                'address' => '77 Koramangala',
                'pincode' => '560038',
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])->assertCreated();
        $orderId = (string) $orderRes->json('data.id');
        $orderNumber = (string) $orderRes->json('data.number');
        $trackToken = (string) $orderRes->json('data.tracking_token');

        // F-17: Signed invoice_url from BOTH /shopper/orders AND /public/orders/track downloads HTTP 200 %PDF-
        $shopperOrders = $this->withToken($gssToken)->getJson('/api/v1/public/shopper/orders')->assertOk();
        $shopperInvoiceUrl = (string) collect($shopperOrders->json('data.orders'))->firstWhere('id', $orderId)['invoice_url'];
        $pdf1 = $this->get($shopperInvoiceUrl)->assertOk();
        $this->assertStringStartsWith('%PDF-', (string) $pdf1->getContent());

        $trackRes = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackToken,
        ])->assertOk();
        $trackInvoiceUrl = (string) $trackRes->json('data.invoice_url');
        $pdf2 = $this->get($trackInvoiceUrl)->assertOk();
        $this->assertStringStartsWith('%PDF-', (string) $pdf2->getContent());

        // F-11: Transitioning to 'rejected' delegates through CancelOrderOrSale -> refunds wallet + releases coupon!
        $this->withToken($ownerToken)
            ->postJson("/api/v1/orders/{$orderId}/transitions", [
                'to' => 'rejected',
                'reason' => 'Item damaged in store',
            ])->assertOk()
            ->assertJsonPath('data.status', 'rejected')
            ->assertJsonPath('data.refund_status', 'refunded');

        $walletAfterReject = (int) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('customer_wallets')->where('customer_id', $custId)->value('balance_paise')
        );
        $this->assertSame(200000, $walletAfterReject);
        $couponCount = (int) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('coupons')->where('code', 'REJECT50')->value('redeemed_count')
        );
        $this->assertSame(0, $couponCount);

        // F-29: pos.sell cashier can pick order line, AND out_for_delivery -> ready recall works & clears OTP
        $order2Res = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Recall Test',
            'customer_phone' => '9876502233',
            'address' => '88 HSR Layout',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $order2Id = (string) $order2Res->json('data.id');
        $line2Id = (string) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('order_lines')->where('order_id', $order2Id)->value('id')
        );

        $this->withToken($posCashier['token'])
            ->postJson("/api/v1/orders/{$order2Id}/lines/{$line2Id}/pick", ['result' => 'picked'])
            ->assertOk();

        foreach (['accepted', 'packing', 'ready', 'out_for_delivery'] as $step) {
            $this->withToken($ownerToken)->postJson("/api/v1/orders/{$order2Id}/transitions", ['to' => $step])->assertOk();
        }
        $this->withToken($ownerToken)
            ->postJson("/api/v1/orders/{$order2Id}/transitions", ['to' => 'ready', 'reason' => 'Driver flat tire'])
            ->assertOk()
            ->assertJsonPath('data.status', 'ready');

        $otpAfterRecall = app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('deliveries')->where('order_id', $order2Id)->value('otp_hash')
        );
        $this->assertSame('', (string) $otpAfterRecall);
    }

    /**
     * F-20 & F-23: Carbon 3 sliding expiry, POS TerminalDevice token refresh with 60s grace,
     * login/PIN expires_at, and Sign in with Apple JWT RS256 verification against Apple JWKS.
     */
    public function test_f20_and_f23_sliding_expiry_terminal_refresh_and_apple_sign_in(): void
    {
        $ctx = $this->bootStore('f20-mart', 'owner.f20@audit.test');
        $terminal = $this->pairPosTerminal($ctx, 'P20');
        $this->assertNotEmpty($terminal['expires_at']);

        // F-20: POS TerminalDevice token refresh rotates token with 60s grace window
        $oldTermToken = $terminal['token'];
        $refresh1 = $this->withToken($oldTermToken)->postJson('/api/v1/pos/terminal/token/refresh')->assertOk();
        $newTermToken = (string) $refresh1->json('data.token');
        $this->assertNotSame($oldTermToken, $newTermToken);
        $this->assertNotEmpty($refresh1->json('data.expires_at'));

        // Old token still works within 60s grace window
        $this->withToken($oldTermToken)->getJson("/api/v1/pos/terminals/{$terminal['terminal_id']}/security")->assertOk();
        // After 61s old token expires (401), new token stays valid (200)
        $this->travel(61)->seconds();
        $this->withToken($oldTermToken)->getJson("/api/v1/pos/terminals/{$terminal['terminal_id']}/security")->assertStatus(401);
        $this->withToken($newTermToken)->getJson("/api/v1/pos/terminals/{$terminal['terminal_id']}/security")->assertOk();

        // F-20: POS tokenLogin returns ISO-8601 UTC expires_at
        $loginRes = $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => 'owner.f20@audit.test',
            'password' => 'OwnerPass#123',
        ])->assertOk();
        $this->assertNotEmpty($loginRes->json('data.expires_at'));

        // F-20: Carbon 3 sliding expiry extends global_shopper_sessions.expires_at when last_used_at > 5 min ago
        $regRes = $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Sliding Shopper',
            'email' => 'sliding.f20@example.com',
            'password' => 'SlidePass#2026',
        ])->assertCreated();
        $gssToken = (string) $regRes->json('data.token');
        $hash = hash('sha256', $gssToken);
        $initialExpiry = now()->addDays(10);
        DB::table('global_shopper_sessions')->where('token_hash', $hash)->update([
            'last_used_at' => now()->subMinutes(15),
            'expires_at' => $initialExpiry,
        ]);
        $this->withToken($gssToken)->getJson('/api/v1/public/shopper/me')->assertOk();
        $updatedExpiry = Carbon::parse((string) DB::table('global_shopper_sessions')->where('token_hash', $hash)->value('expires_at'));
        $this->assertTrue($updatedExpiry->greaterThan($initialExpiry->copy()->addDays(10)));

        // F-23: Sign in with Apple JWT verification against RSA JWKS
        config()->set('services.apple.enabled', true);
        config()->set('services.apple.client_id', 'com.selfx.shop.user_app');
        Cache::forget('apple_auth_jwks:v1');

        $this->getJson('/api/v1/public/shopper/auth/config')
            ->assertOk()
            ->assertJsonPath('data.apple_login_enabled', true);

        $rsaKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $details = openssl_pkey_get_details($rsaKey);
        $b64url = static fn (string $bin): string => rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
        $jwk = [
            'kty' => 'RSA',
            'kid' => 'apple-test-kid-1',
            'use' => 'sig',
            'alg' => 'RS256',
            'n' => $b64url($details['rsa']['n']),
            'e' => $b64url($details['rsa']['e']),
        ];

        Http::fake([
            'https://appleid.apple.com/auth/keys' => Http::response(['keys' => [$jwk]], 200),
        ]);

        $makeAppleJwt = static function (array $claims) use ($rsaKey, $b64url): string {
            $header = $b64url(json_encode(['alg' => 'RS256', 'kid' => 'apple-test-kid-1', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
            $payload = $b64url(json_encode($claims, JSON_THROW_ON_ERROR));
            $sig = '';
            openssl_sign("{$header}.{$payload}", $sig, $rsaKey, OPENSSL_ALGO_SHA256);

            return "{$header}.{$payload}.".$b64url($sig);
        };

        $validJwt = $makeAppleJwt([
            'iss' => 'https://appleid.apple.com',
            'aud' => 'com.selfx.shop.user_app',
            'exp' => time() + 600,
            'sub' => '001234.abcdef123456.7890',
            'email' => 'apple.user@privaterelay.appleid.com',
            'email_verified' => 'true',
        ]);

        $appleRes = $this->postJson('/api/v1/public/shopper/auth/apple', [
            'identity_token' => $validJwt,
            'name' => 'Aarav Apple',
        ])->assertOk();
        $this->assertStringStartsWith('gss_', (string) $appleRes->json('data.token'));
        $appleRes->assertJsonPath('data.shopper.apple_linked', true)
            ->assertJsonPath('data.shopper.email_verified', true);

        // Wrong audience is strictly rejected 401
        $badAudJwt = $makeAppleJwt([
            'iss' => 'https://appleid.apple.com',
            'aud' => 'com.evil.other_app',
            'exp' => time() + 600,
            'sub' => '001234.evil',
        ]);
        $this->postJson('/api/v1/public/shopper/auth/apple', ['identity_token' => $badAudJwt])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.apple_invalid');
    }

    /**
     * F-21 & F-32: ReturnSale caps over-refund on loyalty-discounted sales; OrderReturnController includes
     * exclusive GST + Cess; CompleteCashSale preserves 0% exempt GST, extracts inclusive Cess inside MRP,
     * respects composition dealer gate, and /items exposes cess_bps.
     */
    public function test_f21_and_f32_returns_tax_cess_exempt_composition_and_bootstrap_accuracy(): void
    {
        $this->assertContains('idempotency_keys', RlsHelper::NULLABLE_TENANT_TABLES);

        $ctx = $this->bootStore('f32-mart', 'owner.f32@audit.test');
        $ownerToken = $ctx['owner']->createToken('owner', ['*', 'tenant:'.$ctx['tenant_id']], now()->addDay())->plainTextToken;

        // 1. Store has default_gst_bps = 1800, inclusive mode.
        // Exempt item has gst_bps = 0, cess_bps = 0; Aerated drink has gst_bps = 2800, cess_bps = 1200.
        $exemptItemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'EXEMPT-MILK', 'Fresh Milk 1L', 10000, 0, 0);
        $cessItemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'SODA-28-12', 'Aerated Soda', 14000, 2800, 1200);

        // /stores/{store}/items exposes cess_bps and effective tax fields
        $itemsRes = $this->withToken($ownerToken)
            ->getJson("/api/v1/stores/{$ctx['store_id']}/items")
            ->assertOk();
        $cessItemPayload = collect($itemsRes->json('data'))->firstWhere('id', $cessItemId);
        $this->assertSame(1200, (int) $cessItemPayload['cess_bps']);
        $this->assertSame(2800, (int) $cessItemPayload['effective_gst_bps']);
        $this->assertSame(1200, (int) $cessItemPayload['effective_cess_bps']);

        $this->withToken($ownerToken)->postJson("/api/v1/stores/{$ctx['store_id']}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        // 2. POS sale of 0% exempt item -> MUST NOT fall back to store.default_gst_bps (1800)!
        $exemptSale = $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 15000, // tender ₹150 for ₹100 item -> ₹50 change
                'lines' => [['store_item_id' => $exemptItemId, 'qty' => 1]],
            ])->assertCreated();
        $this->assertSame(0, (int) $exemptSale->json('data.cgst_paise'));
        $this->assertSame(0, (int) $exemptSale->json('data.sgst_paise'));
        $this->assertSame(10000, (int) $exemptSale->json('data.total_paise'));

        // F-32: pos-bootstrap shift cash_sales_paise MUST equal net cash (10000, NOT tender 15000)
        $bootRes = $this->withToken($ownerToken)->getJson("/api/v1/stores/{$ctx['store_id']}/pos-bootstrap")->assertOk();
        $this->assertSame(10000, (int) $bootRes->json('data.active_shift.cash_sales_paise'));

        // 3. POS inclusive sale with 28% GST + 12% Cess at ₹140.00 MRP -> total MUST stay 14000 (Cess extracted inside MRP!)
        $cessSale = $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 14000,
                'lines' => [['store_item_id' => $cessItemId, 'qty' => 1]],
            ])->assertCreated();
        $this->assertSame(14000, (int) $cessSale->json('data.total_paise'));
        $this->assertSame(1200, (int) $cessSale->json('data.cess_paise'));
        $this->assertSame(2800, (int) $cessSale->json('data.cgst_paise') + (int) $cessSale->json('data.sgst_paise'));
        $cessSubtotal = (int) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('sales')->where('id', (string) $cessSale->json('data.id'))->value('subtotal_paise')
        );
        $this->assertSame(10000, $cessSubtotal);

        // 4. Composition dealer -> 0 GST AND 0 Cess!
        $compSettings = is_array($ctx['store']->settings) ? $ctx['store']->settings : [];
        $compSettings['tenant']['isCompositionDealer'] = true;
        $ctx['store']->update(['settings' => $compSettings]);
        $compSale = $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 14000,
                'lines' => [['store_item_id' => $cessItemId, 'qty' => 1]],
            ])->assertCreated();
        $this->assertSame(0, (int) $compSale->json('data.cgst_paise'));
        $this->assertSame(0, (int) $compSale->json('data.cess_paise'));
        $compSettings['tenant']['isCompositionDealer'] = false;
        $ctx['store']->update(['settings' => $compSettings]);

        // 5. F-21: ReturnSale caps credit note strictly at sale.total_paise when post-tax loyalty was redeemed
        $loyalCustId = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx, $loyalCustId): void {
            DB::table('customers')->insert([
                'id' => $loyalCustId,
                'tenant_id' => $ctx['tenant_id'],
                'name' => 'Loyal Buyer',
                'phone_e164' => '+919876599111',
                'loyalty_points' => 50,
                'loyalty_enrolled_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });
        $loyalSale = $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'customer_id' => $loyalCustId,
                'loyalty_points' => 20, // ₹20 off post-tax on ₹100 -> customer pays ₹80 (8000 paise)
                'cash_tender_paise' => 10000,
                'lines' => [['store_item_id' => $exemptItemId, 'qty' => 1]],
            ])->assertCreated();
        $loyalSaleId = (string) $loyalSale->json('data.id');
        $loyalPaidTotal = (int) $loyalSale->json('data.total_paise');
        $this->assertLessThan(10000, $loyalPaidTotal);

        $loyalLineId = (string) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('sale_lines')->where('sale_id', $loyalSaleId)->value('id')
        );
        $retRes = $this->withToken($ownerToken)
            ->postJson("/api/v1/sales/{$loyalSaleId}/returns", [
                'reason' => 'Full return of loyalty-discounted bill',
                'lines' => [['sale_line_id' => $loyalLineId, 'qty' => 1]],
            ])->assertCreated();
        $this->assertSame($loyalPaidTotal, (int) $retRes->json('data.total_paise'));

        // 6. F-21 & F-32: Tax-exclusive online order return includes exclusive GST + Cess; packaging fee uses round()
        $settings = is_array($ctx['store']->settings) ? $ctx['store']->settings : [];
        $settings['online_store']['shipping'] = [
            'enablePackagingFee' => true,
            'packagingFee' => 19.99, // 19.99 * 100 = 1998.999999... -> round() = 1999 (not truncated 1998!)
        ];
        $settings['online_store']['taxSettings'] = ['inclusiveInMrp' => false];
        $ctx['store']->update(['gst_pricing_mode' => 'exclusive', 'settings' => $settings]);

        $exclOrderRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Exclusive Tax Buyer',
            'customer_phone' => '9876548888',
            'address' => '10 Exclusive St',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $cessItemId, 'qty' => 1]], // 14000 + 28% (3920) + 12% cess (1680) = 19600 goods + 3000 del + 1999 pkg
        ])->assertCreated();
        $exclOrderId = (string) $exclOrderRes->json('data.id');
        $exclOrderNum = (string) $exclOrderRes->json('data.number');
        $exclTrackToken = (string) $exclOrderRes->json('data.tracking_token');

        $snap = json_decode((string) app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('orders')->where('id', $exclOrderId)->value('address_snapshot')
        ), true);
        $this->assertSame(1999, (int) ($snap['packaging_fee_paise'] ?? 0));

        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($exclOrderId): void {
            DB::table('orders')->where('id', $exclOrderId)->update([
                'status' => 'delivered',
                'payment_status' => 'captured',
                'delivered_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $rmaRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/orders/{$exclOrderNum}/returns", [
            'tracking_token' => $exclTrackToken,
            'reason_code' => 'Damaged or defective item',
            'customer_notes' => 'Leaking bottle',
            'request_type' => 'return_refund',
            'refund_method' => 'store_wallet',
            'lines' => [['store_item_id' => $cessItemId, 'qty' => 1]],
        ])->assertCreated();
        // Refund MUST include exclusive GST (3920) + Cess (1680): 14000 + 3920 + 1680 = 19600 paise!
        $this->assertSame(19600, (int) $rmaRes->json('data.return.refund_amount_paise'));
    }

    /**
     * F-30, F-31, F-35, F-43, F-48, F-49: Timezone bucketing, FCM Android channel + APNs sound,
     * push token upsert UUID stability, TRUSTED_PROXIES, track OTP gating, terminal PIN current_pin guard,
     * email-only support ticket, PinPolicyService 5-attempt lockout, PortalAuth uniform response + rate limit.
     */
    public function test_f30_f31_f35_f43_f48_f49_hardening_and_operational_fixes(): void
    {
        // F-35: Default trusted_proxies is never wildcard '*'
        $this->assertNotSame('*', config('app.trusted_proxies'));

        // F-49: OnlineReturnPolicyService includes 'picked_up'
        $this->assertContains('picked_up', app(OnlineReturnPolicyService::class)->defaults()['eligibleOrderStatuses']);

        // F-31: FcmHttpV1Service always emits android.notification.channel_id and apns.payload.aps.sound = 'default'
        $rsaKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        openssl_pkey_export($rsaKey, $privatePem);
        Http::fake([
            'https://oauth2.googleapis.com/token' => Http::response(['access_token' => 'fake-fcm-token', 'expires_in' => 3600], 200),
            'https://fcm.googleapis.com/v1/projects/selfx-test/messages:send' => Http::response(['name' => 'projects/selfx-test/messages/1'], 200),
        ]);
        $fcmRes = app(FcmHttpV1Service::class)->sendToToken(
            ['project_id' => 'selfx-test', 'client_email' => 'fcm@selfx-test.iam.gserviceaccount.com', 'private_key' => $privatePem],
            'device-token-abcdef1234567890',
            'Order Update',
            'Out for delivery',
            ['order_id' => 'ord-1'],
        );
        $this->assertTrue($fcmRes['ok']);
        Http::assertSent(function ($request): bool {
            if (! str_contains($request->url(), 'messages:send')) {
                return false;
            }
            $msg = $request['message'] ?? [];

            return ($msg['android']['notification']['channel_id'] ?? null) === 'selfx_general'
                && ($msg['apns']['payload']['aps']['sound'] ?? null) === 'default'
                && ($msg['apns']['payload']['aps']['content-available'] ?? null) === 1;
        });

        // F-31/F-58: PlatformPushController::registerToken preserves existing UUID id & created_at on re-registration
        $ctx = $this->bootStore('f35-mart', 'owner.f35@audit.test');
        $ownerToken = $ctx['owner']->createToken('owner', ['*', 'tenant:'.$ctx['tenant_id']], now()->addDay())->plainTextToken;

        $pushTok = 'fcm-token-stable-uuid-1234567890';
        $this->withToken($ownerToken)->postJson('/api/v1/push/tokens', [
            'token' => $pushTok,
            'platform' => 'android',
        ])->assertCreated();
        $firstRow = DB::table('push_device_tokens')->where('token', $pushTok)->first();

        $this->travel(5)->minutes();
        $this->withToken($ownerToken)->postJson('/api/v1/push/tokens', [
            'token' => $pushTok,
            'platform' => 'ios',
        ])->assertCreated();
        $secondRow = DB::table('push_device_tokens')->where('token', $pushTok)->first();
        $this->assertSame((string) $firstRow->id, (string) $secondRow->id);
        $this->assertSame((string) $firstRow->created_at, (string) $secondRow->created_at);
        $this->assertSame('ios', (string) $secondRow->platform);

        // F-35: Terminal security requires current_pin once a PIN is set
        $terminal = $this->pairPosTerminal($ctx, 'P35');
        $this->withToken($terminal['token'])
            ->patchJson("/api/v1/pos/terminals/{$terminal['terminal_id']}/security", ['pin' => '1122'])
            ->assertOk();
        $this->withToken($terminal['token'])
            ->patchJson("/api/v1/pos/terminals/{$terminal['terminal_id']}/security", ['pin' => '3344'])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.pin_required');

        // F-35: /public/orders/track with bare phone MUST NOT leak raw delivery OTP or driver GPS
        $itemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'F35-ITEM', 'Track Test Item', 12000);
        $orderRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Privacy Buyer',
            'customer_phone' => '9876512345',
            'address' => '11 Private Rd',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $orderId = (string) $orderRes->json('data.id');
        $orderNum = (string) $orderRes->json('data.number');
        $trackToken = (string) $orderRes->json('data.tracking_token');

        foreach (['accepted', 'packing', 'ready', 'out_for_delivery'] as $st) {
            $this->withToken($ownerToken)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => $st])->assertOk();
        }

        // Bare phone lookup -> delivery_otp_hint & invoice_url MUST be null!
        $bareTrack = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNum,
            'phone' => '9876512345',
        ])->assertOk();
        $this->assertNull($bareTrack->json('data.delivery_otp_hint'));
        $this->assertNull($bareTrack->json('data.invoice_url'));

        // Valid tracking_token -> delivery_otp_hint & invoice_url unlocked!
        $tokenTrack = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNum,
            'tracking_token' => $trackToken,
        ])->assertOk();
        $this->assertMatchesRegularExpression('/^\d{6}$/', (string) $tokenTrack->json('data.delivery_otp_hint'));
        $this->assertNotEmpty($tokenTrack->json('data.invoice_url'));

        // F-43: Email-only shopper without phone can open a support ticket & gets last_message_preview
        $ticketRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/support/tickets", [
            'requester_name' => 'Google Shopper',
            'requester_email' => 'google.only@example.com',
            'category' => 'order_issue',
            'subject' => 'Need help with invoice',
            'description' => 'Signed in via Google without phone number.',
        ])->assertCreated();
        $this->assertNotEmpty($ticketRes->json('data.last_message_preview'));

        // F-49: PinPolicyService locks out after 5 failed attempts (even if 6th attempt uses the real PIN!)
        $settings = is_array($ctx['store']->settings) ? $ctx['store']->settings : [];
        $settings['pos']['supervisor_pin_hash'] = Hash::make('7788');
        $ctx['store']->update(['settings' => $settings]);
        $pinSvc = app(PinPolicyService::class);
        RateLimiter::clear('pos_supervisor_pin:'.$ctx['tenant_id'].':'.$ctx['store_id']);
        for ($i = 0; $i < 5; $i++) {
            $this->assertFalse($pinSvc->verify($ctx['store'], '0000'));
        }
        $this->assertTrue($pinSvc->isLocked($ctx['store']));
        $this->assertFalse($pinSvc->verify($ctx['store'], '7788'), 'Real PIN must be rejected while locked out');

        // F-49: PortalAuthController returns uniform 200 for unknown phone & rate-limits after 5 requests
        RateLimiter::clear('portal_otp_req:customer:9000099999');
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/v1/public/portals/otp/request', [
                'portal' => 'customer',
                'identifier' => '9000099999',
                'store_slug' => $ctx['slug'],
            ])->assertOk()->assertJsonPath('data.sent', true);
        }
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'customer',
            'identifier' => '9000099999',
            'store_slug' => $ctx['slug'],
        ])->assertStatus(429);

        // F-30: AggregateDailyMetrics buckets 19:30 UTC (01:00 IST next day) into the IST date
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx, $terminal): void {
            DB::table('sales')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ctx['tenant_id'],
                'store_id' => $ctx['store_id'],
                'counter_id' => $terminal['terminal_id'],
                'number' => 'IST-0001',
                'client_uuid' => (string) Str::uuid7(),
                'status' => 'completed',
                'gst_pricing_mode' => 'inclusive',
                'subtotal_paise' => 10000,
                'discount_paise' => 0,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'round_off_paise' => 0,
                'total_paise' => 10000,
                'created_at' => Carbon::create(2026, 6, 10, 19, 30, 0, 'UTC'), // 2026-06-11 01:00:00 IST
                'updated_at' => Carbon::create(2026, 6, 10, 19, 30, 0, 'UTC'),
            ]);
        });
        Artisan::call('reports:aggregate-daily', ['--date' => '2026-06-11']);
        $istMetric = app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('daily_store_metrics')->where('store_id', $ctx['store_id'])->where('metric_date', '2026-06-11')->first()
        );
        $this->assertNotNull($istMetric);
        $this->assertSame(10000, (int) $istMetric->sales_paise);
    }

    /**
     * F-19, F-32, F-35, F-40: Fleet stop regression blocked (409), delivery slots honors ?date=YYYY-MM-DD,
     * staffSaleInvoicePdf blocks cross-branch staff (403), and pos-sync-pulse reads pos_holds for holds_ver.
     */
    public function test_f19_f32_f35_f40_fleet_stop_regression_delivery_slots_date_cross_branch_pdf_and_holds_pulse(): void
    {
        $ctx = $this->bootStore('f40-mart', 'owner.f40@audit.test');
        $ownerToken = $ctx['owner']->createToken('owner', ['*', 'tenant:'.$ctx['tenant_id']], now()->addDay())->plainTextToken;
        $driver = $this->createDriver($ctx['tenant_id'], $ctx['store_id'], 'driver.f19@audit.test', '9845100300');

        // F-19: Fleet trip stop regression on already-completed stop returns 409, idempotent replay returns 200
        $vehicleId = (string) Str::uuid7();
        $tripId = (string) Str::uuid7();
        $stopId = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx, $driver, $vehicleId, $tripId, $stopId): void {
            DB::table('fleet_vehicles')->insert([
                'id' => $vehicleId,
                'tenant_id' => $ctx['tenant_id'],
                'home_store_id' => $ctx['store_id'],
                'code' => 'KA-01-F19',
                'name' => 'Audit Van',
                'status' => 'in_transit',
                'assigned_driver_id' => $driver['staff_id'],
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('fleet_trips')->insert([
                'id' => $tripId,
                'tenant_id' => $ctx['tenant_id'],
                'origin_store_id' => $ctx['store_id'],
                'vehicle_id' => $vehicleId,
                'driver_id' => $driver['staff_id'],
                'trip_number' => 'TRP-F19-01',
                'status' => 'in_transit',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('fleet_trip_stops')->insert([
                'id' => $stopId,
                'tenant_id' => $ctx['tenant_id'],
                'trip_id' => $tripId,
                'sequence' => 1,
                'stop_type' => 'customer_order',
                'label' => 'Stop 1',
                'status' => 'completed',
                'completed_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        // Regressing completed -> arrived MUST be rejected 409
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stopId}/status", ['status' => 'arrived'])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.stop_already_completed');

        // Replaying completed -> completed is idempotent 200
        $this->withHeader('Authorization', 'Bearer '.$driver['token'])
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stopId}/status", ['status' => 'completed'])
            ->assertOk()
            ->assertJsonPath('data.stop.status', 'completed');

        // F-32: Delivery slots endpoint honors ?date=YYYY-MM-DD
        $tomorrow = now('Asia/Kolkata')->addDay()->toDateString();
        $slotRes = $this->getJson("/api/v1/public/stores/{$ctx['slug']}/delivery-slots?date={$tomorrow}")
            ->assertOk();
        $this->assertSame($tomorrow, (string) $slotRes->json('data.date'));

        // F-40: pos-sync-pulse reads pos_holds table (not non-existent held_carts) for holds_ver
        $this->flushHeaders();
        $pulseBefore = $this->withToken($ownerToken)
            ->getJson("/api/v1/stores/{$ctx['store_id']}/pos-sync-pulse")
            ->assertOk();
        $holdsVerBefore = (string) $pulseBefore->json('data.holds_ver');

        $this->travel(2)->seconds();
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx): void {
            DB::table('pos_holds')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ctx['tenant_id'],
                'store_id' => $ctx['store_id'],
                'user_id' => $ctx['owner']->id,
                'label' => 'Hold #1',
                'lines' => json_encode([]),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $pulseAfter = $this->withToken($ownerToken)
            ->getJson("/api/v1/stores/{$ctx['store_id']}/pos-sync-pulse")
            ->assertOk();
        $this->assertNotSame($holdsVerBefore, (string) $pulseAfter->json('data.holds_ver'));

        // F-35: staffSaleInvoicePdf blocks a cashier assigned to a different branch (403)
        $itemId = $this->createItem($ctx['tenant_id'], $ctx['store_id'], 'F35-PDF', 'Invoice Item', 15000);
        $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/shifts/open", ['opening_cash_paise' => 0])
            ->assertCreated();
        $saleId = (string) $this->withToken($ownerToken)
            ->postJson("/api/v1/stores/{$ctx['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 15000,
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])->assertCreated()->json('data.id');

        $otherStoreId = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx, $otherStoreId): void {
            DB::table('stores')->insert([
                'id' => $otherStoreId,
                'tenant_id' => $ctx['tenant_id'],
                'name' => 'Branch Two',
                'code' => 'BR2',
                'public_slug' => 'f40-mart-br2',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });
        $branch2Cashier = $this->createStaffWithPermissions($ctx['tenant_id'], $otherStoreId, 'br2.cashier@audit.test', 'cashier', ['pos.sell']);

        $this->flushHeaders();
        $this->withToken($branch2Cashier['token'])
            ->get("/api/v1/sales/{$saleId}/invoice-pdf")
            ->assertStatus(403);
    }
}
