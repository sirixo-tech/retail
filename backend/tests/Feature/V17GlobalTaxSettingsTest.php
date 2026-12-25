<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantScope;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class V17GlobalTaxSettingsTest extends TestCase
{
    use RefreshDatabase;

    private function catalog(string $table): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$table : 'catalog_'.$table;
    }

    /**
     * Provision a single-store workspace with open POS shift, paired Kiosk Sanctum token,
     * enabled online storefront, and an active catalog item.
     *
     * @return array{
     *     tenant_id: string,
     *     store: Store,
     *     slug: string,
     *     owner: User,
     *     owner_token: string,
     *     kiosk_token: string,
     *     counter_id: string,
     *     shift_id: string,
     *     price_list_id: string
     * }
     */
    private function bootWorkspace(string $slug, array $storeOverrides = []): array
    {
        $this->seed(DatabaseSeeder::class);

        $email = "owner+{$slug}@selfx.test";
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Store Owner',
            'email' => $email,
            'password' => 'SecretPass@123',
            'business_name' => Str::title(str_replace('-', ' ', $slug)),
            'legal_name' => Str::title(str_replace('-', ' ', $slug)).' Pvt Ltd',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
            'cycle' => 'monthly',
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);
        $ownerToken = $owner->createToken('owner', ['*', 'tenant:'.$tenant->id], now()->addDay())->plainTextToken;

        $store = Store::withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenant->id)
            ->firstOrFail();

        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['receipt_footer'] = 'Keep this bill safe';
        $settings['online_store']['basics']['enabled'] = true;
        $settings['online_store']['basics']['storeName'] = Str::title(str_replace('-', ' ', $slug));
        $settings['online_store']['shipping']['deliveryFee'] = 0;
        $settings['online_store']['shipping']['freeDeliveryAbove'] = 0;
        $settings['online_store']['shipping']['minOrderAmount'] = 0;
        $settings['online_store']['basics']['minOrderAmount'] = 0;
        $settings['online_store']['delivery']['requireOtp'] = false;

        $store->update(array_merge([
            'public_slug' => $slug,
            'gstin' => '29AABCS1429B1Z5',
            'state_code' => '29',
            'state' => 'Karnataka',
            'city' => 'Bengaluru',
            'pincode' => '560038',
            'gst_pricing_mode' => 'inclusive',
            'default_gst_bps' => 500,
            'round_to_rupee' => false,
            'is_composition_dealer' => false,
            'accepts_online_orders' => true,
            'settings' => $settings,
        ], $storeOverrides));

        TenantSettings::merge((string) $tenant->id, [
            'ecommerce_enabled' => true,
        ]);

        // Enable COD for online checkout tests
        DB::table('payment_gateways')->updateOrInsert(
            ['store_id' => $store->id, 'provider' => 'cod'],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'status' => 'active',
                'mode' => 'live',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );

        // Ensure store is open 24x7 for kiosk & online orders
        $storeFresh = $store->fresh();
        $stSettings = is_array($storeFresh->settings) ? $storeFresh->settings : [];
        $stSettings['availability'] = [
            'is_open' => true,
            'enforce_weekly_schedule' => false,
        ];
        $storeFresh->update(['settings' => $stSettings]);

        // Ensure POS counter + open shift
        $counterId = (string) DB::table('counters')
            ->where('store_id', $store->id)
            ->where(fn ($q) => $q->whereNull('kind')->orWhere('kind', 'pos'))
            ->value('id');
        if ($counterId === '') {
            $counterId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'name' => 'Counter 1',
                'code' => 'POS-1',
                'kind' => 'pos',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => $counterId,
            'user_id' => $owner->id,
            'status' => 'open',
            'opening_cash_paise' => 10000,
            'opened_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Create & pair Kiosk terminal to test real `/api/v1/kiosk/*` endpoints
        $kioskRes = $this->withOwnerHeaders($ownerToken, (string) $tenant->id, (string) $store->id)
            ->postJson("/api/v1/stores/{$store->id}/terminals", [
                'name' => 'Kiosk 1',
                'code' => 'K1',
                'kind' => 'kiosk',
                'pin' => '1234',
            ])
            ->assertCreated();
        $kioskId = (string) $kioskRes->json('data.id');
        $pairRes = $this->withOwnerHeaders($ownerToken, (string) $tenant->id, (string) $store->id)
            ->postJson("/api/v1/stores/{$store->id}/terminals/{$kioskId}/pair", [])
            ->assertOk();
        $claimRes = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairRes->json('data.raw_code'),
            'device_name' => 'Lobby Kiosk',
        ])->assertCreated();
        $kioskToken = (string) $claimRes->json('data.token');

        $priceListId = (string) (DB::table('price_lists')->where('tenant_id', $tenant->id)->value('id') ?: '');
        if ($priceListId === '') {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenant->id,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return [
            'tenant_id' => (string) $tenant->id,
            'store' => $store->fresh(),
            'slug' => $slug,
            'owner' => $owner,
            'owner_token' => $ownerToken,
            'kiosk_token' => $kioskToken,
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
            'price_list_id' => $priceListId,
        ];
    }

    private function withOwnerHeaders(string $token, string $tenantId, string $storeId): self
    {
        return $this->withHeaders([
            'Authorization' => 'Bearer '.$token,
            'X-Tenant-Id' => $tenantId,
            'X-Store-Id' => $storeId,
            'Accept' => 'application/json',
        ]);
    }

    private function createItem(array $ws, int $pricePaise, ?int $gstBps = 1800, ?int $cessBps = 0, ?string $masterProductId = null): string
    {
        $itemId = (string) Str::uuid7();
        $sku = 'V17-'.strtoupper(Str::random(6));
        $now = now();

        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $ws['tenant_id'],
            'store_id' => (string) $ws['store']->id,
            'master_product_id' => $masterProductId,
            'sku' => $sku,
            'name_override' => 'Item '.$sku,
            'gst_bps' => $gstBps,
            'cess_bps' => $cessBps,
            'hsn_code' => '2106',
            'cost_paise' => (int) round($pricePaise * 0.6),
            'status' => 'active',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'details' => json_encode(['kiosk_visible' => true]),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'price_list_id' => $ws['price_list_id'],
            'store_item_id' => $itemId,
            'selling_price_paise' => $pricePaise,
            'mrp_paise' => $pricePaise,
            'starts_at' => $now->copy()->subDay(),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => (string) $ws['store']->id,
            'store_item_id' => $itemId,
            'on_hand' => 100,
            'reserved' => 0,
            'updated_at' => $now,
        ]);

        return $itemId;
    }

    public function test_saving_and_hydrating_global_tax_settings_across_receipt_pos_storefront_and_kiosk(): void
    {
        $ws = $this->bootWorkspace('v17-tax-hydration');
        $storeId = (string) $ws['store']->id;

        // 1. Backwards-compatible defaults before any tax config is saved
        $initial = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->getJson("/api/v1/stores/{$storeId}/receipt")
            ->assertOk();

        $this->assertTrue($initial->json('data.tax_enabled'));
        $this->assertSame('per_product', $initial->json('data.tax_scope'));
        $this->assertSame([], $initial->json('data.global_tax_rates'));
        $this->assertSame('inclusive', $initial->json('data.gst_pricing_mode'));
        $this->assertSame(500, $initial->json('data.default_gst_bps'));
        $this->assertSame('Keep this bill safe', $initial->json('data.receipt_footer'));

        // 2. Save global tax configuration via PUT /api/v1/stores/{store}/receipt
        $saveRes = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_enabled' => true,
                'tax_scope' => 'global',
                'global_tax_rates' => [
                    ['name' => 'CGST', 'rate_bps' => 250, 'mode' => 'inclusive'],
                    ['name' => 'SGST', 'rate_percent' => 2.5, 'mode' => 'inclusive'],
                ],
            ])
            ->assertOk();

        $this->assertTrue($saveRes->json('data.tax_enabled'));
        $this->assertSame('global', $saveRes->json('data.tax_scope'));
        $this->assertCount(2, $saveRes->json('data.global_tax_rates'));
        $this->assertSame('CGST', $saveRes->json('data.global_tax_rates.0.name'));
        $this->assertSame(250, $saveRes->json('data.global_tax_rates.0.rate_bps'));
        $this->assertSame(250, $saveRes->json('data.global_tax_rates.1.rate_bps'));
        // Existing unrelated stores.settings keys must never be clobbered
        $this->assertSame('Keep this bill safe', $saveRes->json('data.receipt_footer'));

        // 3. Re-hydrate via GET /api/v1/stores/{store}/receipt
        $reloaded = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->getJson("/api/v1/stores/{$storeId}/receipt")
            ->assertOk();
        $this->assertTrue($reloaded->json('data.tax_config.tax_enabled'));
        $this->assertSame('global', $reloaded->json('data.tax_config.tax_scope'));
        $this->assertSame(250, $reloaded->json('data.tax_config.global_tax_rates.0.rate_bps'));
        $this->assertSame('29', $reloaded->json('data.state_code'));

        // 4. Verify POS Bootstrap exposes global tax config
        $posBootstrap = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->getJson("/api/v1/stores/{$storeId}/pos-bootstrap")
            ->assertOk();
        $this->assertTrue($posBootstrap->json('data.store.tax_enabled'));
        $this->assertSame('global', $posBootstrap->json('data.store.tax_scope'));
        $this->assertCount(2, $posBootstrap->json('data.store.global_tax_rates'));

        // 5. Verify Public Storefront exposes global tax config
        $publicStore = $this->getJson("/api/v1/public/stores/{$ws['slug']}")
            ->assertOk();
        $this->assertTrue($publicStore->json('data.tax_enabled'));
        $this->assertSame('global', $publicStore->json('data.tax_scope'));
        $this->assertCount(2, $publicStore->json('data.global_tax_rates'));

        // 6. Verify Kiosk Bootstrap exposes global tax config
        $kioskBootstrap = $this->withHeader('Authorization', 'Bearer '.$ws['kiosk_token'])
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $this->assertTrue($kioskBootstrap->json('data.store.tax_enabled'));
        $this->assertSame('global', $kioskBootstrap->json('data.store.tax_scope'));
        $this->assertCount(2, $kioskBootstrap->json('data.store.global_tax_rates'));

        // 7. Validation guards
        $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_scope' => 'invalid_mode',
            ])
            ->assertStatus(422);

        $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_scope' => 'global',
                'global_tax_rates' => [
                    ['name' => 'Too High', 'rate_bps' => 15000, 'mode' => 'exclusive'],
                ],
            ])
            ->assertStatus(422);
    }

    public function test_tax_disabled_produces_zero_tax_across_pos_online_store_and_kiosk(): void
    {
        $ws = $this->bootWorkspace('v17-tax-disabled');
        $storeId = (string) $ws['store']->id;
        // Item has 18% GST + 12% Cess at catalog level — must all become 0 when tax_enabled=false
        $itemId = $this->createItem($ws, 10000, 1800, 1200);

        $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_enabled' => false,
                'tax_scope' => 'per_product',
            ])
            ->assertOk();

        // 1. POS Quote
        $posQuote = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->postJson("/api/v1/stores/{$storeId}/pos/quote", [
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])
            ->assertOk();
        $this->assertSame(0, $posQuote->json('data.cgst_paise'));
        $this->assertSame(0, $posQuote->json('data.sgst_paise'));
        $this->assertSame(0, $posQuote->json('data.igst_paise'));
        $this->assertSame(0, $posQuote->json('data.cess_paise'));
        $this->assertSame(10000, $posQuote->json('data.taxable_paise'));
        $this->assertSame(10000, $posQuote->json('data.total_paise'));

        // 2. POS Sale
        $posSale = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/stores/{$storeId}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'counter_id' => $ws['counter_id'],
                'cash_tender_paise' => 10000,
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])
            ->assertCreated();
        $this->assertSame(0, $posSale->json('data.cgst_paise'));
        $this->assertSame(0, $posSale->json('data.sgst_paise'));
        $this->assertSame(0, $posSale->json('data.igst_paise'));
        $this->assertSame(0, $posSale->json('data.cess_paise'));
        $this->assertSame(10000, $posSale->json('data.total_paise'));
        $this->assertSame(10000, (int) DB::table('sales')->where('id', $posSale->json('data.id'))->value('subtotal_paise'));

        // 3. Online Store Quote
        $onlineQuote = $this->postJson("/api/v1/public/stores/{$ws['slug']}/cart/quote", [
            'fulfillment' => 'delivery',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertOk();
        $this->assertSame(0, $onlineQuote->json('data.cgst_paise'));
        $this->assertSame(0, $onlineQuote->json('data.sgst_paise'));
        $this->assertSame(0, $onlineQuote->json('data.igst_paise'));
        $this->assertSame(0, $onlineQuote->json('data.cess_paise'));
        $this->assertSame(0, $onlineQuote->json('data.tax_paise'));
        $this->assertSame(10000, $onlineQuote->json('data.grand_total_paise'));

        // 4. Online Store Checkout
        $checkout = $this->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/public/stores/{$ws['slug']}/checkout", [
                'customer_name' => 'Asha Rao',
                'customer_phone' => '9876543210',
                'fulfillment' => 'delivery',
                'pincode' => '560038',
                'address' => '12 MG Road, Bengaluru',
                'payment_method' => 'cod',
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])
            ->assertCreated();
        $orderId = (string) ($checkout->json('data.id') ?? $checkout->json('data.order.id'));
        $orderRow = DB::table('orders')->where('id', $orderId)->first();
        $this->assertNotNull($orderRow);
        $this->assertSame(10000, (int) $orderRow->total_paise);
        $snap = json_decode((string) $orderRow->address_snapshot, true) ?: [];
        $this->assertSame(0, (int) ($snap['cgst_paise'] ?? 0));
        $this->assertSame(0, (int) ($snap['sgst_paise'] ?? 0));
        $this->assertSame(0, (int) ($snap['igst_paise'] ?? 0));
        $this->assertSame(0, (int) ($snap['cess_paise'] ?? 0));

        // 5. Kiosk Quote
        $kioskQuote = $this->withHeader('Authorization', 'Bearer '.$ws['kiosk_token'])
            ->postJson('/api/v1/kiosk/cart/quote', [
                'carry_bag' => false,
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])
            ->assertOk();
        $this->assertFalse($kioskQuote->json('data.tax_enabled'));
        $this->assertSame(0, $kioskQuote->json('data.tax_paise'));
        $this->assertSame(0, $kioskQuote->json('data.cgst_paise'));
        $this->assertSame(0, $kioskQuote->json('data.sgst_paise'));
        $this->assertSame(10000, $kioskQuote->json('data.total_paise'));

        // 6. Kiosk Order
        $kioskOrder = $this->withHeader('Authorization', 'Bearer '.$ws['kiosk_token'])
            ->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson('/api/v1/kiosk/orders', [
                'payment_method' => 'upi_qr',
                'payment_captured' => true,
                'transaction_id' => 'KSK-TXN-'.Str::random(8),
                'carry_bag' => false,
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])
            ->assertCreated();
        $this->assertSame(0, $kioskOrder->json('data.kiosk_receipt.tax_paise'));
        $this->assertSame(10000, $kioskOrder->json('data.kiosk_receipt.total_paise'));
    }

    public function test_global_tax_inclusive_and_exclusive_override_product_gst_across_all_channels_and_convert_interstate_to_igst(): void
    {
        $ws = $this->bootWorkspace('v17-global-tax-parity');
        $storeId = (string) $ws['store']->id;
        // Product carries 18% GST at product level — global 5% (CGST 2.5% + SGST 2.5%) must override it everywhere!
        $inclusiveItemId = $this->createItem($ws, 10500, 1800, 0);
        $exclusiveItemId = $this->createItem($ws, 10000, 1800, 0);

        // =========================================================================
        // A. Global 5% (CGST 2.5% + SGST 2.5%) — INCLUSIVE across POS, Online, Kiosk
        // =========================================================================
        $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_enabled' => true,
                'tax_scope' => 'global',
                'global_tax_rates' => [
                    ['name' => 'CGST', 'rate_bps' => 250, 'mode' => 'inclusive'],
                    ['name' => 'SGST', 'rate_bps' => 250, 'mode' => 'inclusive'],
                ],
            ])
            ->assertOk();

        // POS Quote (Inclusive)
        $posQuoteInc = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->postJson("/api/v1/stores/{$storeId}/pos/quote", [
                'lines' => [['store_item_id' => $inclusiveItemId, 'qty' => 1]],
            ])
            ->assertOk();
        $this->assertSame(10000, $posQuoteInc->json('data.taxable_paise'));
        $this->assertSame(250, $posQuoteInc->json('data.cgst_paise'));
        $this->assertSame(250, $posQuoteInc->json('data.sgst_paise'));
        $this->assertSame(0, $posQuoteInc->json('data.igst_paise'));
        $this->assertSame(10500, $posQuoteInc->json('data.total_paise'));

        // POS Sale (Inclusive)
        $posSaleInc = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/stores/{$storeId}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'counter_id' => $ws['counter_id'],
                'cash_tender_paise' => 10500,
                'lines' => [['store_item_id' => $inclusiveItemId, 'qty' => 1]],
            ])
            ->assertCreated();
        $this->assertSame(250, $posSaleInc->json('data.cgst_paise'));
        $this->assertSame(250, $posSaleInc->json('data.sgst_paise'));
        $this->assertSame(10500, $posSaleInc->json('data.total_paise'));
        $this->assertSame(10000, (int) DB::table('sales')->where('id', $posSaleInc->json('data.id'))->value('subtotal_paise'));

        // Online Store Quote (Inclusive)
        $onlineQuoteInc = $this->postJson("/api/v1/public/stores/{$ws['slug']}/cart/quote", [
            'fulfillment' => 'delivery',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $inclusiveItemId, 'qty' => 1]],
        ])->assertOk();
        $this->assertSame(250, $onlineQuoteInc->json('data.cgst_paise'));
        $this->assertSame(250, $onlineQuoteInc->json('data.sgst_paise'));
        $this->assertSame(0, $onlineQuoteInc->json('data.igst_paise'));
        $this->assertSame(10500, $onlineQuoteInc->json('data.grand_total_paise'));

        // Kiosk Quote (Inclusive)
        $kioskQuoteInc = $this->withHeader('Authorization', 'Bearer '.$ws['kiosk_token'])
            ->postJson('/api/v1/kiosk/cart/quote', [
                'carry_bag' => false,
                'lines' => [['store_item_id' => $inclusiveItemId, 'qty' => 1]],
            ])
            ->assertOk();
        $this->assertSame('global', $kioskQuoteInc->json('data.tax_scope'));
        $this->assertSame(10000, $kioskQuoteInc->json('data.taxable_subtotal_paise'));
        $this->assertSame(250, $kioskQuoteInc->json('data.cgst_paise'));
        $this->assertSame(250, $kioskQuoteInc->json('data.sgst_paise'));
        $this->assertSame(500, $kioskQuoteInc->json('data.tax_paise'));
        $this->assertSame(10500, $kioskQuoteInc->json('data.total_paise'));

        // Kiosk Order (Inclusive)
        $kioskOrderInc = $this->withHeader('Authorization', 'Bearer '.$ws['kiosk_token'])
            ->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson('/api/v1/kiosk/orders', [
                'payment_method' => 'upi_qr',
                'payment_captured' => true,
                'transaction_id' => 'KSK-INC-'.Str::random(8),
                'carry_bag' => false,
                'lines' => [['store_item_id' => $inclusiveItemId, 'qty' => 1]],
            ])
            ->assertCreated();
        $this->assertSame(500, $kioskOrderInc->json('data.kiosk_receipt.tax_paise'));
        $this->assertSame(10500, $kioskOrderInc->json('data.kiosk_receipt.total_paise'));

        // =========================================================================
        // B. Global 5% (CGST 2.5% + SGST 2.5%) — EXCLUSIVE across POS, Online, Kiosk
        // =========================================================================
        $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_enabled' => true,
                'tax_scope' => 'global',
                'global_tax_rates' => [
                    ['name' => 'CGST', 'rate_bps' => 250, 'mode' => 'exclusive'],
                    ['name' => 'SGST', 'rate_bps' => 250, 'mode' => 'exclusive'],
                ],
            ])
            ->assertOk();

        // POS Quote (Exclusive)
        $posQuoteExc = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->postJson("/api/v1/stores/{$storeId}/pos/quote", [
                'lines' => [['store_item_id' => $exclusiveItemId, 'qty' => 1]],
            ])
            ->assertOk();
        $this->assertSame('exclusive', $posQuoteExc->json('data.gst_pricing_mode'));
        $this->assertSame(10000, $posQuoteExc->json('data.taxable_paise'));
        $this->assertSame(250, $posQuoteExc->json('data.cgst_paise'));
        $this->assertSame(250, $posQuoteExc->json('data.sgst_paise'));
        $this->assertSame(0, $posQuoteExc->json('data.igst_paise'));
        $this->assertSame(10500, $posQuoteExc->json('data.total_paise'));

        // POS Sale (Exclusive)
        $posSaleExc = $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/stores/{$storeId}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'counter_id' => $ws['counter_id'],
                'cash_tender_paise' => 10500,
                'lines' => [['store_item_id' => $exclusiveItemId, 'qty' => 1]],
            ])
            ->assertCreated();
        $this->assertSame(250, $posSaleExc->json('data.cgst_paise'));
        $this->assertSame(250, $posSaleExc->json('data.sgst_paise'));
        $this->assertSame(10500, $posSaleExc->json('data.total_paise'));
        $this->assertSame(10000, (int) DB::table('sales')->where('id', $posSaleExc->json('data.id'))->value('subtotal_paise'));

        // Online Store Quote (Exclusive)
        $onlineQuoteExc = $this->postJson("/api/v1/public/stores/{$ws['slug']}/cart/quote", [
            'fulfillment' => 'delivery',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $exclusiveItemId, 'qty' => 1]],
        ])->assertOk();
        $this->assertSame(250, $onlineQuoteExc->json('data.cgst_paise'));
        $this->assertSame(250, $onlineQuoteExc->json('data.sgst_paise'));
        $this->assertSame(0, $onlineQuoteExc->json('data.igst_paise'));
        $this->assertSame(10500, $onlineQuoteExc->json('data.grand_total_paise'));

        // Online Store Checkout (Exclusive)
        $onlineCheckoutExc = $this->withHeader('Idempotency-Key', (string) Str::uuid7())
            ->postJson("/api/v1/public/stores/{$ws['slug']}/checkout", [
                'customer_name' => 'Vikram Patel',
                'customer_phone' => '9876543211',
                'fulfillment' => 'delivery',
                'pincode' => '560038',
                'address' => '22 Indiranagar, Bengaluru',
                'payment_method' => 'cod',
                'lines' => [['store_item_id' => $exclusiveItemId, 'qty' => 1]],
            ])
            ->assertCreated();
        $excOrderId = (string) ($onlineCheckoutExc->json('data.id') ?? $onlineCheckoutExc->json('data.order.id'));
        $excOrder = DB::table('orders')->where('id', $excOrderId)->first();
        $this->assertSame(10500, (int) $excOrder->total_paise);

        // Kiosk Quote (Exclusive)
        $kioskQuoteExc = $this->withHeader('Authorization', 'Bearer '.$ws['kiosk_token'])
            ->postJson('/api/v1/kiosk/cart/quote', [
                'carry_bag' => false,
                'lines' => [['store_item_id' => $exclusiveItemId, 'qty' => 1]],
            ])
            ->assertOk();
        $this->assertSame(10000, $kioskQuoteExc->json('data.taxable_subtotal_paise'));
        $this->assertSame(250, $kioskQuoteExc->json('data.cgst_paise'));
        $this->assertSame(250, $kioskQuoteExc->json('data.sgst_paise'));
        $this->assertSame(500, $kioskQuoteExc->json('data.tax_paise'));
        $this->assertSame(10500, $kioskQuoteExc->json('data.total_paise'));

        // =========================================================================
        // C. Inter-State Buyer (Maharashtra 27 vs Store Karnataka 29) -> IGST 5%
        // =========================================================================
        $interstateQuote = $this->postJson("/api/v1/public/stores/{$ws['slug']}/cart/quote", [
            'fulfillment' => 'delivery',
            'pincode' => '400001',
            'state_code' => '27',
            'buyer_state' => '27',
            'buyer_gstin' => '27AABCU9603R1ZM',
            'lines' => [['store_item_id' => $exclusiveItemId, 'qty' => 1]],
        ])->assertOk();
        $this->assertSame(0, $interstateQuote->json('data.cgst_paise'));
        $this->assertSame(0, $interstateQuote->json('data.sgst_paise'));
        $this->assertSame(500, $interstateQuote->json('data.igst_paise'));
        $this->assertSame(10500, $interstateQuote->json('data.grand_total_paise'));

        // Verify direct OrderTaxCalculator inter-state breakdown collapses CGST+SGST -> IGST
        $storeFresh = $ws['store']->fresh();
        $calcInterstate = app(OrderTaxCalculator::class)->calculate(
            store: $storeFresh,
            lines: [['qty' => 1, 'unit_price_paise' => 10000]],
            buyerState: '27',
        );
        $this->assertTrue($calcInterstate['is_interstate']);
        $this->assertSame(0, $calcInterstate['cgst_paise']);
        $this->assertSame(0, $calcInterstate['sgst_paise']);
        $this->assertSame(500, $calcInterstate['igst_paise']);
        $this->assertSame('IGST', $calcInterstate['tax_breakdown'][0]['name']);
        $this->assertSame(500, $calcInterstate['tax_breakdown'][0]['rate_bps']);
        $this->assertSame(500, $calcInterstate['tax_breakdown'][0]['amount_paise']);

        // =========================================================================
        // D. Custom Tax Name (VAT 5%) + Cess (Municipal Cess 1%) + D5 Symmetric Split
        // =========================================================================
        $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_enabled' => true,
                'tax_scope' => 'global',
                'global_tax_rates' => [
                    ['name' => 'VAT', 'rate_bps' => 500, 'mode' => 'exclusive'],
                    ['name' => 'Municipal Cess', 'rate_bps' => 100, 'mode' => 'exclusive'],
                ],
            ])
            ->assertOk();

        $storeCustom = $ws['store']->fresh();
        // Intra-state with odd-paise raw tax (10100 * 5% = 505 paise -> D5 symmetric 253 + 253 + round_off -1)
        $customIntra = app(OrderTaxCalculator::class)->calculate(
            store: $storeCustom,
            lines: [['qty' => 1, 'unit_price_paise' => 10100]],
            buyerState: '29',
        );
        $this->assertSame($customIntra['cgst_paise'], $customIntra['sgst_paise'], 'Decision D5 symmetric cgst == sgst must hold for custom global tax');
        $this->assertSame(253, $customIntra['cgst_paise']);
        $this->assertSame(253, $customIntra['sgst_paise']);
        $this->assertSame(0, $customIntra['igst_paise']);
        $this->assertSame(101, $customIntra['cess_paise']);
        $this->assertSame(-1, $customIntra['round_off_paise']);

        // Inter-state custom tax maps to IGST + Cess
        $customInter = app(OrderTaxCalculator::class)->calculate(
            store: $storeCustom,
            lines: [['qty' => 1, 'unit_price_paise' => 10000]],
            buyerState: '27',
        );
        $this->assertSame(0, $customInter['cgst_paise']);
        $this->assertSame(0, $customInter['sgst_paise']);
        $this->assertSame(500, $customInter['igst_paise']);
        $this->assertSame(100, $customInter['cess_paise']);
        $this->assertSame(10600, $customInter['grand_total_paise']);
    }

    public function test_per_product_scope_preserves_item_catalog_and_store_default_precedence(): void
    {
        $ws = $this->bootWorkspace('v17-per-product-precedence', [
            'gst_pricing_mode' => 'exclusive',
            'default_gst_bps' => 1200,
        ]);
        $storeId = (string) $ws['store']->id;

        // Even if global_tax_rates are stored, tax_scope='per_product' must ignore them and keep classic cascade!
        $this->withOwnerHeaders($ws['owner_token'], $ws['tenant_id'], $storeId)
            ->putJson("/api/v1/stores/{$storeId}/receipt", [
                'tax_enabled' => true,
                'tax_scope' => 'per_product',
                'global_tax_rates' => [
                    ['name' => 'CGST', 'rate_bps' => 250, 'mode' => 'exclusive'],
                    ['name' => 'SGST', 'rate_bps' => 250, 'mode' => 'exclusive'],
                ],
                'gst_pricing_mode' => 'exclusive',
                'default_gst_bps' => 1200,
            ])
            ->assertOk();

        // Create catalog tax_class (5% = 500 bps) and master product pointing to it
        $taxClassId = (string) Str::uuid7();
        DB::table($this->catalog('tax_classes'))->insert([
            'id' => $taxClassId,
            'name' => 'Tea 5%',
            'hsn' => '0902',
            'gst_bps' => 500,
            'cess_bps' => 0,
            'effective_from' => now()->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $masterId = (string) Str::uuid7();
        DB::table($this->catalog('products'))->insert([
            'id' => $masterId,
            'name' => 'Assam Tea 500g',
            'tax_class_id' => $taxClassId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $exemptItem = $this->createItem($ws, 10000, 0, 0);
        $soapItem = $this->createItem($ws, 10000, 1800, 0);
        $catalogItem = $this->createItem($ws, 10000, null, 0, $masterId);
        $defaultFallbackItem = $this->createItem($ws, 10000, null, 0, null);

        $storeFresh = $ws['store']->fresh();
        $items = DB::table('store_items')
            ->whereIn('id', [$exemptItem, $soapItem, $catalogItem, $defaultFallbackItem])
            ->get()
            ->keyBy('id');

        $calc = app(OrderTaxCalculator::class)->calculate(
            store: $storeFresh,
            lines: [
                ['item' => $items[$exemptItem], 'qty' => 1, 'unit_price_paise' => 10000],
                ['item' => $items[$soapItem], 'qty' => 1, 'unit_price_paise' => 10000],
                ['item' => $items[$catalogItem], 'qty' => 1, 'unit_price_paise' => 10000],
                ['item' => $items[$defaultFallbackItem], 'qty' => 1, 'unit_price_paise' => 10000],
            ],
            buyerState: '29',
        );

        // Line 0: Explicit 0% item stays 0% (never overridden to store default 12%)
        $this->assertSame(0, $calc['lines'][0]['gst_bps']);
        $this->assertSame(0, $calc['lines'][0]['gst_paise']);

        // Line 1: Explicit 18% item stays 18% (900 CGST + 900 SGST)
        $this->assertSame(1800, $calc['lines'][1]['gst_bps']);
        $this->assertSame(900, $calc['lines'][1]['cgst_paise']);
        $this->assertSame(900, $calc['lines'][1]['sgst_paise']);

        // Line 2: Null item gst_bps inherits catalog tax_class 5% (250 CGST + 250 SGST)
        $this->assertSame(500, $calc['lines'][2]['gst_bps']);
        $this->assertSame(250, $calc['lines'][2]['cgst_paise']);
        $this->assertSame(250, $calc['lines'][2]['sgst_paise']);

        // Line 3: Null item gst_bps + no catalog tax_class falls back to store default 12% (600 CGST + 600 SGST)
        $this->assertSame(1200, $calc['lines'][3]['gst_bps']);
        $this->assertSame(600, $calc['lines'][3]['cgst_paise']);
        $this->assertSame(600, $calc['lines'][3]['sgst_paise']);

        // Totals: 40000 taxable + (0 + 1800 + 500 + 1200) = 43500
        $this->assertSame(40000, $calc['taxable_subtotal_paise']);
        $this->assertSame(1750, $calc['cgst_paise']);
        $this->assertSame(1750, $calc['sgst_paise']);
        $this->assertSame(43500, $calc['grand_total_paise']);
    }
}
