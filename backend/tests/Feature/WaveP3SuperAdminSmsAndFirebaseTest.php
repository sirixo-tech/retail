<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantScope;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP3SuperAdminSmsAndFirebaseTest extends TestCase
{
    use RefreshDatabase;

    private function loginPlatformAdmin(): void
    {
        $this->seed(DatabaseSeeder::class);
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
    }

    /**
     * @return array{tenant: Tenant, store: Store, owner: User, qr_token: string}
     */
    private function createTenantWorkspace(string $slug, string $ownerPhone = '+919876501111'): array
    {
        $this->seed(DatabaseSeeder::class);

        $email = "owner+{$slug}@selfx.test";
        $tenant = app(CreateTenant::class)->handle([
            'business_name' => Str::title(str_replace('-', ' ', $slug)),
            'legal_name' => Str::title(str_replace('-', ' ', $slug)),
            'slug' => $slug,
            'owner_name' => 'Owner '.$slug,
            'email' => $email,
            'phone' => $ownerPhone,
            'password' => 'SecretPass@123',
            'plan_code' => 'business',
            'kind' => 'single_store',
        ], null);

        $tenant = $tenant->fresh();
        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update([
            'must_change_password' => false,
            'phone_e164' => $ownerPhone,
        ]);

        $store = Store::withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenant->id)
            ->firstOrFail();

        $qrToken = 'qr-'.Str::lower(Str::random(24));
        $store->update([
            'status' => 'active',
            'is_default' => true,
            'public_slug' => $slug,
            'staff_qr_token' => $qrToken,
            'staff_qr_enabled' => true,
        ]);

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner->fresh(),
            'qr_token' => $qrToken,
        ];
    }

    public function test_super_admin_sms_gateway_dispatches_msg91_fast2sms_twilio_and_sns_with_real_payloads(): void
    {
        $this->loginPlatformAdmin();
        $gateway = app(SmsGateway::class);

        // 1. MSG91 v5 Flow + DLT headers & error parsing
        Http::fake([
            'control.msg91.com/api/v5/flow' => Http::sequence()
                ->push(['type' => 'success', 'request_id' => 'req_msg91_1'], 200)
                ->push(['type' => 'error', 'message' => 'Authentication failure'], 200),
        ]);

        PlatformConfig::put([
            'sms_providers' => [
                'msg91' => [
                    'enabled' => true,
                    'active' => true,
                    'auth_key' => 'msg91-real-auth-key',
                    'sender_id' => 'SIRIXO',
                    'template_id' => '1207169999999999999',
                    'dlt_entity_id' => '1701159283746192837',
                ],
            ],
        ]);

        $res = $gateway->send('9876543210', 'Your SelfX OTP is 482910.');
        $this->assertSame('sent', $res['status']);

        Http::assertSent(function (HttpClientRequest $req): bool {
            return $req->url() === 'https://control.msg91.com/api/v5/flow'
                && $req->hasHeader('authkey', 'msg91-real-auth-key')
                && $req['template_id'] === '1207169999999999999'
                && $req['sender'] === 'SIRIXO'
                && $req['PE_ID'] === '1701159283746192837'
                && $req['DLT_TE_ID'] === '1207169999999999999'
                && $req['recipients'][0]['mobiles'] === '919876543210'
                && $req['recipients'][0]['VAR1'] === 'Your SelfX OTP is 482910.';
        });

        // MSG91 HTTP 200 with type=error must be caught as failed
        $errRes = $gateway->send('9876543210', 'Your SelfX OTP is 482910.');
        $this->assertSame('failed', $errRes['status']);
        $this->assertStringContainsString('Authentication failure', $errRes['detail']);

        // 2. Fast2SMS DLT route + /api/v1/platform/sms/test endpoint
        Http::fake([
            'www.fast2sms.com/dev/bulkV2' => Http::sequence()
                ->push(['return' => true, 'request_id' => 'f2s_001'], 200)
                ->push(['return' => false, 'message' => 'Invalid API key'], 401),
        ]);

        PlatformConfig::put([
            'sms_providers' => [
                'fast2sms' => [
                    'enabled' => true,
                    'active' => true,
                    'api_key' => 'fast2sms-live-token',
                    'route' => 'dlt',
                    'sender_id' => 'SIRIXO',
                    'template_id' => '164400',
                    'dlt_entity_id' => '1701159283746192837',
                ],
            ],
        ]);

        $testEndpointRes = $this->postJson('/api/v1/platform/sms/test', [
            'phone' => '+919876543210',
        ])->assertOk();
        $testEndpointRes->assertJsonPath('data.status', 'sent')
            ->assertJsonPath('data.provider', 'fast2sms');

        Http::assertSent(function (HttpClientRequest $req): bool {
            return $req->url() === 'https://www.fast2sms.com/dev/bulkV2'
                && $req->hasHeader('authorization', 'fast2sms-live-token')
                && $req['route'] === 'dlt'
                && $req['sender_id'] === 'SIRIXO'
                && $req['message'] === '164400'
                && $req['entity_id'] === '1701159283746192837'
                && $req['numbers'] === '9876543210'
                && str_contains((string) $req['variables_values'], '123456');
        });

        $this->postJson('/api/v1/platform/sms/test', [
            'phone' => '9876543210',
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'sms.failed');

        // 3. Twilio Basic Auth + Form payload
        Http::fake([
            'api.twilio.com/2010-04-01/Accounts/AC_TEST_12345/Messages.json' => Http::response(['sid' => 'SM_001', 'status' => 'queued'], 201),
        ]);

        PlatformConfig::put([
            'sms_providers' => [
                'twilio' => [
                    'enabled' => true,
                    'active' => true,
                    'account_sid' => 'AC_TEST_12345',
                    'auth_token' => 'twilio-secret-token',
                    'from' => '+14155550100',
                ],
            ],
        ]);

        $twilioRes = $gateway->send('9876543210', 'Twilio test OTP 654321');
        $this->assertSame('sent', $twilioRes['status']);

        Http::assertSent(function (HttpClientRequest $req): bool {
            $expectedAuth = 'Basic '.base64_encode('AC_TEST_12345:twilio-secret-token');

            return $req->url() === 'https://api.twilio.com/2010-04-01/Accounts/AC_TEST_12345/Messages.json'
                && $req->hasHeader('Authorization', $expectedAuth)
                && $req['From'] === '+14155550100'
                && $req['To'] === '+919876543210'
                && $req['Body'] === 'Twilio test OTP 654321';
        });

        // 4. Amazon SNS SigV4 + Transactional SMSType + DLT Entity ID
        Http::fake([
            'sns.ap-south-1.amazonaws.com/*' => Http::response('<PublishResponse><PublishResult><MessageId>msg-1</MessageId></PublishResult></PublishResponse>', 200),
        ]);

        PlatformConfig::put([
            'sms_providers' => [
                'sns' => [
                    'enabled' => true,
                    'active' => true,
                    'access_key' => 'AKIAIOSFODNN7REALKEY',
                    'secret' => 'aws-secret-key-test',
                    'region' => 'ap-south-1',
                    'sender_id' => 'SIRIXO',
                    'dlt_entity_id' => '1701159283746192837',
                ],
            ],
        ]);

        $snsRes = $gateway->send('9876543210', 'SNS OTP 112233');
        $this->assertSame('sent', $snsRes['status']);

        Http::assertSent(function (HttpClientRequest $req): bool {
            $authHeader = $req->header('Authorization')[0] ?? '';

            return $req->url() === 'https://sns.ap-south-1.amazonaws.com/'
                && str_starts_with($authHeader, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7REALKEY/')
                && str_contains($req->body(), 'AWS.SNS.SMS.SMSType')
                && str_contains($req->body(), 'Transactional')
                && str_contains($req->body(), 'AWS.MM.SMS.EntityId');
        });
    }

    public function test_firebase_phone_auth_uses_unified_platform_push_settings_with_zero_config_split(): void
    {
        $this->loginPlatformAdmin();
        $gateway = app(SmsGateway::class);

        // Initially unconfigured
        $this->assertFalse($gateway->firebaseWebConfig()['configured']);
        $this->assertFalse($gateway->isFirebasePhoneAuthEnabled());
        $this->assertSame(['active' => false], $gateway->publicFirebase());

        // Save Firebase Web Config ONLY in Push Notifications (platform_push_settings) — zero duplication in sms_providers
        $this->putJson('/api/v1/platform/push-notifications', [
            'web_api_key' => 'AIzaSyUnifiedFirebaseKey123456',
            'auth_domain' => 'sirixo-retail.firebaseapp.com',
            'project_id' => 'sirixo-retail',
            'app_id' => '1:9876543210:web:abcdef123456',
            'messaging_sender_id' => '9876543210',
        ])->assertOk();

        $web = $gateway->firebaseWebConfig();
        $this->assertTrue($web['configured']);
        $this->assertSame('platform_push_settings', $web['source']);
        $this->assertSame('AIzaSyUnifiedFirebaseKey123456', $web['api_key']);
        $this->assertSame('sirixo-retail', $web['project_id']);

        // Still disabled until Super Admin turns on auth.firebase_phone_auth_enabled
        $this->assertFalse($gateway->isFirebasePhoneAuthEnabled());
        $this->getJson('/api/v1/platform/settings')
            ->assertOk()
            ->assertJsonPath('data.auth.firebase_phone_auth_enabled', false)
            ->assertJsonPath('data.firebase_phone_auth_status.web_config_configured', true)
            ->assertJsonPath('data.firebase_phone_auth_status.project_id', 'sirixo-retail')
            ->assertJsonPath('data.firebase_phone_auth_status.ready', false);

        // Enable Firebase Phone Auth via Platform Settings -> Authentication
        $this->putJson('/api/v1/platform/settings', [
            'settings' => [
                'auth' => ['firebase_phone_auth_enabled' => true],
            ],
        ])->assertOk()
            ->assertJsonPath('data.auth.firebase_phone_auth_enabled', true)
            ->assertJsonPath('data.firebase_phone_auth_status.ready', true)
            ->assertJsonPath('data.firebase_phone_auth_status.source', 'platform_push_settings');

        $this->assertTrue($gateway->isFirebasePhoneAuthEnabled());

        $publicFb = $gateway->publicFirebase();
        $this->assertTrue($publicFb['active']);
        // Public Web API Key must NEVER be masked
        $this->assertSame('AIzaSyUnifiedFirebaseKey123456', $publicFb['api_key']);
        $this->assertSame('sirixo-retail.firebaseapp.com', $publicFb['auth_domain']);
        $this->assertSame('sirixo-retail', $publicFb['project_id']);
        $this->assertSame('1:9876543210:web:abcdef123456', $publicFb['app_id']);
        $this->assertSame('9876543210', $publicFb['messaging_sender_id']);

        // Public auth methods exposes live unmasked Firebase Web Config
        $this->getJson('/api/v1/public/auth/methods')
            ->assertOk()
            ->assertJsonPath('data.firebase_phone_auth_enabled', true)
            ->assertJsonPath('data.firebase.active', true)
            ->assertJsonPath('data.firebase.api_key', 'AIzaSyUnifiedFirebaseKey123456')
            ->assertJsonPath('data.firebase.project_id', 'sirixo-retail');

        // Backwards-compatible non-destructive fallback if platform_push_settings is empty but legacy sms_providers.firebase had keys
        DB::table('platform_push_settings')->delete();
        PlatformConfig::put([
            'auth' => ['firebase_phone_auth_enabled' => true],
            'sms_providers' => [
                'firebase' => [
                    'enabled' => true,
                    'active' => false,
                    'api_key' => 'AIzaSyLegacyFallbackKey999',
                    'auth_domain' => 'legacy.firebaseapp.com',
                    'project_id' => 'legacy-proj',
                    'app_id' => '1:111:web:legacy',
                    'messaging_sender_id' => '111',
                ],
            ],
        ]);

        $fallbackWeb = $gateway->firebaseWebConfig();
        $this->assertTrue($fallbackWeb['configured']);
        $this->assertSame('legacy_sms_providers', $fallbackWeb['source']);
        $this->assertSame('AIzaSyLegacyFallbackKey999', $fallbackWeb['api_key']);
        $this->assertTrue($gateway->isFirebasePhoneAuthEnabled());
    }

    public function test_can_send_arbitrary_is_false_when_only_firebase_is_enabled_and_log_blocked_in_production(): void
    {
        $this->loginPlatformAdmin();
        $gateway = app(SmsGateway::class);

        DB::table('platform_push_settings')->insert([
            'id' => (string) Str::uuid7(),
            'web_api_key' => 'AIzaSyOnlyFirebaseKey',
            'auth_domain' => 'only-fb.firebaseapp.com',
            'project_id' => 'only-fb',
            'app_id' => '1:222:web:onlyfb',
            'status' => 'ready',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Even if legacy sms_providers.firebase was marked enabled+active, SmsGateway MUST NEVER treat it as a transactional carrier
        PlatformConfig::put([
            'auth' => ['firebase_phone_auth_enabled' => true],
            'sms_providers' => [
                'firebase' => [
                    'enabled' => true,
                    'active' => true,
                    'api_key' => 'AIzaSyOnlyFirebaseKey',
                    'auth_domain' => 'only-fb.firebaseapp.com',
                    'project_id' => 'only-fb',
                    'app_id' => '1:222:web:onlyfb',
                ],
            ],
        ]);

        $this->assertTrue($gateway->isFirebasePhoneAuthEnabled());
        $this->assertNull($gateway->active());
        $this->assertFalse($gateway->canSendArbitrary());

        $sendRes = $gateway->send('+919876543210', 'OTP 123456');
        $this->assertSame('not_configured', $sendRes['status']);

        $this->postJson('/api/v1/platform/sms/test', ['phone' => '9876543210'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'sms.not_configured');

        // Enabling a real transactional DLT gateway works SIMULTANEOUSLY with Firebase Phone Auth!
        PlatformConfig::put([
            'auth' => ['firebase_phone_auth_enabled' => true],
            'sms_providers' => [
                'msg91' => [
                    'enabled' => true,
                    'active' => true,
                    'auth_key' => 'msg91-key',
                    'sender_id' => 'SIRIXO',
                    'template_id' => '1207160000000000001',
                ],
            ],
        ]);

        $this->assertTrue($gateway->isFirebasePhoneAuthEnabled());
        $this->assertTrue($gateway->canSendArbitrary());
        $this->assertSame('msg91', $gateway->active()['key']);

        // Log driver is allowed in testing, but blocked in production
        PlatformConfig::put([
            'sms_providers' => [
                'log' => ['enabled' => true, 'active' => true],
            ],
        ]);
        $this->assertTrue($gateway->canSendArbitrary());

        $this->app->detectEnvironment(fn () => 'production');
        try {
            $this->assertFalse($gateway->canSendArbitrary());
            $this->assertSame('not_configured', $gateway->send('+919876543210', 'OTP 123456')['status']);
        } finally {
            $this->app->detectEnvironment(fn () => 'testing');
        }
    }

    public function test_portal_customer_staff_qr_and_auth_controllers_return_503_not_silent_200_in_production_when_unconfigured(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $ws = $this->createTenantWorkspace('prod-otp-guard', '+919876509101');
        $tenantId = (string) $ws['tenant']->id;
        $storeSlug = (string) $ws['store']->public_slug;
        $qrToken = $ws['qr_token'];

        // Create a customer under this tenant
        DB::table('customers')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'name' => 'Asha Customer',
            'phone_e164' => '+919876509202',
            'email' => 'asha@prod-otp-guard.test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Configure ONLY Firebase Phone Auth (NO transactional DLT SMS carrier)
        DB::table('platform_push_settings')->insert([
            'id' => (string) Str::uuid7(),
            'web_api_key' => 'AIzaSyProdOnlyFbKey',
            'auth_domain' => 'prod-fb.firebaseapp.com',
            'project_id' => 'prod-fb',
            'app_id' => '1:333:web:prodfb',
            'status' => 'ready',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        PlatformConfig::put([
            'auth' => ['firebase_phone_auth_enabled' => true],
            'sms_providers' => [],
        ]);

        Cache::flush();
        $this->app->detectEnvironment(fn () => 'production');
        try {
            // 1. PortalAuthController -> 503 sms.not_configured (NEVER silent 200 {sent: true}!)
            $this->postJson('/api/v1/public/portals/otp/request', [
                'portal' => 'customer',
                'identifier' => '9876509202',
                'store_slug' => $storeSlug,
            ])->assertStatus(503)
                ->assertJsonPath('error.code', 'sms.not_configured');
            $this->assertSame(0, DB::table('portal_otp_codes')->count());

            // 2. CustomerPortalController -> 503 sms.not_configured
            $this->postJson('/api/v1/customer-portal/request-otp', [
                'phone' => '9876509202',
                'store_slug' => $storeSlug,
            ])->assertStatus(503)
                ->assertJsonPath('error.code', 'sms.not_configured');

            // 3. StaffQrController -> 503 sms.not_configured
            $this->postJson("/api/v1/staff-qr/{$qrToken}/otp/request", [
                'phone' => '9876509101',
            ])->assertStatus(503)
                ->assertJsonPath('error.code', 'sms.not_configured');

            // 4. AuthController (platform admin OTP & register with supports_firebase_auth=false) -> 503 sms.not_configured
            DB::table('users')
                ->where('email', 'admin@selfx.test')
                ->update(['phone_e164' => '+919876509303']);
            $this->postJson('/api/v1/auth/phone/request', [
                'phone' => '9876509303',
                'purpose' => 'platform',
            ])->assertStatus(503)
                ->assertJsonPath('error.code', 'sms.not_configured');

            $this->postJson('/api/v1/auth/phone/request', [
                'phone' => '9876509404',
                'purpose' => 'register',
                'supports_firebase_auth' => false,
            ])->assertStatus(503)
                ->assertJsonPath('error.code', 'sms.not_configured');

            // 5. When transactional carrier IS configured but upstream returns HTTP 500 -> 502 sms.failed across all controllers
            PlatformConfig::put([
                'sms_providers' => [
                    'msg91' => [
                        'enabled' => true,
                        'active' => true,
                        'auth_key' => 'broken-key',
                        'sender_id' => 'SIRIXO',
                        'template_id' => '1207160000000000001',
                    ],
                ],
            ]);
            Http::fake([
                'control.msg91.com/*' => Http::response(['type' => 'error', 'message' => 'Gateway down'], 500),
            ]);

            $this->postJson('/api/v1/public/portals/otp/request', [
                'portal' => 'customer',
                'identifier' => '9876509202',
                'store_slug' => $storeSlug,
            ])->assertStatus(502)
                ->assertJsonPath('error.code', 'sms.failed');

            $this->postJson('/api/v1/customer-portal/request-otp', [
                'phone' => '9876509202',
                'store_slug' => $storeSlug,
            ])->assertStatus(502)
                ->assertJsonPath('error.code', 'sms.failed');

            $this->postJson("/api/v1/staff-qr/{$qrToken}/otp/request", [
                'phone' => '9876509101',
            ])->assertStatus(502)
                ->assertJsonPath('error.code', 'sms.failed');

            $this->postJson('/api/v1/auth/phone/request', [
                'phone' => '9876509303',
                'purpose' => 'platform',
            ])->assertStatus(502)
                ->assertJsonPath('error.code', 'sms.failed');
        } finally {
            $this->app->detectEnvironment(fn () => 'testing');
        }
    }

    public function test_tenant_portals_use_tenant_sms_first_and_fallback_to_super_admin_sms_while_platform_auth_uses_super_admin_sms(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $ws = $this->createTenantWorkspace('dual-tier-sms', '+919876511100');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;
        $storeSlug = (string) $ws['store']->public_slug;
        $qrToken = $ws['qr_token'];

        DB::table('customers')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'name' => 'Rohan Buyer',
            'phone_e164' => '+919876511200',
            'email' => 'rohan@dual-tier-sms.test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Configure Super Admin platform SMS -> MSG91
        PlatformConfig::put([
            'sms_providers' => [
                'msg91' => [
                    'enabled' => true,
                    'active' => true,
                    'auth_key' => 'superadmin-msg91-key',
                    'sender_id' => 'SIRIXO',
                    'template_id' => '1207161111111111111',
                ],
            ],
        ]);

        // Configure Tenant SMS -> Twilio
        TenantIntegrationStore::put($tenantId, 'sms', [
            'enabled' => true,
            'status' => 'connected',
            'fields' => [
                'provider' => 'twilio',
                'account_sid' => 'AC_TENANT_TWILIO',
                'from_number' => '+14155550188',
            ],
            'secret' => encrypt(json_encode(['api_key' => 'tenant-twilio-token'])),
        ], $storeId);

        Http::fake([
            'api.twilio.com/*' => Http::response(['sid' => 'SM_TENANT_1'], 201),
            'control.msg91.com/*' => Http::response(['type' => 'success', 'request_id' => 'REQ_PLATFORM_1'], 200),
        ]);

        // 1. Customer Portal OTP routes via Tenant's own Twilio first!
        $this->postJson('/api/v1/customer-portal/request-otp', [
            'phone' => '9876511200',
            'store_slug' => $storeSlug,
        ])->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.via', 'tenant');

        // 2. Staff QR OTP routes via Tenant's own Twilio first!
        $this->postJson("/api/v1/staff-qr/{$qrToken}/otp/request", [
            'phone' => '9876511100',
        ])->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.via', 'tenant');

        // 3. PortalAuthController routes via Tenant's own Twilio first!
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'customer',
            'identifier' => '9876511200',
            'store_slug' => $storeSlug,
        ])->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.via', 'tenant');

        Http::assertSentCount(3);
        Http::assertSent(fn (HttpClientRequest $req): bool => str_contains($req->url(), 'api.twilio.com/2010-04-01/Accounts/AC_TENANT_TWILIO'));
        Http::assertNotSent(fn (HttpClientRequest $req): bool => str_contains($req->url(), 'control.msg91.com'));

        // 4. Platform onboarding OTP (AuthController register) routes directly via Super Admin MSG91!
        $this->postJson('/api/v1/auth/phone/request', [
            'phone' => '9876511300',
            'purpose' => 'register',
        ])->assertOk()
            ->assertJsonPath('data.status', 'sent');

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->url() === 'https://control.msg91.com/api/v5/flow'
            && $req->hasHeader('authkey', 'superadmin-msg91-key'));

        // 5. Disable Tenant SMS -> tenant portal automatically falls back to Super Admin MSG91!
        TenantIntegrationStore::put($tenantId, 'sms', [
            'enabled' => false,
            'status' => 'disconnected',
            'fields' => [
                'provider' => 'twilio',
                'account_sid' => 'AC_TENANT_TWILIO',
                'from_number' => '+14155550188',
            ],
            'secret' => encrypt(json_encode(['api_key' => 'tenant-twilio-token'])),
        ], $storeId);

        $this->postJson('/api/v1/customer-portal/request-otp', [
            'phone' => '9876511200',
            'store_slug' => $storeSlug,
        ])->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.via', 'platform');
    }
}
