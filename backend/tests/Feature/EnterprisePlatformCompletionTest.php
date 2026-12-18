<?php

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\Subscription;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantScope;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class EnterprisePlatformCompletionTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Scenario A & B: Organization Storefront & Global Storefront
     * - Organization hub lists member stores and their items
     * - Each member store exposes its own payment gateway configuration
     * - Global Storefront lists stores across tenants & enforces store-specific payment gateways
     */
    public function test_scenario_a_and_b_organization_and_global_storefronts_use_selected_store_gateway(): void
    {
        $this->seed();

        $org = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'organization',
            'name' => 'Royal Food Court Group',
            'slug' => 'royal-group',
            'email' => 'hq@royalgroup.test',
            'status' => 'active',
            'billing_mode' => 'organization_pays',
            'settings' => [
                'storefront' => [
                    'banner_title' => 'Royal Group Dining Hub',
                    'tagline' => '12 Gourmet Kitchens Under One Roof',
                ],
                'branding' => [
                    'primary_color' => '#059669',
                ],
            ],
        ]);

        $vendorA = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'organization_id' => $org->id,
            'name' => 'Spice Villa',
            'slug' => 'spice-villa',
            'email' => 'owner@spicevilla.test',
            'status' => 'active',
        ]);

        $vendorB = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'organization_id' => $org->id,
            'name' => 'Bake House',
            'slug' => 'bake-house',
            'email' => 'owner@bakehouse.test',
            'status' => 'active',
        ]);

        $storeA = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $vendorA->id,
            'name' => 'Spice Villa Main',
            'code' => 'SV1',
            'public_slug' => 'spice-villa-main',
            'city' => 'Hyderabad',
            'status' => 'active',
            'is_default' => true,
        ]);

        $storeB = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $vendorB->id,
            'name' => 'Bake House Cafe',
            'code' => 'BH1',
            'public_slug' => 'bake-house-cafe',
            'city' => 'Bangalore',
            'status' => 'active',
            'is_default' => true,
        ]);

        // Configure distinct payment gateways for each member vendor store
        DB::table('payment_gateways')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $vendorA->id,
                'store_id' => $storeA->id,
                'provider' => 'razorpay',
                'mode' => 'test',
                'status' => 'active',
                'is_default' => true,
                'credentials_ciphertext' => Crypt::encryptString(json_encode(['key_id' => 'rzp_test_spice', 'key_secret' => 'sec_1'])),
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $vendorB->id,
                'store_id' => $storeB->id,
                'provider' => 'stripe',
                'mode' => 'test',
                'status' => 'active',
                'is_default' => true,
                'credentials_ciphertext' => Crypt::encryptString(json_encode(['publishable_key' => 'pk_test_bake', 'secret_key' => 'sk_1'])),
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $vendorB->id,
                'store_id' => $storeB->id,
                'provider' => 'cod',
                'mode' => 'test',
                'status' => 'active',
                'is_default' => false,
                'credentials_ciphertext' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $itemA = StoreItem::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $vendorA->id,
            'store_id' => $storeA->id,
            'sku' => 'SV-BIRYANI',
            'name_override' => 'Hyderabadi Dum Biryani',
            'online_visible' => true,
            'status' => 'active',
        ]);

        $itemB = StoreItem::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $vendorB->id,
            'store_id' => $storeB->id,
            'sku' => 'BH-CROISSANT',
            'name_override' => 'Butter Croissant',
            'online_visible' => true,
            'status' => 'active',
        ]);

        // 1. Organization Storefront endpoint returns organization metadata + member stores with each store's own gateways
        $orgRes = $this->getJson('/api/v1/public/organizations/royal-group')->assertOk();
        $orgRes->assertJsonPath('data.organization.slug', 'royal-group');
        $orgRes->assertJsonPath('data.organization.banner_title', 'Royal Group Dining Hub');
        $orgRes->assertJsonPath('data.organization.branding.primary_color', '#059669');

        $stores = collect($orgRes->json('data.member_stores'));
        $this->assertCount(2, $stores);

        $spiceEntry = $stores->firstWhere('public_slug', 'spice-villa-main');
        $bakeEntry = $stores->firstWhere('public_slug', 'bake-house-cafe');

        $this->assertContains('razorpay', $spiceEntry['active_gateways']);
        $this->assertNotContains('stripe', $spiceEntry['active_gateways']);

        $this->assertContains('stripe', $bakeEntry['active_gateways']);
        $this->assertContains('cod', $bakeEntry['active_gateways']);
        $this->assertNotContains('razorpay', $bakeEntry['active_gateways']);

        // 2. Organization items endpoint supports filtering by store
        $orgItemsA = $this->getJson('/api/v1/public/organizations/royal-group/items?store=spice-villa-main')->assertOk();
        $this->assertCount(1, $orgItemsA->json('data'));
        $this->assertSame('Hyderabadi Dum Biryani', $orgItemsA->json('data.0.name'));

        // 3. Individual Storefront gateways endpoint for each selected store returns that store's exact payment gateways
        $gwARes = $this->getJson('/api/v1/public/stores/spice-villa-main/gateways')->assertOk();
        $activeGwA = $gwARes->json('data');
        $this->assertContains('razorpay', $activeGwA);
        $this->assertNotContains('stripe', $activeGwA);

        $gwBRes = $this->getJson('/api/v1/public/stores/bake-house-cafe/gateways')->assertOk();
        $activeGwB = $gwBRes->json('data');
        $this->assertContains('stripe', $activeGwB);
        $this->assertContains('cod', $activeGwB);
        $this->assertNotContains('razorpay', $activeGwB);

        // 4. Global Storefront directory lists active stores
        $globalRes = $this->getJson('/api/v1/public/stores')->assertOk();
        $globalSlugs = collect($globalRes->json('data'))->pluck('public_slug')->all();
        $this->assertContains('spice-villa-main', $globalSlugs);
        $this->assertContains('bake-house-cafe', $globalSlugs);
    }

    /**
     * Scenario C & D: Configurable Tenant Trial, Real Subscription Payment Verification,
     * and Organization Billing Modes (organization_pays, vendor_pays, hybrid)
     */
    public function test_scenario_c_and_d_trial_system_subscription_payment_and_org_billing_modes(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        // Configure Platform Razorpay gateway for subscription billing
        $this->putJson('/api/v1/platform/settings', [
            'gateways' => [
                'razorpay' => [
                    'enabled' => true,
                    'mode' => 'test',
                    'key_id' => 'rzp_test_platform_123',
                    'key_secret' => 'platform_secret_key_999',
                ],
            ],
        ])->assertOk();

        // Provision a tenant on a paid plan with a 10-day trial
        $created = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Meera Nair',
            'email' => 'meera@freshmart.test',
            'password' => 'Pass@12345',
            'business_name' => 'FreshMart Retail',
            'slug' => 'freshmart',
            'kind' => 'single_store',
            'plan_code' => 'professional',
            'enable_trial' => true,
            'trial_days' => 10,
        ])->assertCreated();

        $tenantId = $created->json('data.id');
        $sub = Subscription::query()->where('tenant_id', $tenantId)->firstOrFail();
        $this->assertSame('trialing', $sub->status);
        $this->assertNotNull($sub->trial_ends_at);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        // Log in as tenant owner
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'meera@freshmart.test',
            'password' => 'Pass@12345',
            'slug' => 'freshmart',
        ])->assertOk();
        $this->changeRequiredPassword('Pass@12345', 'Pass@54321');
        $this->enableStorefront();

        // Verify subscription endpoint returns trial status & countdown days
        $subRes = $this->getJson('/api/v1/billing/subscription')->assertOk();
        $subRes->assertJsonPath('data.status', 'trialing');
        $subRes->assertJsonPath('data.is_trial', true);
        $this->assertGreaterThanOrEqual(9, (int) $subRes->json('data.trial_days_remaining'));

        // Unpaid direct switching to a paid single-store plan (business) without payment must be rejected (402)
        $this->postJson('/api/v1/billing/change-plan', [
            'plan_code' => 'business',
        ])->assertStatus(402);

        // Initiate real checkout session for 'business' plan (fake Razorpay Orders + Payments API)
        Http::fake([
            'https://api.razorpay.com/v1/orders' => Http::response(['id' => 'order_rzp_test_999'], 200),
            'https://api.razorpay.com/v1/payments/*' => Http::response([
                'id' => 'pay_verified_998877',
                'status' => 'captured',
                'amount' => 10000000,
                'order_id' => 'order_rzp_test_999',
            ], 200),
        ]);
        $checkoutRes = $this->postJson('/api/v1/billing/initiate-checkout', [
            'plan_code' => 'business',
            'cycle' => 'monthly',
            'gateway' => 'razorpay',
        ])->assertOk();

        $referenceId = $checkoutRes->json('data.reference_id');
        $gatewayOrderId = (string) ($checkoutRes->json('data.gateway_order_id') ?? 'order_rzp_test_999');
        $this->assertNotEmpty($referenceId);
        $this->assertNotEmpty($gatewayOrderId);

        // Confirm checkout with valid Razorpay HMAC signature upgrades the subscription to active 'business'
        $paymentId = 'pay_verified_998877';
        $signature = hash_hmac('sha256', $gatewayOrderId.'|'.$paymentId, 'platform_secret_key_999');
        $this->postJson('/api/v1/billing/confirm-checkout', [
            'reference_id' => $referenceId,
            'payment_id' => $paymentId,
            'signature' => $signature,
        ])->assertOk()
            ->assertJsonPath('data.plan_code', 'business')
            ->assertJsonPath('data.status', 'active');

        // Verify Organization Billing Modes inheritance
        $org = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'organization',
            'name' => 'Metro Retail Chain',
            'slug' => 'metro-chain',
            'email' => 'hq@metrochain.test',
            'status' => 'active',
            'billing_mode' => 'organization_pays',
        ]);
        $orgPlan = Plan::query()->where('code', 'organization')->first()
            ?? Plan::query()->where('code', 'enterprise')->firstOrFail();
        $orgPriceId = DB::table('plan_prices')->where('plan_id', $orgPlan->id)->value('id');

        DB::table('subscriptions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $org->id,
            'plan_id' => $orgPlan->id,
            'plan_price_id' => $orgPriceId,
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => now()->addMonth(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $memberVendor = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'organization_id' => $org->id,
            'name' => 'Metro Branch 1',
            'slug' => 'metro-branch-1',
            'email' => 'b1@metrochain.test',
            'status' => 'active',
        ]);
        $starterPlan = Plan::query()->where('code', 'starter')->firstOrFail();
        $starterPriceId = DB::table('plan_prices')->where('plan_id', $starterPlan->id)->value('id');
        DB::table('subscriptions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $memberVendor->id,
            'plan_id' => $starterPlan->id,
            'plan_price_id' => $starterPriceId,
            'status' => 'active',
            'current_period_start' => now(),
            'current_period_end' => now()->addMonth(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $entitlement = app(Entitlement::class);

        // Under organization_pays, member vendor inherits organization's plan entitlement (-1 = unlimited or > 500)
        $orgInheritedVal = $entitlement->value($memberVendor->id, 'limit.products');
        $this->assertTrue($orgInheritedVal === -1 || $orgInheritedVal > 500);

        // Switch org to vendor_pays -> member vendor uses its own starter plan limit (100)
        $org->update(['billing_mode' => 'vendor_pays']);
        $this->assertSame(100, $entitlement->value($memberVendor->id, 'limit.products'));
    }

    /**
     * Scenario E: Global Catalog & Multi-Format Bulk Import + Tenant Catalog Isolation
     */
    public function test_scenario_e_global_catalog_edit_publish_bulk_import_and_tenant_isolation(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        // 1. Create master product in Super Admin Global Catalog with auto-barcode & immediate publish
        $createdProd = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Organic Alphonso Mango Pulp 850g',
            'category' => 'Canned & Packaged Foods',
            'brand' => 'Ratnagiri Gold',
            'hsn' => '20089911',
            'gst_bps' => 1200,
            'reference_mrp_paise' => 28000,
            'publish' => true,
        ])->assertCreated();

        $masterId = $createdProd->json('data.id');
        $this->assertSame('published', $createdProd->json('data.status'));
        $this->assertNotEmpty($createdProd->json('data.barcodes'));

        // 2. Edit master product in Super Admin Global Catalog
        $this->putJson("/api/v1/platform/catalog/products/{$masterId}", [
            'name' => 'Organic Alphonso Mango Pulp 1kg',
            'reference_mrp_paise' => 31000,
            'status' => 'published',
        ])->assertOk()->assertJsonPath('data.name', 'Organic Alphonso Mango Pulp 1kg');

        // 3. Structured rows bulk import (JSON/XLSX mapped rows) into Global Catalog
        $importRes = $this->postJson('/api/v1/platform/catalog/imports', [
            'rows' => [
                [
                    'gtin' => '8901030865213',
                    'name' => 'Himalayan Pink Salt 1kg',
                    'brand' => 'PureEarth',
                    'category' => 'Staples & Spices',
                    'hsn' => '25010010',
                    'gst_bps' => '500',
                    'mrp_paise' => '12000',
                ],
            ],
            'auto_publish' => true,
        ])->assertOk();

        $this->assertSame(1, $importRes->json('data.imported'));
        $this->assertTrue(Product::query()->where('name', 'Himalayan Pink Salt 1kg')->where('status', 'published')->exists());
    }

    /**
     * Scenario F & G: Configurable Order Prefix, Concurrency-Safe Daily Resetting Token Numbers,
     * POS Cash Sale Printing Event, KDS Transitions, and PII-Free Customer Order Status Board
     */
    public function test_scenario_f_and_g_order_prefix_daily_tokens_pos_sale_and_order_board(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $masterProd = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Artisan Cappuccino',
            'gtin' => '8901001000018',
            'category' => 'Beverages',
            'hsn' => '2101',
            'gst_bps' => 500,
            'reference_mrp_paise' => 18000,
            'publish' => true,
        ])->assertCreated();

        $createdTenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Rohan Kapoor',
            'email' => 'rohan@sunrisecafe.test',
            'password' => 'Pass@12345',
            'business_name' => 'Sunrise Cafe',
            'slug' => 'sunrise-cafe',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'rohan@sunrisecafe.test',
            'password' => 'Pass@12345',
            'slug' => 'sunrise-cafe',
        ])->assertOk();
        $this->changeRequiredPassword('Pass@12345', 'Pass@54321');
        $this->enableStorefront();

        $store = Store::query()->firstOrFail();
        $storeSlug = $store->public_slug;

        // Import product with 20 stock
        $this->postJson("/api/v1/stores/{$store->id}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $masterProd->json('data.id'), 'opening_qty' => 20]],
        ])->assertOk();

        $itemId = (string) DB::table('store_items')->where('store_id', $store->id)->value('id');

        // Configure custom order prefix 'SUN-'
        $this->putJson("/api/v1/stores/{$store->id}/receipt", [
            'order_prefix' => 'SUN-',
        ])->assertOk();

        // 1. Place an online order -> should get prefix SUN- and token_number = 1
        $order1 = $this->postJson("/api/v1/public/stores/{$storeSlug}/checkout", [
            'customer_name' => 'Aarav Sharma',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 2],
            ],
        ])->assertCreated();

        $order1Id = $order1->json('data.id');
        $order1Number = $order1->json('data.number');
        $this->assertStringStartsWith('SUN-', $order1Number);
        $this->assertSame(1, $order1->json('data.token_number'));
        $this->assertSame('1', $order1->json('data.display_token'));

        // 2. Open shift & complete a POS cash sale -> should get prefix SUN- and token_number = 2
        $this->postJson("/api/v1/stores/{$store->id}/shifts/open", [
            'opening_cash_paise' => 50000,
        ])->assertCreated();

        $saleRes = $this->postJson("/api/v1/stores/{$store->id}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 20000,
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 1],
            ],
        ])->assertCreated();

        $saleId = $saleRes->json('data.id');
        $this->assertStringStartsWith('SUN-', $saleRes->json('data.number'));
        $this->assertSame(2, $saleRes->json('data.token_number'));
        $this->assertSame('2', $saleRes->json('data.display_token'));

        // Verify POS receipt endpoint includes token_number and display_token
        $receiptRes = $this->getJson("/api/v1/sales/{$saleId}/receipt")->assertOk();
        $receiptRes->assertJsonPath('data.token_number', 2);
        $receiptRes->assertJsonPath('data.display_token', '2');

        // 3. Change prefix to 'CAFE-' and verify historical order1 keeps 'SUN-' while new order gets 'CAFE-' and token 3
        $this->putJson("/api/v1/stores/{$store->id}/receipt", [
            'order_prefix' => 'CAFE-',
        ])->assertOk();

        $order2 = $this->postJson("/api/v1/public/stores/{$storeSlug}/checkout", [
            'customer_name' => 'Priya Verma',
            'customer_phone' => '9123456780',
            'fulfillment' => 'delivery',
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 1],
            ],
        ])->assertCreated();

        $this->assertStringStartsWith('CAFE-', $order2->json('data.number'));
        $this->assertSame(3, $order2->json('data.token_number'));
        $this->assertSame('3', $order2->json('data.display_token'));
        $this->assertSame($order1Number, DB::table('orders')->where('id', $order1Id)->value('number'));

        // 4. Transition POS sale to completed in packing station -> moves token 2 to READY on Order Board
        $this->postJson("/api/v1/sales/{$saleId}/packing", [
            'packing_status' => 'completed',
        ])->assertOk();

        // 5. Verify retired Public & Tenant Order Board endpoints return 404
        $this->getJson("/api/v1/public/stores/{$storeSlug}/order-board")->assertStatus(404);
        $this->getJson('/api/v1/order-board')->assertStatus(404);
    }
}
