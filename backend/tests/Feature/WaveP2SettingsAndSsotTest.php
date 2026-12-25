<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\User as PlatformUser;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Actions\StorefrontCartQuoteAction;
use App\Modules\Reporting\Http\Controllers\SalesReportController;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantScope;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP2SettingsAndSsotTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant: Tenant, store: Store, owner: User}
     */
    private function createWorkspace(string $slug): array
    {
        $this->seed(DatabaseSeeder::class);

        $email = "owner+{$slug}@selfx.test";
        $tenant = app(CreateTenant::class)->handle([
            'business_name' => Str::title(str_replace('-', ' ', $slug)),
            'legal_name' => Str::title(str_replace('-', ' ', $slug)),
            'slug' => $slug,
            'owner_name' => 'Owner '.$slug,
            'email' => $email,
            'password' => 'SecretPass@123',
            'plan_code' => 'business',
            'kind' => 'single_store',
        ], null);

        $tenant = $tenant->fresh();
        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $store = Store::withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenant->id)
            ->firstOrFail();

        $store->update([
            'status' => 'active',
            'is_default' => true,
            'public_slug' => $slug,
            'state_code' => '29',
            'gstin' => '29AABCS1429B1Z5',
            'gst_pricing_mode' => 'inclusive',
            'default_gst_bps' => 0,
            'accepts_online_orders' => true,
        ]);

        // Ensure COD gateway is active on this store
        DB::table('payment_gateways')->updateOrInsert(
            ['store_id' => $store->id, 'provider' => 'cod'],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'mode' => 'live',
                'status' => 'active',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner,
        ];
    }

    private function createOnlineItem(Store $store, string $sku, string $name, int $pricePaise, float $stock = 20.0): string
    {
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $store->tenant_id,
            'store_id' => $store->id,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => (int) round($pricePaise * 0.7),
            'status' => 'active',
            'online_visible' => true,
            'track_stock' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $priceListId = (string) DB::table('price_lists')
            ->where('tenant_id', $store->tenant_id)
            ->orderByDesc('is_default')
            ->value('id');
        if ($priceListId === '') {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $store->tenant_id,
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
            'mrp_paise' => $pricePaise,
            'selling_price_paise' => $pricePaise,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $store->id,
            'store_item_id' => $itemId,
            'on_hand' => $stock,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $itemId;
    }

    private function actAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])->withSession([
            'tenant_id' => (string) $ws['tenant']->id,
            'store_id' => (string) $ws['store']->id,
        ]);
    }

    public function test_d3_cod_rules_exposed_safely_and_enforced_live_in_quote_and_checkout(): void
    {
        $ws = $this->createWorkspace('cod-rules-mart');
        $store = $ws['store'];
        $slug = (string) $store->public_slug;

        $cheapItemId = $this->createOnlineItem($store, 'SKU-100', 'Filter Coffee 100g', 10000); // ₹100
        $midItemId = $this->createOnlineItem($store, 'SKU-400', 'Cold Pressed Oil 1L', 40000); // ₹400
        $expensiveItemId = $this->createOnlineItem($store, 'SKU-2500', 'Gourmet Hamper', 250000); // ₹2500

        // Configure COD rules + a bogus secret key that MUST still be stripped from public output
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['gateway_configs']['cod'] = [
            'min_order_rupees' => 200,
            'max_order_rupees' => 1500,
            'cod_fee_rupees' => 25,
            'cod_instructions' => 'Keep exact change or pay via doorstep UPI QR.',
            'secret_key' => 'MUST_NEVER_LEAK',
        ];
        $settings['online_store']['shipping'] = [
            'standardDeliveryFee' => 0,
            'freeDeliveryAbove' => 0,
            'minOrderAmount' => 0,
        ];
        $store->settings = $settings;
        $store->save();

        // Also enable Razorpay so we can compare COD vs prepaid fee behavior
        DB::table('payment_gateways')->updateOrInsert(
            ['store_id' => $store->id, 'provider' => 'razorpay'],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'mode' => 'test',
                'status' => 'active',
                'credentials_ciphertext' => Crypt::encryptString(json_encode([
                    'key_id' => 'rzp_test_codcheck',
                    'key_secret' => 'rzp_secret_codcheck',
                ])),
                'is_default' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );

        // 1. Public store payload exposes COD rules cleanly & strips secrets
        $pub = $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.gateway_configs.cod.min_order_rupees', 200)
            ->assertJsonPath('data.gateway_configs.cod.max_order_rupees', 1500)
            ->assertJsonPath('data.gateway_configs.cod.cod_fee_rupees', 25)
            ->assertJsonPath('data.gateway_configs.cod.cod_instructions', 'Keep exact change or pay via doorstep UPI QR.');
        $this->assertArrayNotHasKey('secret_key', (array) $pub->json('data.gateway_configs.cod'));
        $this->assertStringNotContainsString('MUST_NEVER_LEAK', (string) $pub->getContent());

        // 2. Cart quote below COD minimum (₹100 < ₹200) flags cod_eligible: false + cod_reason
        $quoteLow = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $cheapItemId, 'qty' => 1]],
        ])->assertOk();
        $quoteLow->assertJsonPath('data.cod_eligible', false)
            ->assertJsonPath('data.cod_fee_paise', 0)
            ->assertJsonPath('data.can_checkout', false);
        $this->assertStringContainsString('200', (string) $quoteLow->json('data.cod_reason'));

        // Checkout below COD minimum returns 422 validation.cod_min_order
        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Asha Rao',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'lines' => [['store_item_id' => $cheapItemId, 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.cod_min_order');

        // 3. Cart quote above COD maximum (₹2500 > ₹1500) flags cod_eligible: false + cod_reason
        $quoteHigh = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $expensiveItemId, 'qty' => 1]],
        ])->assertOk();
        $quoteHigh->assertJsonPath('data.cod_eligible', false)
            ->assertJsonPath('data.cod_fee_paise', 0)
            ->assertJsonPath('data.can_checkout', false);
        $this->assertStringContainsString('1,500', (string) $quoteHigh->json('data.cod_reason'));

        // Checkout above COD maximum returns 422 validation.cod_max_order
        $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Asha Rao',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'lines' => [['store_item_id' => $expensiveItemId, 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.cod_max_order');

        // 4. Eligible COD order (₹400) adds ₹25 (2500 paise) COD fee in BOTH quote and checkout!
        $quoteValidCod = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $midItemId, 'qty' => 1]],
        ])->assertOk();
        $quoteValidCod->assertJsonPath('data.cod_eligible', true)
            ->assertJsonPath('data.cod_fee_paise', 2500)
            ->assertJsonPath('data.grand_total_paise', 42500)
            ->assertJsonPath('data.payable_total_paise', 42500)
            ->assertJsonPath('data.can_checkout', true);

        // Prepaid quote for the exact same cart has ZERO COD fee (40000 paise)
        $quotePrepaid = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'payment_method' => 'razorpay',
            'lines' => [['store_item_id' => $midItemId, 'qty' => 1]],
        ])->assertOk();
        $quotePrepaid->assertJsonPath('data.cod_fee_paise', 0)
            ->assertJsonPath('data.grand_total_paise', 40000);

        // Checkout with COD persists & returns cod_fee_paise = 2500 and total_paise = 42500
        $placedCod = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Asha Rao',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'lines' => [['store_item_id' => $midItemId, 'qty' => 1]],
        ])->assertCreated();
        $placedCod->assertJsonPath('data.cod_fee_paise', 2500)
            ->assertJsonPath('data.total_paise', 42500);

        // Direct PlaceOrder with prepaid method charges ZERO COD fee (40000 paise)
        $prepaidOrder = app(PlaceOrder::class)->place(
            $store->fresh(),
            'Vikram Sen',
            '9876543211',
            'delivery',
            [['store_item_id' => $midItemId, 'qty' => 1]],
            null,
            'razorpay',
            null,
            ['address' => '12 MG Road'],
        );
        $this->assertSame(0, $prepaidOrder['cod_fee_paise']);
        $this->assertSame(40000, $prepaidOrder['total_paise']);
    }

    public function test_delivery_otp_canonical_key_with_non_destructive_legacy_fallback(): void
    {
        $ws = $this->createWorkspace('otp-ssot-mart');
        $store = $ws['store'];
        $slug = (string) $store->public_slug;
        $itemId = $this->createOnlineItem($store, 'SKU-OTP', 'Organic Milk', 12000);

        // 1. Legacy tenant: online_store.delivery.requireOtp is UNSET, legacy gateway_configs.cod.require_otp = false
        $settings = is_array($store->settings) ? $store->settings : [];
        unset($settings['online_store']['delivery'], $settings['delivery']);
        $settings['gateway_configs']['cod'] = ['require_otp' => false];
        $store->settings = $settings;
        $store->save();

        // Public store exposes resolved require_delivery_otp = false
        $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.require_delivery_otp', false);

        // Create an out_for_delivery order (even if deliveries row already has otp_hash!)
        $order1 = app(PlaceOrder::class)->place(
            $store->fresh(),
            'Meera Nair',
            '9876543212',
            'delivery',
            [['store_item_id' => $itemId, 'qty' => 1]],
            null,
            'cod',
            null,
            ['address' => '88 Indiranagar'],
        );
        DB::table('orders')->where('id', $order1['id'])->update(['status' => 'out_for_delivery', 'delivery_status' => 'out_for_delivery']);
        DB::table('deliveries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $store->tenant_id,
            'order_id' => $order1['id'],
            'otp_hash' => hash_hmac('sha256', '123456', (string) config('app.key')),
            'otp_attempts' => 0,
            'status' => 'out_for_delivery',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Marking delivered WITHOUT OTP succeeds because legacy gateway_configs.cod.require_otp = false is respected
        $this->actAsOwner($ws)
            ->postJson("/api/v1/delivery/orders/{$order1['id']}/status", ['status' => 'delivered'])
            ->assertOk();

        // 2. Canonical online_store.delivery.requireOtp = true overrides legacy gateway_configs.cod.require_otp = false
        $settings['online_store']['delivery'] = ['requireOtp' => true];
        $store->settings = $settings;
        $store->save();

        $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.require_delivery_otp', true);

        $order2 = app(PlaceOrder::class)->place(
            $store->fresh(),
            'Meera Nair',
            '9876543212',
            'delivery',
            [['store_item_id' => $itemId, 'qty' => 1]],
            null,
            'cod',
            null,
            ['address' => '88 Indiranagar'],
        );
        DB::table('orders')->where('id', $order2['id'])->update(['status' => 'out_for_delivery', 'delivery_status' => 'out_for_delivery']);

        // Marking delivered WITHOUT OTP is strictly rejected with 422 validation.otp_required
        $this->actAsOwner($ws)
            ->postJson("/api/v1/delivery/orders/{$order2['id']}/status", ['status' => 'delivered'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.otp_required');
    }

    public function test_high_01_min_order_amount_ssot_precedence_and_legacy_fallback(): void
    {
        $ws = $this->createWorkspace('min-order-ssot');
        $store = $ws['store'];
        $itemId = $this->createOnlineItem($store, 'SKU-MIN', 'Basmati 2kg', 25000); // ₹250

        // Case A: Canonical shipping.minOrderAmount = 300 MUST win over conflicting legacy basics.minOrderAmount = 100
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['shipping'] = ['minOrderAmount' => 300, 'standardDeliveryFee' => 0];
        $settings['online_store']['basics'] = ['minOrderAmount' => 100];
        $store->settings = $settings;
        $store->save();

        $quoteA = app(StorefrontCartQuoteAction::class)->quote($store->fresh(), [['store_item_id' => $itemId, 'qty' => 1]]);
        $this->assertSame(30000, $quoteA['min_order_paise']);
        $this->assertFalse($quoteA['meets_min_order']);

        try {
            app(PlaceOrder::class)->place($store->fresh(), 'Rohan', '9876543213', 'delivery', [['store_item_id' => $itemId, 'qty' => 1]], null, 'cod');
            $this->fail('Expected PlaceOrder to enforce canonical shipping.minOrderAmount = 300.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('300', $e->getMessage());
        }

        // Case B: Non-destructive fallback to legacy basics.minOrderAmount = 400 when shipping.minOrderAmount is unset
        unset($settings['online_store']['shipping']['minOrderAmount']);
        $settings['online_store']['basics']['minOrderAmount'] = 400;
        $store->settings = $settings;
        $store->save();

        $quoteB = app(StorefrontCartQuoteAction::class)->quote($store->fresh(), [['store_item_id' => $itemId, 'qty' => 1]]);
        $this->assertSame(40000, $quoteB['min_order_paise']);
        $this->assertFalse($quoteB['meets_min_order']);

        // Case C: Saving via StoreReceiptSettingsController syncs shipping.minOrderAmount as SSOT and mirrors to basics
        $res = $this->actAsOwner($ws)
            ->putJson("/api/v1/stores/{$store->id}/receipt", [
                'online_store_settings' => [
                    'shipping' => ['minOrderAmount' => 200],
                    'basics' => ['minOrderAmount' => 999], // stale legacy value must be overwritten by SSOT
                ],
            ])
            ->assertOk();
        $res->assertJsonPath('data.online_store_settings.shipping.minOrderAmount', 200)
            ->assertJsonPath('data.online_store_settings.basics.minOrderAmount', 200);
    }

    public function test_d4_atomic_slug_sync_and_old_slug_alias_resolution_without_404(): void
    {
        $ws = $this->createWorkspace('fresh-start-shop');
        $tenant = $ws['tenant'];
        $store = $ws['store'];
        $this->createOnlineItem($store, 'SKU-SLUG', 'Cardamom 50g', 15000);

        // 1. Update slug via /tenant/domains (/settings/whitelabel) -> atomically syncs tenants.slug AND primary stores.public_slug
        $this->actAsOwner($ws)
            ->putJson('/api/v1/tenant/domains', [
                'access_method' => 'subfolder',
                'slug' => 'fresh-renamed-v1',
            ])
            ->assertOk()
            ->assertJsonPath('data.slug', 'fresh-renamed-v1');

        $tenant->refresh();
        $store->refresh();
        $this->assertSame('fresh-renamed-v1', $tenant->slug);
        $this->assertSame('fresh-renamed-v1', $store->public_slug);
        $this->assertSame('fresh-renamed-v1', $store->settings['online_store']['basics']['slug'] ?? null);
        $this->assertContains('fresh-start-shop', (array) ($store->settings['slug_aliases'] ?? []));

        // 2. Update slug again via /stores/{id}/receipt (/online-store) -> atomically syncs BOTH stores.public_slug AND tenants.slug
        $this->actAsOwner($ws)
            ->putJson("/api/v1/stores/{$store->id}/receipt", [
                'online_store_settings' => [
                    'basics' => ['storeUrlPath' => 'fresh-renamed-v2'],
                ],
            ])
            ->assertOk();

        $tenant->refresh();
        $store->refresh();
        $this->assertSame('fresh-renamed-v2', $store->public_slug);
        $this->assertSame('fresh-renamed-v2', $tenant->slug);
        $aliases = (array) ($store->settings['slug_aliases'] ?? []);
        $this->assertContains('fresh-start-shop', $aliases);
        $this->assertContains('fresh-renamed-v1', $aliases);
        $this->assertNotContains('fresh-renamed-v2', $aliases);

        // 3. Old slug aliases resolve cleanly (200 OK, NO 404!) with canonical_slug metadata across both public controllers
        $this->getJson('/api/v1/public/stores/fresh-start-shop')
            ->assertOk()
            ->assertJsonPath('data.slug', 'fresh-renamed-v2')
            ->assertJsonPath('data.canonical_slug', 'fresh-renamed-v2')
            ->assertJsonPath('data.resolved_via_alias', true);

        $this->getJson('/api/v1/public/stores/fresh-renamed-v1')
            ->assertOk()
            ->assertJsonPath('data.canonical_slug', 'fresh-renamed-v2')
            ->assertJsonPath('data.resolved_via_alias', true);

        $this->getJson('/api/v1/public/stores/fresh-start-shop/items')
            ->assertOk();

        $this->getJson('/api/v1/public/stores/fresh-start-shop/sections')
            ->assertOk();

        $this->getJson('/api/v1/public/stores/fresh-start-shop/serviceability?pincode=560038')
            ->assertOk()
            ->assertJsonPath('data.canonical_slug', 'fresh-renamed-v2')
            ->assertJsonPath('data.resolved_via_alias', true);

        // Canonical slug itself resolves with resolved_via_alias = false
        $this->getJson('/api/v1/public/stores/fresh-renamed-v2')
            ->assertOk()
            ->assertJsonPath('data.canonical_slug', 'fresh-renamed-v2')
            ->assertJsonPath('data.resolved_via_alias', false);
    }

    public function test_high_02_timezone_sanitized_and_high_10_branch_gstin_decoupled_from_tenant(): void
    {
        $ws = $this->createWorkspace('tz-gstin-branch');
        $tenant = $ws['tenant'];
        $store = $ws['store'];

        // Seed head-office tenant GSTIN (Karnataka)
        DB::table('tenants')->where('id', $tenant->id)->update([
            'gstin' => '29HEADOFFICE1Z5',
            'timezone' => 'Asia/Kolkata',
        ]);

        // Create a second branch in Maharashtra with its own GSTIN
        $mhStore = Store::withoutGlobalScope(TenantScope::class)->create([
            'tenant_id' => $tenant->id,
            'name' => 'Mumbai Branch',
            'code' => 'MUM-02',
            'public_slug' => 'tz-gstin-mumbai',
            'status' => 'active',
            'is_default' => false,
            'state_code' => '27',
            'gstin' => '27INITIALMH01Z5',
            'timezone' => 'Asia/Kolkata',
        ]);

        // Update Mumbai branch with raw display-label timezone AND a Maharashtra branch GSTIN
        $this->actAsOwner($ws)
            ->putJson("/api/v1/stores/{$mhStore->id}/receipt", [
                'tenant_settings' => [
                    'timezone' => 'Asia/Kolkata (IST +05:30)',
                    'gstin' => '27MUMBAIBRCH1Z9',
                ],
            ])
            ->assertOk()
            ->assertJsonPath('data.tenant_settings.timezone', 'Asia/Kolkata')
            ->assertJsonPath('data.tenant_settings.gstin', '27MUMBAIBRCH1Z9');

        // Verify tenants.timezone is strictly clean IANA (NEVER raw display label) AND tenants.gstin was NOT overwritten!
        $tenantRow = DB::table('tenants')->where('id', $tenant->id)->first(['timezone', 'gstin']);
        $this->assertSame('Asia/Kolkata', $tenantRow->timezone);
        $this->assertSame('29HEADOFFICE1Z5', $tenantRow->gstin);

        // Verify branch store has its own updated GSTIN & clean IANA timezone
        $mhStore->refresh();
        $this->assertSame('27MUMBAIBRCH1Z9', $mhStore->gstin);
        $this->assertSame('Asia/Kolkata', $mhStore->timezone);
        $this->assertSame('29AABCS1429B1Z5', $store->fresh()->gstin);
    }

    public function test_high_04_ai_zero_credits_unlimited_keep_stored_secrets_and_aging_buckets_parsing(): void
    {
        $ws = $this->createWorkspace('admin-ai-reports');
        $tenantId = (string) $ws['tenant']->id;
        DB::table('subscriptions')->where('tenant_id', $tenantId)->delete();

        $platformAdmin = PlatformUser::query()->where('email', 'admin@selfx.test')->firstOrFail();

        // 1. AI credits_per_store = 0 MUST be accepted (200 OK) and enforced as unlimited in AiUsageMeter
        $this->actingAs($platformAdmin)
            ->putJson('/api/v1/platform/ai/settings', [
                'ai_enabled' => true,
                'credits_per_store' => 0,
            ])
            ->assertOk()
            ->assertJsonPath('data.credits_per_store', 0)
            ->assertJsonPath('data.credits_unlimited', true);

        $this->assertSame(999999, AiUsageMeter::creditsRemaining($tenantId));
        $quotaCheck = AiUsageMeter::checkTenantQuota($tenantId, 'ai_assistant', 5);
        $this->assertTrue((bool) ($quotaCheck['allowed'] ?? false));

        // 2. BillingController::keepStoredSecrets() preserves payu.merchant_key, sms.api_key & whatsapp.access_token
        $this->actingAs($platformAdmin)
            ->putJson('/api/v1/platform/settings', [
                'gateways' => [
                    'payu' => [
                        'enabled' => true,
                        'merchant_key' => 'payu_live_merchant_secret_key_99',
                        'merchant_salt' => 'payu_live_salt_88',
                    ],
                ],
                'sms' => [
                    'provider' => 'msg91',
                    'api_key' => 'sms_live_api_key_777',
                ],
                'whatsapp' => [
                    'phone_number_id' => '109876543210',
                    'access_token' => 'EAAG_WHATSAPP_SECRET_TOKEN_12345',
                ],
            ])
            ->assertOk()
            ->assertJsonPath('data.whatsapp.enabled', true);

        // Save unrelated general setting AND echo back masked placeholders -> stored secrets MUST remain intact!
        $this->actingAs($platformAdmin)
            ->putJson('/api/v1/platform/settings', [
                'general' => [
                    'platform_name' => 'SelfX Enterprise Cloud',
                ],
                'gateways' => [
                    'payu' => [
                        'enabled' => true,
                        'merchant_key' => 'pay••••••••_99',
                        'merchant_salt' => '',
                    ],
                ],
                'sms' => [
                    'api_key' => 'sms••••••••777',
                ],
                'whatsapp' => [
                    'phone_number_id' => '109876543210',
                    'access_token' => '',
                ],
            ])
            ->assertOk();

        $persisted = PlatformConfig::all();
        $this->assertSame('payu_live_merchant_secret_key_99', $persisted['gateways']['payu']['merchant_key'] ?? null);
        $this->assertSame('payu_live_salt_88', $persisted['gateways']['payu']['merchant_salt'] ?? null);
        $this->assertSame('sms_live_api_key_777', $persisted['sms']['api_key'] ?? null);
        $this->assertSame('EAAG_WHATSAPP_SECRET_TOKEN_12345', $persisted['whatsapp']['access_token'] ?? null);

        // 3. SalesReportController aging_buckets parsing fix: "0-30, 31-60, 61-90, 90+" -> [30, 60, 90] (NOT [31, 61, 90]!)
        $this->assertSame([30, 60, 90], SalesReportController::parseAgingBuckets('0-30, 31-60, 61-90, 90+'));
        $this->assertSame([15, 45, 90], SalesReportController::parseAgingBuckets('0-15, 16-45, 46-90, 90+'));
        $this->assertSame([20, 50, 100], SalesReportController::parseAgingBuckets([20, 50, 100]));

        $this->actAsOwner($ws)
            ->patchJson('/api/v1/reports/settings', [
                'aging_buckets' => '0-30, 31-60, 61-90, 90+',
            ])
            ->assertOk()
            ->assertJsonPath('data.aging_buckets', '30, 60, 90')
            ->assertJsonPath('data.aging_bucket_cutoffs', [30, 60, 90]);

        // Live inventory aging report reflects exact 0-30, 31-60, 61-90, 90+ buckets (NOT 0-31, 32-61!)
        $this->actAsOwner($ws)
            ->getJson('/api/v1/reports/inventory/aging')
            ->assertOk()
            ->assertJsonPath('data.buckets.0_30.label', '0 - 30 days')
            ->assertJsonPath('data.buckets.31_60.label', '31 - 60 days')
            ->assertJsonPath('data.buckets.61_90.label', '61 - 90 days')
            ->assertJsonPath('data.buckets.90_plus.label', '90+ days');

        // Numeric array input also accepted cleanly
        $this->actAsOwner($ws)
            ->patchJson('/api/v1/reports/settings', [
                'aging_buckets' => [14, 42, 84],
            ])
            ->assertOk()
            ->assertJsonPath('data.aging_buckets', '14, 42, 84')
            ->assertJsonPath('data.aging_bucket_cutoffs', [14, 42, 84]);
    }

    public function test_d6_storefront_analytics_ids_validated_against_strict_allowlists(): void
    {
        $ws = $this->createWorkspace('analytics-shop');
        $store = $ws['store'];
        $slug = (string) $store->public_slug;

        // 1. Valid GA4, Meta Pixel, and GTM IDs are exposed cleanly
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['seo'] = [
            'googleAnalyticsId' => 'g-ab12cd34ef',
            'metaPixelId' => '123456789012345',
            'googleTagManagerId' => 'gtm-xy98z76',
        ];
        $store->settings = $settings;
        $store->save();

        $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.ga4_id', 'G-AB12CD34EF')
            ->assertJsonPath('data.meta_pixel_id', '123456789012345')
            ->assertJsonPath('data.gtm_id', 'GTM-XY98Z76')
            ->assertJsonPath('data.analytics.ga4_id', 'G-AB12CD34EF')
            ->assertJsonPath('data.analytics.meta_pixel_id', '123456789012345')
            ->assertJsonPath('data.analytics.gtm_id', 'GTM-XY98Z76');

        // 2. Malicious XSS / invalid strings MUST be strictly rejected (null / empty)
        $settings['online_store']['seo'] = [
            'googleAnalyticsId' => "G-1234');alert(1);//",
            'metaPixelId' => '<script>alert(1)</script>',
            'googleTagManagerId' => 'GTM-BAD"><img src=x>',
        ];
        $store->settings = $settings;
        $store->save();

        $res = $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.ga4_id', null)
            ->assertJsonPath('data.meta_pixel_id', null)
            ->assertJsonPath('data.gtm_id', null)
            ->assertJsonPath('data.analytics.ga4_id', null)
            ->assertJsonPath('data.analytics.meta_pixel_id', null)
            ->assertJsonPath('data.analytics.gtm_id', null);
        $this->assertStringNotContainsString('alert(1)', (string) $res->getContent());
    }
}
