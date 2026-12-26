<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Plans\Models\Plan;
use App\Support\BusinessFeatures;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class RegistrationAuthPoliciesAndGiftCardGatingTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        PlatformConfig::put([]);
        BusinessFeatures::forgetCache();
    }

    public function test_web_register_tenant_succeeds_under_strict_tenant_context_with_active_plan_store_type_and_no_forced_password_change(): void
    {
        // Insert an earlier public plan that has NO active PlanPrice to verify plan fallback skips unpriced plans
        Plan::query()->create([
            'code' => 'aaa-unpriced',
            'name' => 'Unpriced Promo Plan',
            'target_kind' => 'single_store',
            'status' => 'active',
            'sort' => 0,
            'is_public' => true,
        ]);

        // Enable strict mode to simulate PG16 FORCE ROW LEVEL SECURITY when unauthenticated
        app(TenantContext::class)->setStrict(true);

        $res = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Blink Fresh Express',
            'owner_name' => 'Kavya Menon',
            'email' => 'kavya@blinkfresh.test',
            'password' => 'StrongPass!123',
            'phone' => '9876543211',
            'store_type' => 'Quick Commerce Dark Store',
        ]);

        $res->assertCreated()
            ->assertJsonPath('data.must_change_password', false)
            ->assertJsonPath('data.user.must_change_password', false)
            ->assertJsonPath('data.tenant.name', 'Blink Fresh Express')
            ->assertJsonPath('data.tenant.slug', 'blink-fresh-express')
            ->assertJsonPath('data.tenant.status', 'active')
            ->assertJsonPath('data.verification_required', false)
            ->assertJsonPath('data.approval_required', false);

        $tenantId = (string) $res->json('data.store_id');
        $branchId = (string) $res->json('data.branch_id');
        $this->assertNotEmpty($tenantId);
        $this->assertNotEmpty($branchId);

        // Verify must_change_password = false, operating_profile = quick_commerce, and store_type persisted
        $user = DB::table('users')->where('email', 'kavya@blinkfresh.test')->first();
        $this->assertNotNull($user);
        $this->assertFalse((bool) $user->must_change_password);
        $this->assertNotNull($user->email_verified_at);

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $this->assertSame('quick_commerce', $tenant->operating_profile);

        $storeSettings = json_decode((string) DB::table('stores')->where('id', $branchId)->value('settings'), true);
        $this->assertSame('Quick Commerce Dark Store', $storeSettings['operating_profile'] ?? null);
        $this->assertSame('Quick Commerce Dark Store', $storeSettings['store_type'] ?? null);

        // Verify active plan with price was chosen (starter, not aaa-unpriced)
        $subPlanCode = DB::table('subscriptions')
            ->join('plans', 'plans.id', '=', 'subscriptions.plan_id')
            ->where('subscriptions.tenant_id', $tenantId)
            ->value('plans.code');
        $this->assertSame('starter', $subPlanCode);

        // Session immediately accesses authenticated tenant endpoints without forced password change
        $this->getJson('/api/v1/orders')->assertOk();
    }

    public function test_allow_self_registration_false_blocks_web_and_pos_merchant_signup_but_allows_shopper_registration(): void
    {
        PlatformConfig::put([
            'general' => ['allow_self_registration' => false],
        ]);

        // Web merchant signup blocked with 403
        $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Blocked Web Store',
            'owner_name' => 'Arjun Rao',
            'email' => 'arjun@blockedweb.test',
            'password' => 'SecurePass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        // POS merchant signup blocked with 403
        $this->postJson('/api/v1/public/pos/register-tenant', [
            'business_name' => 'Blocked POS Store',
            'owner_name' => 'Arjun Rao',
            'email' => 'arjun@blockedpos.test',
            'password' => 'SecurePass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        // Registration OTP requests also blocked with 403
        $this->postJson('/api/v1/auth/phone/request', [
            'phone' => '9876543212',
            'purpose' => 'register',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->postJson('/api/v1/public/pos/phone/request', [
            'phone' => '9876543212',
            'purpose' => 'register',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        // Shopper account registration stays allowed (allow_self_registration is merchant-only)
        $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Priya Shopper',
            'email' => 'priya.shopper@example.test',
            'password' => 'ShopperPass123!',
        ])->assertCreated()->assertJsonPath('data.shopper.email', 'priya.shopper@example.test');
    }

    public function test_require_admin_approval_holds_web_and_pos_signups_and_blocks_login_until_approved(): void
    {
        PlatformConfig::put([
            'signup' => [
                'require_admin_approval' => true,
                'require_email_verification' => false,
                'email_admin_on_signup' => false,
            ],
        ]);

        // 1. Web signup is held with pending_approval and NO active session
        app(TenantContext::class)->setStrict(true);
        $webReg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Held Web Mart',
            'owner_name' => 'Devika Web',
            'email' => 'devika@heldweb.test',
            'password' => 'HeldPass123!',
        ])->assertCreated()
            ->assertJsonPath('data.approval_required', true)
            ->assertJsonPath('data.pending_approval', true)
            ->assertJsonPath('data.tenant.status', 'pending_approval');

        $webTenantId = (string) $webReg->json('data.store_id');
        $this->assertSame('pending_approval', DB::table('tenants')->where('id', $webTenantId)->value('status'));
        $this->assertGuest();

        // 2. POS signup is held identically with pending_approval and NO token issued
        $posReg = $this->postJson('/api/v1/public/pos/register-tenant', [
            'business_name' => 'Held POS Mart',
            'owner_name' => 'Rohan POS',
            'email' => 'rohan@heldpos.test',
            'password' => 'HeldPass123!',
        ])->assertCreated()
            ->assertJsonPath('data.pending_approval', true)
            ->assertJsonPath('data.approval_required', true)
            ->assertJsonPath('data.tenant.status', 'pending_approval');

        $this->assertNull($posReg->json('data.token'));
        $posTenantId = (string) $posReg->json('data.tenant.id');
        $this->assertSame('pending_approval', DB::table('tenants')->where('id', $posTenantId)->value('status'));

        // 3. Both Web and POS logins are blocked with 403 auth.pending_approval until approved
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'devika@heldweb.test',
            'password' => 'HeldPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.pending_approval');

        $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'devika@heldweb.test',
            'password' => 'HeldPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.pending_approval');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'rohan@heldpos.test',
            'password' => 'HeldPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.pending_approval');

        $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'rohan@heldpos.test',
            'password' => 'HeldPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.pending_approval');

        // 4. Super Admin approves/reactivates both tenants
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson("/api/v1/platform/tenants/{$webTenantId}/reactivate")->assertOk();
        $this->postJson("/api/v1/platform/tenants/{$posTenantId}/reactivate")->assertOk();
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        // 5. After approval, BOTH Web and POS logins succeed
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'devika@heldweb.test',
            'password' => 'HeldPass123!',
        ])->assertOk()->assertJsonPath('data.tenant.status', 'active');

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'rohan@heldpos.test',
            'password' => 'HeldPass123!',
        ])->assertOk()->assertJsonPath('data.user.email', 'rohan@heldpos.test');
    }

    public function test_require_email_verification_holds_web_and_pos_signups_until_verified(): void
    {
        PlatformConfig::put([
            'signup' => [
                'require_admin_approval' => false,
                'require_email_verification' => true,
                'email_admin_on_signup' => false,
            ],
        ]);

        // 1. Web signup held for email verification
        $webReg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Verify Web Shop',
            'owner_name' => 'Meera Verify',
            'email' => 'meera@verifyweb.test',
            'password' => 'VerifyPass123!',
        ])->assertCreated()
            ->assertJsonPath('data.verification_required', true)
            ->assertJsonPath('data.requires_email_verification', true);
        $this->assertGuest();

        $webUserId = (string) $webReg->json('data.user.id');
        $this->assertNull(DB::table('users')->where('id', $webUserId)->value('email_verified_at'));

        // 2. POS signup held for email verification (no token issued)
        $posReg = $this->postJson('/api/v1/public/pos/register-tenant', [
            'business_name' => 'Verify POS Shop',
            'owner_name' => 'Vikram Verify',
            'email' => 'vikram@verifypos.test',
            'password' => 'VerifyPass123!',
        ])->assertCreated()
            ->assertJsonPath('data.requires_email_verification', true)
            ->assertJsonPath('data.verification_required', true);
        $this->assertNull($posReg->json('data.token'));

        $posUserId = (string) $posReg->json('data.user.id');
        $this->assertNull(DB::table('users')->where('id', $posUserId)->value('email_verified_at'));

        // 3. Both Web and POS logins are rejected with 403 auth.email_unverified before verification
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'meera@verifyweb.test',
            'password' => 'VerifyPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.email_unverified');

        $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'meera@verifyweb.test',
            'password' => 'VerifyPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.email_unverified');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'vikram@verifypos.test',
            'password' => 'VerifyPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.email_unverified');

        $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'vikram@verifypos.test',
            'password' => 'VerifyPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.email_unverified');

        // 4. Verify via email verification endpoint -> both Web and POS logins now succeed
        $webToken = Str::random(40);
        $posToken = Str::random(40);
        Cache::put('store_email_verify:'.$webToken, $webUserId, now()->addHour());
        Cache::put('store_email_verify:'.$posToken, $posUserId, now()->addHour());

        $this->postJson('/api/v1/auth/email/verify', ['token' => $webToken])->assertOk();
        $this->postJson('/api/v1/auth/email/verify', ['token' => $posToken])->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'meera@verifyweb.test',
            'password' => 'VerifyPass123!',
        ])->assertOk();

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'vikram@verifypos.test',
            'password' => 'VerifyPass123!',
        ])->assertOk()->assertJsonPath('data.user.email', 'vikram@verifypos.test');
    }

    public function test_auth_methods_toggles_are_enforced_uniformly_across_web_pos_and_customer_apps(): void
    {
        // Create an active merchant store + shopper first while both methods are enabled
        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Policy Mart',
            'owner_name' => 'Nisha Policy',
            'email' => 'nisha@policymart.test',
            'phone' => '9876543299',
            'password' => 'PolicyPass123!',
        ])->assertCreated();
        $slug = (string) $reg->json('data.tenant.slug');
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Sam Shopper',
            'email' => 'sam@shopper.test',
            'password' => 'ShopperPass123!',
        ])->assertCreated();

        // A. Turn OFF email_password globally
        PlatformConfig::put([
            'auth_methods' => [
                'email_password' => false,
                'phone_otp' => true,
            ],
        ]);

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'nisha@policymart.test',
            'password' => 'PolicyPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'nisha@policymart.test',
            'password' => 'PolicyPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->postJson('/api/v1/public/shopper/login', [
            'email' => 'sam@shopper.test',
            'password' => 'ShopperPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Blocked Email Shopper',
            'email' => 'blocked@shopper.test',
            'password' => 'ShopperPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->postJson('/api/v1/customer-portal/login', [
            'email' => 'sam@shopper.test',
            'password' => 'ShopperPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->getJson('/api/v1/public/shopper/auth/config')
            ->assertOk()
            ->assertJsonPath('data.email_login_enabled', false)
            ->assertJsonPath('data.sms_otp_enabled', true);

        // B. Turn OFF phone_otp globally
        PlatformConfig::put([
            'auth_methods' => [
                'email_password' => true,
                'phone_otp' => false,
            ],
        ]);

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.1'])
            ->postJson('/api/v1/auth/phone/request', [
                'phone' => '9876543299',
                'purpose' => 'staff',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.2'])
            ->postJson('/api/v1/public/pos/phone/request', [
                'phone' => '9876543299',
                'purpose' => 'staff',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.3'])
            ->postJson('/api/v1/public/pos/register-tenant', [
                'business_name' => 'OTP Blocked Store',
                'owner_name' => 'Test Owner',
                'email' => 'otpblocked@store.test',
                'phone' => '9876543298',
                'otp' => '123456',
                'password' => 'SecurePass123!',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.10'])
            ->postJson('/api/v1/auth/register-tenant', [
                'business_name' => 'OTP Blocked Web Store',
                'owner_name' => 'Test Owner',
                'email' => 'otpblockedweb@store.test',
                'phone' => '9876543297',
                'otp' => '123456',
                'password' => 'SecurePass123!',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.4'])
            ->postJson('/api/v1/public/shopper/otp/request', [
                'phone' => '9876543299',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.5'])
            ->postJson('/api/v1/public/shopper/otp/verify', [
                'phone' => '9876543299',
                'otp' => '123456',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.6'])
            ->postJson("/api/v1/public/stores/{$slug}/otp", [
                'phone' => '9876543299',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.7'])
            ->postJson("/api/v1/public/stores/{$slug}/otp/verify", [
                'phone' => '9876543299',
                'code' => '123456',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.8'])
            ->postJson('/api/v1/customer-portal/request-otp', [
                'phone' => '9876543299',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.9'])
            ->postJson('/api/v1/public/portals/otp/request', [
                'portal' => 'customer',
                'identifier' => '9876543299',
            ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        $this->getJson('/api/v1/public/shopper/auth/config')
            ->assertOk()
            ->assertJsonPath('data.email_login_enabled', true)
            ->assertJsonPath('data.sms_otp_enabled', false)
            ->assertJsonPath('data.phone_otp', false);
    }

    public function test_public_auth_methods_endpoint_reflects_all_super_admin_toggles_and_google_login(): void
    {
        // Defaults
        foreach (['/api/v1/public/auth/methods', '/api/v1/public/auth-methods'] as $url) {
            $this->getJson($url)
                ->assertOk()
                ->assertJsonPath('data.email_password', true)
                ->assertJsonPath('data.phone_otp', true)
                ->assertJsonPath('data.google_login_enabled', false)
                ->assertJsonPath('data.allow_registration', true)
                ->assertJsonPath('data.allow_self_registration', true)
                ->assertJsonPath('data.require_email_verification', false)
                ->assertJsonPath('data.require_admin_approval', false);
        }

        // Toggle every Super Admin switch including Google Login
        PlatformConfig::put([
            'general' => ['allow_self_registration' => false],
            'auth_methods' => ['email_password' => false, 'phone_otp' => true],
            'signup' => [
                'require_email_verification' => true,
                'require_admin_approval' => true,
                'email_admin_on_signup' => true,
            ],
            'google_auth' => [
                'web_client_id' => '1234567890-test.apps.googleusercontent.com',
                'enable_customers' => true,
                'enable_staff' => true,
            ],
        ]);

        foreach (['/api/v1/public/auth/methods', '/api/v1/public/auth-methods'] as $url) {
            $this->getJson($url)
                ->assertOk()
                ->assertJsonPath('data.email_password', false)
                ->assertJsonPath('data.phone_otp', true)
                ->assertJsonPath('data.google_login_enabled', true)
                ->assertJsonPath('data.google_staff_enabled', true)
                ->assertJsonPath('data.google_customers_enabled', true)
                ->assertJsonPath('data.allow_registration', false)
                ->assertJsonPath('data.allow_self_registration', false)
                ->assertJsonPath('data.require_email_verification', true)
                ->assertJsonPath('data.require_admin_approval', true);
        }
    }

    public function test_gift_cards_option_b_feature_flag_gating_globally_and_per_tenant(): void
    {
        // Bootstrap Store A with an online-visible item and a real gift card
        $regA = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Gift Mart Alpha',
            'owner_name' => 'Alpha Owner',
            'email' => 'alpha@giftmart.test',
            'password' => 'GiftPass123!',
            'slug' => 'gift-mart-alpha',
        ])->assertCreated();

        $tenantA = (string) $regA->json('data.store_id');
        $branchA = (string) $regA->json('data.branch_id');
        $slugA = (string) $regA->json('data.tenant.slug');

        $itemRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $branchA,
            'name' => 'Assam Tea Pack 500g',
            'sku' => 'TEA-500',
            'selling_price_paise' => 25000,
            'cost_paise' => 15000,
            'gst_bps' => 500,
            'opening_qty' => 20,
        ])->assertCreated();
        $itemId = (string) $itemRes->json('data.id');
        DB::table('store_items')->where('id', $itemId)->update(['online_visible' => true]);

        $gcRes = $this->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 10000,
        ])->assertCreated();
        $giftCardCode = (string) $gcRes->json('data.code');

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Bootstrap Store B (for per-tenant isolation verification)
        $regB = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Gift Mart Beta',
            'owner_name' => 'Beta Owner',
            'email' => 'beta@giftmart.test',
            'password' => 'GiftPass123!',
            'slug' => 'gift-mart-beta',
        ])->assertCreated();
        $slugB = (string) $regB->json('data.tenant.slug');
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // 1. Default ON -> publicStore, marketplace stores, org stores, lookup, and cart quote all reflect gift_cards_enabled = true
        $this->getJson("/api/v1/public/stores/{$slugA}")
            ->assertOk()
            ->assertJsonPath('data.gift_cards_enabled', true);

        $marketplaceOn = $this->getJson('/api/v1/public/stores')->assertOk();
        $alphaMarketOn = collect($marketplaceOn->json('data'))->firstWhere('public_slug', $slugA);
        $this->assertNotNull($alphaMarketOn);
        $this->assertTrue((bool) ($alphaMarketOn['gift_cards_enabled'] ?? false));

        $this->getJson("/api/v1/public/orgs/{$slugA}/stores")
            ->assertOk()
            ->assertJsonPath('data.0.gift_cards_enabled', true);

        $this->postJson("/api/v1/public/stores/{$slugA}/gift-cards/lookup", [
            'code' => $giftCardCode,
        ])->assertOk()
            ->assertJsonPath('data.valid', true)
            ->assertJsonPath('data.balance_paise', 10000);

        $this->postJson("/api/v1/public/stores/{$slugA}/cart/quote", [
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            'gift_card_code' => $giftCardCode,
        ])->assertOk()
            ->assertJsonPath('data.gift_cards_enabled', true)
            ->assertJsonPath('data.gift_card_discount_paise', 10000)
            ->assertJsonPath('data.gift_card_error', null);

        // 2. Turn OFF `online_store.gift_cards` via per-tenant override for Store A ONLY
        DB::table('tenant_business_feature_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantA,
            'feature_key' => 'online_store.gift_cards',
            'enabled' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        BusinessFeatures::forgetCache($tenantA);

        $this->getJson("/api/v1/public/stores/{$slugA}")
            ->assertOk()
            ->assertJsonPath('data.gift_cards_enabled', false);

        // Store B remains ON
        $this->getJson("/api/v1/public/stores/{$slugB}")
            ->assertOk()
            ->assertJsonPath('data.gift_cards_enabled', true);

        $marketplaceOffA = $this->getJson('/api/v1/public/stores')->assertOk();
        $alphaMarketOff = collect($marketplaceOffA->json('data'))->firstWhere('public_slug', $slugA);
        $this->assertFalse((bool) ($alphaMarketOff['gift_cards_enabled'] ?? true));

        $this->getJson("/api/v1/public/orgs/{$slugA}/stores")
            ->assertOk()
            ->assertJsonPath('data.0.gift_cards_enabled', false);

        // Public lookup returns 403 feature.disabled
        $this->postJson("/api/v1/public/stores/{$slugA}/gift-cards/lookup", [
            'code' => $giftCardCode,
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'feature.disabled')
            ->assertJsonPath('error.message', 'Gift cards are not enabled for this store.');

        // Cart quote returns gift_cards_enabled: false and refuses applying the gift card
        $this->postJson("/api/v1/public/stores/{$slugA}/cart/quote", [
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            'gift_card_code' => $giftCardCode,
        ])->assertOk()
            ->assertJsonPath('data.gift_cards_enabled', false)
            ->assertJsonPath('data.gift_card_discount_paise', 0)
            ->assertJsonPath('data.applied_gift_card', null)
            ->assertJsonPath('data.gift_card_error', 'Gift cards are not enabled for this store.');

        // PlaceOrder rejects gift card submission with 403 feature.disabled
        $this->postJson("/api/v1/public/stores/{$slugA}/checkout", [
            'customer_name' => 'Shopper Test',
            'customer_phone' => '9876500001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'gift_card_code' => $giftCardCode,
            'address_line' => '42 MG Road',
            'city' => 'Bengaluru',
            'pincode' => '560001',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'feature.disabled');

        // 3. Remove per-tenant override and disable `online_store.gift_cards` GLOBALLY -> BOTH stores turn OFF
        DB::table('tenant_business_feature_overrides')->where('tenant_id', $tenantA)->delete();
        DB::table('platform_feature_states')->updateOrInsert(
            ['feature_key' => 'online_store.gift_cards'],
            ['global_enabled' => false, 'created_at' => now(), 'updated_at' => now()],
        );
        BusinessFeatures::forgetCache($tenantA);
        BusinessFeatures::forgetCache();

        $this->getJson("/api/v1/public/stores/{$slugA}")
            ->assertOk()
            ->assertJsonPath('data.gift_cards_enabled', false);

        $this->getJson("/api/v1/public/stores/{$slugB}")
            ->assertOk()
            ->assertJsonPath('data.gift_cards_enabled', false);

        $this->postJson("/api/v1/public/stores/{$slugA}/gift-cards/lookup", [
            'code' => $giftCardCode,
        ])->assertStatus(403)->assertJsonPath('error.code', 'feature.disabled');
    }

    public function test_email_admin_on_signup_dispatches_company_merchant_registered_notification_on_web_and_pos(): void
    {
        PlatformConfig::put([
            'general' => [
                'allow_self_registration' => true,
                'company_email' => 'ops@selfx.test',
            ],
            'signup' => [
                'require_admin_approval' => false,
                'require_email_verification' => false,
                'email_admin_on_signup' => true,
            ],
        ]);

        $webReg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Alert Web Store',
            'owner_name' => 'Alert Web Owner',
            'email' => 'owner@alertweb.test',
            'password' => 'AlertPass123!',
        ])->assertCreated();
        $webTenantId = (string) $webReg->json('data.store_id');

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $webTenantId,
            'template' => 'company_merchant_registered',
        ]);

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $posReg = $this->postJson('/api/v1/public/pos/register-tenant', [
            'business_name' => 'Alert POS Store',
            'owner_name' => 'Alert POS Owner',
            'email' => 'owner@alertpos.test',
            'password' => 'AlertPass123!',
        ])->assertCreated();
        $posTenantId = (string) $posReg->json('data.tenant.id');

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $posTenantId,
            'template' => 'company_merchant_registered',
        ]);
    }
}
