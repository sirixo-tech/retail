<?php

namespace Tests\Feature;

use App\Http\Middleware\VerifyBrowserCsrf;
use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiGateway;
use App\Modules\Ai\Services\ProductTranslationService;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Http\Controllers\OrderReturnController;
use App\Modules\Printing\Services\PairingService;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase2SecurityAndAuthTest extends TestCase
{
    use RefreshDatabase;

    private function provisionTenant(string $slug = 'sec-mart', string $email = 'owner@sec-mart.test', string $planCode = 'starter'): array
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Sec Owner',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => 'Security Mart',
            'phone' => '9876501234',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => $planCode,
        ])->assertCreated();

        $tenantId = (string) $res->json('data.id');
        $storeId = (string) DB::table('stores')->where('tenant_id', $tenantId)->value('id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        return [$tenantId, $storeId];
    }

    public function test_w2_1_sanctum_token_issuance_unpair_and_logout_everywhere_survive_cache_clear(): void
    {
        [$tenantId, $storeId] = $this->provisionTenant('sanctum-mart', 'owner@sanctum-mart.test');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@sanctum-mart.test',
            'password' => 'first-pass-1',
            'slug' => 'sanctum-mart',
        ])->assertOk();
        $this->changeRequiredPassword('first-pass-1', 'second-pass-2');

        $counterId = (string) DB::table('counters')->where('store_id', $storeId)->value('id');

        // Issue a Sanctum token bound to this terminal counter
        $tokRes = $this->postJson('/api/v1/auth/tokens', [
            'device_name' => 'Flutter POS #1',
            'store_id' => $storeId,
            'counter_id' => $counterId,
        ])->assertCreated();

        $terminalToken = (string) $tokRes->json('data.plain_text_token');
        $this->assertStringContainsString('|', $terminalToken);

        // Log out web cookie session so ONLY the Sanctum Bearer token can authenticate
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$terminalToken)
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('data.email', 'owner@sanctum-mart.test');

        // Unpair terminal via Sanctum token, flush cache, and prove token is immediately revoked (401)
        $this->withHeader('Authorization', 'Bearer '.$terminalToken)
            ->postJson("/api/v1/stores/{$storeId}/terminals/{$counterId}/unpair")
            ->assertOk();

        Cache::flush();

        $this->withHeader('Authorization', 'Bearer '.$terminalToken)
            ->getJson('/api/v1/auth/me')
            ->assertStatus(401);

        // Log back in (clearing the revoked Authorization header from previous assertions), issue another token, call logout-everywhere, flush cache -> 401
        $this->flushHeaders();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@sanctum-mart.test',
            'password' => 'second-pass-2',
            'slug' => 'sanctum-mart',
        ])->assertOk();

        $tok2 = (string) $this->postJson('/api/v1/auth/tokens', [
            'device_name' => 'Manager Tablet',
        ])->assertCreated()->json('data.plain_text_token');

        $this->postJson('/api/v1/auth/logout-everywhere')
            ->assertOk()
            ->assertJsonPath('data.ok', true);

        Cache::flush();

        $this->withHeader('Authorization', 'Bearer '.$tok2)
            ->getJson('/api/v1/auth/me')
            ->assertStatus(401);
    }

    public function test_w2_2_csrf_svg_block_kiosk_lockout_uniform_otp_and_secret_encryption(): void
    {
        [$tenantId, $storeId] = $this->provisionTenant('hard-mart', 'owner@hard-mart.test', 'professional');

        // 1. POST generate-pair-code works; GET returns 405
        $this->getJson('/api/v1/public/terminals/generate-pair-code')->assertStatus(405);
        $this->postJson('/api/v1/public/terminals/generate-pair-code')
            ->assertOk()
            ->assertJsonStructure(['data' => ['pairing_code', 'raw_code', 'token']]);

        // 2. Uniform 200 on unknown phone OTP request (prevents 404 enumeration)
        $this->postJson('/api/v1/auth/phone/request', [
            'phone' => '9111222333',
            'purpose' => 'staff',
        ])->assertOk()->assertJsonPath('data.status', 'sent');

        // 3. Kiosk PIN lockout after 5 failures -> 6th returns 423 (via paired Kiosk App Sanctum token)
        $kioskId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $kioskId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Lobby Kiosk',
            'code' => 'K1',
            'kind' => 'kiosk',
            'pin_hash' => Hash::make('4321'),
            'pairing_code' => '654321',
            'pairing_expires_at' => now()->addMinutes(10),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $claimRes = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '654321',
            'device_name' => 'Lockout Test Kiosk',
        ])->assertCreated();
        $kioskBearer = (string) $claimRes->json('data.token');

        for ($i = 0; $i < 5; $i++) {
            $this->withHeader('Authorization', 'Bearer '.$kioskBearer)
                ->postJson('/api/v1/kiosk/admin/verify-pin', [
                    'pin' => '9999',
                ])->assertStatus(422);
        }
        $this->withHeader('Authorization', 'Bearer '.$kioskBearer)
            ->postJson('/api/v1/kiosk/admin/verify-pin', [
                'pin' => '9999',
            ])->assertStatus(423);
        $this->flushHeaders();

        // 4. SVG logo upload rejected (422)
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $svgFile = UploadedFile::fake()->createWithContent('evil.svg', '<svg onload="alert(1)"></svg>');
        $this->post("/api/v1/platform/tenants/{$tenantId}/logo", ['logo' => $svgFile], ['Accept' => 'application/json'])
            ->assertStatus(422);

        // 5. CSRF enforcement on cookie-authenticated POST without X-XSRF-TOKEN -> 419, while Bearer bypasses CSRF
        $tokenRes = $this->postJson('/api/v1/auth/tokens', ['device_name' => 'CLI Admin'])->assertCreated();
        $bearer = (string) $tokenRes->json('data.plain_text_token');

        VerifyBrowserCsrf::$enforceInTests = true;
        try {
            $this->postJson('/api/v1/auth/tokens', ['device_name' => 'No Csrf'])
                ->assertStatus(419);

            $this->withHeader('Authorization', 'Bearer '.$bearer)
                ->postJson('/api/v1/auth/tokens', ['device_name' => 'Bearer Allowed'])
                ->assertCreated();
        } finally {
            VerifyBrowserCsrf::$enforceInTests = false;
        }

        // 6. supplier_email.smtp_password encrypted at rest with 'enc:' prefix
        TenantSettings::merge($tenantId, [
            'supplier_email' => [
                'use_custom_smtp' => true,
                'smtp_host' => 'smtp.example.test',
                'smtp_password' => 'SuperSecretSmtp99!',
            ],
        ]);
        $rawSettings = (string) DB::table('tenants')->where('id', $tenantId)->value('settings');
        $this->assertStringNotContainsString('SuperSecretSmtp99!', $rawSettings);
        $this->assertStringContainsString('enc:', $rawSettings);
        $this->assertSame('SuperSecretSmtp99!', TenantSettings::forTenant($tenantId)['supplier_email']['smtp_password']);

        // 7. Printer device_token hashed at rest (never stored plaintext on printers)
        $printerId = (string) Str::uuid7();
        DB::table('printers')->insert([
            'id' => $printerId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Billing Thermal',
            'transport' => 'agent',
            'driver' => 'escpos',
            'status' => 'offline',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $pairing = app(PairingService::class);
        $session = $pairing->initiatePairing($storeId, 'fp-test-1');
        $completed = $pairing->submitPairingCode($session->code, $storeId, '127.0.0.1', $printerId);
        $plainDeviceToken = $completed['device_token'];

        $printerRow = DB::table('printers')->where('id', $printerId)->first();
        $this->assertNull($printerRow->device_token);
        $this->assertSame(hash('sha256', $plainDeviceToken), $printerRow->device_token_hash);
        $this->assertTrue($pairing->validateDeviceToken($plainDeviceToken, $storeId));
    }

    public function test_w2_3_branch_scoped_staff_authz_and_storage_quota_enforcement(): void
    {
        [$tenantId, $storeA] = $this->provisionTenant('branch-mart', 'owner@branch-mart.test');

        $storeB = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $storeB,
            'tenant_id' => $tenantId,
            'name' => 'Branch B',
            'code' => 'BRB',
            'public_slug' => 'branch-mart-b',
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Create a Cashier pinned strictly to Store A via model_has_roles.store_id
        $cashierId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $cashierId,
            'kind' => 'staff',
            'name' => 'Branch A Cashier',
            'email' => 'cashier-a@branch-mart.test',
            'password' => Hash::make('CashierPass1!'),
            'must_change_password' => false,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $cashierId,
            'display_name' => 'Branch A Cashier',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $cashierRoleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', 'cashier')->value('id');
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $cashierRoleId,
            'model_id' => $cashierId,
            'model_type' => User::class,
            'tenant_id' => $tenantId,
            'store_id' => $storeA,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'cashier-a@branch-mart.test',
            'password' => 'CashierPass1!',
            'slug' => 'branch-mart',
            'branch_id' => $storeA,
        ])->assertOk();

        // Store A allowed
        $this->postJson("/api/v1/stores/{$storeA}/shifts/open", ['opening_cash_paise' => 10000])->assertCreated();

        // Store B blocked with 403 permission.branch_denied
        $this->postJson("/api/v1/stores/{$storeB}/shifts/open", ['opening_cash_paise' => 10000])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // Storage limit enforcement (limit.storage_mb = 0 -> 402 on logo upload)
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $featureId = (string) (DB::table('features')->where('key', 'limit.storage_mb')->value('id') ?? '');
        if ($featureId === '') {
            $featureId = (string) Str::uuid7();
            DB::table('features')->insert([
                'id' => $featureId,
                'key' => 'limit.storage_mb',
                'label' => 'Storage limit (MB)',
                'kind' => 'limit',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('tenant_feature_overrides')->updateOrInsert(
            ['tenant_id' => $tenantId, 'feature_id' => $featureId],
            ['id' => (string) Str::uuid7(), 'value' => 0, 'created_at' => now(), 'updated_at' => now()]
        );

        $pngFile = UploadedFile::fake()->image('logo.png', 10, 10);
        $this->post("/api/v1/platform/tenants/{$tenantId}/logo", ['logo' => $pngFile], ['Accept' => 'application/json'])
            ->assertStatus(402)
            ->assertJsonPath('error.code', 'entitlement.limit_exceeded');
    }

    public function test_w2_4_auth_policy_return_window_and_centralized_ai_gateway_metering(): void
    {
        [$tenantId, $storeId] = $this->provisionTenant('policy-mart', 'owner@policy-mart.test');

        // 1. require_two_factor & staff_phone_otp enforcement
        TenantSettings::merge($tenantId, [
            'return_window' => 3,
            'auth_policy' => [
                'require_two_factor' => true,
                'staff_phone_otp' => false,
            ],
        ]);

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@policy-mart.test',
            'password' => 'first-pass-1',
            'slug' => 'policy-mart',
        ])->assertOk()->assertJsonPath('data.require_two_factor_setup', true);

        $this->postJson('/api/v1/auth/phone/request', [
            'phone' => '9876501234',
            'purpose' => 'staff',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        // 2. return_window (3 days) blocks return on 5-day-old delivered order
        $oldOrder = (object) [
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'status' => 'delivered',
            'sale_id' => null,
            'delivered_at' => now()->subDays(5)->toDateTimeString(),
            'updated_at' => now()->subDays(5)->toDateTimeString(),
        ];

        $windowBlocked = false;
        try {
            OrderReturnController::createReturnForOrder($oldOrder, ['lines' => []]);
        } catch (\RuntimeException $e) {
            $windowBlocked = str_contains($e->getMessage(), 'Return window of 3 day(s) has expired');
        }
        $this->assertTrue($windowBlocked, 'Return past return_window must be rejected');

        // Grant AI credits entitlement override on this starter test tenant (FLOW-09 enforces real plan limits)
        $aiCreditFeatureId = DB::table('features')->where('key', 'limit.ai_credits_per_month')->value('id');
        if ($aiCreditFeatureId) {
            DB::table('tenant_feature_overrides')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'feature_id' => $aiCreditFeatureId,
                'value' => 200,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // 3. Centralized AiGateway metering for BOTH ProductTranslationService and Vision JSON
        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaFakeTestKey123456789',
            'gemini_model' => 'gemini-2.0-flash',
            'vision_model' => 'gemini-2.0-flash',
        ]);

        Http::fake([
            'https://generativelanguage.googleapis.com/*' => Http::sequence()
                ->push([
                    'candidates' => [['content' => ['parts' => [['text' => '{"single":{"name":"ताज़ा दूध","description":"1 लीटर"}}']]]]],
                    'usageMetadata' => ['promptTokenCount' => 50, 'candidatesTokenCount' => 25, 'totalTokenCount' => 75],
                ], 200)
                ->push([
                    'candidates' => [['content' => ['parts' => [['text' => '{"items":[{"name":"Basmati Rice 5kg","selling_price_rupees":450}]}']]]]],
                    'usageMetadata' => ['totalTokenCount' => 120],
                ], 200),
        ]);

        $translated = app(ProductTranslationService::class)->translateSingle('Fresh Milk', '1 Litre', 'Hindi', $tenantId);
        $this->assertSame('ताज़ा दूध', $translated['name']);

        $vision = app(AiGateway::class)->visionJson(
            'Extract items',
            base64_encode('fake-img-bytes'),
            'image/png',
            '',
            ['tenant_id' => $tenantId, 'feature' => 'ai_upload_vision', 'credits' => 2]
        );
        $this->assertTrue($vision['ok']);
        $this->assertSame('Basmati Rice 5kg', $vision['data']['items'][0]['name']);

        $this->assertTrue(
            DB::table('ai_usage_logs')->where('tenant_id', $tenantId)->where('feature', 'product_translation')->where('status', 'ok')->exists()
        );
        $this->assertTrue(
            DB::table('ai_usage_logs')->where('tenant_id', $tenantId)->where('feature', 'ai_upload_vision')->where('status', 'ok')->exists()
        );
    }
}
