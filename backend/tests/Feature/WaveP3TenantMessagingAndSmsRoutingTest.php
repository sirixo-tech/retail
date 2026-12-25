<?php

namespace Tests\Feature;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Inventory\Support\PurchaseLifecycleStateMachine;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Tenancy\Models\Store;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP3TenantMessagingAndSmsRoutingTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $slug = 'verma-mart';

    private string $otherTenantId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Rohan Verma',
            'email' => 'owner@verma.store',
            'password' => 'first-pass-1',
            'business_name' => 'Verma Mart',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Other Owner',
            'email' => 'owner@other.store',
            'password' => 'first-pass-1',
            'business_name' => 'Other Retail',
            'slug' => 'other-retail',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $store = Store::query()->where('public_slug', $this->slug)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $otherStore = Store::query()->where('public_slug', 'other-retail')->firstOrFail();
        $this->otherTenantId = (string) $otherStore->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@verma.store',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();
    }

    public function test_email_sms_and_whatsapp_save_hydrate_preserve_masked_secrets_and_send_test(): void
    {
        Http::fake([
            'https://control.msg91.com/api/v5/flow' => Http::response([
                'type' => 'success',
                'request_id' => 'msg91-req-1001',
            ], 200),
            'https://graph.facebook.com/v21.0/1092837465001/messages' => Http::response([
                'messaging_product' => 'whatsapp',
                'messages' => [['id' => 'wamid.test.001']],
            ], 200),
        ]);

        // 1. Save Email configuration & verify hydration + secret encryption + masked re-save preservation
        $this->putJson('/api/v1/integrations/email', [
            'enabled' => true,
            'fields' => [
                'driver' => 'smtp',
                'host' => 'smtp.verma.store',
                'port' => '587',
                'encryption' => 'tls',
                'username' => 'orders@verma.store',
                'from_email' => 'orders@verma.store',
                'from_name' => 'Verma Mart',
                'enabled' => true,
            ],
            'secrets' => [
                'password' => 'smtp-secret-2026',
            ],
        ])->assertOk();

        $emailGet = $this->getJson('/api/v1/integrations/email')->assertOk();
        $emailGet->assertJsonPath('data.integration.fields.from_email', 'orders@verma.store')
            ->assertJsonPath('data.integration.fields.enabled', true)
            ->assertJsonPath('data.integration.secret_keys', ['password']);
        $this->assertStringNotContainsString('smtp-secret-2026', (string) $emailGet->getContent());

        // Re-save with masked placeholder must preserve stored secret
        $this->putJson('/api/v1/integrations/email', [
            'enabled' => true,
            'fields' => [
                'driver' => 'smtp',
                'host' => 'smtp.verma.store',
                'port' => '587',
                'encryption' => 'tls',
                'username' => 'orders@verma.store',
                'from_email' => 'orders@verma.store',
                'from_name' => 'Verma Mart Updated',
                'enabled' => true,
            ],
            'secrets' => [
                'password' => '••••••••••••••••',
            ],
        ])->assertOk();

        $emailRec = TenantIntegrationStore::get($this->tenantId, 'email');
        $this->assertSame('smtp-secret-2026', TenantIntegrationStore::decryptSecrets($emailRec)['password'] ?? null);

        // Email send-test must return 200 (zero PHP TypeError) and record delivery log
        $this->postJson('/api/v1/integrations/email/send-test', [
            'to' => 'buyer@example.com',
        ])->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.to', 'buyer@example.com');

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'email',
            'template' => 'integration.test',
            'status' => 'sent',
            'recipient' => 'buyer@example.com',
        ]);

        // 2. Save SMS configuration (MSG91 Flow v5) & verify send-test + secret preservation
        $this->putJson('/api/v1/integrations/sms', [
            'enabled' => true,
            'fields' => [
                'provider' => 'msg91',
                'sender_header' => 'VERMAM',
                'dlt_entity_id' => '1701159876543210001',
                'dlt_template_id' => '1707169000000000001',
                'otp_template_id' => '1707169000000000002',
                'enabled' => true,
            ],
            'secrets' => [
                'api_key' => 'msg91-secret-key-999',
            ],
        ])->assertOk();

        $smsGet = $this->getJson('/api/v1/integrations/sms')->assertOk();
        $smsGet->assertJsonPath('data.integration.fields.provider', 'msg91')
            ->assertJsonPath('data.integration.fields.sender_header', 'VERMAM')
            ->assertJsonPath('data.integration.fields.enabled', true)
            ->assertJsonPath('data.integration.secret_keys', ['api_key']);
        $this->assertStringNotContainsString('msg91-secret-key-999', (string) $smsGet->getContent());

        // Re-save with masked api_key preserves secret
        $this->putJson('/api/v1/integrations/sms', [
            'enabled' => true,
            'fields' => [
                'provider' => 'msg91',
                'sender_header' => 'VERMAM',
                'dlt_entity_id' => '1701159876543210001',
                'dlt_template_id' => '1707169000000000001',
                'otp_template_id' => '1707169000000000002',
                'enabled' => true,
            ],
            'secrets' => ['api_key' => '••••••••••••••••'],
        ])->assertOk();

        $this->postJson('/api/v1/integrations/sms/send-test', [
            'to' => '+919876543210',
            'message' => 'Test SMS from Verma Mart',
        ])->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.provider_message_id', 'msg91-req-1001');

        Http::assertSent(function (HttpClientRequest $req): bool {
            return $req->url() === 'https://control.msg91.com/api/v5/flow'
                && $req->hasHeader('authkey', 'msg91-secret-key-999')
                && ($req['template_id'] ?? '') === '1707169000000000001';
        });

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'sms',
            'template' => 'integration.test',
            'status' => 'sent',
            'provider_message_id' => 'msg91-req-1001',
        ]);

        // 3. Save WhatsApp configuration & verify send-test calls real sendWhatsApp and persists provider_message_id
        $this->putJson('/api/v1/integrations/whatsapp', [
            'enabled' => true,
            'fields' => [
                'waba_id' => '104829103847123',
                'phone_number_id' => '1092837465001',
                'api_version' => 'v21.0',
                'verify_token' => 'verma_wa_verify_tok',
                'opt_in_required' => true,
                'enabled' => true,
            ],
            'secrets' => [
                'access_token' => 'EAAG_verma_live_token',
                'app_secret' => 'verma_meta_app_secret_123',
            ],
        ])->assertOk();

        $waGet = $this->getJson('/api/v1/integrations/whatsapp')->assertOk();
        $waGet->assertJsonPath('data.integration.fields.waba_id', '104829103847123')
            ->assertJsonPath('data.integration.fields.phone_number_id', '1092837465001')
            ->assertJsonPath('data.integration.fields.enabled', true);
        $this->assertStringContainsString("/api/v1/public/integrations/whatsapp/{$this->tenantId}/webhook", (string) $waGet->json('data.integration.inbound_url'));
        $this->assertStringNotContainsString('EAAG_verma_live_token', (string) $waGet->getContent());
        $this->assertStringNotContainsString('verma_meta_app_secret_123', (string) $waGet->getContent());

        $this->postJson('/api/v1/integrations/whatsapp/send-test', [
            'to' => '+919876543210',
        ])->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.provider_message_id', 'wamid.test.001');

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'whatsapp',
            'template' => 'integration.test',
            'status' => 'sent',
            'delivery_status' => 'sent',
            'provider_message_id' => 'wamid.test.001',
        ]);
    }

    public function test_whatsapp_template_sync_decrypts_token_and_dlr_webhook_enforces_strict_tenant_secret(): void
    {
        Http::fake([
            'https://graph.facebook.com/v21.0/104829103847123/message_templates*' => Http::response([
                'data' => [
                    ['id' => 'tpl_1', 'name' => 'order_confirmed', 'language' => 'en', 'category' => 'UTILITY', 'status' => 'APPROVED', 'components' => []],
                    ['id' => 'tpl_2', 'name' => 'pos_receipt', 'language' => 'en', 'category' => 'UTILITY', 'status' => 'APPROVED', 'components' => []],
                ],
            ], 200),
            'https://graph.facebook.com/v21.0/1092837465001/messages' => Http::response([
                'messaging_product' => 'whatsapp',
                'messages' => [['id' => 'wamid.dlr.track.99']],
            ], 200),
        ]);

        // Configure global Super Admin WhatsApp app_secret AND another tenant's secret
        PlatformConfig::put([
            'whatsapp' => [
                'app_secret' => 'SUPER_ADMIN_GLOBAL_SECRET',
            ],
        ]);
        TenantIntegrationStore::put($this->otherTenantId, 'whatsapp', [
            'enabled' => true,
            'status' => 'connected',
            'fields' => ['phone_number_id' => '222222222', 'waba_id' => '333333333', 'verify_token' => 'other_verify'],
            'secret' => encrypt(json_encode([
                'access_token' => 'OTHER_TOKEN',
                'app_secret' => 'OTHER_TENANT_SECRET',
            ])),
        ]);

        // Save Tenant A WhatsApp config
        $this->putJson('/api/v1/integrations/whatsapp', [
            'enabled' => true,
            'fields' => [
                'waba_id' => '104829103847123',
                'phone_number_id' => '1092837465001',
                'api_version' => 'v21.0',
                'verify_token' => 'tenant_a_verify_tok',
                'enabled' => true,
            ],
            'secrets' => [
                'access_token' => 'EAAG_DECRYPTED_SYNC_TOKEN',
                'app_secret' => 'TENANT_A_APP_SECRET',
            ],
        ])->assertOk();

        // Sync Meta templates MUST decrypt access_token and call Graph API
        $sync = $this->postJson('/api/v1/integrations/whatsapp/templates/sync')->assertOk();
        $sync->assertJsonPath('data.synced_count', 2)
            ->assertJsonPath('data.templates.0.name', 'order_confirmed');

        Http::assertSent(function (HttpClientRequest $req): bool {
            return str_contains($req->url(), '/v21.0/104829103847123/message_templates')
                && $req->hasHeader('Authorization', 'Bearer EAAG_DECRYPTED_SYNC_TOKEN');
        });

        // GET webhook verify: tenant token succeeds, wrong/cross-tenant token rejected 403
        $this->get("/api/v1/public/integrations/whatsapp/{$this->tenantId}/webhook?hub_mode=subscribe&hub_verify_token=tenant_a_verify_tok&hub_challenge=chal_123")
            ->assertOk()
            ->assertSee('chal_123');
        $this->get("/api/v1/public/integrations/whatsapp/{$this->tenantId}/webhook?hub_mode=subscribe&hub_verify_token=other_verify&hub_challenge=chal_123")
            ->assertStatus(403);

        // Send a WhatsApp message to create outbound log with provider_message_id
        $sendRes = app(TenantNotificationService::class)->sendWhatsAppText(
            $this->tenantId,
            '+919876543210',
            'Your order is packed!',
            ['store_id' => $this->storeId, 'event_key' => 'order_status_ready']
        );
        $this->assertTrue($sendRes['sent']);
        $this->assertSame('wamid.dlr.track.99', $sendRes['provider_message_id']);

        $dlrPayload = [
            'entry' => [[
                'changes' => [[
                    'value' => [
                        'statuses' => [[
                            'id' => 'wamid.dlr.track.99',
                            'status' => 'delivered',
                        ]],
                    ],
                ]],
            ]],
        ];
        $rawBody = json_encode($dlrPayload, JSON_THROW_ON_ERROR);

        // Signed with Super Admin global secret -> MUST be rejected (401)!
        $saSig = 'sha256='.hash_hmac('sha256', $rawBody, 'SUPER_ADMIN_GLOBAL_SECRET');
        $this->call(
            'POST',
            "/api/v1/public/integrations/whatsapp/{$this->tenantId}/webhook",
            [],
            [],
            [],
            ['CONTENT_TYPE' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => $saSig],
            $rawBody
        )->assertStatus(401);

        // Signed with Other Tenant's secret -> MUST be rejected (401)!
        $otherSig = 'sha256='.hash_hmac('sha256', $rawBody, 'OTHER_TENANT_SECRET');
        $this->call(
            'POST',
            "/api/v1/public/integrations/whatsapp/{$this->tenantId}/webhook",
            [],
            [],
            [],
            ['CONTENT_TYPE' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => $otherSig],
            $rawBody
        )->assertStatus(401);

        // Signed with Tenant A's real app_secret -> MUST succeed and update exact outbound row!
        $validSig = 'sha256='.hash_hmac('sha256', $rawBody, 'TENANT_A_APP_SECRET');
        $this->call(
            'POST',
            "/api/v1/public/integrations/whatsapp/{$this->tenantId}/webhook",
            [],
            [],
            [],
            ['CONTENT_TYPE' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => $validSig],
            $rawBody
        )->assertOk()
            ->assertJsonPath('data.received', true)
            ->assertJsonPath('data.updated', 1);

        $logRow = DB::table('notification_logs')
            ->where('tenant_id', $this->tenantId)
            ->where('provider_message_id', 'wamid.dlr.track.99')
            ->first();
        $this->assertNotNull($logRow);
        $this->assertSame('delivered', $logRow->delivery_status);
        $this->assertNotNull($logRow->delivered_at);
    }

    public function test_storefront_customer_otp_routes_tenant_sms_first_fails_explicitly_and_falls_back_to_platform_when_disabled(): void
    {
        // Configure Super Admin Platform SMS (Twilio)
        PlatformConfig::put([
            'sms_providers' => [
                'twilio' => [
                    'enabled' => true,
                    'active' => true,
                    'account_sid' => 'AC_PLATFORM_SID',
                    'auth_token' => 'PLATFORM_TWILIO_TOKEN',
                    'from' => '+15005550006',
                ],
            ],
        ]);

        // Configure Tenant SMS (MSG91, enabled = true)
        $this->putJson('/api/v1/integrations/sms', [
            'enabled' => true,
            'fields' => [
                'provider' => 'msg91',
                'sender_header' => 'VERMAM',
                'dlt_entity_id' => '1701159876543210001',
                'otp_template_id' => '1707169000000000099',
                'enabled' => true,
            ],
            'secrets' => [
                'api_key' => 'TENANT_MSG91_KEY',
            ],
        ])->assertOk();

        // 1. Tenant SMS enabled -> Storefront OTP MUST route to Tenant MSG91 (NOT Super Admin Twilio!)
        Http::fake([
            'https://control.msg91.com/api/v5/flow' => Http::sequence()
                ->push(['type' => 'success', 'request_id' => 'otp-tenant-1'], 200)
                ->push(['type' => 'error', 'message' => 'Insufficient balance'], 500),
            'https://api.twilio.com/2010-04-01/Accounts/AC_PLATFORM_SID/Messages.json' => Http::response(
                ['sid' => 'SM_PLATFORM_OK'],
                201
            ),
        ]);

        $res1 = $this->postJson("/api/v1/public/stores/{$this->slug}/otp", [
            'phone' => '9876500111',
        ])->assertOk();
        $res1->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.sms_source', 'tenant')
            ->assertJsonPath('data.sms_gateway_active', true);

        Http::assertSent(fn (HttpClientRequest $r): bool => $r->url() === 'https://control.msg91.com/api/v5/flow'
            && $r->hasHeader('authkey', 'TENANT_MSG91_KEY')
            && ($r['template_id'] ?? '') === '1707169000000000099');
        Http::assertNotSent(fn (HttpClientRequest $r): bool => str_contains($r->url(), 'api.twilio.com'));

        // 2. Carrier failure MUST NEVER silently return 200 {sent: true}
        $this->postJson("/api/v1/public/stores/{$this->slug}/otp", [
            'phone' => '9876500222',
        ])->assertStatus(502)
            ->assertJsonPath('error.code', 'sms.provider_error');
        $this->assertDatabaseMissing('customer_otps', [
            'store_id' => $this->storeId,
            'phone' => '9876500222',
        ]);

        // 3. Disable Tenant SMS -> Storefront OTP MUST cleanly fall back to Super Admin Twilio
        $this->putJson('/api/v1/integrations/sms', [
            'enabled' => false,
            'fields' => [
                'provider' => 'msg91',
                'sender_header' => 'VERMAM',
                'dlt_entity_id' => '1701159876543210001',
                'otp_template_id' => '1707169000000000099',
                'enabled' => false,
            ],
            'secrets' => [],
        ])->assertOk();

        $this->assertFalse(app(TenantNotificationService::class)->hasEnabledSms($this->tenantId, $this->storeId));

        $res3 = $this->postJson("/api/v1/public/stores/{$this->slug}/otp", [
            'phone' => '9876500333',
        ])->assertOk();
        $res3->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.sms_source', 'platform')
            ->assertJsonPath('data.sms_gateway_active', true);

        Http::assertSent(fn (HttpClientRequest $r): bool => str_contains($r->url(), 'Accounts/AC_PLATFORM_SID/Messages.json'));
        Http::assertSentCount(3);
    }

    public function test_tenant_supplier_po_notifications_and_order_status_sms_route_via_tenant_sms_with_platform_fallback(): void
    {
        // Create Supplier with phone & email
        $supplierId = (string) Str::uuid();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $this->tenantId,
            'name' => 'Apex Wholesale Distributors',
            'phone' => '+919822334455',
            'email' => 'orders@apexwholesale.test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $poId = (string) Str::uuid();
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'supplier_id' => $supplierId,
            'number' => 'PO-2026-0042',
            'status' => 'draft',
            'lifecycle_stage' => 'po_created',
            'total_paise' => 125000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Enable Tenant SMS (Fast2SMS DLT)
        $this->putJson('/api/v1/integrations/sms', [
            'enabled' => true,
            'fields' => [
                'provider' => 'fast2sms',
                'sender_header' => 'VERMAM',
                'dlt_entity_id' => '1701159876543210001',
                'dlt_template_id' => '1707169000000000055',
                'enabled' => true,
            ],
            'secrets' => [
                'api_key' => 'FAST2SMS_TENANT_KEY',
            ],
        ])->assertOk();

        Http::fake([
            'https://www.fast2sms.com/dev/bulkV2' => Http::response([
                'return' => true,
                'request_id' => 'f2s-po-101',
            ], 200),
        ]);

        // 1. PurchaseController::notifyPurchase dispatches SMS via Tenant's Fast2SMS with proper DLT fields
        $this->postJson("/api/v1/purchases/{$poId}/notify", ['channel' => 'sms'])
            ->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.source', 'tenant')
            ->assertJsonPath('data.provider', 'fast2sms');

        Http::assertSent(function (HttpClientRequest $req): bool {
            return $req->url() === 'https://www.fast2sms.com/dev/bulkV2'
                && $req->hasHeader('authorization', 'FAST2SMS_TENANT_KEY')
                && ($req['route'] ?? '') === 'dlt'
                && ($req['message'] ?? '') === '1707169000000000055'
                && str_contains((string) ($req['variables_values'] ?? ''), 'PO-2026-0042')
                && ($req['numbers'] ?? '') === '9822334455';
        });

        // 2. PurchaseLifecycleStateMachine::recordCreated dispatches SMS to supplier via Tenant SMS
        $poObj = DB::table('purchase_orders')->where('id', $poId)->first();
        PurchaseLifecycleStateMachine::recordCreated($poObj);

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'sms',
            'template' => 'po.po_created',
            'status' => 'sent',
            'reference_id' => $poId,
        ]);

        // 3. Disable Tenant SMS + enable Super Admin Platform SMS -> notifyPurchase & StoreOrderNotifier fall back cleanly
        $this->putJson('/api/v1/integrations/sms', [
            'enabled' => false,
            'fields' => [
                'provider' => 'fast2sms',
                'sender_header' => 'VERMAM',
                'enabled' => false,
            ],
        ])->assertOk();

        PlatformConfig::put([
            'sms_providers' => [
                'log' => [
                    'enabled' => true,
                    'active' => true,
                ],
            ],
        ]);

        $this->postJson("/api/v1/purchases/{$poId}/notify", ['channel' => 'sms'])
            ->assertOk()
            ->assertJsonPath('data.sent', true)
            ->assertJsonPath('data.source', 'platform')
            ->assertJsonPath('data.provider', 'log');

        // StoreOrderNotifier::onStatusChanged with delivery OTP uses fallback cleanly when tenant SMS is off
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'order_events' => [
                'out_for_delivery' => ['sms' => true, 'email' => false, 'whatsapp' => false],
            ],
        ])->assertOk();

        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-SMS-501',
            'customer_name' => 'Asha',
            'customer_phone' => '+919811223344',
            'fulfillment' => 'delivery',
            'status' => 'out_for_delivery',
            'payment_method' => 'cod',
            'payment_status' => 'unpaid',
            'subtotal_paise' => 50000,
            'delivery_fee_paise' => 0,
            'discount_paise' => 0,
            'total_paise' => 50000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orderObj = DB::table('orders')->where('id', $orderId)->first();
        app(StoreOrderNotifier::class)->onStatusChanged($this->tenantId, $orderObj, 'out_for_delivery', '654321');

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'sms',
            'template' => 'order_status_out_for_delivery',
            'status' => 'logged',
            'reference_id' => $orderId,
        ]);

        // 4. Disable BOTH Tenant SMS & Platform SMS -> explicit failure (`sent: false, error: 'sms.not_configured'`)
        PlatformConfig::put(['sms_providers' => []]);
        $noSms = app(TenantNotificationService::class)->sendTenantSmsOrFallback(
            $this->tenantId,
            '+919822334455',
            'Hello supplier',
            ['store_id' => $this->storeId, 'event_key' => 'po.manual_notify']
        );
        $this->assertFalse($noSms['sent']);
        $this->assertSame('sms.not_configured', $noSms['error']);
        $this->assertSame('none', $noSms['source']);

        $this->postJson("/api/v1/purchases/{$poId}/notify", ['channel' => 'sms'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'notification.failed');
    }

    public function test_legacy_field_aliases_and_email_bounce_suppression_work_cleanly(): void
    {
        Http::fake([
            'https://www.fast2sms.com/dev/bulkV2' => Http::response(['return' => true, 'request_id' => 'f2s-legacy-1'], 200),
        ]);

        // Legacy SMS field names (`gateway`, `sender_id`) saved in DB still work seamlessly
        TenantIntegrationStore::put($this->tenantId, 'sms', [
            'enabled' => true,
            'status' => 'connected',
            'fields' => [
                'gateway' => 'fast2sms',
                'sender_id' => 'LEGACY',
            ],
            'secret' => encrypt(json_encode(['api_key' => 'LEGACY_F2S_KEY'])),
        ], $this->storeId);

        $svc = app(TenantNotificationService::class);
        $this->assertTrue($svc->hasEnabledSms($this->tenantId, $this->storeId));
        $smsRes = $svc->sendSms($this->tenantId, '9876512345', 'Legacy alias check');
        $this->assertTrue($smsRes['sent']);
        $this->assertSame('fast2sms', $smsRes['provider']);

        // Legacy Email `from_address` + bounce suppression enforcement
        TenantIntegrationStore::put($this->tenantId, 'email', [
            'enabled' => true,
            'status' => 'connected',
            'fields' => [
                'host' => 'smtp.legacy.store',
                'port' => '587',
                'from_address' => 'legacy@verma.store',
                'from_name' => 'Legacy Store',
            ],
            'secret' => encrypt(json_encode(['password' => 'pass'])),
        ], $this->storeId);

        DB::table('email_suppressions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'email' => 'bounced@customer.test',
            'reason' => 'bounce',
            'source_event' => 'hard_bounce',
            'created_at' => now(),
        ]);

        $suppressedRes = $svc->sendEmail($this->tenantId, 'bounced@customer.test', 'Order', '<p>Hi</p>');
        $this->assertSame('suppressed', $suppressedRes['status']);
        $this->assertFalse($suppressedRes['sent']);

        $okRes = $svc->sendEmail($this->tenantId, 'good@customer.test', 'Order', '<p>Hi</p>');
        $this->assertSame('sent', $okRes['status']);
        $this->assertTrue($okRes['sent']);
    }
}
