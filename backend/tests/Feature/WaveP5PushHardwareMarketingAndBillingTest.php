<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\User;
use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Marketing\Jobs\DispatchMarketingCampaignJob;
use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Database\Seeders\MarketingSuiteSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP5PushHardwareMarketingAndBillingTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant_id: string, store_id: string, slug: string}
     */
    private function createAndLoginTenant(string $slug = 'wavep5store', string $planCode = 'enterprise'): array
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Wave P5 Owner',
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'business_name' => 'Wave P5 Retail',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => $planCode,
        ])->assertCreated();

        $tenantId = (string) $res->json('data.id');
        $storeId = (string) DB::table('stores')->where('tenant_id', $tenantId)->value('id');

        (new MarketingSuiteSeeder)->seedTenantMarketing($tenantId);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();
        $this->changeRequiredPassword();

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'slug' => $slug,
        ];
    }

    public function test_push_campaign_accepts_staff_and_segment_audiences_and_targets_only_staff_pos_devices(): void
    {
        $ctx = $this->createAndLoginTenant('p5push');
        $tenantId = $ctx['tenant_id'];
        $storeId = $ctx['store_id'];

        $fakeSa = json_encode([
            'project_id' => 'selfx-p5-push',
            'client_email' => 'fcm@selfx-p5-push.iam.gserviceaccount.com',
            'private_key' => "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----",
        ]);
        DB::table('platform_push_settings')->insert([
            'id' => (string) Str::uuid7(),
            'project_id' => 'selfx-p5-push',
            'service_account_json' => 'enc:'.Crypt::encryptString((string) $fakeSa),
            'status' => 'ready',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $posToken = 'fcm_pos_staff_token_0000000000000001';
        $staffAppToken = 'fcm_staff_app_token_0000000000000002';
        $driverToken = 'fcm_driver_token_0000000000000000003';
        $customerToken = 'fcm_customer_token_00000000000000004';
        $otherTenantStaffToken = 'fcm_other_tenant_staff_token_0000005';

        DB::table('push_device_tokens')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'user_id' => (string) Str::uuid7(),
                'customer_id' => null,
                'app_type' => 'pos',
                'platform' => 'android',
                'token' => $posToken,
                'topics' => json_encode(['pos_orders', 'new_online_order']),
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'user_id' => (string) Str::uuid7(),
                'customer_id' => null,
                'app_type' => 'staff',
                'platform' => 'ios',
                'token' => $staffAppToken,
                'topics' => json_encode(['staff_alerts']),
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'user_id' => (string) Str::uuid7(),
                'customer_id' => null,
                'app_type' => 'driver',
                'platform' => 'android',
                'token' => $driverToken,
                'topics' => json_encode(['driver_orders']),
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'user_id' => null,
                'customer_id' => (string) Str::uuid7(),
                'app_type' => 'customer',
                'platform' => 'android',
                'token' => $customerToken,
                'topics' => json_encode(['promotions']),
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => (string) Str::uuid7(),
                'store_id' => null,
                'user_id' => (string) Str::uuid7(),
                'customer_id' => null,
                'app_type' => 'staff',
                'platform' => 'android',
                'token' => $otherTenantStaffToken,
                'topics' => json_encode(['pos_orders']),
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $sentTokens = [];
        $this->app->instance(FcmHttpV1Service::class, new class($sentTokens) extends FcmHttpV1Service
        {
            /** @var list<string> */
            public array $tokens;

            public function __construct(array &$tokens)
            {
                $this->tokens = &$tokens;
            }

            public function sendToToken(
                array $serviceAccount,
                string $deviceToken,
                string $title,
                string $body,
                array $data = [],
                bool $validateOnly = false
            ): array {
                $this->tokens[] = $deviceToken;

                return ['ok' => true, 'message_id' => 'msg-'.Str::random(6)];
            }
        });

        $this->getJson('/api/v1/marketing/push/stats')
            ->assertOk()
            ->assertJsonPath('data.store_devices', 2)
            ->assertJsonPath('data.staff_devices', 2)
            ->assertJsonPath('data.rider_devices', 1)
            ->assertJsonPath('data.customer_devices', 1);

        // CRIT-29: audience = "staff" must succeed (never 422) and target strictly staff/POS devices
        $staffRes = $this->postJson('/api/v1/marketing/push/campaigns', [
            'title' => 'Shift Handover Notice',
            'body' => 'Please reconcile register drawers before 9 PM.',
            'audience' => 'staff',
        ])->assertStatus(202);

        $staffRes
            ->assertJsonPath('data.audience', 'staff')
            ->assertJsonPath('data.target_count', 2)
            ->assertJsonPath('data.sent_count', 2)
            ->assertJsonPath('data.status', 'sent');

        sort($sentTokens);
        $expectedStaff = [$posToken, $staffAppToken];
        sort($expectedStaff);
        $this->assertSame($expectedStaff, $sentTokens);
        $this->assertNotContains($driverToken, $sentTokens);
        $this->assertNotContains($customerToken, $sentTokens);
        $this->assertNotContains($otherTenantStaffToken, $sentTokens);

        // audience = "segment" is also accepted cleanly (targets customer devices)
        $sentTokens = [];
        $this->postJson('/api/v1/marketing/push/campaigns', [
            'title' => 'VIP Segment Preview',
            'body' => 'Early access to festive catalog.',
            'audience' => 'segment',
        ])->assertStatus(202)
            ->assertJsonPath('data.audience', 'segment')
            ->assertJsonPath('data.sent_count', 1);

        $this->assertSame([$customerToken], $sentTokens);
    }

    public function test_marketing_dispatch_enforces_opt_out_and_suppression_across_email_sms_and_whatsapp(): void
    {
        $ctx = $this->createAndLoginTenant('p5optout');
        $tenantId = $ctx['tenant_id'];
        $storeId = $ctx['store_id'];

        $eligibleId = (string) Str::uuid7();
        $emailSuppressedId = (string) Str::uuid7();
        $unsubId = (string) Str::uuid7();
        $optInFalseId = (string) Str::uuid7();
        $smsOptOutId = (string) Str::uuid7();
        $waOptOutId = (string) Str::uuid7();
        $subscriberUnsubId = (string) Str::uuid7();

        DB::table('customers')->insert([
            [
                'id' => $eligibleId,
                'tenant_id' => $tenantId,
                'name' => 'Eligible Buyer',
                'phone_e164' => '+919100000001',
                'email' => 'eligible@example.test',
                'marketing_opt_in' => true,
                'unsubscribed_at' => null,
                'sms_opt_out' => false,
                'whatsapp_opt_out' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $emailSuppressedId,
                'tenant_id' => $tenantId,
                'name' => 'Bounced Email Buyer',
                'phone_e164' => '+919100000002',
                'email' => 'bounced@example.test',
                'marketing_opt_in' => true,
                'unsubscribed_at' => null,
                'sms_opt_out' => false,
                'whatsapp_opt_out' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $unsubId,
                'tenant_id' => $tenantId,
                'name' => 'Globally Unsubscribed',
                'phone_e164' => '+919100000003',
                'email' => 'unsub@example.test',
                'marketing_opt_in' => true,
                'unsubscribed_at' => now()->subDay(),
                'sms_opt_out' => false,
                'whatsapp_opt_out' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $optInFalseId,
                'tenant_id' => $tenantId,
                'name' => 'Opted Out Buyer',
                'phone_e164' => '+919100000004',
                'email' => 'optout@example.test',
                'marketing_opt_in' => false,
                'unsubscribed_at' => null,
                'sms_opt_out' => false,
                'whatsapp_opt_out' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $smsOptOutId,
                'tenant_id' => $tenantId,
                'name' => 'SMS Opt Out Buyer',
                'phone_e164' => '+919100000005',
                'email' => 'smsoptout@example.test',
                'marketing_opt_in' => true,
                'unsubscribed_at' => null,
                'sms_opt_out' => true,
                'whatsapp_opt_out' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $waOptOutId,
                'tenant_id' => $tenantId,
                'name' => 'WhatsApp Opt Out Buyer',
                'phone_e164' => '+919100000006',
                'email' => 'waoptout@example.test',
                'marketing_opt_in' => true,
                'unsubscribed_at' => null,
                'sms_opt_out' => false,
                'whatsapp_opt_out' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $subscriberUnsubId,
                'tenant_id' => $tenantId,
                'name' => 'Storefront Unsub',
                'phone_e164' => '+919100000007',
                'email' => 'storeunsub@example.test',
                'marketing_opt_in' => true,
                'unsubscribed_at' => null,
                'sms_opt_out' => false,
                'whatsapp_opt_out' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        DB::table('email_suppressions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'email' => 'bounced@example.test',
            'reason' => 'bounce',
            'source_event' => 'hard_bounce',
            'created_at' => now(),
        ]);

        // Mark subscriber unsubscribed in store settings
        $storeRow = DB::table('stores')->where('id', $storeId)->first(['settings']);
        $storeSettings = is_string($storeRow?->settings ?? null) ? (json_decode($storeRow->settings, true) ?: []) : [];
        $storeSettings['online_store']['subscribers'] = [
            [
                'email' => 'storeunsub@example.test',
                'phone' => '+919100000007',
                'status' => 'unsubscribed',
            ],
        ];
        DB::table('stores')->where('id', $storeId)->update(['settings' => json_encode($storeSettings)]);

        $dispatched = ['email' => [], 'sms' => [], 'whatsapp' => []];
        $fakeNotifier = new class($dispatched) extends TenantNotificationService
        {
            /** @var array<string, list<string>> */
            public array $sent;

            public function __construct(array &$sent)
            {
                $this->sent = &$sent;
            }

            public function sendEmail(string $tenantId, string $toEmail, string $subject, string $htmlBody, array $context = []): array
            {
                $this->sent['email'][] = strtolower($toEmail);

                return ['status' => 'sent', 'detail' => 'ok'];
            }

            public function sendSms(string $tenantId, string $toPhone, string $message, array $context = []): array
            {
                $this->sent['sms'][] = $toPhone;

                return ['status' => 'sent', 'detail' => 'ok'];
            }

            public function sendWhatsAppText(string $tenantId, string $toPhone, string $message, array $context = []): array
            {
                $this->sent['whatsapp'][] = $toPhone;

                return ['status' => 'sent', 'detail' => 'ok'];
            }
        };
        $this->app->instance(TenantNotificationService::class, $fakeNotifier);

        $service = app(MarketingDispatchService::class);
        $tenantContext = app(TenantContext::class);

        // 1. EMAIL campaign via DispatchMarketingCampaignJob
        $emailCampId = (string) Str::uuid7();
        DB::table('marketing_campaigns')->insert([
            'id' => $emailCampId,
            'tenant_id' => $tenantId,
            'name' => 'Email Compliance Blast',
            'channel' => 'email',
            'target_segment' => 'All Store Customers',
            'status' => 'queued',
            'subject' => 'Fresh Deals',
            'message_body' => 'Hi {{customer_name}}, check {{store_url}}',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        (new DispatchMarketingCampaignJob($tenantId, $emailCampId))->handle($service, $tenantContext);

        // Re-running job for already-sent campaign must NOT double-send
        (new DispatchMarketingCampaignJob($tenantId, $emailCampId))->handle($service, $tenantContext);

        sort($dispatched['email']);
        $this->assertSame(
            ['eligible@example.test', 'smsoptout@example.test', 'waoptout@example.test'],
            $dispatched['email'],
            'Email blast must exclude email_suppressions, unsubscribed_at, marketing_opt_in=false, and unsubscribed storefront subscribers.',
        );

        // 2. SMS campaign
        $smsCampId = (string) Str::uuid7();
        DB::table('marketing_campaigns')->insert([
            'id' => $smsCampId,
            'tenant_id' => $tenantId,
            'name' => 'SMS Compliance Blast',
            'channel' => 'sms',
            'target_segment' => 'All Store Customers',
            'status' => 'queued',
            'message_body' => 'Hi {{customer_name}}, save 15% today!',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $smsRes = $service->dispatchCampaign($tenantId, $smsCampId);
        $this->assertSame(3, $smsRes['sent']);
        $this->assertSame(4, $smsRes['skipped_suppressed']);
        sort($dispatched['sms']);
        $this->assertSame(
            ['+919100000001', '+919100000002', '+919100000006'],
            $dispatched['sms'],
            'SMS blast must exclude sms_opt_out, unsubscribed_at, marketing_opt_in=false, and unsubscribed storefront subscribers.',
        );

        // 3. WhatsApp campaign
        $waCampId = (string) Str::uuid7();
        DB::table('marketing_campaigns')->insert([
            'id' => $waCampId,
            'tenant_id' => $tenantId,
            'name' => 'WhatsApp Compliance Blast',
            'channel' => 'whatsapp',
            'target_segment' => 'All Store Customers',
            'status' => 'queued',
            'message_body' => 'Hi {{customer_name}}, festive drop live!',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $waRes = $service->dispatchCampaign($tenantId, $waCampId);
        $this->assertSame(3, $waRes['sent']);
        $this->assertSame(4, $waRes['skipped_suppressed']);
        sort($dispatched['whatsapp']);
        $this->assertSame(
            ['+919100000001', '+919100000002', '+919100000005'],
            $dispatched['whatsapp'],
            'WhatsApp blast must exclude whatsapp_opt_out, unsubscribed_at, marketing_opt_in=false, and unsubscribed storefront subscribers.',
        );
    }

    public function test_hardware_my_devices_route_not_shadowed_update_aliases_and_platform_gateway_verification(): void
    {
        $ctx = $this->createAndLoginTenant('p5hardware');
        $storeId = $ctx['store_id'];

        // 1. Super Admin creates and edits hardware using frontend alias fields (including handheld -> handheld_pos)
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/hardware', [
            'model_code' => 'SX-HH-100',
            'name' => 'SelfX Pocket POS',
            'category' => 'handheld',
            'description' => 'Android handheld billing terminal.',
            'specs' => ['5.5-inch HD', 'Built-in 58mm Printer'],
            'buy_price_paise' => 1499900,
            'rent_price_monthly_paise' => 99900,
            'deposit_paise' => 250000,
            'stock_quantity' => 10,
            'image_url' => 'https://cdn.selfx.test/hw/hh100.png',
        ])->assertCreated();

        $productId = (string) $created->json('data.id');

        $this->putJson("/api/v1/platform/hardware/{$productId}", [
            'category' => 'handheld',
            'rent_price_monthly_paise' => 119900,
            'deposit_paise' => 300000,
            'stock_quantity' => 7,
            'image_url' => 'https://cdn.selfx.test/hw/hh100-v2.png',
        ])->assertOk();

        $updatedProduct = DB::table('selfx_hardware_products')->where('id', $productId)->first();
        $this->assertSame('handheld_pos', $updatedProduct->category);
        $this->assertSame(119900, (int) $updatedProduct->monthly_rent_paise);
        $this->assertSame(300000, (int) $updatedProduct->security_deposit_paise);
        $this->assertSame(7, (int) $updatedProduct->stock_qty);
        $this->assertSame(['https://cdn.selfx.test/hw/hh100-v2.png'], json_decode((string) $updatedProduct->images, true));

        // Login back as tenant owner
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@p5hardware.test',
            'password' => 'second-pass-1',
            'slug' => 'p5hardware',
        ])->assertOk();

        // 2. CRIT-28: GET /api/v1/tenant/hardware/my-devices MUST return 200 (never swallowed by /{id}!)
        $this->getJson('/api/v1/tenant/hardware/my-devices')
            ->assertOk()
            ->assertJsonPath('data', []);

        // 3. Configure ONLY tenant retail POS gateway (Platform Super Admin gateway NOT configured)
        $this->putJson('/api/v1/gateways/razorpay/credentials', [
            'mode' => 'test',
            'key_id' => 'rzp_tenant_retail_only',
            'key_secret' => 'rzp_tenant_retail_secret',
        ])->assertOk();
        $this->patchJson('/api/v1/gateways/razorpay', [
            'status' => 'active',
            'mode' => 'test',
        ])->assertOk();

        $checkout = $this->postJson('/api/v1/tenant/hardware/checkout', [
            'hardware_product_id' => $productId,
            'type' => 'buy',
            'delivery_store_id' => $storeId,
            'quantity' => 2,
            'gateway' => 'razorpay',
            'contact_name' => 'Store Owner',
            'contact_phone' => '9876543210',
            'address_line' => 'MG Road 12',
            'city' => 'Bengaluru',
            'pincode' => '560001',
        ])->assertCreated();

        $orderId = (string) $checkout->json('data.order_id');
        $refId = (string) $checkout->json('data.reference_id');
        $gwOrderId = (string) $checkout->json('data.gateway_order_id');
        $expectedAmount = (int) $checkout->json('data.amount_paise');

        // Confirm MUST FAIL when only tenant retail POS gateway is configured (never trust tenant gateway!)
        Http::fake([
            'https://api.razorpay.com/*' => Http::response([
                'id' => 'pay_tenant_spoof',
                'status' => 'captured',
                'amount' => $expectedAmount,
                'order_id' => $gwOrderId,
            ], 200),
        ]);
        $this->postJson('/api/v1/tenant/hardware/confirm', [
            'order_id' => $orderId,
            'reference_id' => $refId,
            'payment_id' => 'pay_tenant_spoof',
            'signature' => hash_hmac('sha256', $gwOrderId.'|pay_tenant_spoof', 'rzp_tenant_retail_secret'),
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'payment.not_verified');

        // RMA on unpaid order MUST be rejected
        $this->postJson('/api/v1/tenant/hardware/rma', [
            'original_order_id' => $orderId,
            'type' => 'replacement',
            'issue_category' => 'power_failure',
            'issue_description' => 'Unpaid order should fail RMA.',
        ])->assertStatus(422);

        // 4. Configure Platform Super Admin Razorpay credentials -> confirm succeeds, decrements stock, splits GST, idempotent on replay
        $platformSecret = 'rzp_platform_live_secret_999';
        PlatformConfig::put([
            'gateways' => [
                'razorpay' => [
                    'enabled' => true,
                    'mode' => 'test',
                    'key_id' => 'rzp_test_platform_999',
                    'key_secret' => $platformSecret,
                ],
            ],
        ]);

        $paymentId = 'pay_platform_verified_001';
        $validSig = hash_hmac('sha256', $gwOrderId.'|'.$paymentId, $platformSecret);

        Http::fake([
            'https://api.razorpay.com/v1/payments/*' => Http::response([
                'id' => $paymentId,
                'order_id' => $gwOrderId,
                'status' => 'captured',
                'amount' => $expectedAmount,
            ], 200),
        ]);

        $this->postJson('/api/v1/tenant/hardware/confirm', [
            'order_id' => $orderId,
            'reference_id' => $refId,
            'payment_id' => $paymentId,
            'signature' => $validSig,
        ])->assertOk()
            ->assertJsonPath('data.status', 'confirmed')
            ->assertJsonPath('data.already_confirmed', false);

        // Stock decremented from 7 -> 5 (quantity = 2)
        $this->assertSame(5, (int) DB::table('selfx_hardware_products')->where('id', $productId)->value('stock_qty'));

        // Billing invoice created cleanly with subscription_id = null and non-zero GST split
        $invoices = DB::table('billing_invoices')->where('tenant_id', $ctx['tenant_id'])->get();
        $this->assertCount(1, $invoices);
        $this->assertNull($invoices[0]->subscription_id);
        $this->assertGreaterThan(0, (int) $invoices[0]->cgst_paise + (int) $invoices[0]->sgst_paise + (int) $invoices[0]->igst_paise);
        $this->assertSame(
            (int) $invoices[0]->total_paise,
            (int) $invoices[0]->subtotal_paise + (int) $invoices[0]->cgst_paise + (int) $invoices[0]->sgst_paise + (int) $invoices[0]->igst_paise,
        );

        // Idempotent replay: returns 200 without duplicating billing_invoices or double-decrementing stock
        $this->postJson('/api/v1/tenant/hardware/confirm', [
            'order_id' => $orderId,
            'reference_id' => $refId,
            'payment_id' => $paymentId,
            'signature' => $validSig,
        ])->assertOk()
            ->assertJsonPath('data.already_confirmed', true);

        $this->assertSame(1, DB::table('billing_invoices')->where('tenant_id', $ctx['tenant_id'])->count());
        $this->assertSame(5, (int) DB::table('selfx_hardware_products')->where('id', $productId)->value('stock_qty'));

        // GET /tenant/hardware/my-devices now returns the confirmed order
        $myDevices = $this->getJson('/api/v1/tenant/hardware/my-devices')->assertOk();
        $this->assertCount(1, $myDevices->json('data'));
        $this->assertSame($orderId, $myDevices->json('data.0.id'));
    }

    public function test_report_write_routes_require_reports_manage_and_reject_readonly_reports_view(): void
    {
        $ctx = $this->createAndLoginTenant('p5reportsperm');
        $tenantId = $ctx['tenant_id'];
        $storeId = $ctx['store_id'];

        // Seed a schedule, saved AI report, and expense as owner first
        $scheduleId = (string) $this->postJson('/api/v1/reports/schedules', [
            'email' => 'owner@p5reportsperm.test',
        ])->assertCreated()->json('data.id');

        $savedAiId = (string) $this->postJson('/api/v1/reports/ai/saved', [
            'title' => 'Weekly Sales View',
            'question' => 'Top selling products this week',
            'spec' => ['metric' => 'sales', 'range' => '7d'],
        ])->assertCreated()->json('data.id');

        $expenseCategoryId = (string) $this->postJson('/api/v1/expense-categories', [
            'name' => 'Utilities',
        ])->assertCreated()->json('data.id');

        $expenseId = (string) $this->postJson('/api/v1/expenses', [
            'expense_category_id' => $expenseCategoryId,
            'store_id' => $storeId,
            'payment_mode' => 'upi',
            'notes' => 'Electricity bill',
            'amount_paise' => 50000,
            'expense_date' => now()->toDateString(),
        ])->assertCreated()->json('data.id');

        // Configure custom role "report_viewer" with ONLY reports.view (NO reports.manage)
        $storeRow = DB::table('stores')->where('id', $storeId)->first(['settings']);
        $settings = is_string($storeRow?->settings ?? null) ? (json_decode($storeRow->settings, true) ?: []) : [];
        $settings['role_permissions']['report_viewer'] = ['reports.view'];
        DB::table('stores')->where('id', $storeId)->update(['settings' => json_encode($settings)]);

        $roleId = (string) Str::uuid7();
        DB::table('roles')->insert([
            'id' => $roleId,
            'name' => 'report_viewer',
            'guard_name' => 'web',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $viewerId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $viewerId,
            'kind' => 'staff',
            'status' => 'active',
            'name' => 'Read Only Analyst',
            'email' => 'analyst@p5reportsperm.test',
            'password' => Hash::make('analyst-pass-1'),
            'must_change_password' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $viewerId,
            'display_name' => 'Read Only Analyst',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $roleId,
            'model_type' => User::class,
            'model_id' => $viewerId,
            'tenant_id' => $tenantId,
            'store_id' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Log in as read-only report_viewer
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'analyst@p5reportsperm.test',
            'password' => 'analyst-pass-1',
            'slug' => 'p5reportsperm',
        ])->assertOk();

        // Read-only GET endpoints MUST stay 200 OK for reports.view
        $this->getJson('/api/v1/reports/settings')->assertOk();
        $this->getJson('/api/v1/reports/schedules')->assertOk();
        $this->getJson('/api/v1/reports/ai/saved')->assertOk();
        $this->getJson('/api/v1/expenses')->assertOk();

        // HIGH-11: Mutating report/expense endpoints MUST return 403 for reports.view-only user
        $this->patchJson('/api/v1/reports/settings', ['cost_valuation_method' => 'fifo'])->assertStatus(403);
        $this->postJson('/api/v1/reports/schedules', ['email' => 'hacker@example.test'])->assertStatus(403);
        $this->postJson("/api/v1/reports/schedules/{$scheduleId}/test")->assertStatus(403);
        $this->deleteJson("/api/v1/reports/schedules/{$scheduleId}")->assertStatus(403);
        $this->postJson('/api/v1/reports/ai/saved', ['title' => 'Unauthorized', 'question' => 'q', 'spec' => []])->assertStatus(403);
        $this->deleteJson("/api/v1/reports/ai/saved/{$savedAiId}")->assertStatus(403);
        $this->postJson('/api/v1/expense-categories', ['name' => 'Unauthorized Cat'])->assertStatus(403);
        $this->postJson('/api/v1/expenses', [
            'expense_category_id' => $expenseCategoryId,
            'store_id' => $storeId,
            'payment_mode' => 'cash',
            'notes' => 'Unauthorized expense',
            'amount_paise' => 1000,
            'expense_date' => now()->toDateString(),
        ])->assertStatus(403);
        $this->deleteJson("/api/v1/expenses/{$expenseId}")->assertStatus(403);

        // Grant reports.manage to report_viewer -> mutating report endpoints now succeed!
        $settings['role_permissions']['report_viewer'] = ['reports.view', 'reports.manage'];
        DB::table('stores')->where('id', $storeId)->update(['settings' => json_encode($settings)]);

        $this->patchJson('/api/v1/reports/settings', ['cost_valuation_method' => 'fifo'])->assertOk();
        $newSchedId = (string) $this->postJson('/api/v1/reports/schedules', ['email' => 'analyst@p5reportsperm.test'])
            ->assertCreated()
            ->json('data.id');
        $this->deleteJson("/api/v1/reports/schedules/{$newSchedId}")->assertOk();
        $newAiId = (string) $this->postJson('/api/v1/reports/ai/saved', [
            'title' => 'Authorized View',
            'question' => 'Sales summary',
            'spec' => ['metric' => 'sales'],
        ])->assertCreated()->json('data.id');
        $this->deleteJson("/api/v1/reports/ai/saved/{$newAiId}")->assertOk();
    }

    public function test_admin_catalog_source_sync_save_persists_all_11_settings_and_preserves_partial_updates(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        ExternalSource::query()->firstOrCreate(
            ['provider' => 'open_food_facts'],
            ['enabled' => false, 'licence_note' => 'ODbL', 'config' => []]
        );

        $allEleven = [
            'realtime_lookup' => false,
            'cron_sync' => 'daily',
            'auto_publish' => true,
            'conflict_policy' => 'overwrite_all',
            'quality_threshold' => 85,
            'batch_chunk_size' => 100,
            'auto_map_categories' => false,
            'auto_create_brands' => false,
            'infer_hsn_tax' => false,
            'ingest_images' => false,
            'ingest_nutrition' => false,
        ];

        $saveRes = $this->putJson('/api/v1/platform/catalog/sources/open_food_facts', [
            'enabled' => true,
            'licence_note' => 'ODbL Commercial Attribution',
            'config' => array_merge($allEleven, ['api_key' => 'secret_off_key_123']),
        ])->assertOk();

        $savedCfg = $saveRes->json('data.config');
        foreach ($allEleven as $key => $expectedValue) {
            $this->assertSame($expectedValue, $savedCfg[$key] ?? null, "Catalog sync setting '{$key}' must persist cleanly.");
        }
        $this->assertArrayNotHasKey('api_key', $savedCfg);
        $this->assertTrue((bool) $saveRes->json('data.has_api_key'));

        // Partial save (omitting enabled and sending masked bullets) must preserve all 11 settings + enabled + real secret
        $partialRes = $this->putJson('/api/v1/platform/catalog/sources/open_food_facts', [
            'config' => [
                'auto_publish' => false,
                'api_key' => '••••••••••••',
            ],
        ])->assertOk();

        $this->assertTrue((bool) $partialRes->json('data.enabled'));
        $this->assertFalse((bool) $partialRes->json('data.config.auto_publish'));
        $this->assertSame('daily', $partialRes->json('data.config.cron_sync'));
        $this->assertSame(85, $partialRes->json('data.config.quality_threshold'));
        $this->assertSame('overwrite_all', $partialRes->json('data.config.conflict_policy'));

        $freshSource = ExternalSource::query()->where('provider', 'open_food_facts')->firstOrFail();
        $this->assertSame('secret_off_key_123', $freshSource->apiKey());
    }

    public function test_developer_hub_payload_exposes_all_frontend_consumed_canonical_keys(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $payload = $this->getJson('/api/v1/platform/docs/guides')->assertOk()->json('data');
        $this->assertCount(11, $payload['guides'] ?? []);

        foreach ($payload['guides'] as $guide) {
            $this->assertNotEmpty($guide['short_description'] ?? null, "Guide {$guide['id']} missing short_description");
            $this->assertNotEmpty($guide['icon'] ?? null, "Guide {$guide['id']} missing icon");
            $this->assertNotEmpty($guide['auth_scheme'] ?? null, "Guide {$guide['id']} missing auth_scheme");
            $this->assertNotEmpty($guide['auth_header'] ?? null, "Guide {$guide['id']} missing auth_header");
            $this->assertNotEmpty($guide['auth_notes'] ?? null, "Guide {$guide['id']} missing auth_notes");
            $this->assertIsArray($guide['required_headers'] ?? null);
            $this->assertNotEmpty($guide['required_headers'], "Guide {$guide['id']} missing required_headers");
            $this->assertIsArray($guide['related_groups'] ?? null);
            $this->assertNotEmpty($guide['related_groups'], "Guide {$guide['id']} missing related_groups");

            foreach ($guide['steps'] as $step) {
                $this->assertNotEmpty($step['description'] ?? null, "Guide {$guide['id']} step {$step['step']} missing description");
            }
        }

        $conventions = $payload['conventions'] ?? [];
        foreach ($conventions['auth_schemes'] ?? [] as $scheme) {
            $this->assertNotEmpty($scheme['audience'] ?? null);
        }
        $this->assertNotEmpty($conventions['pagination_and_sync']['params'] ?? []);
        $this->assertNotEmpty($conventions['webhooks']['notes'] ?? null);
        $this->assertNotEmpty($conventions['webhooks']['verification_steps'] ?? []);
    }

    public function test_console_billing_invoice_utr_submission_requires_and_accepts_amount_paise(): void
    {
        $this->createAndLoginTenant('p5billingutr', 'professional');

        $invoiceRes = $this->postJson('/api/v1/billing/invoices')->assertCreated();
        $invoiceId = (string) $invoiceRes->json('data.id');
        $totalPaise = (int) $invoiceRes->json('data.total_paise');
        $this->assertGreaterThan(0, $totalPaise);

        // Omitting amount_paise returns 422 (the bug we fixed in console/billing/page.tsx)
        $this->postJson('/api/v1/billing/utr', [
            'invoice_id' => $invoiceId,
            'utr' => 'UTR412389012345',
        ])->assertStatus(422);

        // Submitting with amount_paise = invoice.total_paise succeeds with 201 pending
        $this->postJson('/api/v1/billing/utr', [
            'invoice_id' => $invoiceId,
            'utr' => 'UTR412389012345',
            'amount_paise' => $totalPaise,
        ])->assertCreated()
            ->assertJsonPath('data.invoice_id', $invoiceId)
            ->assertJsonPath('data.status', 'pending');
    }
}
