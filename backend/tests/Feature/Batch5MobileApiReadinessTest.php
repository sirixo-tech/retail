<?php

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Batch5MobileApiReadinessTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $slug = 'mobilemart';

    private string $itemId = '';

    private function bootMerchantStore(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Premium Basmati 5kg',
            'gtin' => '8901001000018',
            'category_id' => DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table($this->catalog('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 12000,
            'description' => 'Aged basmati rice 5kg pack.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$created->json('data.id').'/publish')->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aarav Mehta',
            'email' => 'owner@mobilemart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Mobile Mart',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();

        $store = app(TenantContext::class)->withoutTenantScope(
            fn () => Store::withoutGlobalScope(TenantScope::class)->firstOrFail()
        );
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@mobilemart.store',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $created->json('data.id'), 'opening_qty' => 20]],
        ])->assertOk();

        $this->itemId = (string) app(TenantContext::class)->actingAsTenant(
            $this->tenantId,
            fn () => DB::table('store_items')->where('store_id', $this->storeId)->value('id')
        );
    }

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }

    public function test_auth_token_refresh_rotates_token_revokes_old_preserves_pin_ttl_and_rejects_cookie_or_unauth(): void
    {
        $this->bootMerchantStore();

        // 1. Cookie-authenticated request (no Bearer token) MUST fail with 401 auth.bearer_token_required
        $this->postJson('/api/v1/auth/tokens/refresh')
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.bearer_token_required');

        // 2. Issue a Sanctum token with optional device telemetry metadata
        $issued = $this->postJson('/api/v1/auth/tokens', [
            'device_name' => 'Flutter POS Tablet',
            'expires_in_days' => 7,
            'device_id' => 'dev-android-001',
            'platform' => 'android',
            'app_version' => '2.4.1',
        ])->assertCreated();

        $issued->assertJsonStructure([
            'data' => ['token', 'plain_text_token', 'token_id', 'device_name', 'abilities', 'expires_at'],
        ]);
        $firstToken = (string) $issued->json('data.token');
        $firstTokenId = $issued->json('data.token_id');

        // Confirm optional metadata recorded in audit_logs.metadata
        $auditRow = app(TenantContext::class)->actingAsTenant(
            $this->tenantId,
            fn () => DB::table('audit_logs')
                ->where('action', 'auth.token_issued')
                ->orderByDesc('created_at')
                ->first()
        );
        $this->assertNotNull($auditRow);
        $auditMeta = json_decode((string) ($auditRow->metadata ?? '{}'), true);
        $this->assertSame('dev-android-001', $auditMeta['device_id'] ?? null);
        $this->assertSame('android', $auditMeta['platform'] ?? null);
        $this->assertSame('2.4.1', $auditMeta['app_version'] ?? null);

        // Log out cookie session (note: keep the Sanctum token alive — clear session & guard directly)
        $this->flushSession();
        Auth::forgetGuards();

        // 3. Unauthenticated request without Bearer or session returns 401
        $this->postJson('/api/v1/auth/tokens/refresh')
            ->assertStatus(401);

        // 4. Refresh with valid Bearer token rotates token & immediately invalidates old token
        $refreshed = $this->withToken($firstToken)
            ->postJson('/api/v1/auth/tokens/refresh')
            ->assertOk();

        $newToken = (string) $refreshed->json('data.token');
        $newTokenId = $refreshed->json('data.token_id');
        $this->assertNotEmpty($newToken);
        $this->assertNotSame($firstToken, $newToken);
        $this->assertNotSame($firstTokenId, $newTokenId);
        $this->assertSame('Flutter POS Tablet', $refreshed->json('data.name'));

        $refreshedExpiry = Carbon::parse((string) $refreshed->json('data.expires_at'));
        $this->assertGreaterThan(now()->addDays(29)->timestamp, $refreshedExpiry->timestamp);
        $this->assertLessThanOrEqual(now()->addDays(30)->addMinutes(2)->timestamp, $refreshedExpiry->timestamp);

        $this->assertTrue(
            app(TenantContext::class)->actingAsTenant(
                $this->tenantId,
                fn () => DB::table('audit_logs')
                    ->where('action', 'auth.token_refreshed')
                    ->exists()
            )
        );

        // Old token MUST be immediately rejected (401) everywhere
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($firstToken)
            ->getJson('/api/v1/auth/me')
            ->assertStatus(401);
        $this->withToken($firstToken)
            ->postJson('/api/v1/auth/tokens/refresh')
            ->assertStatus(401);

        // New rotated token works cleanly
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($newToken)
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.user.email', 'owner@mobilemart.store');

        // 5. PIN-issued token (`auth:pin` ability) renews strictly to 12 hours, NOT 30 days
        $owner = User::query()->where('email', 'owner@mobilemart.store')->firstOrFail();
        $pinIssued = $owner->createToken(
            'pos-pin-device',
            ['pos.sell', 'auth:pin', 'tenant:'.$this->tenantId, 'store:'.$this->storeId],
            now()->addHours(4),
        );

        $this->flushSession();
        Auth::forgetGuards();
        $pinRefreshed = $this->withToken($pinIssued->plainTextToken)
            ->postJson('/api/v1/auth/tokens/refresh')
            ->assertOk();

        $pinExpiry = Carbon::parse((string) $pinRefreshed->json('data.expires_at'));
        $this->assertGreaterThan(now()->addHours(11)->timestamp, $pinExpiry->timestamp);
        $this->assertLessThanOrEqual(now()->addHours(12)->addMinutes(2)->timestamp, $pinExpiry->timestamp);
        $this->assertContains('auth:pin', (array) $pinRefreshed->json('data.abilities'));

        // Old PIN token immediately rejected
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($pinIssued->plainTextToken)
            ->postJson('/api/v1/auth/tokens/refresh')
            ->assertStatus(401);

        // 6. Expired token rejected with 401
        $expiredIssued = $owner->createToken('expired-device', ['*', 'tenant:'.$this->tenantId], now()->subMinute());
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($expiredIssued->plainTextToken)
            ->postJson('/api/v1/auth/tokens/refresh')
            ->assertStatus(401);

        // 7. Inactive user token rejected with 401
        $inactiveToken = $owner->createToken('inactive-device', ['*', 'tenant:'.$this->tenantId], now()->addDays(5));
        $owner->update(['status' => 'inactive']);
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($inactiveToken->plainTextToken)
            ->postJson('/api/v1/auth/tokens/refresh')
            ->assertStatus(401);
    }

    public function test_x_store_id_header_context_enforces_branch_and_tenant_isolation(): void
    {
        $this->bootMerchantStore();

        // Create a second active branch under the same tenant
        $store2 = app(TenantContext::class)->actingAsTenant(
            $this->tenantId,
            fn () => Store::withoutGlobalScope(TenantScope::class)->create([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'name' => 'Mobile Mart Branch 2',
                'code' => 'MM-02',
                'public_slug' => 'mobilemart-b2',
                'status' => 'active',
                'is_default' => false,
            ])
        );

        // Create a separate tenant + store for cross-tenant isolation test
        $otherTenantId = (string) Str::uuid7();
        $otherStore = app(TenantContext::class)->withoutTenantScope(function () use ($otherTenantId): Store {
            DB::table('tenants')->insert([
                'id' => $otherTenantId,
                'kind' => 'single_store',
                'name' => 'Rival Mart',
                'slug' => 'rival-mart',
                'email' => 'rival@rivalmart.store',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return Store::withoutGlobalScope(TenantScope::class)->create([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $otherTenantId,
                'name' => 'Rival Branch 1',
                'code' => 'RV-01',
                'public_slug' => 'rival-b1',
                'status' => 'active',
                'is_default' => true,
            ]);
        });

        $owner = User::query()->where('email', 'owner@mobilemart.store')->firstOrFail();
        // Multi-branch owner token (no single-store pin)
        $ownerToken = $owner->createToken('owner-multi-branch', ['*', 'tenant:'.$this->tenantId], now()->addDays(15))->plainTextToken;

        $this->flushSession();
        Auth::forgetGuards();

        // 1. Valid X-Store-Id sets active store context for multi-branch owner
        $this->withToken($ownerToken)
            ->withHeader('X-Store-Id', (string) $store2->id)
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.active_store_id', (string) $store2->id);

        // Verify TenantContext::setStoreId / storeId / clear works directly
        $ctx = app(TenantContext::class);
        $ctx->setStoreId((string) $store2->id);
        $this->assertSame((string) $store2->id, $ctx->storeId());
        $ctx->clear();
        $this->assertNull($ctx->storeId());

        // 2. Invalid non-UUID X-Store-Id returns 422 validation.invalid_store_header
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($ownerToken)
            ->withHeader('X-Store-Id', 'not-a-valid-uuid')
            ->getJson('/api/v1/auth/me')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_store_header');

        // 3. Cross-tenant store UUID returns 403 permission.branch_denied (no enumeration!)
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($ownerToken)
            ->withHeader('X-Store-Id', (string) $otherStore->id)
            ->getJson('/api/v1/auth/me')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // 4. Token pinned to Store 1 rejects X-Store-Id for Store 2 with 403 permission.branch_denied
        $pinnedToken = $owner->createToken(
            'pinned-branch-1',
            ['*', 'tenant:'.$this->tenantId, 'store:'.$this->storeId],
            now()->addDays(15),
        )->plainTextToken;

        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($pinnedToken)
            ->withHeader('X-Store-Id', (string) $store2->id)
            ->getJson('/api/v1/auth/me')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // Same pinned token succeeds when X-Store-Id matches pinned branch
        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($pinnedToken)
            ->withHeader('X-Store-Id', $this->storeId)
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.active_store_id', $this->storeId);

        // 5. Branch-restricted staff (assigned strictly to Store 1) is denied Store 2 via X-Store-Id (403)
        $cashier = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Branch 1 Cashier',
            'email' => 'cashier.b1@mobilemart.store',
            'password' => bcrypt('password123'),
            'status' => 'active',
            'must_change_password' => false,
        ]);

        app(TenantContext::class)->actingAsTenant($this->tenantId, function () use ($cashier): void {
            StaffProfile::withoutGlobalScope(TenantScope::class)->create([
                'id' => (string) Str::uuid7(),
                'user_id' => $cashier->id,
                'tenant_id' => $this->tenantId,
                'display_name' => 'Branch 1 Cashier',
                'status' => 'active',
            ]);

            $cashierRoleId = DB::table('roles')
                ->where('tenant_id', $this->tenantId)
                ->where('name', 'cashier')
                ->value('id');
            if (! $cashierRoleId) {
                $cashierRoleId = (string) Str::uuid7();
                DB::table('roles')->insert([
                    'id' => $cashierRoleId,
                    'tenant_id' => $this->tenantId,
                    'name' => 'cashier',
                    'guard_name' => 'web',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $cashierRoleId,
                'model_id' => $cashier->id,
                'model_type' => User::class,
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $cashierToken = $cashier->createToken('cashier-app', ['pos.sell', 'tenant:'.$this->tenantId], now()->addDays(10))->plainTextToken;

        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($cashierToken)
            ->withHeader('X-Store-Id', $this->storeId)
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.active_store_id', $this->storeId);

        $this->flushSession();
        Auth::forgetGuards();
        $this->withToken($cashierToken)
            ->withHeader('X-Store-Id', (string) $store2->id)
            ->getJson('/api/v1/auth/me')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');
    }

    public function test_driver_pwa_push_token_registration_upsert_and_deactivation(): void
    {
        $this->bootMerchantStore();

        // Provision a delivery driver
        $driverCreated = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Rohan Rider',
            'phone' => '9876511223',
            'email' => 'rohan.driver@mobilemart.store',
            'pin' => 'DriverPass123',
            'vehicle_type' => 'Motorcycle',
        ])->assertCreated();
        $driverUserId = (string) $driverCreated->json('data.user_id');

        // Unauthenticated call returns 401
        $this->flushSession();
        Auth::forgetGuards();
        $this->postJson('/api/v1/driver-pwa/push-tokens', [
            'token' => 'fcm_driver_unauth_token_1234567890',
            'platform' => 'android',
        ])->assertStatus(401);

        // Authenticate via Driver PWA auth
        $driverAuth = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'rohan.driver@mobilemart.store',
            'password' => 'DriverPass123',
        ])->assertOk();
        $driverToken = (string) $driverAuth->json('data.driver_token');
        $this->assertNotEmpty($driverToken);

        // 1. Register push token with default topics
        $fcmToken = 'fcm_driver_device_token_abc1234567890xyz';
        $registered = $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson('/api/v1/driver-pwa/push-tokens', [
                'token' => $fcmToken,
                'platform' => 'android',
            ])
            ->assertCreated()
            ->assertJsonPath('data.platform', 'android')
            ->assertJsonPath('data.is_active', true)
            ->assertJsonPath('data.topics', ['driver_orders', 'driver_chat', 'fleet_trips']);

        $tokenRowId = (string) $registered->json('data.id');
        $this->assertTrue(Str::isUuid($tokenRowId));

        $row = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('push_device_tokens')->where('token', $fcmToken)->first()
        );
        $this->assertNotNull($row);
        $this->assertSame($this->tenantId, (string) $row->tenant_id);
        $this->assertSame($driverUserId, (string) $row->user_id);
        $this->assertNull($row->customer_id);
        $this->assertTrue((bool) $row->is_active);

        // 2. Idempotent upsert updates platform & topics without duplicating row
        $updated = $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson('/api/v1/driver-pwa/push-tokens', [
                'token' => $fcmToken,
                'platform' => 'ios',
                'topics' => ['driver_orders', 'fleet_trips'],
            ])
            ->assertCreated()
            ->assertJsonPath('data.id', $tokenRowId)
            ->assertJsonPath('data.platform', 'ios')
            ->assertJsonPath('data.topics', ['driver_orders', 'fleet_trips'])
            ->assertJsonPath('data.is_active', true);

        $this->assertSame(
            1,
            app(TenantContext::class)->withoutTenantScope(
                fn () => DB::table('push_device_tokens')->where('token', $fcmToken)->count()
            )
        );

        // 3. Unregister marks row is_active = false
        $this->withHeader('X-Driver-Token', $driverToken)
            ->deleteJson('/api/v1/driver-pwa/push-tokens', [
                'token' => $fcmToken,
            ])
            ->assertOk()
            ->assertJsonPath('data.unregistered', true);

        $afterDelete = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('push_device_tokens')->where('token', $fcmToken)->first()
        );
        $this->assertFalse((bool) $afterDelete->is_active);
    }

    public function test_storefront_customer_push_token_registration_and_deactivation(): void
    {
        $this->bootMerchantStore();

        $this->flushSession();
        Auth::forgetGuards();

        // 1. Unauthenticated POST & DELETE return 401
        $this->postJson("/api/v1/public/stores/{$this->slug}/customer/push-tokens", [
            'token' => 'fcm_customer_unauth_token_1234567890',
            'platform' => 'android',
        ])->assertStatus(401);

        $this->deleteJson("/api/v1/public/stores/{$this->slug}/customer/push-tokens", [
            'token' => 'fcm_customer_unauth_token_1234567890',
        ])->assertStatus(401);

        // 2. Create customer & issue storefront customer session
        $customerAuth = app(StorefrontCustomerAuthService::class);
        $customer = app(TenantContext::class)->actingAsTenant(
            $this->tenantId,
            fn () => $customerAuth->findOrCreateByPhone($this->tenantId, '9876544332', 'Priya Shopper')
        );
        $sessionToken = app(TenantContext::class)->actingAsTenant(
            $this->tenantId,
            fn () => $customerAuth->issueSession($this->tenantId, $this->storeId, (string) $customer->id, 'otp')
        );

        // 3. Register push token via X-Customer-Session-Token
        $fcmToken = 'fcm_customer_mobile_token_9876543210abc';
        $registered = $this->withHeader('X-Customer-Session-Token', $sessionToken)
            ->postJson("/api/v1/public/stores/{$this->slug}/customer/push-tokens", [
                'token' => $fcmToken,
                'platform' => 'android',
            ])
            ->assertCreated()
            ->assertJsonPath('data.platform', 'android')
            ->assertJsonPath('data.is_active', true)
            ->assertJsonPath('data.topics', ['order_updates', 'promotions']);

        $tokenRowId = (string) $registered->json('data.id');
        $row = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('push_device_tokens')->where('token', $fcmToken)->first()
        );
        $this->assertNotNull($row);
        $this->assertSame($this->tenantId, (string) $row->tenant_id);
        $this->assertNull($row->user_id);
        $this->assertSame((string) $customer->id, (string) $row->customer_id);
        $this->assertTrue((bool) $row->is_active);

        // 4. Upsert via Authorization: Bearer scs_... preserves row ID and updates topics
        $this->withToken($sessionToken)
            ->postJson("/api/v1/public/stores/{$this->slug}/customer/push-tokens", [
                'token' => $fcmToken,
                'platform' => 'ios',
                'topics' => ['order_updates'],
            ])
            ->assertCreated()
            ->assertJsonPath('data.id', $tokenRowId)
            ->assertJsonPath('data.platform', 'ios')
            ->assertJsonPath('data.topics', ['order_updates']);

        // 5. Unregister deactivates token cleanly
        $this->withToken($sessionToken)
            ->deleteJson("/api/v1/public/stores/{$this->slug}/customer/push-tokens", [
                'token' => $fcmToken,
            ])
            ->assertOk()
            ->assertJsonPath('data.unregistered', true);

        $afterDelete = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('push_device_tokens')->where('token', $fcmToken)->first()
        );
        $this->assertFalse((bool) $afterDelete->is_active);
    }

    public function test_financial_idempotency_key_replay_and_mismatch_on_pos_return_void_and_public_checkout(): void
    {
        $this->bootMerchantStore();

        // Open POS shift
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        // --- A. POS Return Idempotency ---
        $sale1 = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => '018f5a00-0000-7000-8000-0000000000a1',
            'cash_tender_paise' => 24000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ])->assertCreated();
        $sale1Id = (string) $sale1->json('data.id');
        $sale1LineId = (string) app(TenantContext::class)->actingAsTenant(
            $this->tenantId,
            fn () => DB::table('sale_lines')->where('sale_id', $sale1Id)->value('id')
        );

        $returnPayload = [
            'reason' => 'Damaged outer seal',
            'lines' => [['sale_line_id' => $sale1LineId, 'qty' => 1]],
        ];

        $retFirst = $this->withHeader('Idempotency-Key', 'idem-pos-ret-001')
            ->postJson("/api/v1/sales/{$sale1Id}/returns", $returnPayload)
            ->assertCreated();

        $retReplay = $this->withHeader('Idempotency-Key', 'idem-pos-ret-001')
            ->postJson("/api/v1/sales/{$sale1Id}/returns", $returnPayload)
            ->assertCreated()
            ->assertHeader('X-Idempotent-Replayed', 'true');

        $this->assertSame($retFirst->json('data.id'), $retReplay->json('data.id'));
        $this->assertSame(
            1,
            app(TenantContext::class)->actingAsTenant(
                $this->tenantId,
                fn () => DB::table('sale_credit_notes')->where('sale_id', $sale1Id)->count()
            )
        );
        // Started at 20, sold 2 -> 18, returned 1 once (not twice!) -> 19
        $this->assertEqualsWithDelta(
            19.0,
            (float) app(TenantContext::class)->actingAsTenant(
                $this->tenantId,
                fn () => DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('on_hand')
            ),
            0.001
        );

        // Reusing same Idempotency-Key with different payload MUST return 409 conflict.idempotency_mismatch
        $this->withHeader('Idempotency-Key', 'idem-pos-ret-001')
            ->postJson("/api/v1/sales/{$sale1Id}/returns", [
                'reason' => 'Different payload',
                'lines' => [['sale_line_id' => $sale1LineId, 'qty' => 1]],
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.idempotency_mismatch');

        // --- B. POS Void Idempotency ---
        $sale2 = $this->withoutHeader('Idempotency-Key')
            ->postJson("/api/v1/stores/{$this->storeId}/sales", [
                'client_uuid' => '018f5a00-0000-7000-8000-0000000000a2',
                'cash_tender_paise' => 12000,
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])->assertCreated();
        $sale2Id = (string) $sale2->json('data.id');
        // On hand is now 18
        $this->assertEqualsWithDelta(
            18.0,
            (float) app(TenantContext::class)->actingAsTenant(
                $this->tenantId,
                fn () => DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('on_hand')
            ),
            0.001
        );

        $voidPayload = ['reason' => 'Cashier double scan'];

        $voidFirst = $this->withHeader('Idempotency-Key', 'idem-pos-void-001')
            ->postJson("/api/v1/sales/{$sale2Id}/void", $voidPayload)
            ->assertOk()
            ->assertJsonPath('data.status', 'voided');

        $voidReplay = $this->withHeader('Idempotency-Key', 'idem-pos-void-001')
            ->postJson("/api/v1/sales/{$sale2Id}/void", $voidPayload)
            ->assertOk()
            ->assertHeader('X-Idempotent-Replayed', 'true')
            ->assertJsonPath('data.status', 'voided');

        $this->assertSame($voidFirst->json('data.id'), $voidReplay->json('data.id'));
        // Void restored 1 unit once (not twice!) -> 19
        $this->assertEqualsWithDelta(
            19.0,
            (float) app(TenantContext::class)->actingAsTenant(
                $this->tenantId,
                fn () => DB::table('stock_balances')->where('store_item_id', $this->itemId)->value('on_hand')
            ),
            0.001
        );

        $this->withHeader('Idempotency-Key', 'idem-pos-void-001')
            ->postJson("/api/v1/sales/{$sale2Id}/void", ['reason' => 'Tampered reason'])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.idempotency_mismatch');

        // --- C. Public Storefront Checkout Idempotency ---
        app(TenantContext::class)->actingAsTenant($this->tenantId, function (): void {
            $store = Store::withoutGlobalScope(TenantScope::class)->findOrFail($this->storeId);
            $settings = is_array($store->settings) ? $store->settings : [];
            $settings['online_store']['basics'] = array_merge($settings['online_store']['basics'] ?? [], [
                'enabled' => true,
                'guestCheckout' => true,
            ]);
            $store->settings = $settings;
            $store->save();
        });

        $this->flushSession();
        Auth::forgetGuards();

        $checkoutPayload = [
            'customer_name' => 'Mobile Shopper',
            'customer_phone' => '9876500888',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 2]],
        ];

        $chkFirst = $this->withHeader('Idempotency-Key', 'idem-pub-chk-001')
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", $checkoutPayload)
            ->assertCreated();

        $chkReplay = $this->withHeader('Idempotency-Key', 'idem-pub-chk-001')
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", $checkoutPayload)
            ->assertCreated()
            ->assertHeader('X-Idempotent-Replayed', 'true');

        $this->assertSame($chkFirst->json('data.id'), $chkReplay->json('data.id'));
        $this->assertSame(
            1,
            app(TenantContext::class)->withoutTenantScope(
                fn () => DB::table('orders')->where('store_id', $this->storeId)->count()
            )
        );

        $checkoutPayload['customer_name'] = 'Modified Customer';
        $this->withHeader('Idempotency-Key', 'idem-pub-chk-001')
            ->postJson("/api/v1/public/stores/{$this->slug}/checkout", $checkoutPayload)
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.idempotency_mismatch');
    }

    public function test_well_known_universal_links_and_android_asset_links_endpoints(): void
    {
        // 1. Apple App Site Association
        $aasa = $this->get('/.well-known/apple-app-site-association')
            ->assertOk();

        $this->assertStringContainsString('application/json', (string) $aasa->headers->get('Content-Type'));
        $cacheControl = (string) $aasa->headers->get('Cache-Control');
        $this->assertStringContainsString('public', $cacheControl);
        $this->assertStringContainsString('max-age=3600', $cacheControl);

        $details = $aasa->json('applinks.details');
        $this->assertIsArray($details);
        $this->assertNotEmpty($details);

        $appIds = array_column($details, 'appID');
        $this->assertContains('6CDZAGS37C.com.selfx.shop.user_app', $appIds);
        $this->assertContains('6CDZAGS37C.com.selfx.retail.driver_app', $appIds);
        $this->assertContains('6CDZAGS37C.com.selfx.pos.pos_app', $appIds);
        $this->assertSame(
            ['/track*', '/store/*', '/org/*', '/pay/*', '/driver-app*'],
            $details[0]['paths']
        );

        // 2. Android Digital Asset Links
        $assetLinks = $this->get('/.well-known/assetlinks.json')
            ->assertOk();

        $this->assertStringContainsString('application/json', (string) $assetLinks->headers->get('Content-Type'));

        $entries = $assetLinks->json();
        $this->assertIsArray($entries);
        $this->assertCount(4, $entries);

        $packages = array_map(static fn (array $e): string => (string) ($e['target']['package_name'] ?? ''), $entries);
        $this->assertSame(['com.selfx.shop.user_app', 'com.selfx.retail.driver_app', 'com.selfx.pos.pos_app', 'com.selfx.kiosk'], $packages);

        foreach ($entries as $entry) {
            $this->assertSame(['delegate_permission/common.handle_all_urls'], $entry['relation']);
            $this->assertSame('android_app', $entry['target']['namespace']);
            $this->assertIsArray($entry['target']['sha256_cert_fingerprints']);
        }
    }
}
