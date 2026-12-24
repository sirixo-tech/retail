<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class MaskedCallingPromotionsStudioAndHandoffTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant: Tenant, store: Store, owner: User}
     */
    private function createProvisionedWorkspace(string $slug = 'm2m3m7-mart'): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'M2M3M7 Retail Pvt Ltd',
            'legal_name' => 'M2M3M7 Retail Pvt Ltd',
            'owner_name' => 'Workspace Owner',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'business',
        ], null);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $store->update([
            'gstin' => '29AAACW9999F1Z5',
            'state_code' => '29',
            'city' => 'Bengaluru',
            'pincode' => '560034',
            'lat' => 12.9352,
            'lng' => 77.6245,
            'accepts_online_orders' => true,
            'delivery_radius_km' => 25,
            'serviceable_pincodes' => ['560034', '560001'],
        ]);

        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        TenantSettings::merge((string) $tenant->id, [
            'direct_store_purchasing' => true,
            'ecommerce_enabled' => true,
            'gift_voucher_enabled' => true,
        ]);

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner,
        ];
    }

    /**
     * @param  array{tenant: Tenant, store: Store, owner: User}  $ws
     */
    private function actAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])->withSession([
            'tenant_id' => $ws['tenant']->id,
            'active_store_id' => $ws['store']->id,
        ]);
    }

    /**
     * @param  array{tenant: Tenant, store: Store, owner: User}  $ws
     */
    private function createItem(array $ws, string $sku, string $name, int $pricePaise, float $stock = 50.0): StoreItem
    {
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;

        $priceListId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id');
        if (! $priceListId) {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenantId,
                'name' => 'Default Retail',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'status' => 'active',
            'is_available' => true,
            'online_visible' => true,
            'track_stock' => true,
            'details' => json_encode(['gst_rate' => 0, 'kiosk_visible' => true]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'price_list_id' => $priceListId,
            'selling_price_paise' => $pricePaise,
            'mrp_paise' => $pricePaise,
            'min_qty' => 1,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $item = StoreItem::withoutGlobalScopes()->findOrFail($itemId);
        if ($stock > 0) {
            app(PostStock::class)->post($item, $stock, 'opening_stock', (int) round($pricePaise * 0.7), true, 'test_seed', $itemId);
        }

        return $item;
    }

    public function test_tenant_voice_calling_settings_encryption_preservation_isolation_and_test_call(): void
    {
        $ws1 = $this->createProvisionedWorkspace('voice-tenant-one');
        $tenant1 = $ws1['tenant'];

        // 1. Default GET returns clean unconfigured defaults
        $defaultRes = $this->actAsOwner($ws1)
            ->getJson('/api/v1/integrations/voice-calling')
            ->assertOk();
        $defaultRes->assertJsonPath('data.enabled', false)
            ->assertJsonPath('data.status', 'disconnected')
            ->assertJsonPath('data.provider', 'exotel')
            ->assertJsonPath('data.credentials_configured', false)
            ->assertJsonPath('data.exotel.api_token_configured', false);
        $this->assertStringContainsString('/api/v1/webhooks/telephony/exotel', (string) $defaultRes->json('data.webhook_urls.exotel'));

        // 2. Save Exotel + Knowlarity + Twilio credentials via Tenant Integrations
        $putRes = $this->actAsOwner($ws1)->putJson('/api/v1/integrations/voice-calling', [
            'enabled' => true,
            'provider' => 'exotel',
            'brand_caller_id' => 'FreshKart Delivery',
            'grace_window_minutes' => 20,
            'record_calls' => true,
            'webhook_token' => 'wh_secret_tenant_one_999',
            'exotel' => [
                'account_sid' => 'selfxretail1',
                'api_key' => 'exo_key_public_id',
                'api_token' => 'exo_super_secret_token_98765',
                'subdomain' => 'api.in.exotel.com',
                'exophone' => '+918047180000',
            ],
            'knowlarity' => [
                'sr_api_key' => 'kn_secret_api_key_11111',
                'auth_token' => 'kn_secret_auth_22222',
                'sr_number' => '+918045680000',
            ],
            'twilio' => [
                'account_sid' => 'AC1234567890abcdef',
                'auth_token' => 'tw_secret_auth_33333',
                'caller_id' => '+14155550199',
            ],
        ])->assertOk();

        // Secrets MUST be masked in response and encrypted at rest in tenant_integrations.secrets_encrypted
        $putRes->assertJsonPath('data.enabled', true)
            ->assertJsonPath('data.status', 'connected')
            ->assertJsonPath('data.credentials_configured', true)
            ->assertJsonPath('data.brand_caller_id', 'FreshKart Delivery')
            ->assertJsonPath('data.grace_window_minutes', 20)
            ->assertJsonPath('data.record_calls', true)
            ->assertJsonPath('data.webhook_token_configured', true)
            ->assertJsonPath('data.exotel.api_token', '••••••••')
            ->assertJsonPath('data.exotel.api_token_configured', true)
            ->assertJsonPath('data.knowlarity.sr_api_key', '••••••••')
            ->assertJsonPath('data.knowlarity.sr_api_key_configured', true)
            ->assertJsonPath('data.knowlarity.auth_token_configured', true)
            ->assertJsonPath('data.twilio.auth_token', '••••••••')
            ->assertJsonPath('data.twilio.auth_token_configured', true);

        $row = DB::table('tenant_integrations')
            ->where('tenant_id', $tenant1->id)
            ->where('provider', 'voice_calling')
            ->first();
        $this->assertNotNull($row);
        $this->assertSame('connected', (string) $row->status);
        $this->assertTrue((bool) $row->enabled);
        $rawEncrypted = (string) ($row->secrets_encrypted ?? '');
        $rawFields = (string) ($row->fields_json ?? '');
        $this->assertNotSame('', $rawEncrypted);
        $this->assertStringNotContainsString('exo_super_secret_token_98765', $rawEncrypted);
        $this->assertStringNotContainsString('kn_secret_api_key_11111', $rawEncrypted);
        $this->assertStringNotContainsString('tw_secret_auth_33333', $rawEncrypted);
        $this->assertStringNotContainsString('wh_secret_tenant_one_999', $rawEncrypted);
        $this->assertStringNotContainsString('exo_super_secret_token_98765', $rawFields);
        $this->assertStringNotContainsString('kn_secret_api_key_11111', $rawFields);
        $this->assertStringNotContainsString('tw_secret_auth_33333', $rawFields);
        $this->assertStringNotContainsString('wh_secret_tenant_one_999', $rawFields);

        $decryptedSecrets = json_decode((string) decrypt($rawEncrypted), true);
        $this->assertSame('exo_super_secret_token_98765', $decryptedSecrets['exotel_api_token'] ?? null);
        $this->assertSame('kn_secret_api_key_11111', $decryptedSecrets['knowlarity_sr_api_key'] ?? null);
        $this->assertSame('kn_secret_auth_22222', $decryptedSecrets['knowlarity_auth_token'] ?? null);
        $this->assertSame('tw_secret_auth_33333', $decryptedSecrets['twilio_auth_token'] ?? null);
        $this->assertSame('wh_secret_tenant_one_999', $decryptedSecrets['webhook_token'] ?? null);

        // 3. Integrations Hub index reports voice_calling as connected
        $hubRes = $this->actAsOwner($ws1)->getJson('/api/v1/integrations')->assertOk();
        $voiceCard = collect($hubRes->json('data.integrations'))->firstWhere('provider', 'voice_calling');
        $this->assertNotNull($voiceCard);
        $this->assertSame('connected', $voiceCard['status']);
        $this->assertSame('+918047180000', $voiceCard['fields']['virtual_number'] ?? null);

        // 4. Re-saving with blank or masked sentinel preserves existing secrets intact
        $this->actAsOwner($ws1)->putJson('/api/v1/integrations/voice-calling', [
            'enabled' => true,
            'provider' => 'exotel',
            'brand_caller_id' => 'FreshKart Express',
            'grace_window_minutes' => 15,
            'record_calls' => true,
            'webhook_token' => '',
            'exotel' => [
                'account_sid' => 'selfxretail1',
                'api_key' => 'exo_key_public_id',
                'api_token' => '',
                'subdomain' => 'api.in.exotel.com',
                'exophone' => '+918047180000',
            ],
            'twilio' => [
                'account_sid' => 'AC1234567890abcdef',
                'auth_token' => '••••••••',
                'caller_id' => '+14155550199',
            ],
        ])->assertOk()
            ->assertJsonPath('data.webhook_token_configured', true)
            ->assertJsonPath('data.exotel.api_token_configured', true)
            ->assertJsonPath('data.twilio.auth_token_configured', true);

        // 5. Test Click-to-Call hits Exotel with Basic Auth + preserved secret
        Http::fake([
            'https://api.in.exotel.com/v1/Accounts/selfxretail1/Calls/connect.json' => Http::response([
                'Call' => [
                    'Sid' => 'exo_test_sid_001',
                    'Status' => 'in-progress',
                ],
            ], 200),
        ]);

        $testRes = $this->actAsOwner($ws1)->postJson('/api/v1/integrations/voice-calling/test', [
            'provider' => 'exotel',
            'caller_phone' => '9876543210',
            'callee_phone' => '9876500001',
        ])->assertOk();

        $testRes->assertJsonPath('data.status', 'connecting')
            ->assertJsonPath('data.provider', 'exotel')
            ->assertJsonPath('data.provider_call_sid', 'exo_test_sid_001')
            ->assertJsonPath('data.virtual_number', '+918047180000');

        Http::assertSent(function ($request): bool {
            return str_contains($request->url(), 'api.in.exotel.com/v1/Accounts/selfxretail1/Calls/connect.json')
                && $request['From'] === '+919876543210'
                && $request['To'] === '+919876500001'
                && $request['CallerId'] === '+918047180000'
                && $request['Record'] === 'true';
        });

        // 6. Legacy Super Admin route MUST return 404
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
        $this->getJson('/api/v1/platform/settings/voice-calling')->assertStatus(404);
        $this->putJson('/api/v1/platform/settings/voice-calling', ['enabled' => true])->assertStatus(404);
        $this->postJson('/api/v1/platform/settings/voice-calling/test', [
            'caller_phone' => '9876543210',
            'callee_phone' => '9876500001',
        ])->assertStatus(404);

        // 7. Tenant isolation: a second tenant sees enabled=false and cannot read or use Tenant 1 credentials
        $ws2 = $this->createProvisionedWorkspace('voice-tenant-two');
        $this->actAsOwner($ws2)
            ->getJson('/api/v1/integrations/voice-calling')
            ->assertOk()
            ->assertJsonPath('data.enabled', false)
            ->assertJsonPath('data.status', 'disconnected')
            ->assertJsonPath('data.credentials_configured', false)
            ->assertJsonPath('data.exotel.account_sid', '')
            ->assertJsonPath('data.exotel.api_token_configured', false);

        $this->actAsOwner($ws2)
            ->postJson('/api/v1/integrations/voice-calling/test', [
                'provider' => 'exotel',
                'caller_phone' => '9876543210',
                'callee_phone' => '9876500001',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'calling.provider_not_configured');
    }

    public function test_masked_calling_bridge_webhooks_audit_logs_and_all_three_privacy_fixes(): void
    {
        $ws = $this->createProvisionedWorkspace('privacy-mart');
        $store = $ws['store'];
        $tenant = $ws['tenant'];
        $item = $this->createItem($ws, 'MILK-1L', 'Farm Milk 1L', 6500, 20.0);

        // Create a delivery driver
        $driverRes = $this->actAsOwner($ws)->postJson('/api/v1/delivery/drivers', [
            'name' => 'Raju Rider',
            'email' => 'raju.rider@privacy-mart.test',
            'phone' => '+919876511122',
            'pin' => 'RiderPass123!',
            'vehicle_type' => 'EV Scooter',
            'vehicle_number' => 'KA-01-EV-9090',
        ])->assertCreated();
        $driverStaffId = (string) ($driverRes->json('data.driver.id') ?: $driverRes->json('data.id'));
        $this->assertNotEmpty($driverStaffId);

        // Authenticate Driver PWA
        $driverAuth = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'raju.rider@privacy-mart.test',
            'password' => 'RiderPass123!',
        ])->assertOk();
        $driverToken = (string) $driverAuth->json('data.driver_token');
        $this->assertNotEmpty($driverToken);

        // Place an online delivery order
        $checkout = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Ananya Customer',
            'customer_phone' => '9876599887',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'pincode' => '560034',
            'address' => '12 Koramangala 4th Block',
            'city' => 'Bengaluru',
            'lines' => [['store_item_id' => (string) $item->id, 'qty' => 2]],
        ])->assertCreated();

        $orderId = (string) $checkout->json('data.id');
        $orderNumber = (string) $checkout->json('data.number');
        $trackingToken = app(StorefrontCustomerAuthService::class)->makeOrderTrackingToken($orderId, (string) $tenant->id);

        // Transition order placed -> accepted -> packing -> ready (unassigned incoming offer!)
        foreach (['accepted', 'packing', 'ready'] as $nextStatus) {
            $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", [
                'to' => $nextStatus,
            ])->assertOk();
        }

        // PRIVACY LEAK #1 FIX: Unassigned incoming_offers MUST NOT expose raw customer_phone!
        $feedUnassigned = $this->withHeader('X-Driver-Token', $driverToken)
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $offer = collect($feedUnassigned->json('data.incoming_offers'))->firstWhere('id', $orderId);
        $this->assertNotNull($offer);
        $this->assertSame('', $offer['customer_phone']);
        $this->assertFalse((bool) $offer['can_call_customer']);

        // Driver accepts order -> moves into active_orders
        $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/accept")
            ->assertOk();

        // PRIVACY LEAK #2 FIX: Store-level delivery_preferences.share_phone = false MUST hide delivery_staff_phone!
        $this->actAsOwner($ws)->putJson('/api/v1/delivery/settings', [
            'share_phone' => false,
            'masked_calling_enabled' => false,
            'notify_new_order' => true,
            'notify_chat' => true,
        ])->assertOk()
            ->assertJsonPath('data.share_phone', false)
            ->assertJsonPath('data.masked_calling_enabled', false);

        $trackShareOff = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $trackShareOff->assertJsonPath('data.delivery_staff_phone', null)
            ->assertJsonPath('data.can_call_driver', false)
            ->assertJsonPath('data.masked_calling_enabled', false);

        // Calling driver directly while share_phone = false and masked calling OFF MUST return 422!
        $this->postJson("/api/v1/public/orders/{$orderId}/call-driver", [
            'tracking_token' => $trackingToken,
        ])->assertStatus(422);

        // Now enable Masked Delivery Calling for this tenant (Exotel) + store preference
        $this->actAsOwner($ws)->putJson('/api/v1/integrations/voice-calling', [
            'enabled' => true,
            'provider' => 'exotel',
            'brand_caller_id' => 'SelfX Masked Line',
            'grace_window_minutes' => 15,
            'record_calls' => true,
            'webhook_token' => 'privacy_mart_hook_secret',
            'exotel' => [
                'account_sid' => 'selfxmask1',
                'api_key' => 'exo_key',
                'api_token' => 'exo_token_secret',
                'subdomain' => 'api.in.exotel.com',
                'exophone' => '+918047180000',
            ],
        ])->assertOk();

        $this->actAsOwner($ws)->putJson('/api/v1/delivery/settings', [
            'share_phone' => true,
            'masked_calling_enabled' => true,
            'notify_new_order' => true,
            'notify_chat' => true,
        ])->assertOk()
            ->assertJsonPath('data.masked_calling_enabled', true);

        // Driver PWA active_orders now hides personal customer_phone but allows masked call!
        $feedActiveMasked = $this->withHeader('X-Driver-Token', $driverToken)
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $activeCard = collect($feedActiveMasked->json('data.active_orders'))->firstWhere('id', $orderId);
        $this->assertNotNull($activeCard);
        $this->assertTrue((bool) $activeCard['masked_calling_enabled']);
        $this->assertTrue((bool) $activeCard['can_call_customer']);
        $this->assertSame('', $activeCard['customer_phone']);

        // Customer tracking hides raw delivery_staff_phone but exposes masked_calling_enabled + can_call_driver + brand_caller_id
        $trackMasked = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $trackMasked->assertJsonPath('data.delivery_staff_phone', null)
            ->assertJsonPath('data.masked_calling_enabled', true)
            ->assertJsonPath('data.can_call_driver', true)
            ->assertJsonPath('data.brand_caller_id', 'SelfX Masked Line');
        $deliveryOtp = (string) $trackMasked->json('data.delivery_otp_hint');

        // Mock Exotel for Driver -> Customer AND Customer -> Driver calls
        Http::fake([
            'https://api.in.exotel.com/v1/Accounts/selfxmask1/Calls/connect.json' => Http::sequence()
                ->push(['Call' => ['Sid' => 'exo_drv_call_101', 'Status' => 'in-progress']], 200)
                ->push(['Call' => ['Sid' => 'exo_cust_call_202', 'Status' => 'in-progress']], 200),
        ]);

        // Driver -> Customer masked call
        $drvCall = $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/call-customer")
            ->assertOk();
        $drvCall->assertJsonPath('data.mode', 'masked_bridge')
            ->assertJsonPath('data.status', 'connecting')
            ->assertJsonPath('data.brand_caller_id', 'SelfX Masked Line')
            ->assertJsonPath('data.virtual_number', '+918047180000')
            ->assertJsonPath('data.fallback_phone', null);
        $this->assertNotEmpty($drvCall->json('data.call_log_id'));

        // Customer -> Driver masked call
        $custCall = $this->postJson("/api/v1/public/orders/{$orderId}/call-driver", [
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $custCall->assertJsonPath('data.mode', 'masked_bridge')
            ->assertJsonPath('data.status', 'connecting')
            ->assertJsonPath('data.virtual_number', '+918047180000')
            ->assertJsonPath('data.fallback_phone', null);

        // Per-tenant webhook token MUST reject invalid/missing tokens with 403 before mutating call logs
        $this->postJson('/api/v1/webhooks/telephony/exotel', [
            'CallSid' => 'exo_drv_call_101',
            'Status' => 'completed',
            'Duration' => 84,
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.invalid_webhook_token');

        // Exotel CDR webhook with valid tenant token updates call duration & recording_url
        $this->postJson('/api/v1/webhooks/telephony/exotel', [
            'CallSid' => 'exo_drv_call_101',
            'Status' => 'completed',
            'Duration' => 84,
            'RecordingUrl' => 'https://recordings.exotel.com/rec-101.mp3',
        ], [
            'X-Telephony-Webhook-Token' => 'privacy_mart_hook_secret',
        ])->assertOk()
            ->assertJsonPath('data.type', 'cdr_update')
            ->assertJsonPath('data.status', 'completed')
            ->assertJsonPath('data.duration_seconds', 84);

        // Inbound callback webhook to ExoPhone also enforces tenant webhook token
        $this->postJson('/api/v1/webhooks/telephony/exotel', [
            'From' => '+919876599887',
            'To' => '+918047180000',
            'Status' => 'ringing',
        ], [
            'X-Telephony-Webhook-Token' => 'wrong_token',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.invalid_webhook_token');

        $this->postJson('/api/v1/webhooks/telephony/exotel', [
            'From' => '+919876599887',
            'To' => '+918047180000',
            'Status' => 'ringing',
        ], [
            'X-Telephony-Webhook-Token' => 'privacy_mart_hook_secret',
        ])->assertOk()
            ->assertJsonPath('data.type', 'inbound_callback')
            ->assertJsonPath('data.order_id', $orderId)
            ->assertJsonPath('data.caller_role', 'customer')
            ->assertJsonPath('data.callee_role', 'driver')
            ->assertJsonPath('data.route_to_e164', '+919876511122');

        // Staff Order Detail Call Logs audit trail: returns entries, NEVER leaks personal phone numbers!
        $logsRes = $this->actAsOwner($ws)
            ->getJson("/api/v1/orders/{$orderId}/call-logs")
            ->assertOk();
        $logs = $logsRes->json('data');
        $this->assertCount(3, $logs);
        $rawLogsJson = json_encode($logs);
        $this->assertStringNotContainsString('9876599887', (string) $rawLogsJson);
        $this->assertStringNotContainsString('9876511122', (string) $rawLogsJson);
        $drvLog = collect($logs)->firstWhere('direction', 'driver_to_customer');
        $this->assertNotNull($drvLog);
        $this->assertSame('completed', $drvLog['status']);
        $this->assertSame(84, (int) $drvLog['duration_seconds']);

        // Mark order out_for_delivery -> delivered, turn masked calling OFF with share_phone = true -> PRIVACY LEAK #3 FIX!
        $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'out_for_delivery',
            ])->assertOk();
        $otpRes = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $deliveryOtp = (string) $otpRes->json('data.delivery_otp_hint');
        $this->assertSame(6, strlen($deliveryOtp));

        $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'delivered',
                'otp' => $deliveryOtp,
            ])->assertOk();

        // Disable masked calling to prove terminal delivery redaction holds even in direct mode!
        $this->actAsOwner($ws)->putJson('/api/v1/integrations/voice-calling', [
            'enabled' => false,
            'provider' => 'exotel',
        ])->assertOk()
            ->assertJsonPath('data.enabled', false)
            ->assertJsonPath('data.status', 'configured');

        // Hub index MUST report voice_calling as disconnected when disabled
        $hubDisabled = $this->actAsOwner($ws)->getJson('/api/v1/integrations')->assertOk();
        $voiceCardDisabled = collect($hubDisabled->json('data.integrations'))->firstWhere('provider', 'voice_calling');
        $this->assertNotNull($voiceCardDisabled);
        $this->assertSame('disconnected', $voiceCardDisabled['status']);

        $this->actAsOwner($ws)->putJson('/api/v1/delivery/settings', [
            'share_phone' => true,
            'masked_calling_enabled' => false,
            'notify_new_order' => true,
            'notify_chat' => true,
        ])->assertOk();

        // Delivered order in Driver PWA completed_orders MUST omit customer_phone
        $feedCompleted = $this->withHeader('X-Driver-Token', $driverToken)
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $doneCard = collect($feedCompleted->json('data.completed_orders'))->firstWhere('id', $orderId);
        $this->assertNotNull($doneCard);
        $this->assertSame('', $doneCard['customer_phone']);
        $this->assertFalse((bool) $doneCard['can_call_customer']);

        // Delivered order in Customer Track MUST redact delivery_staff_phone to null
        $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk()
            ->assertJsonPath('data.status', 'delivered')
            ->assertJsonPath('data.delivery_staff_phone', null);
    }

    public function test_promotions_studio_crud_discount_draft_limits_duplicate_code_and_kiosk_quote(): void
    {
        $ws = $this->createProvisionedWorkspace('promo-studio-mart');
        $store = $ws['store'];
        $tenant = $ws['tenant'];
        $item = $this->createItem($ws, 'CAKE-01', 'Chocolate Truffle Cake', 20000, 30.0);

        // Create a second branch to test store_ids scoping
        $secondStoreId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $secondStoreId,
            'tenant_id' => $tenant->id,
            'name' => 'Indiranagar Branch',
            'code' => 'IND-02',
            'public_slug' => 'indiranagar-branch',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Create a % discount promo + verify GET /api/v1/promotions/{promotion} show endpoint
        $pctRes = $this->actAsOwner($ws)->postJson('/api/v1/promotions', [
            'name' => 'Festive 20% Off',
            'description' => 'Flat 20% off capped at Rs 100',
            'code' => 'FEST20',
            'promo_type' => 'discount',
            'status' => 'active',
            'discount_type' => 'percent',
            'get_discount_bps' => 2000,
            'max_discount_paise' => 10000,
            'channels' => ['online', 'pos'],
            'store_ids' => [(string) $store->id],
            'min_item_count' => 2,
            'max_redemptions' => 5,
            'per_customer_limit' => 1,
        ])->assertCreated();
        $pctId = (string) $pctRes->json('data.id');

        $this->actAsOwner($ws)->getJson("/api/v1/promotions/{$pctId}")
            ->assertOk()
            ->assertJsonPath('data.id', $pctId)
            ->assertJsonPath('data.description', 'Flat 20% off capped at Rs 100')
            ->assertJsonPath('data.promo_type', 'discount')
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.is_active', true)
            ->assertJsonPath('data.discount_type', 'percent')
            ->assertJsonPath('data.min_item_count', 2)
            ->assertJsonPath('data.max_redemptions', 5)
            ->assertJsonPath('data.per_customer_limit', 1);

        // 2. Create a DRAFT promo -> is_active synced to false, NEVER applies in engine or publicIndex!
        $draftRes = $this->actAsOwner($ws)->postJson('/api/v1/promotions', [
            'name' => 'Secret Draft 50% Off',
            'code' => 'DRAFT50',
            'promo_type' => 'discount',
            'status' => 'draft',
            'discount_type' => 'percent',
            'get_discount_bps' => 5000,
            'channels' => ['all'],
        ])->assertCreated()
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.is_active', false);
        $draftId = (string) $draftRes->json('data.id');

        // Duplicate code MUST be blocked on PUT (ignoring self!)
        $this->actAsOwner($ws)->putJson("/api/v1/promotions/{$draftId}", [
            'code' => 'FEST20',
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.duplicate_code');

        // Updating self with same code succeeds
        $this->actAsOwner($ws)->putJson("/api/v1/promotions/{$pctId}", [
            'code' => 'FEST20',
            'description' => 'Updated festive description',
        ])->assertOk()
            ->assertJsonPath('data.description', 'Updated festive description');

        // Public promotions endpoint excludes draft promo & includes new studio fields
        $pubPromos = $this->getJson("/api/v1/public/stores/{$store->public_slug}/promotions")->assertOk();
        $pubList = collect($pubPromos->json('data.promotions'));
        $this->assertTrue($pubList->contains('id', $pctId));
        $this->assertFalse($pubList->contains('id', $draftId));
        $this->assertSame('Updated festive description', $pubList->firstWhere('id', $pctId)['description']);

        $engine = app(PromotionEngineService::class);
        $oneItemLine = [[
            'store_item_id' => (string) $item->id,
            'qty' => 1,
            'unit_price_paise' => 20000,
            'line_total_paise' => 20000,
        ]];
        $twoItemLine = [[
            'store_item_id' => (string) $item->id,
            'qty' => 2,
            'unit_price_paise' => 20000,
            'line_total_paise' => 40000,
        ]];

        // Draft promo MUST NOT apply even with matching code
        $draftEval = $engine->evaluate((string) $tenant->id, (string) $store->id, 'online', $twoItemLine, 'DRAFT50');
        $this->assertSame(0, $draftEval['promo_discount_paise']);

        // 3. Fixed ₹50 discount promo with min_item_count=2, store_ids=[store], max_redemptions=2, per_customer_limit=1
        $fixedRes = $this->actAsOwner($ws)->postJson('/api/v1/promotions', [
            'name' => 'Flat Rs 50 Studio Deal',
            'code' => 'FLAT50',
            'promo_type' => 'discount',
            'status' => 'active',
            'discount_type' => 'fixed',
            'discount_amount_paise' => 5000,
            'get_discount_bps' => 0,
            'channels' => ['online'],
            'store_ids' => [(string) $store->id],
            'min_item_count' => 2,
            'max_redemptions' => 2,
            'per_customer_limit' => 1,
        ])->assertCreated();
        $fixedId = (string) $fixedRes->json('data.id');

        $cust1 = (string) Str::uuid7();
        $cust2 = (string) Str::uuid7();
        $cust3 = (string) Str::uuid7();

        // Only 1 item (< min_item_count=2) -> 0 discount
        $resMinItem = $engine->evaluate((string) $tenant->id, (string) $store->id, 'online', $oneItemLine, 'FLAT50', $cust1);
        $this->assertSame(0, $resMinItem['promo_discount_paise']);

        // Wrong store -> 0 discount
        $resWrongStore = $engine->evaluate((string) $tenant->id, $secondStoreId, 'online', $twoItemLine, 'FLAT50', $cust1);
        $this->assertSame(0, $resWrongStore['promo_discount_paise']);

        // Eligible cart on correct store for Customer 1 -> ₹50 (5000 paise)
        $resCust1 = $engine->evaluate((string) $tenant->id, (string) $store->id, 'online', $twoItemLine, 'FLAT50', $cust1);
        $this->assertSame(5000, $resCust1['promo_discount_paise']);

        // Record redemption for Customer 1 -> Customer 1 is now blocked by per_customer_limit = 1!
        $engine->recordRedemptions($resCust1['applied_promotions'], (string) $tenant->id, $cust1, (string) Str::uuid7(), null);
        $resCust1Second = $engine->evaluate((string) $tenant->id, (string) $store->id, 'online', $twoItemLine, 'FLAT50', $cust1);
        $this->assertSame(0, $resCust1Second['promo_discount_paise']);

        // Customer 2 still gets ₹50, and recording it hits max_redemptions = 2!
        $resCust2 = $engine->evaluate((string) $tenant->id, (string) $store->id, 'online', $twoItemLine, 'FLAT50', $cust2);
        $this->assertSame(5000, $resCust2['promo_discount_paise']);
        $engine->recordRedemptions($resCust2['applied_promotions'], (string) $tenant->id, $cust2, (string) Str::uuid7(), null);

        // Customer 3 is blocked by global max_redemptions = 2!
        $resCust3 = $engine->evaluate((string) $tenant->id, (string) $store->id, 'online', $twoItemLine, 'FLAT50', $cust3);
        $this->assertSame(0, $resCust3['promo_discount_paise']);

        $this->assertSame(2, (int) DB::table('promotion_redemptions')->where('promotion_id', $fixedId)->count());

        // 4. Kiosk channel quote parity: auto-applied 15% Kiosk discount works in POST /api/v1/kiosk/cart/quote
        $this->actAsOwner($ws)->postJson('/api/v1/promotions', [
            'name' => 'Kiosk Self-Order 15% Off',
            'promo_type' => 'discount',
            'status' => 'active',
            'discount_type' => 'percent',
            'get_discount_bps' => 1500,
            'channels' => ['kiosk'],
            'store_ids' => [(string) $store->id],
        ])->assertCreated();

        // Pair a Store Kiosk terminal and call /api/v1/kiosk/cart/quote
        $kioskCreate = $this->actAsOwner($ws)->postJson("/api/v1/stores/{$store->id}/terminals", [
            'name' => 'Lobby Kiosk Promo Test',
            'code' => 'KSK-PR1',
            'kind' => 'kiosk',
            'pin' => '1234',
        ])->assertCreated();
        $kioskId = (string) $kioskCreate->json('data.id');

        $pairGen = $this->actAsOwner($ws)->postJson("/api/v1/stores/{$store->id}/terminals/{$kioskId}/pair", [])->assertOk();
        $kioskClaim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairGen->json('data.raw_code'),
            'device_name' => 'Lobby Kiosk Tablet',
            'platform' => 'android',
        ])->assertCreated();
        $kioskToken = (string) $kioskClaim->json('data.token');

        $kioskQuote = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/cart/quote', [
                'lines' => [['store_item_id' => (string) $item->id, 'qty' => 2]],
                'carry_bag' => false,
            ])->assertOk();

        // 2x 20000 = 40000; 15% off = 6000 paise
        $kioskQuote->assertJsonPath('data.subtotal_paise', 40000)
            ->assertJsonPath('data.promo_discount_paise', 6000)
            ->assertJsonPath('data.discount_paise', 6000)
            ->assertJsonPath('data.total_paise', 34000);
        $this->assertCount(1, $kioskQuote->json('data.applied_promotions'));
    }

    public function test_print_agent_zero_browser_one_click_handoff_and_single_use_claim(): void
    {
        $ws = $this->createProvisionedWorkspace('handoff-mart');
        $store = $ws['store'];

        // 1. Staff initiates 1-click Print Agent handoff
        $initRes = $this->actAsOwner($ws)->postJson('/api/v1/printers/pair-handoff', [
            'store_id' => (string) $store->id,
        ])->assertCreated();

        $handoffCode = (string) $initRes->json('data.handoff_code');
        $this->assertGreaterThanOrEqual(32, strlen($handoffCode));
        $initRes->assertJsonPath('data.expires_in_seconds', 60);
        $this->assertStringContainsString('http://127.0.0.1:19100/handoff?', (string) $initRes->json('data.handoff_url_19100'));
        $this->assertStringContainsString('http://127.0.0.1:27182/handoff?', (string) $initRes->json('data.handoff_url_27182'));
        $this->assertStringContainsString(urlencode($handoffCode), (string) $initRes->json('data.handoff_url_19100'));

        // 2. Local Print Agent claims the single-use handoff code
        $claimRes = $this->postJson('/api/v1/agent/claim-handoff', [
            'handoff_code' => $handoffCode,
            'fingerprint' => 'macbook-counter-01',
            'version' => '2.4.0',
            'platform' => 'darwin',
            'arch' => 'arm64',
        ])->assertOk();

        $deviceToken = (string) $claimRes->json('data.device_token');
        $this->assertNotEmpty($deviceToken);
        $claimRes->assertJsonPath('data.scope', 'store')
            ->assertJsonPath('data.store_id', (string) $store->id)
            ->assertJsonPath('data.store_name', (string) $store->name);
        $this->assertNotEmpty($claimRes->json('data.printer_id'));

        // 3. Returned device_token MUST be immediately accepted by POST /api/v1/agent/heartbeat
        $this->withHeader('Authorization', 'Bearer '.$deviceToken)
            ->postJson('/api/v1/agent/heartbeat', [
                'status' => 'online',
                'agent_id' => 'macbook-counter-01',
                'scope' => 'store',
                'version' => '2.4.0',
            ])->assertOk()
            ->assertJsonPath('data.status', 'online');

        // 4. Re-claiming the same handoff_code MUST return 404 (single-use)
        $this->postJson('/api/v1/agent/claim-handoff', [
            'handoff_code' => $handoffCode,
        ])->assertStatus(404);
    }
}
