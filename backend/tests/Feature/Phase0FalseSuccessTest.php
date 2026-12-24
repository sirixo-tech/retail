<?php

namespace Tests\Feature;

use App\Modules\Notifications\SmsGateway;
use App\Modules\Pos\Models\Sale;
use App\Modules\Tenancy\Models\Store;
use App\Services\EInvoiceService;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

class Phase0FalseSuccessTest extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $itemId;

    private string $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Basmati rice 5kg',
            'gtin' => '8901001000094',
            'category_id' => DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table($this->catalog('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 10500,
            'description' => 'Aged basmati rice in a five kilogram bag for the household.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$created->json('data.id').'/publish')->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Ananya Shah',
            'email' => 'owner@phase0.store',
            'password' => 'first-pass-1',
            'business_name' => 'Phase Zero Stores',
            'slug' => 'phase0',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $this->storeId = (string) Store::query()->value('id');
        $this->tenantId = (string) Store::query()->value('tenant_id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@phase0.store',
            'password' => 'first-pass-1',
            'slug' => 'phase0',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $created->json('data.id'), 'opening_qty' => 5]],
        ])->assertOk();
        $this->itemId = (string) DB::table('store_items')->value('id');
    }

    public function test_flutter_checkout_source_posts_the_store_sales_route(): void
    {
        $dartFile = dirname(base_path()).'/pos_app/lib/data/pos_api_client.dart';
        if (is_file($dartFile)) {
            $api = (string) file_get_contents($dartFile);
            $this->assertStringNotContainsString("post('/api/v1/sales'", $api);
            $this->assertStringContainsString('/stores/$storeId/sales', $api);
        }

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 0,
        ])->assertCreated();

        $body = [
            'client_uuid' => '018f1a00-0000-7000-8000-000000000099',
            'cash_tender_paise' => 10500,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            'payments' => [['method' => 'cash', 'amount_paise' => 10500]],
        ];
        $first = $this->postJson("/api/v1/stores/{$this->storeId}/sales", $body)->assertCreated();
        $second = $this->postJson("/api/v1/stores/{$this->storeId}/sales", $body)->assertCreated();
        $this->assertSame($first->json('data.id'), $second->json('data.id'));
        $this->assertSame(1, DB::table('sales')->count());
    }

    public function test_campaign_dispatch_stays_unsent_when_sms_throws(): void
    {
        DB::table('customers')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'name' => 'Meera',
            'phone_e164' => '+919876543210',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $id = (string) Str::uuid7();
        DB::table('marketing_campaigns')->insert([
            'id' => $id,
            'tenant_id' => $this->tenantId,
            'name' => 'Weekend',
            'channel' => 'sms',
            'target_segment' => 'all',
            'target_count' => 1,
            'sent_count' => 0,
            'failed_count' => 0,
            'status' => 'draft',
            'message_body' => 'Hello',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->mock(SmsGateway::class, function ($mock): void {
            $mock->shouldReceive('send')->andThrow(new RuntimeException('gateway down'));
        });

        $this->postJson("/api/v1/marketing/campaigns/{$id}/dispatch")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'marketing.not_sent');

        $this->assertSame('failed', DB::table('marketing_campaigns')->where('id', $id)->value('status'));
        $this->assertSame(0, (int) DB::table('marketing_campaigns')->where('id', $id)->value('sent_count'));
    }

    public function test_marketing_test_send_does_not_invent_a_discount_code(): void
    {
        $this->mock(SmsGateway::class, function ($mock): void {
            $mock->shouldReceive('send')->andThrow(new RuntimeException('gateway down'));
        });

        $res = $this->postJson('/api/v1/marketing/campaigns/test-send', [
            'channel' => 'sms',
            'recipient' => '+919876543210',
            'message_body' => 'Use {{discount_code}} today',
        ])->assertOk();

        $this->assertFalse($res->json('data.sent'));
        $this->assertStringNotContainsString('SPECIAL10', $res->getContent());
    }

    public function test_whatsapp_and_fcm_tests_fail_when_http_fails(): void
    {
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        PlatformConfig::put([
            'whatsapp' => [
                'access_token' => 'token',
                'phone_number_id' => '123',
            ],
        ]);
        Http::fake([
            'graph.facebook.com/*' => Http::response(['error' => ['message' => 'bad token']], 401),
            'fcm.googleapis.com/*' => Http::response(['error' => 'down'], 500),
        ]);

        $this->postJson('/api/v1/platform/whatsapp/test', ['phone' => '+919800000000'])
            ->assertStatus(422)
            ->assertJsonPath('data.sent', null);

        $this->postJson('/api/v1/platform/push-notifications/test', [
            'service_account_json' => json_encode([
                'project_id' => 'selfx-test',
                'private_key' => 'not-a-real-key',
            ]),
        ])->assertStatus(422);
        $this->assertStringNotContainsString('FCM server endpoint is reachable', $this->postJson('/api/v1/platform/push-notifications/test', [
            'service_account_json' => json_encode([
                'project_id' => 'selfx-test',
                'private_key' => 'not-a-real-key',
            ]),
        ])->getContent());
    }

    public function test_sandbox_einvoice_does_not_insert_a_local_irn(): void
    {
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 0,
        ])->assertCreated();
        $shift = DB::table('shifts')->where('store_id', $this->storeId)->first();
        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $this->tenantId,
            'name' => 'B2B Buyer',
            'phone_e164' => '+919811111111',
            'gstin' => '29ABCDE1234F1Z5',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $shift->counter_id,
            'shift_id' => $shift->id,
            'customer_id' => $customerId,
            'number' => 'INV-EINV-1',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 6000000,
            'total_paise' => 6000000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stores')->where('id', $this->storeId)->update(['enable_einvoice' => true]);

        $sale = Sale::withoutTenancy()->findOrFail($saleId);
        try {
            app(EInvoiceService::class)->generateEInvoice($sale);
            $this->fail('Sandbox e-invoice must not succeed.');
        } catch (RuntimeException $e) {
            $this->assertSame('einvoice.not_configured', $e->getMessage());
        }
        $this->assertSame(0, DB::table('e_invoices')->count());
    }

    public function test_unverified_franchise_and_hardware_payments_stay_unpaid(): void
    {
        $userId = (string) DB::table('users')->where('email', 'owner@phase0.store')->value('id');
        $franchiseId = (string) Str::uuid7();
        DB::table('franchises')->insert([
            'id' => $franchiseId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'franchise_user_id' => $userId,
            'franchise_code' => 'FZ-1',
            'status' => 'active',
            'owner_name' => 'Ananya Shah',
            'owner_email' => 'owner@phase0.store',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $paymentId = (string) Str::uuid7();
        DB::table('franchise_payments')->insert([
            'id' => $paymentId,
            'tenant_id' => $this->tenantId,
            'franchise_id' => $franchiseId,
            'store_id' => $this->storeId,
            'invoice_number' => 'FR-1',
            'title' => 'Plan',
            'amount_paise' => 10000,
            'total_paise' => 10000,
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson("/api/v1/franchise-portal/payments/{$paymentId}/complete", [
            'provider' => 'phonepe',
            'gateway_reference' => '',
        ])->assertStatus(422)->assertJsonPath('error.code', 'payment.not_verified');
        $this->assertSame('pending', DB::table('franchise_payments')->where('id', $paymentId)->value('status'));
        $this->assertNull(DB::table('franchise_payments')->where('id', $paymentId)->value('gateway_reference'));

        $orderId = (string) Str::uuid7();
        DB::table('selfx_hardware_orders')->insert([
            'id' => $orderId,
            'order_number' => 'HW-TEST-1',
            'tenant_id' => $this->tenantId,
            'hardware_product_id' => (string) Str::uuid7(),
            'type' => 'buy',
            'status' => 'pending_payment',
            'amount_paise' => 50000,
            'deposit_paise' => 0,
            'payment_gateway' => 'razorpay',
            'payment_reference' => 'hw_pay_test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->postJson('/api/v1/tenant/hardware/confirm', [
            'order_id' => $orderId,
            'reference_id' => 'hw_pay_test',
        ])->assertStatus(422)->assertJsonPath('error.code', 'payment.not_verified');
        $this->assertSame('pending_payment', DB::table('selfx_hardware_orders')->where('id', $orderId)->value('status'));
        $this->assertSame(0, DB::table('billing_invoices')->where('status', 'paid')->where('number', 'like', 'INV-HW-%')->count());
    }

    public function test_tryon_without_a_service_url_is_not_a_success(): void
    {
        $this->postJson('/api/v1/public/stores/phase0/tryon/generate', [
            'user_image_url' => 'data:image/jpeg;base64,abc',
            'garment_name' => 'Coat',
        ])->assertStatus(422)->assertJsonPath('error.code', 'tryon.unavailable');

        $this->assertNotSame('success', DB::table('integration_logs')->where('provider', 'tryon')->value('status'));
    }

    public function test_delivery_transition_omits_the_plaintext_code(): void
    {
        $this->postJson("/api/v1/stores/{$this->storeId}/delivery-zones", [
            'pincode' => '500081',
            'charge_paise' => 0,
        ])->assertOk();
        $this->postJson('/api/v1/public/stores/phase0/checkout', [
            'customer_name' => 'Meera',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'pincode' => '500081',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
        $orderId = (string) DB::table('orders')->value('id');
        foreach (['accepted', 'packing', 'ready'] as $status) {
            $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => $status])->assertOk();
        }
        $dispatched = $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'out_for_delivery'])->assertOk();
        $this->assertArrayNotHasKey('delivery_otp', $dispatched->json('data'));
        $this->assertFalse($dispatched->json('data.delivery_otp_sent'));
    }

    public function test_retired_invite_codes_do_not_block_normal_checkout(): void
    {
        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['inviteCodes'] = [['id' => '1', 'code' => 'WELCOME', 'enabled' => true]];
        $store->settings = $settings;
        $store->save();

        // Invite codes are retired: normal checkout succeeds without any invite code,
        // and publicStore never leaks inviteCodes.
        $this->getJson('/api/v1/public/stores/phase0')
            ->assertOk()
            ->assertJsonMissingPath('data.online_store_settings.inviteCodes');

        $this->postJson('/api/v1/public/stores/phase0/checkout', [
            'customer_name' => 'Meera',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
    }

    public function test_postgres_backup_guard_returns_wrong_engine(): void
    {
        $previous = config('database.default');
        $previousPgDb = config('database.connections.pgsql.database');
        config([
            'database.default' => 'pgsql',
            'database.connections.pgsql.driver' => 'pgsql',
            'database.connections.pgsql.database' => ':memory:',
        ]);
        try {
            $exit = Artisan::call('db:backup');
            $output = Artisan::output();
        } finally {
            config([
                'database.default' => $previous,
                'database.connections.pgsql.database' => $previousPgDb,
            ]);
        }

        $this->assertNotSame(0, $exit);
        $this->assertStringContainsString('backup.wrong_engine', $output);
    }

    public function test_platform_session_cannot_post_a_sale(): void
    {
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 10500,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(403)->assertJsonPath('error.code', 'permission.denied');
        $this->assertSame(0, DB::table('sales')->count());
    }

    public function test_driver_token_without_exp_and_revoked_token_are_rejected(): void
    {
        // Default lifetime (720 min) always embeds an explicit exp claim
        $defaultAuth = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'owner@phase0.store',
            'password' => 'second-pass-1',
        ])->assertOk();
        $defaultDecoded = json_decode((string) base64_decode(explode('.', (string) $defaultAuth->json('data.driver_token'), 2)[0], true), true);
        $this->assertArrayHasKey('exp', $defaultDecoded);
        $this->assertGreaterThan(time(), (int) $defaultDecoded['exp']);

        $config = PlatformConfig::all();
        $config['security']['driver_token_lifetime_minutes'] = 30;
        PlatformConfig::put($config);

        $auth = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'owner@phase0.store',
            'password' => 'second-pass-1',
        ])->assertOk();
        $token = (string) $auth->json('data.driver_token');
        $this->assertStringContainsString('.', $token);
        $decoded = json_decode((string) base64_decode(explode('.', $token, 2)[0], true), true);
        $this->assertArrayHasKey('exp', $decoded);

        $unsigned = base64_encode((string) json_encode([
            'tenant_id' => $this->tenantId,
            'staff_id' => 'staff',
            'user_id' => 'user',
            'iat' => time(),
        ]));
        $bare = $unsigned.'.'.hash_hmac('sha256', $unsigned, (string) config('app.key'));
        $this->withHeaders(['X-Driver-Token' => $bare])->getJson('/api/v1/driver-pwa/feed')->assertStatus(401);

        $this->withHeaders(['X-Driver-Token' => $token])->postJson('/api/v1/driver-pwa/logout')->assertOk();
        $this->withHeaders(['X-Driver-Token' => $token])->getJson('/api/v1/driver-pwa/feed')->assertStatus(401);
        $this->getJson('/api/v1/driver-pwa/feed?driver_token='.$token)->assertStatus(401);
    }

    public function test_ai_publish_does_not_receive_fifty_units(): void
    {
        $res = $this->postJson('/api/v1/ai/publish-products', [
            'items' => [[
                'name' => 'AI Rice',
                'sku' => 'AI-RICE-1',
                'selling_price_rupees' => 40,
                'mrp_rupees' => 45,
            ]],
        ])->assertCreated();

        $this->assertStringContainsString('Stock was not received', (string) $res->json('data.message'));
        $this->assertSame(0, DB::table('stock_balances')->where('on_hand', 50)->count());
    }

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }
}
