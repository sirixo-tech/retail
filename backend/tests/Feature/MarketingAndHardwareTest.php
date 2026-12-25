<?php

namespace Tests\Feature;

use App\Support\PlatformConfig;
use Database\Seeders\MarketingSuiteSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class MarketingAndHardwareTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        // Platform login & tenant creation
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantResponse = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aditi Rao',
            'email' => 'aditi@fashionmart.test',
            'password' => 'first-pass-1',
            'business_name' => 'Aditi Fashion Mart',
            'slug' => 'aditifashion',
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();

        $this->tenantId = (string) $tenantResponse->json('data.id');
        $this->storeId = (string) DB::table('stores')->where('tenant_id', $this->tenantId)->value('id');

        // Seed marketing suite for tenant
        (new MarketingSuiteSeeder)->seedTenantMarketing($this->tenantId);

        // Logout platform and login as store staff
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'aditi@fashionmart.test',
            'password' => 'first-pass-1',
            'slug' => 'aditifashion',
        ])->assertOk();
        $this->changeRequiredPassword();
    }

    public function test_marketing_dashboard_and_campaign_dispatch(): void
    {
        // Insert a real customer for the tenant
        DB::table('customers')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'name' => 'Priya Patel',
            'phone_e164' => '+919876543210',
            'email' => 'priya@example.com',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Marketing Overview
        $overview = $this->getJson('/api/v1/marketing/overview')->assertOk();
        $this->assertArrayHasKey('stats', $overview->json('data'));
        $this->assertArrayHasKey('chart_data', $overview->json('data'));
        $this->assertArrayHasKey('campaigns_by_status', $overview->json('data'));

        // Configure tenant WhatsApp integration & fake Meta Cloud API so campaign dispatches genuinely
        Http::fake([
            'https://graph.facebook.com/*' => Http::response(['messages' => [['id' => 'wamid.test.1']]], 200),
        ]);
        $this->putJson('/api/v1/integrations/whatsapp', [
            'fields' => ['phone_number_id' => '999888777', 'api_version' => 'v21.0'],
            'secrets' => ['access_token' => 'wa_live_token_test'],
        ])->assertOk();

        // 2. Create and dispatch a WhatsApp marketing campaign
        $campRes = $this->postJson('/api/v1/marketing/campaigns', [
            'name' => 'Diwali Mega Fashion Sale Broadcast',
            'channel' => 'whatsapp',
            'target_segment' => 'All Store Customers',
            'message_body' => 'Celebrate Diwali with flat 25% off on all ethnic wear at {{store_name}}! Shop: {{store_url}}',
            'send_now' => true,
        ])->assertCreated();

        $campId = $campRes->json('data.id');
        $this->assertEquals('sent', $campRes->json('data.status'));
        $this->assertGreaterThan(0, $campRes->json('data.sent_count'));

        // 3. Test send preview
        $testSend = $this->postJson('/api/v1/marketing/campaigns/test-send', [
            'channel' => 'whatsapp',
            'recipient' => '+919876543210',
            'message_body' => 'Test broadcast preview for {{customer_name}}',
        ])->assertOk();

        $this->assertTrue($testSend->json('data.sent'));
        $this->assertStringContainsString('Valued Customer', $testSend->json('data.preview_text'));

        // 4. Update real marketing guardrails settings + verify channels & automations
        $settingsRes = $this->putJson('/api/v1/marketing/settings', [
            'quiet_hours_enabled' => true,
            'quiet_hours_start' => '21:30',
            'quiet_hours_end' => '08:30',
            'daily_cap_per_customer' => 5,
            'auto_append_optout' => true,
            'track_clicks' => true,
            'attribution_window_days' => 14,
        ])->assertOk();

        $this->assertTrue((bool) $settingsRes->json('data.guardrails.quiet_hours_enabled'));
        $this->assertEquals(5, $settingsRes->json('data.guardrails.daily_cap_per_customer'));
        $this->assertEquals(14, $settingsRes->json('data.guardrails.attribution_window_days'));

        // 5. Verify dedicated marketing analytics + lifecycle automations
        $this->getJson('/api/v1/marketing/analytics')->assertOk()->assertJsonStructure([
            'data' => ['summary', 'channels', 'trend', 'campaigns'],
        ]);
        $this->getJson('/api/v1/marketing/automations')->assertOk();
        $this->putJson('/api/v1/marketing/automations/welcome_new_customer', [
            'is_enabled' => true,
            'channel' => 'sms',
            'message_body' => 'Welcome {{customer_name}} to {{store_name}}!',
        ])->assertOk()->assertJsonPath('data.is_enabled', true);

        // 6. Verify dedicated Loyalty endpoints (overview, members, adjust, program, reports)
        $custId = $this->postJson('/api/v1/customers', ['name' => 'Loyal Buyer', 'phone' => '9876501122'])->assertCreated()->json('data.id');
        $this->postJson('/api/v1/loyalty/adjust', [
            'customer_id' => $custId,
            'action' => 'bonus',
            'points' => 250,
            'reason' => 'Festive VIP goodwill credit',
        ])->assertOk()->assertJsonPath('data.new_balance', 250);
        $this->getJson('/api/v1/loyalty/overview')->assertOk()->assertJsonPath('data.kpis.outstanding_points', 250);
        $this->getJson('/api/v1/loyalty/members')->assertOk()->assertJsonPath('data.items.0.loyalty_points', 250);
        $this->getJson('/api/v1/loyalty/ledger')->assertOk()->assertJsonPath('data.items.0.direction', 'bonus');
        $this->getJson('/api/v1/loyalty/reports')->assertOk()->assertJsonPath('data.summary.bonus_points_issued', 250);
    }

    public function test_selfx_hardware_catalog_buying_and_demo(): void
    {
        // 0. SuperAdmin uploads a hardware product dynamically
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $createRes = $this->postJson('/api/v1/platform/hardware', [
            'sku' => 'SX-KSK-32',
            'name' => 'SelfX Titan 32" Kiosk',
            'model' => 'Titan K32',
            'category' => 'kiosk',
            'description' => 'Self-ordering kiosk for retail and QSR.',
            'specs' => ['32-inch 4K Touch', 'Seiko 80mm Printer'],
            'buy_price_paise' => 6499900,
            'monthly_rent_paise' => 349900,
            'security_deposit_paise' => 1000000,
            'stock_qty' => 15,
        ])->assertCreated();

        // Log back in as tenant staff
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'aditi@fashionmart.test',
            'password' => 'second-pass-1',
            'slug' => 'aditifashion',
        ])->assertOk();

        // 1. Tenant lists SelfX hardware
        $catalogRes = $this->getJson('/api/v1/tenant/hardware')->assertOk();
        $products = $catalogRes->json('data');
        $this->assertNotEmpty($products);

        $kiosk = collect($products)->firstWhere('category', 'kiosk');
        $this->assertNotNull($kiosk);

        // 2. Buy Outright Checkout
        $buyRes = $this->postJson('/api/v1/tenant/hardware/checkout', [
            'hardware_product_id' => $kiosk['id'],
            'type' => 'buy',
            'delivery_store_id' => $this->storeId,
            'quantity' => 1,
            'gateway' => 'razorpay',
            'contact_name' => 'Aditi Rao',
            'contact_phone' => '9888777666',
            'address_line' => 'Plot 42, Commercial Avenue',
            'city' => 'Bangalore',
            'pincode' => '560001',
        ])->assertCreated();

        $orderId = $buyRes->json('data.order_id');
        $refId = $buyRes->json('data.reference_id');
        $this->assertNotEmpty($orderId);

        // 3. Configure Platform Super Admin Razorpay gateway (NEVER tenant retail POS gateway) & verify confirmation
        $platformKeySecret = 'rzp_platform_secret_hw_123';
        PlatformConfig::put([
            'gateways' => [
                'razorpay' => [
                    'enabled' => true,
                    'mode' => 'test',
                    'key_id' => 'rzp_test_platform_hw_123',
                    'key_secret' => $platformKeySecret,
                ],
            ],
        ]);
        $gatewayOrderId = (string) ($buyRes->json('data.gateway_order_id') ?? $refId);
        $expectedTotalPaise = (int) ($buyRes->json('data.amount_paise') ?? 0);
        $paymentId = 'pay_rzp_mock_123';
        $signature = hash_hmac('sha256', $gatewayOrderId.'|'.$paymentId, $platformKeySecret);

        Http::fake([
            'https://api.razorpay.com/v1/payments/*' => Http::response([
                'id' => $paymentId,
                'order_id' => $gatewayOrderId,
                'status' => 'captured',
                'amount' => max(100, $expectedTotalPaise),
            ], 200),
        ]);

        // Confirm Hardware Order
        $confirmRes = $this->postJson('/api/v1/tenant/hardware/confirm', [
            'order_id' => $orderId,
            'reference_id' => $refId,
            'payment_id' => $paymentId,
            'signature' => $signature,
        ])->assertOk();

        $this->assertEquals('confirmed', $confirmRes->json('data.status'));

        // 4. Book Free Demo
        $demoRes = $this->postJson('/api/v1/tenant/hardware/demo', [
            'hardware_product_id' => $kiosk['id'],
            'demo_date' => now()->addDays(3)->toDateString(),
            'demo_time_slot' => '11:00 AM - 12:00 PM',
            'mode' => 'in_store',
            'contact_name' => 'Aditi Rao',
            'contact_phone' => '9888777666',
            'store_address' => 'Bangalore Flagship Store',
        ])->assertCreated();

        $this->assertEquals('demo_scheduled', $demoRes->json('data.status'));

        // 5. Submit RMA Replacement / Warranty Claim
        $rmaRes = $this->postJson('/api/v1/tenant/hardware/rma', [
            'original_order_id' => $orderId,
            'type' => 'replacement',
            'serial_number' => 'SN-TITAN-88942',
            'issue_category' => 'printer_jam',
            'issue_description' => 'Thermal paper cutter motor stuck during peak billing.',
        ])->assertCreated();

        $this->assertEquals('replacement_approved', $rmaRes->json('data.status'));

        // 6. SuperAdmin inspects orders
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $adminOrders = $this->getJson('/api/v1/platform/hardware/orders')->assertOk();
        $this->assertGreaterThanOrEqual(3, count($adminOrders->json('data')));

        // 7. SuperAdmin updates order status with courier tracking
        $updateStatus = $this->putJson("/api/v1/platform/hardware/orders/{$orderId}/status", [
            'status' => 'dispatched',
            'carrier_name' => 'BlueDart Express',
            'tracking_number' => 'BD-882940192',
            'tracking_url' => 'https://bluedart.com/track/BD-882940192',
        ])->assertOk();

        $this->assertEquals('dispatched', $updateStatus->json('data.status'));
    }
}
