<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Identity\Models\User;
use App\Modules\Platform\Http\Controllers\PlatformPushController;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\BusinessModules;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class TazaMapsWalletRatingAndDriverAppTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant_id: string, store: Store, slug: string, owner: User, item_id: string, item2_id: string}
     */
    private function bootstrapStore(string $slug = 'taza-mart', bool $enableWallet = false, bool $autoConfirm = false): array
    {
        $this->seed();

        $email = "owner@{$slug}.test";
        $password = 'TazaPass!123';

        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Taza Owner',
            'email' => $email,
            'password' => $password,
            'business_name' => ucfirst($slug).' Fresh',
            'legal_name' => ucfirst($slug).' Fresh Pvt Ltd',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
            'cycle' => 'monthly',
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['basics']['orderAutoConfirm'] = $autoConfirm;
        $settings['online_store']['basics']['storeName'] = ucfirst($slug).' Fresh';
        $store->update([
            'city' => 'Bengaluru',
            'state_code' => 'KA',
            'pincode' => '560038',
            'lat' => 12.9716,
            'lng' => 77.5946,
            'accepts_online_orders' => true,
            'delivery_radius_km' => 20,
            'serviceable_pincodes' => ['560038'],
            'settings' => $settings,
        ]);

        TenantSettings::merge((string) $tenant->id, [
            'ecommerce_enabled' => true,
            'wallet_tender_enabled' => $enableWallet,
        ]);

        // Seed 2 sellable store items with gallery, variant metadata, active prices, and stock
        $item1Id = (string) Str::uuid7();
        $item2Id = (string) Str::uuid7();
        $now = now();

        DB::table('store_items')->insert([
            [
                'id' => $item1Id,
                'tenant_id' => (string) $tenant->id,
                'store_id' => (string) $store->id,
                'sku' => 'TAZA-TOM-500',
                'name_override' => 'Organic Cherry Tomatoes 500g',
                'image' => 'https://cdn.taza.test/tomato-main.jpg',
                'image_url' => null,
                'details' => json_encode([
                    'description' => 'Farm-fresh organic cherry tomatoes harvested daily.',
                    'gallery' => [], // Intentionally empty to prove details.images fallback still merges!
                    'images' => [
                        'https://cdn.taza.test/tomato-main.jpg',
                        'https://cdn.taza.test/tomato-side.jpg',
                        'https://cdn.taza.test/tomato-pack.jpg',
                    ],
                    'variant_group_id' => 'vg-tomato-01',
                    'variant_label' => '500 g',
                    'variant_parent_name' => 'Organic Cherry Tomatoes',
                    'dietary_type' => 'veg',
                ]),
                'status' => 'active',
                'online_visible' => true,
                'is_available' => true,
                'track_stock' => true,
                'is_returnable' => false,
                'return_window_days' => 2,
                'created_at' => $now,
                'updated_at' => $now,
            ],
            [
                'id' => $item2Id,
                'tenant_id' => (string) $tenant->id,
                'store_id' => (string) $store->id,
                'sku' => 'TAZA-TOM-1KG',
                'name_override' => 'Organic Cherry Tomatoes 1kg',
                'image' => 'https://cdn.taza.test/tomato-1kg.jpg',
                'image_url' => null,
                'details' => json_encode([
                    'description' => 'Family value pack of organic cherry tomatoes.',
                    'gallery' => ['https://cdn.taza.test/tomato-1kg-g1.jpg', 'https://cdn.taza.test/tomato-1kg.jpg'],
                    'images' => ['https://cdn.taza.test/tomato-1kg-g1.jpg', 'https://cdn.taza.test/tomato-1kg-i2.jpg'],
                    'variant_group_id' => 'vg-tomato-01',
                    'variant_label' => '1 kg',
                    'variant_parent_name' => 'Organic Cherry Tomatoes',
                ]),
                'status' => 'active',
                'online_visible' => true,
                'is_available' => true,
                'track_stock' => true,
                'is_returnable' => true,
                'return_window_days' => 7,
                'created_at' => $now,
                'updated_at' => $now,
            ],
        ]);

        $priceListId = (string) (DB::table('price_lists')
            ->where('tenant_id', $tenant->id)
            ->value('id') ?: Str::uuid7());
        if (! DB::table('price_lists')->where('id', $priceListId)->exists()) {
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => (string) $tenant->id,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        DB::table('store_item_prices')->insert([
            [
                'id' => (string) Str::uuid7(),
                'price_list_id' => $priceListId,
                'store_item_id' => $item1Id,
                'selling_price_paise' => 5000,
                'mrp_paise' => 6500,
                'starts_at' => $now->copy()->subDay(),
                'created_at' => $now,
                'updated_at' => $now,
            ],
            [
                'id' => (string) Str::uuid7(),
                'price_list_id' => $priceListId,
                'store_item_id' => $item2Id,
                'selling_price_paise' => 9000,
                'mrp_paise' => 12000,
                'starts_at' => $now->copy()->subDay(),
                'created_at' => $now,
                'updated_at' => $now,
            ],
        ]);

        DB::table('stock_balances')->insert([
            [
                'id' => (string) Str::uuid7(),
                'store_id' => (string) $store->id,
                'store_item_id' => $item1Id,
                'on_hand' => 50,
                'reserved' => 0,
                'updated_at' => $now,
            ],
            [
                'id' => (string) Str::uuid7(),
                'store_id' => (string) $store->id,
                'store_item_id' => $item2Id,
                'on_hand' => 50,
                'reserved' => 0,
                'updated_at' => $now,
            ],
        ]);

        DB::table('delivery_zones')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => (string) $store->id,
            'tenant_id' => (string) $tenant->id,
            'pincode' => '560038',
            'charge_paise' => 3000,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return [
            'tenant_id' => (string) $tenant->id,
            'store' => $store->fresh(),
            'slug' => (string) $store->public_slug,
            'owner' => $owner,
            'item_id' => $item1Id,
            'item2_id' => $item2Id,
        ];
    }

    private function signInOwner(User $owner, string $tenantId, string $storeId): void
    {
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $owner->email,
            'password' => 'TazaPass!123',
            'store_id' => $tenantId,
            'branch_id' => $storeId,
        ])->assertOk();
    }

    /**
     * @return array{token: string, customer_id: string, phone: string}
     */
    private function signInStorefrontCustomer(string $slug, string $phone, string $name = 'Ananya Shopper'): array
    {
        $otpRes = $this->flushHeaders()->postJson("/api/v1/public/stores/{$slug}/otp", [
            'phone' => $phone,
            'name' => $name,
        ])->assertOk();
        $code = (string) ($otpRes->json('data.code') ?? $otpRes->json('data.dev_code') ?? $otpRes->json('data.dev_otp') ?? '');
        $verifyRes = $this->flushHeaders()->postJson("/api/v1/public/stores/{$slug}/otp/verify", [
            'phone' => $phone,
            'code' => $code,
            'name' => $name,
        ])->assertOk();

        return [
            'token' => (string) ($verifyRes->json('data.customer_session_token') ?? $verifyRes->json('data.token') ?? ''),
            'customer_id' => (string) ($verifyRes->json('data.customer_id') ?? $verifyRes->json('data.customer.id') ?? ''),
            'phone' => $phone,
        ];
    }

    private function signInGlobalShopper(string $phone, string $name = 'Ananya Global'): string
    {
        $otpRes = $this->flushHeaders()->postJson('/api/v1/public/shopper/otp/request', [
            'phone' => $phone,
        ])->assertOk();
        $code = (string) ($otpRes->json('data.dev_otp') ?? $otpRes->json('data.debug_otp') ?? $otpRes->json('data.code') ?? '');
        $verifyRes = $this->flushHeaders()->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => $phone,
            'otp' => $code,
            'name' => $name,
        ])->assertOk();

        return (string) ($verifyRes->json('data.token') ?? $verifyRes->json('data.session_token') ?? '');
    }

    public function test_multi_image_gallery_variant_metadata_and_wallet_tender_flag_across_catalog_marketplace_and_recommendations(): void
    {
        $ctx = $this->bootstrapStore('taza-gallery', false, false);
        $slug = $ctx['slug'];
        $store = $ctx['store'];

        // 1. publicStore exposes wallet_tender_enabled accurately (false -> true)
        $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.wallet_tender_enabled', false);

        TenantSettings::merge($ctx['tenant_id'], ['wallet_tender_enabled' => true]);

        $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.wallet_tender_enabled', true);

        // 2. Storefront catalog merges image + details.gallery + details.images even when gallery === []
        $itemsRes = $this->getJson("/api/v1/public/stores/{$slug}/items")->assertOk();
        $itemsBySku = collect($itemsRes->json('data'))->keyBy('sku');

        $item1 = $itemsBySku->get('TAZA-TOM-500');
        $this->assertNotNull($item1);
        $this->assertSame([
            'https://cdn.taza.test/tomato-main.jpg',
            'https://cdn.taza.test/tomato-side.jpg',
            'https://cdn.taza.test/tomato-pack.jpg',
        ], $item1['gallery']);

        $item2 = $itemsBySku->get('TAZA-TOM-1KG');
        $this->assertNotNull($item2);
        $this->assertSame([
            'https://cdn.taza.test/tomato-1kg.jpg',
            'https://cdn.taza.test/tomato-1kg-g1.jpg',
            'https://cdn.taza.test/tomato-1kg-i2.jpg',
        ], $item2['gallery']);

        // 3. Marketplace global search returns gallery, description, variant_*, is_returnable, safe details
        $mktRes = $this->getJson('/api/v1/public/marketplace/items?q=Cherry+Tomatoes')->assertOk();
        $mktBySku = collect($mktRes->json('data'))->keyBy('sku');
        $mkt1 = $mktBySku->get('TAZA-TOM-500');
        $this->assertNotNull($mkt1);
        $this->assertSame([
            'https://cdn.taza.test/tomato-main.jpg',
            'https://cdn.taza.test/tomato-side.jpg',
            'https://cdn.taza.test/tomato-pack.jpg',
        ], $mkt1['gallery']);
        $this->assertSame('Farm-fresh organic cherry tomatoes harvested daily.', $mkt1['description']);
        $this->assertSame('vg-tomato-01', $mkt1['variant_group_id']);
        $this->assertSame('500 g', $mkt1['variant_label']);
        $this->assertSame('Organic Cherry Tomatoes', $mkt1['variant_parent_name']);
        $this->assertFalse($mkt1['is_returnable']);
        $this->assertSame('veg', $mkt1['details']['dietary_type'] ?? null);

        // 4. Recommendations include gallery & variant_* metadata
        DB::table('recommendation_rules')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ctx['tenant_id'],
            'store_id' => (string) $store->id,
            'title' => 'Upgrade to value pack',
            'rule_kind' => 'upsell',
            'trigger_type' => 'item',
            'trigger_item_id' => $ctx['item_id'],
            'suggested_item_ids' => json_encode([$ctx['item2_id']]),
            'channels' => json_encode(['online' => true, 'pos' => true, 'kiosk' => true]),
            'priority' => 10,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $recRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'cart_item_ids' => [$ctx['item_id']],
            'limit' => 4,
        ])->assertOk();

        $recItem = collect($recRes->json('data.items'))->firstWhere('id', $ctx['item2_id']);
        $this->assertNotNull($recItem);
        $this->assertSame([
            'https://cdn.taza.test/tomato-1kg.jpg',
            'https://cdn.taza.test/tomato-1kg-g1.jpg',
            'https://cdn.taza.test/tomato-1kg-i2.jpg',
        ], $recItem['gallery']);
        $this->assertSame('vg-tomato-01', $recItem['variant_group_id']);
        $this->assertSame('1 kg', $recItem['variant_label']);
        $this->assertSame('Organic Cherry Tomatoes', $recItem['variant_parent_name']);
    }

    public function test_persisted_delivery_rating_endpoint_upsert_guards_and_batched_order_responses(): void
    {
        $ctx = $this->bootstrapStore('taza-ratings');
        $slug = $ctx['slug'];

        $custA = $this->signInStorefrontCustomer($slug, '9876501111', 'Priya Nair');
        $custB = $this->signInStorefrontCustomer($slug, '9876502222', 'Rohan Verma');
        $globalTokenA = $this->signInGlobalShopper('9876501111', 'Priya Nair');

        // Place order for Customer A
        $checkoutRes = $this->withHeader('Authorization', 'Bearer '.$custA['token'])
            ->postJson("/api/v1/public/stores/{$slug}/checkout", [
                'customer_name' => 'Priya Nair',
                'customer_phone' => '9876501111',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'pincode' => '560038',
                'address' => '100 Feet Road, Indiranagar',
                'lines' => [
                    ['store_item_id' => $ctx['item_id'], 'qty' => 2],
                ],
            ])->assertCreated();

        $orderId = (string) $checkoutRes->json('data.id');
        $orderNumber = (string) $checkoutRes->json('data.number');
        $trackingToken = (string) $checkoutRes->json('data.tracking_token');

        // 1. Unauthenticated -> 401
        $this->flushHeaders()->postJson("/api/v1/public/stores/{$slug}/orders/{$orderId}/feedback", [
            'rating' => 5,
        ])->assertStatus(401);

        // 2. Undelivered order -> 422 order.not_delivered
        $this->withHeader('Authorization', 'Bearer '.$custA['token'])
            ->postJson("/api/v1/public/stores/{$slug}/orders/{$orderId}/feedback", [
                'rating' => 5,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'order.not_delivered');

        // Mark order delivered
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($orderId): void {
            DB::table('orders')->where('id', $orderId)->update([
                'status' => 'delivered',
                'delivery_status' => 'delivered',
                'delivered_at' => now(),
                'updated_at' => now(),
            ]);
        });

        // 3. Another customer cannot rate Customer A's order -> 403
        $this->withHeader('Authorization', 'Bearer '.$custB['token'])
            ->postJson("/api/v1/public/stores/{$slug}/orders/{$orderId}/feedback", [
                'rating' => 1,
                'comment' => 'Not my order',
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.forbidden');

        // 4. Validation rejects out-of-range rating & > 8 tags
        $this->withHeader('Authorization', 'Bearer '.$custA['token'])
            ->postJson("/api/v1/public/stores/{$slug}/orders/{$orderId}/feedback", [
                'rating' => 6,
                'tags' => ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
            ])->assertStatus(422);

        // 5. Initial rating via Storefront customer token succeeds
        $first = $this->withHeader('Authorization', 'Bearer '.$custA['token'])
            ->postJson("/api/v1/public/stores/{$slug}/orders/{$orderId}/feedback", [
                'rating' => 4,
                'tags' => ['Fast Delivery', 'Fresh Items'],
                'comment' => 'Arrived chilled and crisp.',
            ])
            ->assertOk()
            ->assertJsonPath('data.order_id', $orderId)
            ->assertJsonPath('data.rating', 4)
            ->assertJsonPath('data.tags', ['Fast Delivery', 'Fresh Items'])
            ->assertJsonPath('data.comment', 'Arrived chilled and crisp.');
        $feedbackId = (string) $first->json('data.id');
        $this->assertNotEmpty($feedbackId);

        // 6. Upsert via Global Shopper token (Bearer gss_...) updates SAME row cleanly (supports 500-char comment on PG18!)
        $longComment = str_repeat('Excellent delivery experience! ', 14);
        $this->withHeader('Authorization', 'Bearer '.$globalTokenA)
            ->postJson("/api/v1/public/stores/{$slug}/orders/{$orderId}/feedback", [
                'rating' => 5,
                'tags' => ['Polite Rider', 'On Time'],
                'comment' => $longComment,
            ])
            ->assertOk()
            ->assertJsonPath('data.id', $feedbackId)
            ->assertJsonPath('data.rating', 5)
            ->assertJsonPath('data.tags', ['Polite Rider', 'On Time']);

        $feedbackCount = app(TenantContext::class)->actingAsTenant(
            $ctx['tenant_id'],
            fn () => DB::table('customer_feedback')->where('order_id', $orderId)->count()
        );
        $this->assertSame(1, $feedbackCount);

        // 7. Verify delivery_rating is returned across storefront orders, global shopper orders, track, and customerOrders
        $storeOrdersRes = $this->withHeader('Authorization', 'Bearer '.$custA['token'])
            ->getJson("/api/v1/public/stores/{$slug}/customer/orders")
            ->assertOk();
        $storeOrder = collect($storeOrdersRes->json('data.orders'))->firstWhere('id', $orderId);
        $this->assertSame(5, $storeOrder['delivery_rating']['rating'] ?? null);
        $this->assertSame(['Polite Rider', 'On Time'], $storeOrder['delivery_rating']['tags'] ?? null);

        $globalOrdersRes = $this->withHeader('Authorization', 'Bearer '.$globalTokenA)
            ->getJson('/api/v1/public/shopper/orders')
            ->assertOk();
        $globalOrder = collect($globalOrdersRes->json('data.orders'))->firstWhere('id', $orderId);
        $this->assertSame(5, $globalOrder['delivery_rating']['rating'] ?? null);

        $trackRes = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $trackRes->assertJsonPath('data.delivery_rating.rating', 5);
        $trackRes->assertJsonPath('data.delivery_rating.tags', ['Polite Rider', 'On Time']);

        $publicCustOrdersRes = $this->withHeader('Authorization', 'Bearer '.$custA['token'])
            ->getJson('/api/v1/public/orders/customer')
            ->assertOk();
        $publicCustOrder = collect($publicCustOrdersRes->json('data'))->firstWhere('id', $orderId);
        $this->assertSame(5, $publicCustOrder['delivery_rating']['rating'] ?? null);
    }

    public function test_additive_store_wallet_online_checkout_auto_confirm_and_cancellation_refund(): void
    {
        $ctx = $this->bootstrapStore('taza-wallet', false, true);
        $slug = $ctx['slug'];
        $tenantId = $ctx['tenant_id'];

        $cust = $this->signInStorefrontCustomer($slug, '9876503333', 'Karthik Wallet');

        $payload = [
            'customer_name' => 'Karthik Wallet',
            'customer_phone' => '9876503333',
            'fulfillment' => 'delivery',
            'payment_method' => 'store_wallet',
            'pincode' => '560038',
            'address' => '12th Main, HAL 2nd Stage',
            'lines' => [
                ['store_item_id' => $ctx['item_id'], 'qty' => 1], // 5000 + 3000 delivery = 8000 paise
            ],
        ];

        // 1. Guest checkout with wallet -> 401
        $this->postJson("/api/v1/public/stores/{$slug}/checkout", $payload)
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.unauthenticated');

        // 2. Authenticated customer with wallet_tender_enabled = false -> 422 wallet.disabled
        $this->withHeader('Authorization', 'Bearer '.$cust['token'])
            ->postJson("/api/v1/public/stores/{$slug}/checkout", $payload)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'wallet.disabled');

        // Enable wallet_tender_enabled = true
        TenantSettings::merge($tenantId, ['wallet_tender_enabled' => true]);

        // 3. Insufficient balance (1000 < 8000) -> 422 wallet.insufficient_balance & rollback
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $cust): void {
            app(CustomerWalletService::class)->credit($tenantId, $cust['customer_id'], 1000, ['source' => 'promo']);
        });

        $this->withHeader('Authorization', 'Bearer '.$cust['token'])
            ->postJson("/api/v1/public/stores/{$slug}/checkout", $payload)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'wallet.insufficient_balance');

        $balAfterFail = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => app(CustomerWalletService::class)->balancePaise($tenantId, $cust['customer_id'])
        );
        $this->assertSame(1000, $balAfterFail);
        $orderCountAfterFail = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('orders')->where('tenant_id', $tenantId)->count()
        );
        $this->assertSame(0, $orderCountAfterFail);

        // 4. Top up wallet to 15000 paise and checkout with store_wallet -> normalized to wallet, captured, auto-confirmed
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $cust): void {
            app(CustomerWalletService::class)->credit($tenantId, $cust['customer_id'], 14000, ['source' => 'topup']);
        });

        $orderRes = $this->withHeader('Authorization', 'Bearer '.$cust['token'])
            ->postJson("/api/v1/public/stores/{$slug}/checkout", $payload)
            ->assertCreated();

        $orderId = (string) $orderRes->json('data.id');
        $grandTotal = (int) $orderRes->json('data.total_paise');
        $this->assertGreaterThanOrEqual(8000, $grandTotal);
        $orderRes->assertJsonPath('data.payment_method', 'wallet')
            ->assertJsonPath('data.payment_status', 'captured')
            ->assertJsonPath('data.status', 'accepted'); // Prepaid auto-confirm honored!

        $balAfterOrder = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => app(CustomerWalletService::class)->balancePaise($tenantId, $cust['customer_id'])
        );
        $this->assertSame(15000 - $grandTotal, $balAfterOrder);

        // 5. Cancel order with refund: true -> refunds exact total back to customer wallet!
        $this->signInOwner($ctx['owner'], $tenantId, (string) $ctx['store']->id);
        $cancelRes = $this->postJson("/api/v1/orders/{$orderId}/cancel", [
            'reason' => 'Customer changed mind',
            'refund' => true,
        ])->assertOk();

        $cancelRes->assertJsonPath('data.status', 'cancelled')
            ->assertJsonPath('data.payment_status', 'refunded')
            ->assertJsonPath('data.refund_status', 'refunded')
            ->assertJsonPath('data.refunded_paise', $grandTotal);

        $balAfterRefund = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => app(CustomerWalletService::class)->balancePaise($tenantId, $cust['customer_id'])
        );
        $this->assertSame(15000, $balAfterRefund);
    }

    public function test_super_admin_maps_config_encryption_masking_and_cached_backend_proxy(): void
    {
        $this->seed();

        // 1. Default unconfigured public maps payload
        $this->getJson('/api/v1/public/maps')
            ->assertOk()
            ->assertJsonPath('data.api_key', null)
            ->assertJsonPath('data.enabled', false)
            ->assertJsonPath('data.places_enabled', false)
            ->assertJsonPath('data.directions_enabled', false);

        // 2. Super Admin saves browser api_key + server_api_key
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $putRes = $this->putJson('/api/v1/platform/settings', [
            'maps' => [
                'api_key' => 'AIzaBrowserPublicKey1234',
                'server_api_key' => 'AIzaServerSecretKey987654321',
            ],
        ])->assertOk();

        // Browser key stays unmasked; server_api_key MUST be masked in settings response & encrypted in DB!
        $this->assertSame('AIzaBrowserPublicKey1234', $putRes->json('data.maps.api_key'));
        $maskedServerKey = (string) $putRes->json('data.maps.server_api_key');
        $this->assertStringContainsString('••••', $maskedServerKey);
        $this->assertNotSame('AIzaServerSecretKey987654321', $maskedServerKey);

        $rawStored = DB::table('platform_config_store')->where('key', 'selfx_platform_config_v1')->value('value');
        $decodedStored = json_decode((string) $rawStored, true);
        $this->assertStringStartsWith('enc:', (string) ($decodedStored['maps']['server_api_key'] ?? ''));

        // Updating another setting with the masked server_api_key preserves the stored secret!
        $this->putJson('/api/v1/platform/settings', [
            'maps' => [
                'api_key' => 'AIzaBrowserPublicKey1234',
                'server_api_key' => $maskedServerKey,
            ],
        ])->assertOk();
        $this->assertSame('AIzaServerSecretKey987654321', PlatformConfig::mapsServerKey());

        // Public /maps returns enriched flags and NEVER exposes server_api_key
        $pubMaps = $this->getJson('/api/v1/public/maps')->assertOk();
        $pubMaps->assertJsonPath('data.api_key', 'AIzaBrowserPublicKey1234')
            ->assertJsonPath('data.enabled', true)
            ->assertJsonPath('data.places_enabled', true)
            ->assertJsonPath('data.directions_enabled', true);
        $this->assertArrayNotHasKey('server_api_key', $pubMaps->json('data'));

        // 3. Offline testing mode without Http::fake returns clean 'none' without hanging
        $this->getJson('/api/v1/public/maps/autocomplete?q=Indiranagar')
            ->assertOk()
            ->assertJsonPath('data.provider', 'none')
            ->assertJsonPath('data.predictions', []);

        // 4. Google Places + Place Details + Reverse Geocode + Directions with caching
        Cache::flush();
        PlatformConfig::put([
            'maps' => [
                'api_key' => 'AIzaBrowserPublicKey1234',
                'server_api_key' => 'AIzaServerSecretKey987654321',
            ],
        ]);

        Http::fake([
            'https://maps.googleapis.com/maps/api/place/autocomplete/json*' => Http::response([
                'status' => 'OK',
                'predictions' => [
                    [
                        'place_id' => 'ChIJIndiranagar01',
                        'description' => 'Indiranagar, Bengaluru, Karnataka, India',
                        'structured_formatting' => [
                            'main_text' => 'Indiranagar',
                            'secondary_text' => 'Bengaluru, Karnataka, India',
                        ],
                    ],
                ],
            ], 200),
            'https://maps.googleapis.com/maps/api/place/details/json*' => Http::response([
                'status' => 'OK',
                'result' => [
                    'place_id' => 'ChIJIndiranagar01',
                    'formatted_address' => '100 Feet Road, Indiranagar, Bengaluru, Karnataka 560038, India',
                    'geometry' => ['location' => ['lat' => 12.9784, 'lng' => 77.6408]],
                    'address_components' => [
                        ['long_name' => 'Indiranagar', 'types' => ['sublocality_level_1']],
                        ['long_name' => 'Bengaluru', 'types' => ['locality']],
                        ['long_name' => 'Karnataka', 'types' => ['administrative_area_level_1']],
                        ['long_name' => '560038', 'types' => ['postal_code']],
                    ],
                ],
            ], 200),
            'https://maps.googleapis.com/maps/api/geocode/json*' => Http::response([
                'status' => 'OK',
                'results' => [
                    [
                        'formatted_address' => '12th Main, Indiranagar, Bengaluru, Karnataka 560038, India',
                        'address_components' => [
                            ['long_name' => 'Indiranagar', 'types' => ['sublocality_level_1']],
                            ['long_name' => 'Bengaluru', 'types' => ['locality']],
                            ['long_name' => 'Karnataka', 'types' => ['administrative_area_level_1']],
                            ['long_name' => '560038', 'types' => ['postal_code']],
                        ],
                    ],
                ],
            ], 200),
            'https://maps.googleapis.com/maps/api/directions/json*' => Http::response([
                'status' => 'OK',
                'routes' => [
                    [
                        'overview_polyline' => ['points' => '_p~iF~ps|U_ulLnnqC'],
                        'legs' => [
                            [
                                'distance' => ['value' => 5400],
                                'duration' => ['value' => 900],
                            ],
                        ],
                    ],
                ],
            ], 200),
        ]);

        // Autocomplete + cache verification
        $ac1 = $this->getJson('/api/v1/public/maps/autocomplete?q=Indiranagar&lat=12.97&lng=77.59')
            ->assertOk()
            ->assertJsonPath('data.provider', 'google')
            ->assertJsonPath('data.predictions.0.place_id', 'ChIJIndiranagar01');
        $this->getJson('/api/v1/public/maps/autocomplete?q=Indiranagar&lat=12.97&lng=77.59')
            ->assertOk()
            ->assertJsonPath('data.predictions.0.place_id', $ac1->json('data.predictions.0.place_id'));

        // Place details + cache verification
        $this->getJson('/api/v1/public/maps/place-details?place_id=ChIJIndiranagar01')
            ->assertOk()
            ->assertJsonPath('data.city', 'Bengaluru')
            ->assertJsonPath('data.state', 'Karnataka')
            ->assertJsonPath('data.pincode', '560038')
            ->assertJsonPath('data.lat', 12.9784);
        $this->getJson('/api/v1/public/maps/place-details?place_id=ChIJIndiranagar01')->assertOk();

        // Reverse geocode + cache verification
        $this->getJson('/api/v1/public/maps/reverse-geocode?lat=12.9784&lng=77.6408')
            ->assertOk()
            ->assertJsonPath('data.provider', 'google')
            ->assertJsonPath('data.area', 'Indiranagar')
            ->assertJsonPath('data.city', 'Bengaluru')
            ->assertJsonPath('data.pincode', '560038');
        $this->getJson('/api/v1/public/maps/reverse-geocode?lat=12.9784&lng=77.6408')->assertOk();

        // Directions via FleetGoogleMapsService (6h cached)
        $this->getJson('/api/v1/public/maps/directions?origin=12.9716,77.5946&destination=12.9352,77.6245')
            ->assertOk()
            ->assertJsonPath('data.source', 'google_directions')
            ->assertJsonPath('data.distance_km', 5.4)
            ->assertJsonPath('data.duration_minutes', 15)
            ->assertJsonPath('data.polyline', '_p~iF~ps|U_ulLnnqC');

        // Confirm each external Google API was invoked strictly ONCE due to caching!
        Http::assertSentCount(4);

        // 5. REQUEST_DENIED fallback to Nominatim + nom: token decoding
        Cache::flush();
        PlatformConfig::put(['maps' => ['api_key' => 'bad-key']]);
        Http::swap(new Factory);
        Http::fake([
            'https://maps.googleapis.com/*' => Http::response(['status' => 'REQUEST_DENIED'], 200),
            'https://nominatim.openstreetmap.org/search*' => Http::response([
                [
                    'display_name' => 'Koramangala 4th Block, Bengaluru, Karnataka, 560034, India',
                    'name' => 'Koramangala 4th Block',
                    'lat' => '12.9352',
                    'lon' => '77.6245',
                    'address' => [
                        'suburb' => 'Koramangala',
                        'city' => 'Bengaluru',
                        'state' => 'Karnataka',
                        'postcode' => '560034',
                    ],
                ],
            ], 200),
            'https://nominatim.openstreetmap.org/reverse*' => Http::response([
                'display_name' => 'Koramangala 4th Block, Bengaluru, Karnataka, 560034, India',
                'address' => [
                    'suburb' => 'Koramangala',
                    'city' => 'Bengaluru',
                    'state' => 'Karnataka',
                    'postcode' => '560034',
                ],
            ], 200),
        ]);

        $nomAc = $this->getJson('/api/v1/public/maps/autocomplete?q=Koramangala')
            ->assertOk()
            ->assertJsonPath('data.provider', 'nominatim');
        $nomPlaceId = (string) $nomAc->json('data.predictions.0.place_id');
        $this->assertStringStartsWith('nom:', $nomPlaceId);

        $this->getJson('/api/v1/public/maps/place-details?place_id='.urlencode($nomPlaceId))
            ->assertOk()
            ->assertJsonPath('data.city', 'Bengaluru')
            ->assertJsonPath('data.pincode', '560034')
            ->assertJsonPath('data.lat', 12.9352);

        $this->getJson('/api/v1/public/maps/reverse-geocode?lat=12.9352&lng=77.6245')
            ->assertOk()
            ->assertJsonPath('data.provider', 'nominatim')
            ->assertJsonPath('data.area', 'Koramangala')
            ->assertJsonPath('data.pincode', '560034');
    }

    public function test_driver_pwa_b1_b2_b4_b5_b6_b7_hardening_end_to_end(): void
    {
        Storage::fake('public');

        $ctx = $this->bootstrapStore('taza-driver');
        $tenantId = $ctx['tenant_id'];
        $store = $ctx['store'];
        $slug = $ctx['slug'];

        $this->signInOwner($ctx['owner'], $tenantId, (string) $store->id);

        // Provision Driver A and Driver B
        $driverARes = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Arjun Rider',
            'phone' => '9845011111',
            'email' => 'arjun@taza-driver.test',
            'pin' => 'DriverPass!1',
            'vehicle_type' => 'Motorcycle',
            'vehicle_number' => 'KA01AB1234',
        ])->assertCreated();
        $driverAStaffId = (string) $driverARes->json('data.id');
        $driverAUserId = (string) $driverARes->json('data.user_id');

        $driverBRes = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Vikram Rider',
            'phone' => '9845022222',
            'email' => 'vikram@taza-driver.test',
            'pin' => 'DriverPass!2',
            'vehicle_type' => 'Scooter',
        ])->assertCreated();
        $driverBStaffId = (string) $driverBRes->json('data.id');

        // B4: Module gate blocks driver auth & OTP when 'delivery' module is disabled
        DB::table('tenant_module_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'module_key' => 'delivery',
            'enabled' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        BusinessModules::forgetCache($tenantId);

        $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'arjun@taza-driver.test',
            'password' => 'DriverPass!1',
        ])->assertStatus(403)->assertJsonPath('error.code', 'module.disabled');

        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'driver',
            'identifier' => '9845011111',
            'store_slug' => $slug,
        ])->assertStatus(403)->assertJsonPath('error.code', 'module.disabled');

        // Re-enable delivery module
        DB::table('tenant_module_overrides')->where('tenant_id', $tenantId)->where('module_key', 'delivery')->delete();
        BusinessModules::forgetCache($tenantId);

        // Authenticate Driver A & Driver B
        $authA = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'arjun@taza-driver.test',
            'password' => 'DriverPass!1',
        ])->assertOk();
        $tokenA = (string) $authA->json('data.driver_token');

        $authB = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'vikram@taza-driver.test',
            'password' => 'DriverPass!2',
        ])->assertOk();
        $tokenB = (string) $authB->json('data.driver_token');

        // B4: /me works with X-Driver-Token AND Authorization: Bearer fallback
        $this->flushHeaders()->withHeader('X-Driver-Token', $tokenA)
            ->getJson('/api/v1/driver-pwa/me')
            ->assertOk()
            ->assertJsonPath('data.driver.id', $driverAStaffId)
            ->assertJsonPath('data.driver.store_lat', 12.9716);

        $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$tokenA)
            ->getJson('/api/v1/driver-pwa/me')
            ->assertOk()
            ->assertJsonPath('data.driver.id', $driverAStaffId);

        // B4 + F-18: Token refresh rotates token with a 60s grace window for in-flight polling, then revokes cleanly
        $refreshRes = $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson('/api/v1/driver-pwa/token/refresh')
            ->assertOk();
        $freshTokenA = (string) $refreshRes->json('data.token');
        $this->assertNotEmpty($freshTokenA);
        $this->assertNotSame($tokenA, $freshTokenA);
        $this->assertNotEmpty($refreshRes->json('data.expires_at'));

        // Within 60s grace window, in-flight poll with superseded token succeeds (no spurious 401 logout)
        $this->flushHeaders()->withHeader('X-Driver-Token', $tokenA)->getJson('/api/v1/driver-pwa/me')->assertOk();
        // After 60s grace window expires, superseded token is strictly rejected with 401
        $this->travel(61)->seconds();
        $this->flushHeaders()->withHeader('X-Driver-Token', $tokenA)->getJson('/api/v1/driver-pwa/me')->assertStatus(401);
        $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$freshTokenA)->getJson('/api/v1/driver-pwa/me')->assertOk();
        $tokenA = $freshTokenA;

        // Place 2 COD delivery orders and transition both to 'ready'
        $order1Res = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Meera One',
            'customer_phone' => '9876511111',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'pincode' => '560038',
            'address' => 'Indiranagar 1st Stage',
            'latitude' => 12.9784,
            'longitude' => 77.6408,
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]],
        ])->assertCreated();
        $order1Id = (string) $order1Res->json('data.id');
        $order1Number = (string) $order1Res->json('data.number');
        $order1TrackToken = (string) $order1Res->json('data.tracking_token');

        $order2Res = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Meera Two',
            'customer_phone' => '9876522222',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'pincode' => '560038',
            'address' => 'Indiranagar 2nd Stage',
            'latitude' => 12.9750,
            'longitude' => 77.6380,
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();
        $order2Id = (string) $order2Res->json('data.id');

        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($order1Id, $order2Id): void {
            DB::table('orders')->whereIn('id', [$order1Id, $order2Id])->update(['status' => 'ready', 'updated_at' => now()]);
        });

        // Driver A accepts both orders
        $this->withHeader('Authorization', 'Bearer '.$tokenA)->postJson("/api/v1/driver-pwa/orders/{$order1Id}/accept")->assertOk();
        $this->withHeader('Authorization', 'Bearer '.$tokenA)->postJson("/api/v1/driver-pwa/orders/{$order2Id}/accept")->assertOk();

        // B1: Out for delivery persists otp_encrypted in DB -> survives cache eviction!
        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson("/api/v1/driver-pwa/orders/{$order1Id}/status", ['status' => 'out_for_delivery'])
            ->assertOk();

        $encryptedOtpDb = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('deliveries')->where('order_id', $order1Id)->value('otp_encrypted')
        );
        $this->assertNotEmpty($encryptedOtpDb);

        // Evict OTP cache completely and prove customer tracking STILL decrypts delivery_otp_hint from DB!
        Cache::forget("delivery_otp:{$order1Id}");
        $trackRes = $this->postJson('/api/v1/public/orders/track', [
            'number' => $order1Number,
            'tracking_token' => $order1TrackToken,
        ])->assertOk();
        $realOtp = (string) $trackRes->json('data.delivery_otp_hint');
        $this->assertMatchesRegularExpression('/^\d{6}$/', $realOtp);

        // B2: POD Photo upload — Driver B forbidden (403); Driver A succeeds (201) and persists to deliveries
        $this->withHeader('Authorization', 'Bearer '.$tokenB)
            ->post("/api/v1/driver-pwa/orders/{$order1Id}/proof-photo", [
                'photo' => UploadedFile::fake()->image('pod.jpg', 400, 400),
            ])->assertStatus(403);

        $podRes = $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->post("/api/v1/driver-pwa/orders/{$order1Id}/proof-photo", [
                'photo' => UploadedFile::fake()->image('pod.jpg', 400, 400),
            ])->assertCreated();
        $podUrl = (string) $podRes->json('data.proof_photo_url');
        $podPath = (string) $podRes->json('data.path');
        $this->assertStringContainsString("delivery-pod/{$tenantId}/{$order1Id}/", $podUrl);
        Storage::disk('public')->assertExists($podPath);

        $dbPodUrl = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('deliveries')->where('order_id', $order1Id)->value('proof_photo_url')
        );
        $this->assertSame($podUrl, $dbPodUrl);

        // B2: Deliver order 1 with OTP + explicit cod_collected_paise
        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson("/api/v1/driver-pwa/orders/{$order1Id}/status", [
                'status' => 'delivered',
                'otp' => $realOtp,
                'cod_collected_paise' => 13000,
                'proof_photo_url' => $podUrl,
            ])
            ->assertOk()
            ->assertJsonPath('data.status', 'delivered')
            ->assertJsonPath('data.cod_collected_paise', 13000)
            ->assertJsonPath('data.proof_photo_url', $podUrl);

        // B1: Mark order 2 as failed -> excluded from active_orders, included in completed_orders & failed_orders
        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson("/api/v1/driver-pwa/orders/{$order2Id}/status", [
                'status' => 'failed',
                'note' => 'Customer unreachable at gate',
            ])->assertOk();

        $feedRes = $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();

        $activeIds = collect($feedRes->json('data.active_orders'))->pluck('id')->all();
        $completedIds = collect($feedRes->json('data.completed_orders'))->pluck('id')->all();
        $failedIds = collect($feedRes->json('data.failed_orders'))->pluck('id')->all();

        $this->assertNotContains($order2Id, $activeIds);
        $this->assertContains($order2Id, $completedIds);
        $this->assertContains($order2Id, $failedIds);
        $this->assertContains($order1Id, $completedIds);
        // Statistics only count genuinely delivered orders (not failed)
        $this->assertSame(1, (int) $feedRes->json('data.statistics.total_deliveries'));
        $this->assertSame(13000, (int) $feedRes->json('data.statistics.cod_cash_in_hand_paise'));

        // B5: Driver ledger + Console COD remittance
        $ledger1 = $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->getJson('/api/v1/driver-pwa/ledger')
            ->assertOk();
        $ledger1->assertJsonPath('data.summary.delivery_fees_paise', 3000)
            ->assertJsonPath('data.summary.total_earned_paise', 3000)
            ->assertJsonPath('data.summary.cod_collected_paise', 13000)
            ->assertJsonPath('data.summary.cod_remitted_paise', 0)
            ->assertJsonPath('data.summary.cod_cash_in_hand_paise', 13000);

        // Over-remit rejected with 422 cod.over_remit
        $this->signInOwner($ctx['owner'], $tenantId, (string) $store->id);
        $this->postJson("/api/v1/delivery/drivers/{$driverAStaffId}/cod-remit", [
            'amount_paise' => 20000,
            'note' => 'Too much cash',
        ])->assertStatus(422)->assertJsonPath('error.code', 'cod.over_remit');

        // Valid partial remit of 8000 paise -> cash in hand becomes 5000
        $this->postJson("/api/v1/delivery/drivers/{$driverAStaffId}/cod-remit", [
            'amount_paise' => 8000,
            'note' => 'Evening cash drop',
            'reference' => 'CASH-DROP-01',
        ])
            ->assertCreated()
            ->assertJsonPath('data.cod_collected_paise', 13000)
            ->assertJsonPath('data.cod_remitted_paise', 8000)
            ->assertJsonPath('data.cod_cash_in_hand_paise', 5000);

        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->getJson('/api/v1/driver-pwa/ledger?type=cod_remitted')
            ->assertOk()
            ->assertJsonPath('data.summary.cod_remitted_paise', 8000)
            ->assertJsonPath('data.summary.cod_cash_in_hand_paise', 5000)
            ->assertJsonPath('data.entries.0.reference', 'CASH-DROP-01');

        // B6: Fleet Multi-Stop Trips — create vehicle + planned 2-stop trip assigned to Driver A
        $vehicleRes = $this->postJson('/api/v1/fleet/vehicles', [
            'code' => 'VH-TAZA-01',
            'name' => 'Taza EV Van 1',
            'vehicle_type' => 'cargo_van',
            'home_store_id' => (string) $store->id,
            'assigned_driver_id' => $driverAStaffId,
        ])->assertCreated();
        $vehicleId = (string) $vehicleRes->json('data.id');

        $tripRes = $this->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicleId,
            'driver_id' => $driverAStaffId,
            'include_hub_pickup' => false,
            'start_now' => false,
            'stops' => [
                ['label' => 'Stop Alpha', 'address' => 'Indiranagar', 'lat' => 12.9784, 'lng' => 77.6408, 'load_kg' => 5],
                ['label' => 'Stop Beta', 'address' => 'Koramangala', 'lat' => 12.9352, 'lng' => 77.6245, 'load_kg' => 7],
            ],
        ])->assertCreated();
        $tripId = (string) $tripRes->json('data.id');
        $stops = $tripRes->json('data.stops');
        $stop1Id = (string) $stops[0]['id'];
        $stop2Id = (string) $stops[1]['id'];

        // Driver A sees the trip; Driver B sees none and cannot mutate Driver A's stop
        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->getJson('/api/v1/driver-pwa/trips')
            ->assertOk()
            ->assertJsonPath('data.active_trips.0.id', $tripId)
            ->assertJsonPath('data.active_trips.0.vehicle.code', 'VH-TAZA-01');

        $this->withHeader('Authorization', 'Bearer '.$tokenB)
            ->getJson('/api/v1/driver-pwa/trips')
            ->assertOk()
            ->assertJsonPath('data.trips', []);

        $this->withHeader('Authorization', 'Bearer '.$tokenB)
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stop1Id}/status", ['status' => 'en_route'])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.forbidden');

        // Stop 1 en_route -> trip auto-advances planned -> in_transit
        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stop1Id}/status", ['status' => 'en_route'])
            ->assertOk()
            ->assertJsonPath('data.stop.status', 'en_route')
            ->assertJsonPath('data.trip.status', 'in_transit');

        // Stop 1 completed -> Stop 2 auto-advances to en_route
        $afterStop1 = $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stop1Id}/status", [
                'status' => 'completed',
                'pod_photo_url' => $podUrl,
            ])
            ->assertOk();
        $afterStop1->assertJsonPath('data.stop.status', 'completed')
            ->assertJsonPath('data.stop.pod_photo_url', $podUrl)
            ->assertJsonPath('data.trip.status', 'in_transit')
            ->assertJsonPath('data.trip.stops.1.status', 'en_route');

        // Stop 2 delayed -> trip becomes delayed
        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stop2Id}/status", [
                'status' => 'delayed',
                'notes' => 'Traffic jam on 100ft road',
            ])
            ->assertOk()
            ->assertJsonPath('data.trip.status', 'delayed');

        // Stop 2 completed -> trip auto-completes!
        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stop2Id}/status", [
                'status' => 'completed',
            ])
            ->assertOk()
            ->assertJsonPath('data.trip.status', 'completed')
            ->assertJsonPath('data.trip.progress_pct', 100);

        // B7: Driver Directions Proxy (multi-stop + single destination) & telemetry with battery_pct + trip_id
        $dirMulti = $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson('/api/v1/driver-pwa/directions', [
                'origin_lat' => 12.9716,
                'origin_lng' => 77.5946,
                'stops' => [
                    ['lat' => 12.9784, 'lng' => 77.6408],
                    ['lat' => 12.9352, 'lng' => 77.6245],
                ],
            ])->assertOk();
        $this->assertNotEmpty($dirMulti->json('data.polyline'));
        $this->assertGreaterThan(0, (float) $dirMulti->json('data.total_distance_km'));
        $this->assertCount(2, $dirMulti->json('data.legs'));

        $dirSingle = $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson('/api/v1/driver-pwa/directions', [
                'origin_lat' => 12.9716,
                'origin_lng' => 77.5946,
                'dest_lat' => 12.9352,
                'dest_lng' => 77.6245,
            ])->assertOk();
        $this->assertCount(1, $dirSingle->json('data.legs'));

        $locRes = $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->postJson('/api/v1/driver-pwa/location', [
                'lat' => 12.9611,
                'lng' => 77.6387,
                'speed_kmh' => 32.5,
                'battery_pct' => 78.5,
                'trip_id' => $tripId,
            ])->assertOk();
        $locRes->assertJsonPath('data.battery_pct', 78.5)
            ->assertJsonPath('data.trip_id', $tripId);

        $this->withHeader('Authorization', 'Bearer '.$tokenA)
            ->getJson('/api/v1/driver-pwa/me')
            ->assertOk()
            ->assertJsonPath('data.driver.battery_pct', 78.5);

        $this->assertNotEmpty($driverAUserId);
        $this->assertNotEmpty($driverBStaffId);
    }

    public function test_b3_driver_fcm_push_notifications_across_all_four_triggers(): void
    {
        $ctx = $this->bootstrapStore('taza-fcm');
        $tenantId = $ctx['tenant_id'];
        $store = $ctx['store'];
        $slug = $ctx['slug'];

        // Configure valid ephemeral RSA Service Account in platform_push_settings
        $rsaKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $this->assertNotFalse($rsaKey);
        $privateKeyPem = '';
        openssl_pkey_export($rsaKey, $privateKeyPem);

        $serviceAccount = [
            'project_id' => 'selfx-taza-test',
            'client_email' => 'firebase-adminsdk@selfx-taza-test.iam.gserviceaccount.com',
            'private_key' => $privateKeyPem,
            'token_uri' => 'https://oauth2.googleapis.com/token',
        ];

        DB::table('platform_push_settings')->insert([
            'id' => (string) Str::uuid7(),
            'project_id' => 'selfx-taza-test',
            'service_account_json' => 'enc:'.Crypt::encryptString((string) json_encode($serviceAccount)),
            'status' => 'ready',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Sanity check decryptServiceAccount works with Crypt::encryptString
        $rawSa = PlatformPushController::decryptServiceAccount(
            (string) DB::table('platform_push_settings')->value('service_account_json')
        );
        $this->assertStringContainsString('selfx-taza-test', (string) $rawSa);

        $sentFcm = [];
        Http::fake([
            'https://oauth2.googleapis.com/token' => Http::response([
                'access_token' => 'ya29.fake-fcm-access-token',
                'expires_in' => 3600,
            ], 200),
            'https://fcm.googleapis.com/v1/projects/selfx-taza-test/messages:send' => function (HttpClientRequest $req) use (&$sentFcm) {
                $sentFcm[] = $req->data();

                return Http::response(['name' => 'projects/selfx-taza-test/messages/msg-'.count($sentFcm)], 200);
            },
        ]);

        $this->signInOwner($ctx['owner'], $tenantId, (string) $store->id);

        $driverRes = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Push Rider',
            'phone' => '9845099999',
            'email' => 'pushrider@taza-fcm.test',
            'pin' => 'PushPass!1',
        ])->assertCreated();
        $driverStaffId = (string) $driverRes->json('data.id');

        $driverAuth = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'pushrider@taza-fcm.test',
            'password' => 'PushPass!1',
        ])->assertOk();
        $driverToken = (string) $driverAuth->json('data.driver_token');

        // Register FCM device token for all 3 driver topics
        $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->postJson('/api/v1/driver-pwa/push-tokens', [
                'token' => 'fcm-device-token-driver-0001',
                'platform' => 'android',
                'topics' => ['driver_orders', 'driver_chat', 'fleet_trips'],
            ])->assertCreated();

        // Place an online delivery order
        $orderRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Neha Customer',
            'customer_phone' => '9876544444',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'pincode' => '560038',
            'address' => 'Domlur Layout',
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();
        $orderId = (string) $orderRes->json('data.id');
        $orderNumber = (string) $orderRes->json('data.number');
        $trackingToken = (string) $orderRes->json('data.tracking_token');

        // Trigger 1: Order transitions placed -> accepted -> packing -> ready (topic: driver_orders)
        $this->signInOwner($ctx['owner'], $tenantId, (string) $store->id);
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'accepted'])->assertOk();
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'packing'])->assertOk();
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'ready'])->assertOk();

        // Trigger 2: Admin directly assigns driver (topic: driver_orders)
        $this->postJson("/api/v1/delivery/orders/{$orderId}/assign", [
            'staff_id' => $driverStaffId,
        ])->assertOk();

        // Trigger 3: Customer sends chat message (topic: driver_chat)
        $this->postJson('/api/v1/public/orders/messages', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
            'body' => 'Please ring the bell twice!',
        ])->assertOk();

        // Trigger 4: Admin creates fleet trip assigned to driver (topic: fleet_trips)
        $veh = $this->postJson('/api/v1/fleet/vehicles', [
            'code' => 'VH-FCM-01',
            'name' => 'FCM Fleet Van',
            'vehicle_type' => 'cargo_van',
            'home_store_id' => (string) $store->id,
        ])->assertCreated();

        $this->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => (string) $veh->json('data.id'),
            'driver_id' => $driverStaffId,
            'stops' => [
                ['label' => 'Customer Drop', 'lat' => 12.96, 'lng' => 77.64],
            ],
        ])->assertCreated();

        // Verify all 4 real FCM push payloads were sent with expected types & topics!
        $typesSent = array_map(
            static fn (array $p): string => (string) ($p['message']['data']['type'] ?? ''),
            $sentFcm
        );
        $topicsSent = array_map(
            static fn (array $p): string => (string) ($p['message']['data']['topic'] ?? ''),
            $sentFcm
        );

        $this->assertContains('delivery.order_ready', $typesSent);
        $this->assertContains('delivery.assigned', $typesSent);
        $this->assertContains('delivery.chat', $typesSent);
        $this->assertContains('fleet.trip_assigned', $typesSent);
        $this->assertContains('driver_orders', $topicsSent);
        $this->assertContains('driver_chat', $topicsSent);
        $this->assertContains('fleet_trips', $topicsSent);

        // Verify notify_chat = false suppresses driver_chat push
        $countBeforeMute = count($sentFcm);
        $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->putJson('/api/v1/driver-pwa/settings', [
                'share_phone' => true,
                'notify_new_order' => true,
                'notify_chat' => false,
            ])->assertOk();

        $this->postJson('/api/v1/public/orders/messages', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
            'body' => 'Muted follow-up message',
        ])->assertOk();

        $this->assertCount($countBeforeMute, $sentFcm);
    }

    public function test_cross_tenant_isolation_for_rating_cod_remit_pod_and_fleet_trips(): void
    {
        Storage::fake('public');

        $ctxA = $this->bootstrapStore('taza-iso-a');
        $ctxB = $this->bootstrapStore('taza-iso-b');

        $this->signInOwner($ctxA['owner'], $ctxA['tenant_id'], (string) $ctxA['store']->id);
        $drvA = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Iso Driver A',
            'phone' => '9845100001',
            'email' => 'iso-a@taza.test',
            'pin' => 'IsoPass!1',
        ])->assertCreated();
        $drvAStaffId = (string) $drvA->json('data.id');

        $custA = $this->signInStorefrontCustomer($ctxA['slug'], '9876599001', 'Customer A');
        $orderA = $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$custA['token'])
            ->postJson("/api/v1/public/stores/{$ctxA['slug']}/checkout", [
                'customer_name' => 'Customer A',
                'customer_phone' => '9876599001',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'pincode' => '560038',
                'address' => 'Tenant A Street',
                'lines' => [['store_item_id' => $ctxA['item_id'], 'qty' => 1]],
            ])->assertCreated();
        $orderAId = (string) $orderA->json('data.id');

        app(TenantContext::class)->actingAsTenant($ctxA['tenant_id'], function () use ($orderAId, $drvAStaffId): void {
            DB::table('orders')->where('id', $orderAId)->update([
                'status' => 'delivered',
                'delivery_status' => 'delivered',
                'delivery_staff_id' => $drvAStaffId,
                'updated_at' => now(),
            ]);
        });

        // Create Fleet Trip in Tenant A
        $this->flushHeaders();
        $this->signInOwner($ctxA['owner'], $ctxA['tenant_id'], (string) $ctxA['store']->id);
        $vehA = $this->postJson('/api/v1/fleet/vehicles', [
            'code' => 'VH-ISO-A',
            'name' => 'Van A',
            'vehicle_type' => 'cargo_van',
            'home_store_id' => (string) $ctxA['store']->id,
        ])->assertCreated();
        $tripA = $this->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => (string) $vehA->json('data.id'),
            'driver_id' => $drvAStaffId,
            'stops' => [['label' => 'Tenant A Drop', 'lat' => 12.97, 'lng' => 77.60]],
        ])->assertCreated();
        $tripAId = (string) $tripA->json('data.id');
        $stopAId = (string) $tripA->json('data.stops.0.id');

        // Sign in Tenant B owner & provision Tenant B driver + customer
        $this->flushHeaders();
        $this->signInOwner($ctxB['owner'], $ctxB['tenant_id'], (string) $ctxB['store']->id);
        $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Iso Driver B',
            'phone' => '9845100002',
            'email' => 'iso-b@taza.test',
            'pin' => 'IsoPass!2',
        ])->assertCreated();

        // 1. Tenant B Owner CANNOT remit COD for Tenant A's driver -> 404
        $this->postJson("/api/v1/delivery/drivers/{$drvAStaffId}/cod-remit", [
            'amount_paise' => 100,
        ])->assertStatus(404);

        // 2. Tenant B Customer CANNOT submit feedback on Tenant A's order via Tenant B slug -> 404, or via Tenant A slug -> 401
        $custB = $this->signInStorefrontCustomer($ctxB['slug'], '9876599002', 'Customer B');
        $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$custB['token'])
            ->postJson("/api/v1/public/stores/{$ctxB['slug']}/orders/{$orderAId}/feedback", ['rating' => 1])
            ->assertStatus(404);
        $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$custB['token'])
            ->postJson("/api/v1/public/stores/{$ctxA['slug']}/orders/{$orderAId}/feedback", ['rating' => 1])
            ->assertStatus(401);

        // 3. Tenant B Driver CANNOT upload POD photo on Tenant A's order or update Tenant A's trip stop -> 404
        $authB = $this->flushHeaders()->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'iso-b@taza.test',
            'password' => 'IsoPass!2',
        ])->assertOk();
        $tokenB = (string) $authB->json('data.driver_token');

        $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$tokenB)
            ->post("/api/v1/driver-pwa/orders/{$orderAId}/proof-photo", [
                'photo' => UploadedFile::fake()->image('hack.jpg', 200, 200),
            ])->assertStatus(404);

        $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$tokenB)
            ->postJson("/api/v1/driver-pwa/trips/{$tripAId}/stops/{$stopAId}/status", [
                'status' => 'completed',
            ])->assertStatus(404);
    }

    public function test_rider_tip_quote_checkout_wallet_debit_driver_bonus_ledger_and_store_pickup_flag(): void
    {
        $ctx = $this->bootstrapStore('taza-tip', true, true);
        $tenantId = $ctx['tenant_id'];
        $store = $ctx['store'];
        $slug = $ctx['slug'];

        // 1. publicStore always exposes enable_store_pickup = false (F-27: consumer storefront is delivery-only)
        $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.enable_store_pickup', false)
            ->assertJsonPath('data.wallet_tender_enabled', true);

        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['themeConfig']['enableStorePickupToggle'] = true;
        $store->update(['settings' => $settings]);

        $this->getJson("/api/v1/public/stores/{$slug}")
            ->assertOk()
            ->assertJsonPath('data.enable_store_pickup', false);

        // 2. Cart quote: tip_paise = 2000 adds ₹20 untaxed to grand_total_paise; pickup forces tip_paise = 0
        $baseQuote = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]], // 10000 + 3000 delivery = 13000
            'pincode' => '560038',
            'fulfillment_type' => 'delivery',
        ])->assertOk();
        $baseGrandTotal = (int) $baseQuote->json('data.grand_total_paise');
        $baseTax = (int) $baseQuote->json('data.tax_paise');
        $baseQuote->assertJsonPath('data.tip_paise', 0);

        $tippedQuote = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]],
            'pincode' => '560038',
            'fulfillment_type' => 'delivery',
            'tip_paise' => 2000,
        ])->assertOk();
        $tippedQuote->assertJsonPath('data.tip_paise', 2000)
            ->assertJsonPath('data.tax_paise', $baseTax)
            ->assertJsonPath('data.grand_total_paise', $baseGrandTotal + 2000);

        $pickupQuote = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]],
            'pincode' => '560038',
            'fulfillment_type' => 'pickup',
            'tip_paise' => 2000,
        ])->assertOk();
        $pickupQuote->assertJsonPath('data.tip_paise', 0)
            ->assertJsonPath('data.delivery_fee_paise', 0);

        // Validation guards max tip_paise (50000) & min (0)
        $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
            'tip_paise' => 50001,
        ])->assertStatus(422);

        // 3. Checkout with wallet + tip_paise = 2000 persists orders.tip_paise, includes it in total_paise & wallet debit
        $cust = $this->signInStorefrontCustomer($slug, '9876507777', 'Devika Tip');
        $startingWalletPaise = 25000;
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $cust, $startingWalletPaise): void {
            app(CustomerWalletService::class)->credit($tenantId, $cust['customer_id'], $startingWalletPaise, ['source' => 'topup']);
        });

        $checkoutRes = $this->flushHeaders()->withHeader('Authorization', 'Bearer '.$cust['token'])
            ->postJson("/api/v1/public/stores/{$slug}/checkout", [
                'customer_name' => 'Devika Tip',
                'customer_phone' => '9876507777',
                'fulfillment' => 'delivery',
                'payment_method' => 'store_wallet',
                'pincode' => '560038',
                'address' => '100 Feet Road, Indiranagar',
                'tip_paise' => 2000,
                'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 2]],
            ])->assertCreated();

        $orderId = (string) $checkoutRes->json('data.id');
        $orderNumber = (string) $checkoutRes->json('data.number');
        $trackingToken = (string) $checkoutRes->json('data.tracking_token');
        $expectedGrandTotal = $baseGrandTotal + 2000;

        $checkoutRes->assertJsonPath('data.tip_paise', 2000)
            ->assertJsonPath('data.total_paise', $expectedGrandTotal)
            ->assertJsonPath('data.payment_method', 'wallet')
            ->assertJsonPath('data.payment_status', 'captured');

        $dbOrder = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => DB::table('orders')->where('id', $orderId)->first()
        );
        $this->assertNotNull($dbOrder);
        $this->assertSame(2000, (int) $dbOrder->tip_paise);
        $this->assertSame($expectedGrandTotal, (int) $dbOrder->total_paise);

        // Exact wallet balance debit matches total_paise (including ₹20 untaxed tip)
        $walletAfter = app(TenantContext::class)->actingAsTenant(
            $tenantId,
            fn () => app(CustomerWalletService::class)->balancePaise($tenantId, $cust['customer_id'])
        );
        $this->assertSame($startingWalletPaise - $expectedGrandTotal, $walletAfter);

        // If auto-invoiced on wallet capture, invoice total === order total with zero round_off drift
        if (! empty($dbOrder->sale_id)) {
            $saleRow = app(TenantContext::class)->actingAsTenant(
                $tenantId,
                fn () => DB::table('sales')->where('id', $dbOrder->sale_id)->first()
            );
            $this->assertNotNull($saleRow);
            $this->assertSame($expectedGrandTotal, (int) $saleRow->total_paise);
            $this->assertSame(0, (int) $saleRow->round_off_paise);
        }

        // 4. Driver completes delivery via OTP -> 2000 paise credited as 'bonus' in rider_earnings_ledger!
        $this->flushHeaders();
        $this->signInOwner($ctx['owner'], $tenantId, (string) $store->id);

        $driverRes = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Kiran Tip Rider',
            'phone' => '9845077777',
            'email' => 'kiran-tip@taza.test',
            'pin' => 'TipPass!1',
            'vehicle_type' => 'Scooter',
        ])->assertCreated();

        $authRes = $this->flushHeaders()->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'kiran-tip@taza.test',
            'password' => 'TipPass!1',
        ])->assertOk();
        $driverToken = (string) $authRes->json('data.driver_token');

        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($orderId): void {
            DB::table('orders')->where('id', $orderId)->update(['status' => 'ready', 'updated_at' => now()]);
        });

        $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/accept")
            ->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", ['status' => 'out_for_delivery'])
            ->assertOk();

        $trackRes = $this->flushHeaders()->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $trackRes->assertJsonPath('data.tip_paise', 2000);
        $otp = (string) $trackRes->json('data.delivery_otp_hint');
        $this->assertMatchesRegularExpression('/^\d{6}$/', $otp);

        $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'delivered',
                'otp' => $otp,
            ])->assertOk()
            ->assertJsonPath('data.status', 'delivered');

        // Re-submitting delivered is rejected as terminal & does NOT double-credit the tip bonus
        $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'delivered',
                'otp' => $otp,
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.terminal_order');

        $ledgerRes = $this->withHeader('Authorization', 'Bearer '.$driverToken)
            ->getJson('/api/v1/driver-pwa/ledger')
            ->assertOk();

        $ledgerRes->assertJsonPath('data.summary.delivery_fees_paise', 3000)
            ->assertJsonPath('data.summary.bonus_paise', 2000)
            ->assertJsonPath('data.summary.total_earned_paise', 5000);

        $bonusEntries = collect($ledgerRes->json('data.entries'))
            ->where('entry_type', 'bonus')
            ->values();
        $this->assertCount(1, $bonusEntries);
        $this->assertSame(2000, (int) $bonusEntries[0]['amount_paise']);
        $this->assertSame('100% customer delivery tip', (string) $bonusEntries[0]['notes']);
        $this->assertSame($orderId, (string) $bonusEntries[0]['order_id']);
        $this->assertNotEmpty($driverRes->json('data.id'));
    }
}
