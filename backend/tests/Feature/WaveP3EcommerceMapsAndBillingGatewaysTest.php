<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Billing\Services\SaasBillingService;
use App\Modules\Orders\Services\GoogleRoutesDistanceProvider;
use App\Modules\Payments\Http\Controllers\WebhookController;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Payments\Support\PaytmChecksum;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP3EcommerceMapsAndBillingGatewaysTest extends TestCase
{
    use RefreshDatabase;

    private function loginSuperAdmin(): void
    {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
    }

    /**
     * @return array{tenant_id: string, store_id: string, slug: string}
     */
    private function createTenantAndLoginStaff(string $slug = 'wavep3-mart'): array
    {
        $this->seed();
        $this->loginSuperAdmin();

        $email = "owner@{$slug}.store";
        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Wave P3 Owner',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => ucwords(str_replace('-', ' ', $slug)),
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) ($res->json('data.id') ?: Tenant::query()->where('slug', $slug)->value('id'));
        $storeId = (string) Store::query()->where('tenant_id', $tenantId)->value('id');

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $email,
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

    private function seedStoreItem(string $tenantId, string $storeId, string $sku, string $name, int $pricePaise, float $qty): string
    {
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => (int) round($pricePaise * 0.6),
            'gst_bps' => 500,
            'track_stock' => true,
            'online_visible' => true,
            'is_available' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $priceListId = (string) DB::table('price_lists')->where('tenant_id', $tenantId)->value('id');
        if ($priceListId === '') {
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
            'price_list_id' => $priceListId,
            'selling_price_paise' => $pricePaise,
            'mrp_paise' => $pricePaise + 500,
            'starts_at' => now()->subDay(),
            'ends_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $storeId,
            'store_item_id' => $itemId,
            'on_hand' => $qty,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $itemId;
    }

    public function test_shopify_product_and_stock_push_updates_existing_remote_id_and_surfaces_real_errors(): void
    {
        $ws = $this->createTenantAndLoginStaff('shopify-sync-mart');
        $mappedItemId = $this->seedStoreItem($ws['tenant_id'], $ws['store_id'], 'SHP-TEA-01', 'Assam Gold Tea 500g', 24900, 18);
        $newItemId = $this->seedStoreItem($ws['tenant_id'], $ws['store_id'], 'SHP-COF-02', 'Coorg Roast Coffee', 39900, 9);

        // Save Shopify config
        $this->putJson('/api/v1/integrations/shopify', [
            'fields' => [
                'shop_domain' => 'acme-retail.myshopify.com',
                'api_version' => '2024-10',
                'location_id' => '55001122',
            ],
            'secrets' => [
                'access_token' => 'shpat_live_test_token_123',
            ],
        ])->assertOk();

        // Seed an existing remote mapping for SHP-TEA-01 in store settings
        $store = Store::query()->findOrFail($ws['store_id']);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['integrations']['shopify']['mappings']['products']['SHP-TEA-01'] = [
            'remote_id' => '900112233',
            'remote_product_id' => '900112233',
            'remote_variant_id' => '44556677',
            'inventory_item_id' => '77889900',
            'store_item_id' => $mappedItemId,
            'synced_at' => now()->subHour()->toIso8601String(),
        ];
        $store->settings = $settings;
        $store->save();

        Http::fake([
            'https://acme-retail.myshopify.com/admin/api/2024-10/products/900112233.json' => Http::response([
                'product' => [
                    'id' => 900112233,
                    'variants' => [[
                        'id' => 44556677,
                        'inventory_item_id' => 77889900,
                    ]],
                ],
            ], 200),
            'https://acme-retail.myshopify.com/admin/api/2024-10/products.json' => Http::response([
                'product' => [
                    'id' => 900998877,
                    'variants' => [[
                        'id' => 44998877,
                        'inventory_item_id' => 77998877,
                    ]],
                ],
            ], 201),
            'https://acme-retail.myshopify.com/admin/api/2024-10/inventory_levels/set.json' => Http::response([
                'inventory_level' => [
                    'inventory_item_id' => 77889900,
                    'location_id' => 55001122,
                    'available' => 18,
                ],
            ], 200),
        ]);

        // 1. Product push updates mapped item via PUT /products/900112233.json & creates unmapped item via POST /products.json
        $pushRes = $this->postJson('/api/v1/integrations/shopify/sync', [
            'scope' => 'products',
            'direction' => 'push',
        ])->assertOk();

        $pushRes->assertJsonPath('data.pushed', 2)
            ->assertJsonPath('data.skipped', 0)
            ->assertJsonPath('data.errors', []);

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->method() === 'PUT'
            && $req->url() === 'https://acme-retail.myshopify.com/admin/api/2024-10/products/900112233.json'
            && $req->header('X-Shopify-Access-Token')[0] === 'shpat_live_test_token_123'
            && data_get($req->data(), 'product.id') === 900112233
            && data_get($req->data(), 'product.variants.0.id') === 44556677);

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->method() === 'POST'
            && $req->url() === 'https://acme-retail.myshopify.com/admin/api/2024-10/products.json'
            && data_get($req->data(), 'product.variants.0.sku') === 'SHP-COF-02');

        // 2. Stock push for mapped item with inventory_item_id + location_id calls inventory_levels/set.json
        $stockRes = $this->postJson('/api/v1/integrations/shopify/sync', [
            'scope' => 'stock',
            'direction' => 'push',
            'item_id' => $mappedItemId,
        ])->assertOk();

        $stockRes->assertJsonPath('data.pushed', 1)
            ->assertJsonPath('data.skipped', 0)
            ->assertJsonPath('data.errors', []);

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->method() === 'POST'
            && $req->url() === 'https://acme-retail.myshopify.com/admin/api/2024-10/inventory_levels/set.json'
            && data_get($req->data(), 'location_id') === 55001122
            && data_get($req->data(), 'inventory_item_id') === 77889900
            && data_get($req->data(), 'available') === 18);

        // 3. Remote API failure is surfaced in structured `errors[]` (never silently swallowed)
        Http::swap(new Factory);
        Http::fake([
            'https://acme-retail.myshopify.com/admin/api/2024-10/products/*' => Http::response([
                'errors' => 'Exceeded 2 calls per second for api client.',
            ], 429),
        ]);

        $errRes = $this->postJson('/api/v1/integrations/shopify/sync', [
            'scope' => 'products',
            'direction' => 'push',
            'item_id' => $newItemId,
        ])->assertOk();

        $errRes->assertJsonPath('data.pushed', 0)
            ->assertJsonPath('data.skipped', 1)
            ->assertJsonPath('data.errors.0.sku', 'SHP-COF-02')
            ->assertJsonPath('data.errors.0.status', 429);
        $this->assertStringContainsString('Exceeded 2 calls per second', (string) $errRes->json('data.errors.0.error'));
    }

    public function test_woo_and_shopify_never_fabricate_fake_local_ids_for_categories_brands_or_customers(): void
    {
        $ws = $this->createTenantAndLoginStaff('no-fake-ids-mart');

        $catId = (string) Str::uuid7();
        DB::table('tenant_categories')->insert([
            'id' => $catId,
            'tenant_id' => $ws['tenant_id'],
            'code' => 'BEV-01',
            'name' => 'Beverages',
            'online_visible' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $brandId = (string) Str::uuid7();
        DB::table('tenant_brands')->insert([
            'id' => $brandId,
            'tenant_id' => $ws['tenant_id'],
            'name' => 'Nilgiri Estate',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('customers')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant_id'],
            'name' => 'Kavya Rao',
            'phone_e164' => '+919876501234',
            'email' => 'kavya@example.test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->putJson('/api/v1/integrations/woocommerce', [
            'fields' => ['store_url' => 'https://woo.example.com'],
            'secrets' => [
                'consumer_key' => 'ck_test_123',
                'consumer_secret' => 'cs_test_456',
            ],
        ])->assertOk();

        // 1. WooCommerce category push issues real POST and stores real remote ID (never `ext-...`)
        Http::fake([
            'https://woo.example.com/wp-json/wc/v3/products/categories' => Http::response([
                'id' => 842,
                'name' => 'Beverages',
            ], 201),
        ]);

        $catPush = $this->postJson('/api/v1/integrations/woocommerce/sync', [
            'scope' => 'categories',
            'direction' => 'push',
        ])->assertOk();

        $catPush->assertJsonPath('data.synced', 1)
            ->assertJsonPath('data.skipped', 0)
            ->assertJsonPath('data.errors', []);

        $store = Store::query()->findOrFail($ws['store_id']);
        $savedCatRemoteId = (string) data_get($store->settings, "integrations.woocommerce.mappings.categories.{$catId}.remote_id", '');
        $this->assertSame('842', $savedCatRemoteId);
        $this->assertStringNotContainsString('ext-', $savedCatRemoteId);

        // 2. Brands push returns explicit `skipped_reason: 'pull_only_scope'` and writes ZERO `brd-*` mappings
        $brandPush = $this->postJson('/api/v1/integrations/woocommerce/sync', [
            'scope' => 'brands',
            'direction' => 'push',
        ])->assertOk();

        $brandPush->assertJsonPath('data.synced', 0)
            ->assertJsonPath('data.skipped_reason', 'pull_only_scope');

        $store->refresh();
        $this->assertEmpty(data_get($store->settings, 'integrations.woocommerce.mappings.brands', []));

        // 3. Customers push returns explicit `skipped_reason: 'pull_only_scope'` and writes ZERO `cust-*` mappings
        $custPush = $this->postJson('/api/v1/integrations/woocommerce/sync', [
            'scope' => 'customers',
            'direction' => 'push',
        ])->assertOk();

        $custPush->assertJsonPath('data.synced', 0)
            ->assertJsonPath('data.skipped_reason', 'pull_only_scope');

        $store->refresh();
        $this->assertEmpty(data_get($store->settings, 'integrations.woocommerce.mappings.customers', []));
    }

    public function test_google_routes_distance_provider_prefers_server_api_key_over_browser_key_with_fallback(): void
    {
        Cache::flush();

        // 1. Both keys configured -> MUST use mapsServerKey(), NOT browser mapsKey()
        PlatformConfig::put([
            'maps' => [
                'api_key' => 'AIzaBrowserReferrerRestrictedKey',
                'server_api_key' => 'AIzaServerBackendDistanceKey',
            ],
        ]);

        Http::fake([
            'https://maps.googleapis.com/maps/api/distancematrix/json*' => Http::response([
                'status' => 'OK',
                'rows' => [[
                    'elements' => [[
                        'status' => 'OK',
                        'distance' => ['value' => 4200],
                        'duration_in_traffic' => ['value' => 780],
                    ]],
                ]],
            ], 200),
        ]);

        $provider = app(GoogleRoutesDistanceProvider::class);
        $res = $provider->measureMany(12.9716, 77.5946, [
            ['store_id' => 'store-blr-1', 'lat' => 12.9784, 'lng' => 77.6408],
        ]);

        $this->assertSame('google_routes', $res['store-blr-1']['provider'] ?? null);
        $this->assertEqualsWithDelta(4.2, $res['store-blr-1']['distance_km'] ?? 0.0, 0.01);
        $this->assertSame(13, $res['store-blr-1']['eta_minutes'] ?? null);

        Http::assertSent(fn (HttpClientRequest $req): bool => str_starts_with($req->url(), GoogleRoutesDistanceProvider::DISTANCE_MATRIX_URL)
            && str_contains($req->url(), 'key=AIzaServerBackendDistanceKey')
            && ! str_contains($req->url(), 'AIzaBrowserReferrerRestrictedKey'));

        // 2. Single-key setup (server_api_key empty) -> cleanly falls back to mapsKey()
        Cache::flush();
        Http::swap(new Factory);
        PlatformConfig::put([
            'maps' => [
                'api_key' => 'AIzaSingleKeyFallback123',
                'server_api_key' => '',
            ],
        ]);

        Http::fake([
            'https://maps.googleapis.com/maps/api/distancematrix/json*' => Http::response([
                'status' => 'OK',
                'rows' => [[
                    'elements' => [[
                        'status' => 'OK',
                        'distance' => ['value' => 3100],
                        'duration' => ['value' => 600],
                    ]],
                ]],
            ], 200),
        ]);

        $fallbackRes = $provider->measureMany(12.9352, 77.6245, [
            ['store_id' => 'store-blr-2', 'lat' => 12.9698, 'lng' => 77.7500],
        ]);

        $this->assertSame('google_routes', $fallbackRes['store-blr-2']['provider'] ?? null);
        Http::assertSent(fn (HttpClientRequest $req): bool => str_starts_with($req->url(), GoogleRoutesDistanceProvider::DISTANCE_MATRIX_URL)
            && str_contains($req->url(), 'key=AIzaSingleKeyFallback123'));
    }

    public function test_payment_gateway_service_passes_configured_store_currency_and_defaults_to_inr(): void
    {
        $ws = $this->createTenantAndLoginStaff('currency-mart');
        $store = Store::query()->findOrFail($ws['store_id']);

        // Configure Razorpay, Stripe, and Paytm credentials on this store
        foreach ([
            'razorpay' => ['key_id' => 'rzp_test_cur1', 'key_secret' => 'rzp_sec_cur1'],
            'stripe' => ['key_id' => 'pk_test_cur1', 'key_secret' => 'sk_test_cur1'],
            'paytm' => ['key_id' => 'MIDCUR01', 'key_secret' => '1234567890abcdef'],
        ] as $provider => $creds) {
            DB::table('payment_gateways')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ws['tenant_id'],
                'store_id' => $store->id,
                'provider' => $provider,
                'mode' => 'test',
                'status' => 'active',
                'credentials_ciphertext' => Crypt::encryptString((string) json_encode($creds)),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $service = app(PaymentGatewayService::class);

        // 1. Default unconfigured store resolves to INR
        $this->assertSame('INR', $service->resolveStoreCurrency($store));

        // 2. Store configured with USD -> Razorpay gets 'USD', Stripe gets 'usd'
        $store->settings = array_merge(is_array($store->settings) ? $store->settings : [], [
            'currency' => 'usd',
        ]);
        $store->save();

        $this->assertSame('USD', $service->resolveStoreCurrency($store));

        Http::fake([
            'https://api.razorpay.com/v1/payment_links' => Http::response([
                'id' => 'plink_usd_001',
                'short_url' => 'https://rzp.io/i/usd001',
            ], 200),
            'https://api.stripe.com/v1/checkout/sessions' => Http::response([
                'id' => 'cs_test_usd_001',
                'url' => 'https://checkout.stripe.com/c/pay/cs_test_usd_001',
            ], 200),
            'https://securegw-stage.paytm.in/theia/api/v1/initiateTransaction*' => Http::response([
                'body' => ['txnToken' => 'paytm_tok_aed_001'],
            ], 200),
        ]);

        $order = [
            'id' => (string) Str::uuid7(),
            'number' => 'ORD-USD-001',
            'total_paise' => 4500,
        ];
        $customer = ['customer_name' => 'Alex', 'customer_phone' => '5551234567'];

        $rzp = $service->initiate($store, $order, 'razorpay', $customer, 'https://retail.sirixo.com/return');
        $this->assertSame('USD', $rzp['currency']);
        $this->assertSame('https://rzp.io/i/usd001', $rzp['payment_url']);

        $stripe = $service->initiate($store, $order, 'stripe', $customer, 'https://retail.sirixo.com/return');
        $this->assertSame('USD', $stripe['currency']);
        $this->assertSame('https://checkout.stripe.com/c/pay/cs_test_usd_001', $stripe['payment_url']);

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->url() === 'https://api.razorpay.com/v1/payment_links'
            && data_get($req->data(), 'currency') === 'USD');

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->url() === 'https://api.stripe.com/v1/checkout/sessions'
            && data_get($req->data(), 'line_items.0.price_data.currency') === 'usd');

        // 3. Tenant-level AED currency -> Paytm receives 'AED'
        $store->settings = ['localization' => ['currency_code' => 'AED']];
        $store->save();

        $paytm = $service->initiate($store, $order, 'paytm', $customer, 'https://retail.sirixo.com/return');
        $this->assertSame('AED', $paytm['currency']);
        $this->assertNotNull($paytm['redirect_form']);

        Http::assertSent(fn (HttpClientRequest $req): bool => str_contains($req->url(), '/theia/api/v1/initiateTransaction')
            && data_get($req->data(), 'body.txnAmount.currency') === 'AED');
    }

    public function test_stripe_refund_resolves_checkout_session_to_payment_intent_and_supports_direct_charge(): void
    {
        $ws = $this->createTenantAndLoginStaff('stripe-refund-mart');
        $store = Store::query()->findOrFail($ws['store_id']);

        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant_id'],
            'store_id' => $store->id,
            'provider' => 'stripe',
            'mode' => 'test',
            'status' => 'active',
            'credentials_ciphertext' => Crypt::encryptString((string) json_encode([
                'key_id' => 'pk_test_ref1',
                'key_secret' => 'sk_test_ref1',
            ])),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $paymentId = (string) Str::uuid7();
        $orderId = (string) Str::uuid7();
        DB::table('payments')->insert([
            'id' => $paymentId,
            'tenant_id' => $ws['tenant_id'],
            'store_id' => $store->id,
            'order_id' => $orderId,
            'provider' => 'stripe',
            'mode' => 'test',
            'amount_paise' => 25000,
            'status' => 'captured',
            'provider_reference' => 'cs_test_session_abc123',
            'provider_payment_id' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        Http::fake([
            'https://api.stripe.com/v1/checkout/sessions/cs_test_session_abc123' => Http::response([
                'id' => 'cs_test_session_abc123',
                'payment_intent' => 'pi_resolved_intent_999',
                'payment_status' => 'paid',
            ], 200),
            'https://api.stripe.com/v1/refunds' => Http::response([
                'id' => 're_test_resolved_001',
                'status' => 'succeeded',
            ], 200),
        ]);

        $service = app(PaymentGatewayService::class);
        $paymentRow = DB::table('payments')->where('id', $paymentId)->first();
        $res = $service->refundPayment($store, $paymentRow, 25000, 'Customer return');

        $this->assertTrue($res['success']);
        $this->assertSame('re_test_resolved_001', $res['refund_reference']);
        // Resolved pi_... is cached back to payments.provider_payment_id
        $this->assertSame('pi_resolved_intent_999', DB::table('payments')->where('id', $paymentId)->value('provider_payment_id'));

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->method() === 'GET'
            && $req->url() === 'https://api.stripe.com/v1/checkout/sessions/cs_test_session_abc123');

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->method() === 'POST'
            && $req->url() === 'https://api.stripe.com/v1/refunds'
            && ($req->data()['payment_intent'] ?? null) === 'pi_resolved_intent_999'
            && ($req->data()['payment_intent'] ?? null) !== 'cs_test_session_abc123');

        // Direct charge ID via gateway_payment_id passes `charge=ch_...` directly
        Http::swap(new Factory);
        Http::fake([
            'https://api.stripe.com/v1/refunds' => Http::response([
                'id' => 're_test_charge_002',
                'status' => 'succeeded',
            ], 200),
        ]);

        $chargePayment = (object) [
            'id' => (string) Str::uuid7(),
            'provider' => 'stripe',
            'provider_reference' => '',
            'gateway_payment_id' => 'ch_direct_charge_777',
            'order_id' => $orderId,
        ];
        $chRes = $service->refundPayment($store, $chargePayment, 12000, 'Damaged item');
        $this->assertTrue($chRes['success']);
        $this->assertSame('re_test_charge_002', $chRes['refund_reference']);

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->method() === 'POST'
            && $req->url() === 'https://api.stripe.com/v1/refunds'
            && ($req->data()['charge'] ?? null) === 'ch_direct_charge_777');
    }

    public function test_saas_billing_builds_valid_phonepe_and_paytm_checkouts_and_verifies_callbacks(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        PlatformConfig::put([
            'gateways' => [
                'phonepe' => [
                    'enabled' => true,
                    'mode' => 'test',
                    'merchant_id' => 'PGTESTPAYUAT',
                    'salt_key' => 'phonepe_test_salt_key_12345',
                    'salt_index' => '1',
                ],
                'paytm' => [
                    'enabled' => true,
                    'mode' => 'test',
                    'mid' => 'SELFXMIDTEST01',
                    'merchant_key' => '1234567890abcdef',
                    'website' => 'WEBSTAGING',
                ],
            ],
        ]);

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Billing Tenant',
            'email' => 'owner@saas-gw.store',
            'password' => 'first-pass-1',
            'business_name' => 'SaaS GW Store',
            'slug' => 'saas-gw',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $tenantId = (string) ($tenantRes->json('data.id') ?: Tenant::query()->where('slug', 'saas-gw')->value('id'));

        $link = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $tenantId,
            'title' => 'PhonePe & Paytm Checkout Test',
            'amount_paise' => 118000,
        ])->assertCreated();
        $token = (string) $link->json('data.token');

        Http::fake([
            'https://api-preprod.phonepe.com/apis/pg-sandbox/pg/v1/pay' => Http::response([
                'success' => true,
                'code' => 'PAYMENT_INITIATED',
                'data' => [
                    'instrumentResponse' => [
                        'redirectInfo' => [
                            'url' => 'https://mercury-uat.phonepe.com/transact/pg?token=pp_tok_001',
                        ],
                    ],
                ],
            ], 200),
            'https://api-preprod.phonepe.com/apis/pg-sandbox/pg/v1/status/PGTESTPAYUAT/*' => Http::response([
                'success' => true,
                'code' => 'PAYMENT_SUCCESS',
                'data' => [
                    'state' => 'COMPLETED',
                    'amount' => 118000,
                    'transactionId' => 'T202612250001',
                ],
            ], 200),
            'https://securegw-stage.paytm.in/theia/api/v1/initiateTransaction*' => Http::response([
                'body' => [
                    'resultInfo' => ['resultStatus' => 'S', 'resultMsg' => 'Success'],
                    'txnToken' => 'paytm_saas_txn_token_789',
                ],
            ], 200),
            'https://securegw-stage.paytm.in/v3/order/status' => Http::response([
                'body' => [
                    'resultInfo' => ['resultStatus' => 'TXN_SUCCESS', 'resultMsg' => 'Txn Success'],
                    'txnAmount' => '1180.00',
                    'txnId' => 'PTM_TXN_998877',
                ],
            ], 200),
        ]);

        // 1. PhonePe Payment Link Initiation
        $ppInit = $this->postJson("/api/v1/public/payment-links/{$token}/initiate", [
            'gateway' => 'phonepe',
        ])->assertOk();

        $ppRef = (string) $ppInit->json('data.reference_id');
        $this->assertSame('phonepe', $ppInit->json('data.gateway'));
        $this->assertSame('https://mercury-uat.phonepe.com/transact/pg?token=pp_tok_001', $ppInit->json('data.payment_url'));
        $this->assertSame($ppRef, $ppInit->json('data.gateway_order_id'));

        Http::assertSent(fn (HttpClientRequest $req): bool => $req->url() === 'https://api-preprod.phonepe.com/apis/pg-sandbox/pg/v1/pay'
            && str_ends_with((string) ($req->header('X-VERIFY')[0] ?? ''), '###1'));

        // PhonePe verification: forged signature rejected, valid signature + server status passes
        $billing = app(SaasBillingService::class);
        $ppCfg = PlatformConfig::all()['gateways']['phonepe'];
        $ppPending = ['reference_id' => $ppRef, 'gateway_order_id' => $ppRef, 'amount_paise' => 118000];
        $this->assertFalse($billing->verifyGatewayPayment('phonepe', $ppCfg, $ppPending, 'T202612250001', 'forged_verify')['ok']);

        $ppValidSig = hash('sha256', $ppRef.'|T202612250001phonepe_test_salt_key_12345').'###1';
        $this->assertTrue($billing->verifyGatewayPayment('phonepe', $ppCfg, $ppPending, 'T202612250001', $ppValidSig)['ok']);

        // 2. Paytm Payment Link Initiation
        $ptmInit = $this->postJson("/api/v1/public/payment-links/{$token}/initiate", [
            'gateway' => 'paytm',
        ])->assertOk();

        $ptmRef = (string) $ptmInit->json('data.reference_id');
        $this->assertSame('paytm', $ptmInit->json('data.gateway'));
        $this->assertSame('paytm_saas_txn_token_789', $ptmInit->json('data.txn_token'));
        $this->assertSame('POST', $ptmInit->json('data.redirect_form.method'));
        $this->assertSame('paytm_saas_txn_token_789', $ptmInit->json('data.redirect_form.fields.txnToken'));

        // Paytm verification: forged signature rejected, valid checksum + server status passes
        $ptmCfg = PlatformConfig::all()['gateways']['paytm'];
        $ptmPending = ['reference_id' => $ptmRef, 'gateway_order_id' => $ptmRef, 'amount_paise' => 118000];
        $this->assertFalse($billing->verifyGatewayPayment('paytm', $ptmCfg, $ptmPending, 'PTM_TXN_998877', 'bad_checksum_123')['ok']);

        $ptmValidSig = PaytmChecksum::sign($ptmRef.'|PTM_TXN_998877', '1234567890abcdef');
        $this->assertTrue($billing->verifyGatewayPayment('paytm', $ptmCfg, $ptmPending, 'PTM_TXN_998877', $ptmValidSig)['ok']);
    }

    public function test_six_coming_soon_saas_gateways_return_422_gateway_coming_soon(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Coming Soon Tenant',
            'email' => 'owner@coming-soon.store',
            'password' => 'first-pass-1',
            'business_name' => 'Coming Soon Store',
            'slug' => 'coming-soon',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $tenantId = (string) ($tenantRes->json('data.id') ?: Tenant::query()->where('slug', 'coming-soon')->value('id'));

        $link = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $tenantId,
            'title' => 'Coming Soon Gate Check',
            'amount_paise' => 50000,
        ])->assertCreated();
        $token = (string) $link->json('data.token');

        $billing = app(SaasBillingService::class);
        $webhookController = app(WebhookController::class);

        foreach (['payu', 'paypal', 'paystack', 'flutterwave', 'mollie', 'dodopayments'] as $gw) {
            // 1. SaasBillingService::initiateGatewayCheckout rejects with 422 gateway.coming_soon
            $svcRes = $billing->initiateGatewayCheckout($gw, ['enabled' => true], [
                'reference_id' => 'SUB-TEST01',
                'amount_paise' => 50000,
            ]);
            $this->assertFalse($svcRes['ok']);
            $this->assertSame(422, $svcRes['status'] ?? null);
            $this->assertSame('gateway.coming_soon', $svcRes['code'] ?? null);
            $this->assertSame(SaasBillingService::COMING_SOON_MESSAGE, $svcRes['error'] ?? null);

            // 2. PaymentLinkController::publicInitiate rejects with HTTP 422 gateway.coming_soon
            $this->postJson("/api/v1/public/payment-links/{$token}/initiate", [
                'gateway' => $gw,
            ])->assertStatus(422)
                ->assertJsonPath('error.code', 'gateway.coming_soon')
                ->assertJsonPath('error.message', SaasBillingService::COMING_SOON_MESSAGE);

            // 3. WebhookController::saasWebhook rejects with HTTP 422 gateway.coming_soon
            $req = Request::create("/api/v1/public/webhooks/billing/{$gw}", 'POST', [], [], [], [], '{}');
            $whRes = $webhookController->saasWebhook($req, $gw);
            $this->assertSame(422, $whRes->getStatusCode());
            $this->assertSame('gateway.coming_soon', data_get($whRes->getData(true), 'error.code'));
        }
    }

    public function test_saas_webhook_reconciles_platform_paylink_across_razorpay_stripe_phonepe_and_paytm(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        PlatformConfig::put([
            'gateways' => [
                'razorpay' => [
                    'enabled' => true,
                    'key_id' => 'rzp_test_wh',
                    'key_secret' => 'rzp_sec_wh',
                    'webhook_secret' => 'whsec_rzp_paylink_01',
                ],
                'stripe' => [
                    'enabled' => true,
                    'publishable_key' => 'pk_test_wh',
                    'secret_key' => 'sk_test_wh',
                    'webhook_secret' => 'whsec_stripe_paylink_02',
                ],
                'phonepe' => [
                    'enabled' => true,
                    'merchant_id' => 'PGTESTPAYUAT',
                    'salt_key' => 'phonepe_wh_salt_03',
                    'salt_index' => '1',
                ],
                'paytm' => [
                    'enabled' => true,
                    'mid' => 'SELFXMIDWH04',
                    'merchant_key' => 'abcdef1234567890',
                ],
            ],
        ]);

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Webhook Tenant',
            'email' => 'owner@wh-paylink.store',
            'password' => 'first-pass-1',
            'business_name' => 'Webhook Paylink Mart',
            'slug' => 'wh-paylink',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $tenantId = (string) ($tenantRes->json('data.id') ?: Tenant::query()->where('slug', 'wh-paylink')->value('id'));

        $webhookController = app(WebhookController::class);

        // --- 1. Razorpay payment link webhook ---
        $rzpLink = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $tenantId,
            'title' => 'Razorpay Link Webhook',
            'amount_paise' => 150000,
        ])->assertCreated();
        $rzpLinkId = (string) $rzpLink->json('data.id');
        $rzpRef = 'PLK-RZP00001';
        Cache::put('platform_paylink_'.$rzpRef, [
            'reference_id' => $rzpRef,
            'payment_link_id' => $rzpLinkId,
            'tenant_id' => $tenantId,
            'amount_paise' => 150000,
            'gateway' => 'razorpay',
        ], 3600);

        $rzpBody = (string) json_encode([
            'event' => 'payment.captured',
            'payload' => [
                'payment' => [
                    'entity' => [
                        'id' => 'pay_rzp_pl_001',
                        'amount' => 150000,
                        'notes' => ['reference_id' => $rzpRef, 'payment_link_id' => $rzpLinkId],
                    ],
                ],
            ],
        ]);
        // Bad signature -> 401
        $rzpBadReq = Request::create('/api/v1/public/webhooks/billing/razorpay', 'POST', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_RAZORPAY_SIGNATURE' => 'bad_sig',
        ], $rzpBody);
        $this->assertSame(401, $webhookController->saasWebhook($rzpBadReq, 'razorpay')->getStatusCode());
        $this->assertSame('active', DB::table('billing_payment_links')->where('id', $rzpLinkId)->value('status'));

        // Valid signature -> 200 processed + payment link paid + standalone invoice created
        $rzpGoodReq = Request::create('/api/v1/public/webhooks/billing/razorpay', 'POST', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_RAZORPAY_SIGNATURE' => hash_hmac('sha256', $rzpBody, 'whsec_rzp_paylink_01'),
            'HTTP_X_RAZORPAY_EVENT_ID' => 'evt_rzp_pl_001',
        ], $rzpBody);
        $rzpGoodRes = $webhookController->saasWebhook($rzpGoodReq, 'razorpay');
        $this->assertSame(200, $rzpGoodRes->getStatusCode());
        $this->assertSame('processed', data_get($rzpGoodRes->getData(true), 'data.status'));
        $this->assertSame('payment_link', data_get($rzpGoodRes->getData(true), 'data.target'));

        $rzpRow = DB::table('billing_payment_links')->where('id', $rzpLinkId)->first();
        $this->assertSame('paid', $rzpRow->status);
        $this->assertSame('razorpay', $rzpRow->payment_gateway);
        $this->assertSame('pay_rzp_pl_001', $rzpRow->payment_reference);
        $this->assertNotEmpty($rzpRow->invoice_id);
        $this->assertSame('paid', DB::table('billing_invoices')->where('id', $rzpRow->invoice_id)->value('status'));

        // Replay -> duplicate=true (no second invoice)
        $rzpReplayRes = $webhookController->saasWebhook($rzpGoodReq, 'razorpay');
        $this->assertSame(200, $rzpReplayRes->getStatusCode());
        $this->assertTrue((bool) data_get($rzpReplayRes->getData(true), 'data.duplicate'));

        // --- 2. Stripe payment link webhook ---
        $stLink = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $tenantId,
            'title' => 'Stripe Link Webhook',
            'amount_paise' => 220000,
        ])->assertCreated();
        $stLinkId = (string) $stLink->json('data.id');
        $stRef = 'PLK-STR00002';
        Cache::put('platform_paylink_'.$stRef, [
            'reference_id' => $stRef,
            'payment_link_id' => $stLinkId,
            'tenant_id' => $tenantId,
            'amount_paise' => 220000,
            'gateway' => 'stripe',
        ], 3600);

        $stBody = (string) json_encode([
            'id' => 'evt_stripe_pl_002',
            'type' => 'payment_intent.succeeded',
            'data' => [
                'object' => [
                    'id' => 'pi_stripe_pl_002',
                    'amount_received' => 220000,
                    'metadata' => ['reference_id' => $stRef, 'payment_link_id' => $stLinkId],
                ],
            ],
        ]);
        $ts = (string) time();
        $stSig = 't='.$ts.',v1='.hash_hmac('sha256', $ts.'.'.$stBody, 'whsec_stripe_paylink_02');
        $stReq = Request::create('/api/v1/public/webhooks/billing/stripe', 'POST', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_STRIPE_SIGNATURE' => $stSig,
        ], $stBody);
        $stRes = $webhookController->saasWebhook($stReq, 'stripe');
        $this->assertSame(200, $stRes->getStatusCode());
        $this->assertSame('processed', data_get($stRes->getData(true), 'data.status'));
        $this->assertSame('paid', DB::table('billing_payment_links')->where('id', $stLinkId)->value('status'));
        $this->assertSame('pi_stripe_pl_002', DB::table('billing_payment_links')->where('id', $stLinkId)->value('payment_reference'));

        // --- 3. PhonePe payment link webhook ---
        $ppLink = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $tenantId,
            'title' => 'PhonePe Link Webhook',
            'amount_paise' => 95000,
        ])->assertCreated();
        $ppLinkId = (string) $ppLink->json('data.id');
        $ppRef = 'PLK-PPE00003';
        Cache::put('platform_paylink_'.$ppRef, [
            'reference_id' => $ppRef,
            'payment_link_id' => $ppLinkId,
            'tenant_id' => $tenantId,
            'amount_paise' => 95000,
            'gateway' => 'phonepe',
        ], 3600);

        $ppEncoded = base64_encode((string) json_encode([
            'success' => true,
            'code' => 'PAYMENT_SUCCESS',
            'data' => [
                'merchantId' => 'PGTESTPAYUAT',
                'merchantTransactionId' => $ppRef,
                'transactionId' => 'T202612250003',
                'amount' => 95000,
                'state' => 'COMPLETED',
            ],
        ]));
        $ppBody = (string) json_encode(['response' => $ppEncoded]);
        $ppXVerify = hash('sha256', $ppEncoded.'phonepe_wh_salt_03').'###1';
        $ppReq = Request::create('/api/v1/public/webhooks/billing/phonepe', 'POST', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_VERIFY' => $ppXVerify,
        ], $ppBody);
        $ppRes = $webhookController->saasWebhook($ppReq, 'phonepe');
        $this->assertSame(200, $ppRes->getStatusCode());
        $this->assertSame('processed', data_get($ppRes->getData(true), 'data.status'));
        $this->assertSame('paid', DB::table('billing_payment_links')->where('id', $ppLinkId)->value('status'));
        $this->assertSame('T202612250003', DB::table('billing_payment_links')->where('id', $ppLinkId)->value('payment_reference'));

        // --- 4. Paytm payment link webhook ---
        $ptmLink = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $tenantId,
            'title' => 'Paytm Link Webhook',
            'amount_paise' => 175000,
        ])->assertCreated();
        $ptmLinkId = (string) $ptmLink->json('data.id');
        $ptmRef = 'PLK-PTM00004';
        Cache::put('platform_paylink_'.$ptmRef, [
            'reference_id' => $ptmRef,
            'payment_link_id' => $ptmLinkId,
            'tenant_id' => $tenantId,
            'amount_paise' => 175000,
            'gateway' => 'paytm',
        ], 3600);

        $ptmParams = [
            'CURRENCY' => 'INR',
            'MID' => 'SELFXMIDWH04',
            'ORDERID' => $ptmRef,
            'STATUS' => 'TXN_SUCCESS',
            'TXNAMOUNT' => '1750.00',
            'TXNID' => 'PTM_PL_TXN_004',
        ];
        ksort($ptmParams);
        $ptmParams['CHECKSUMHASH'] = PaytmChecksum::sign(implode('|', array_values($ptmParams)), 'abcdef1234567890');

        $ptmReq = Request::create('/api/v1/public/webhooks/billing/paytm', 'POST', $ptmParams);
        $ptmRes = $webhookController->saasWebhook($ptmReq, 'paytm');
        $this->assertSame(200, $ptmRes->getStatusCode());
        $this->assertSame('processed', data_get($ptmRes->getData(true), 'data.status'));
        $this->assertSame('paid', DB::table('billing_payment_links')->where('id', $ptmLinkId)->value('status'));
        $this->assertSame('PTM_PL_TXN_004', DB::table('billing_payment_links')->where('id', $ptmLinkId)->value('payment_reference'));
    }
}
