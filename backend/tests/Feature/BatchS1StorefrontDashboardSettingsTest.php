<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Support\BusinessModules;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class BatchS1StorefrontDashboardSettingsTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeSlug;

    private string $priceListId;

    private function bootTenant(string $slug = 's1retail', string $email = 'owner@s1retail.test'): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Surya Owner',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => 'S1 Retail Mart',
            'slug' => $slug,
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $store = Store::query()->withoutGlobalScopes()->whereHas('tenant', fn ($q) => $q->where('slug', $slug))->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;
        $this->storeSlug = (string) $store->public_slug;
        $this->priceListId = (string) (DB::table('price_lists')->where('tenant_id', $this->tenantId)->where('is_default', true)->value('id') ?: '');
        if ($this->priceListId === '') {
            $this->priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $this->priceListId,
                'tenant_id' => $this->tenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $email,
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();

        $this->changeRequiredPassword();
        $this->enableStorefront();
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function createStoreItem(
        string $sku,
        string $name,
        int $sellingPaise,
        int $costPaise = 0,
        float $onHand = 10.0,
        array $overrides = []
    ): StoreItem {
        $id = (string) Str::uuid7();
        $details = $overrides['details'] ?? [];

        DB::table('store_items')->insert([
            'id' => $id,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => $costPaise,
            'track_stock' => $overrides['track_stock'] ?? true,
            'online_visible' => $overrides['online_visible'] ?? true,
            'is_available' => $overrides['is_available'] ?? true,
            'reorder_point' => $overrides['reorder_point'] ?? 2,
            'details' => $details !== [] ? json_encode($details) : null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $id,
            'price_list_id' => $this->priceListId,
            'selling_price_paise' => $sellingPaise,
            'mrp_paise' => $sellingPaise + 1000,
            'starts_at' => now()->subDay(),
            'ends_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $this->storeId,
            'store_item_id' => $id,
            'on_hand' => $onHand,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return StoreItem::query()->withoutGlobalScopes()->findOrFail($id);
    }

    public function test_tracking_live_map_toggle_defaults_on_and_omits_maps_key_when_disabled(): void
    {
        $this->bootTenant();

        PlatformConfig::put([
            'maps' => [
                'api_key' => 'AIzaSySelfXTestMapsKey999',
            ],
        ]);

        // 1. Default ON in operating profile and public store payload
        $this->getJson('/api/v1/tenant/operating-profile')
            ->assertOk()
            ->assertJsonPath('data.show_tracking_live_map', true);

        $this->getJson("/api/v1/public/stores/{$this->storeSlug}")
            ->assertOk()
            ->assertJsonPath('data.show_tracking_live_map', true);

        // 2. Seed an online order and verify track endpoint exposes show_live_map = true and google_maps_api_key
        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-MAP-001',
            'status' => 'dispatched',
            'fulfillment' => 'delivery',
            'customer_name' => 'Asha Rider',
            'customer_phone' => '9876543210',
            'subtotal_paise' => 12000,
            'delivery_fee_paise' => 2000,
            'total_paise' => 14000,
            'payment_status' => 'captured',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/public/orders/track', [
            'number' => 'ORD-MAP-001',
            'phone' => '9876543210',
        ])->assertOk()
            ->assertJsonPath('data.store.show_live_map', true)
            ->assertJsonPath('data.store.google_maps_api_key', 'AIzaSySelfXTestMapsKey999');

        // 3. Toggle OFF via operating profile -> persisted under tenants.settings.profile.show_tracking_live_map
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'show_tracking_live_map' => false,
        ])->assertOk()
            ->assertJsonPath('data.show_tracking_live_map', false);

        $rawSettings = DB::table('tenants')->where('id', $this->tenantId)->value('settings');
        $decoded = is_string($rawSettings) ? json_decode($rawSettings, true) : (array) $rawSettings;
        $this->assertFalse($decoded['profile']['show_tracking_live_map']);

        // Public store reflects OFF
        $this->getJson("/api/v1/public/stores/{$this->storeSlug}")
            ->assertOk()
            ->assertJsonPath('data.show_tracking_live_map', false);

        // Tracking endpoint reflects OFF and strips google_maps_api_key (null)
        $this->postJson('/api/v1/public/orders/track', [
            'number' => 'ORD-MAP-001',
            'phone' => '9876543210',
        ])->assertOk()
            ->assertJsonPath('data.store.show_live_map', false)
            ->assertJsonPath('data.store.google_maps_api_key', null);

        // 4. Toggle back ON
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'show_tracking_live_map' => true,
        ])->assertOk()
            ->assertJsonPath('data.show_tracking_live_map', true);

        $this->postJson('/api/v1/public/orders/track', [
            'number' => 'ORD-MAP-001',
            'phone' => '9876543210',
        ])->assertOk()
            ->assertJsonPath('data.store.show_live_map', true)
            ->assertJsonPath('data.store.google_maps_api_key', 'AIzaSySelfXTestMapsKey999');
    }

    public function test_dashboard_date_range_scopes_pos_and_online_metrics_and_handles_presets_and_long_spans(): void
    {
        $this->bootTenant();

        $tz = 'Asia/Kolkata';
        $appTz = (string) config('app.timezone', 'UTC');
        DB::table('tenants')->where('id', $this->tenantId)->update(['timezone' => $tz]);

        $rice = $this->createStoreItem('DASH-RICE', 'Aged Basmati', 10000, 4000, 15.0);
        $honey = $this->createStoreItem('DASH-HONEY', 'Organic Honey', 5000, 2000, 10.0);
        $todayItem = $this->createStoreItem('DASH-TODAY', 'Today Item', 50000, 20000, 5.0);

        $userId = (string) DB::table('users')->where('email', 'owner@s1retail.test')->value('id');
        $counterId = (string) DB::table('counters')->where('store_id', $this->storeId)->value('id');
        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counterId,
            'user_id' => $userId,
            'opened_at' => now()->subDays(15),
            'opening_cash_paise' => 0,
            'status' => 'open',
            'created_at' => now()->subDays(15),
            'updated_at' => now()->subDays(15),
        ]);

        // Customers (with live khata due that must stay intact regardless of date range)
        $rameshId = (string) Str::uuid7();
        $todayCustId = (string) Str::uuid7();
        DB::table('customers')->insert([
            [
                'id' => $rameshId,
                'tenant_id' => $this->tenantId,
                'name' => 'Ramesh POS',
                'phone_e164' => '+919800000001',
                'khata_balance_paise' => 12300,
                'created_at' => now()->subDays(12),
                'updated_at' => now()->subDays(12),
            ],
            [
                'id' => $todayCustId,
                'tenant_id' => $this->tenantId,
                'name' => 'Today Buyer',
                'phone_e164' => '+919800000002',
                'khata_balance_paise' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        // Window A: 10 days ago at 14:00 store time (Asia/Kolkata)
        $windowALocal = now($tz)->startOfDay()->subDays(10);
        $windowADate = $windowALocal->format('Y-m-d');
        $windowATs = $windowALocal->copy()->setTime(14, 0, 0)->setTimezone($appTz);

        // Window B: Today at 11:00 store time
        $todayLocal = now($tz)->startOfDay();
        $todayDate = $todayLocal->format('Y-m-d');
        $todayTs = $todayLocal->copy()->setTime(11, 0, 0)->setTimezone($appTz);

        // Window A POS sale: 2x Aged Basmati = 20000 paise (cost 8000), cash, customer Ramesh POS
        $saleAId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleAId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
            'customer_id' => $rameshId,
            'number' => 'INV-S1-A',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 20000,
            'discount_paise' => 0,
            'total_paise' => 20000,
            'created_at' => $windowATs,
            'updated_at' => $windowATs,
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleAId,
            'store_item_id' => $rice->id,
            'description_snapshot' => 'Aged Basmati',
            'qty' => 2,
            'unit_price_paise' => 10000,
            'taxable_paise' => 20000,
            'line_total_paise' => 20000,
            'created_at' => $windowATs,
            'updated_at' => $windowATs,
        ]);
        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleAId,
            'method' => 'cash',
            'amount_paise' => 20000,
            'change_paise' => 0,
            'created_at' => $windowATs,
            'updated_at' => $windowATs,
        ]);

        // Window A Online Order 1: Meera Online, UPI, 3x Organic Honey = 15000 (cost 6000)
        $orderA1Id = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderA1Id,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-S1-A1',
            'status' => 'delivered',
            'fulfillment' => 'delivery',
            'customer_name' => 'Meera Online',
            'customer_phone' => '9800000003',
            'subtotal_paise' => 15000,
            'delivery_fee_paise' => 0,
            'total_paise' => 15000,
            'payment_status' => 'captured',
            'payment_method' => 'upi',
            'sale_id' => null,
            'created_at' => $windowATs->copy()->addMinutes(10),
            'updated_at' => $windowATs->copy()->addMinutes(10),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $orderA1Id,
            'store_item_id' => $honey->id,
            'name_snapshot' => 'Organic Honey',
            'qty' => 3,
            'unit_price_paise' => 5000,
            'created_at' => $windowATs->copy()->addMinutes(10),
            'updated_at' => $windowATs->copy()->addMinutes(10),
        ]);

        // Window A Online Order 2: Ramesh POS (same customer!), cash, 1x Aged Basmati = 5000 (cost 4000)
        $orderA2Id = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderA2Id,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-S1-A2',
            'status' => 'delivered',
            'fulfillment' => 'pickup',
            'customer_name' => 'Ramesh POS',
            'customer_phone' => '9800000001',
            'subtotal_paise' => 5000,
            'delivery_fee_paise' => 0,
            'total_paise' => 5000,
            'payment_status' => 'captured',
            'payment_method' => 'cash',
            'sale_id' => null,
            'created_at' => $windowATs->copy()->addMinutes(20),
            'updated_at' => $windowATs->copy()->addMinutes(20),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $orderA2Id,
            'store_item_id' => $rice->id,
            'name_snapshot' => 'Aged Basmati',
            'qty' => 1,
            'unit_price_paise' => 5000,
            'created_at' => $windowATs->copy()->addMinutes(20),
            'updated_at' => $windowATs->copy()->addMinutes(20),
        ]);

        // Window A Return (2000 paise) + Purchase (9000 paise)
        DB::table('sale_credit_notes')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'sale_id' => $saleAId,
            'number' => 'CN-S1-A',
            'reason' => 'Damaged pack',
            'total_paise' => 2000,
            'status' => 'issued',
            'created_at' => $windowATs->copy()->addMinutes(30),
            'updated_at' => $windowATs->copy()->addMinutes(30),
        ]);
        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $this->tenantId,
            'name' => 'Agro Wholesale',
            'created_at' => $windowATs,
            'updated_at' => $windowATs,
        ]);
        DB::table('supplier_ledger_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'supplier_id' => $supplierId,
            'direction' => 'credit',
            'amount_paise' => 9000,
            'reference_type' => 'grn',
            'created_at' => $windowATs,
        ]);

        // Window B (Today) POS sale: 1x Today Item = 50000 paise, card, Today Buyer
        $saleBId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleBId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
            'customer_id' => $todayCustId,
            'number' => 'INV-S1-TODAY',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 50000,
            'discount_paise' => 0,
            'total_paise' => 50000,
            'created_at' => $todayTs,
            'updated_at' => $todayTs,
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleBId,
            'store_item_id' => $todayItem->id,
            'description_snapshot' => 'Today Item',
            'qty' => 1,
            'unit_price_paise' => 50000,
            'taxable_paise' => 50000,
            'line_total_paise' => 50000,
            'created_at' => $todayTs,
            'updated_at' => $todayTs,
        ]);
        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleBId,
            'method' => 'card',
            'amount_paise' => 50000,
            'change_paise' => 0,
            'created_at' => $todayTs,
            'updated_at' => $todayTs,
        ]);

        // 1. Default dashboard (no params) -> backward-compatible Today KPIs + 7-day trend
        $defaultRes = $this->getJson('/api/v1/reports/dashboard')->assertOk();
        $defaultRes->assertJsonPath('data.range.from', $todayDate)
            ->assertJsonPath('data.range.to', $todayDate)
            ->assertJsonPath('data.range.days_count', 1)
            ->assertJsonPath('data.range.is_custom', false)
            ->assertJsonPath('data.sales_paise', 50000)
            ->assertJsonPath('data.bills', 1)
            ->assertJsonPath('data.sales_due_paise', 12300);
        $this->assertCount(7, $defaultRes->json('data.days'));

        // 2. Explicit custom date range covering ONLY Window A
        $windowARes = $this->getJson("/api/v1/reports/dashboard?from={$windowADate}&to={$windowADate}")->assertOk();
        $windowARes->assertJsonPath('data.range.from', $windowADate)
            ->assertJsonPath('data.range.to', $windowADate)
            ->assertJsonPath('data.range.days_count', 1)
            ->assertJsonPath('data.range.is_custom', true)
            ->assertJsonPath('data.sales_paise', 40000)
            ->assertJsonPath('data.purchases_paise', 9000)
            ->assertJsonPath('data.returns_paise', 2000)
            ->assertJsonPath('data.return_bills', 1)
            ->assertJsonPath('data.bills', 3)
            // COGS = (2 * 4000 POS) + (3 * 2000 Online) + (1 * 4000 Online) = 18000; Profit = (40000 - 2000) - 18000 = 20000
            ->assertJsonPath('data.profit_paise', 20000)
            // Live snapshot metrics intact!
            ->assertJsonPath('data.sales_due_paise', 12300)
            ->assertJsonPath('data.purchase_due_paise', 9000);
        $this->assertGreaterThan(0, (int) $windowARes->json('data.stock_cost_paise'));

        // days[] has exact 1 bucket for Window A
        $daysA = $windowARes->json('data.days');
        $this->assertCount(1, $daysA);
        $this->assertSame($windowADate, $daysA[0]['date']);
        $this->assertSame(40000, $daysA[0]['sales_paise']);
        $this->assertSame(9000, $daysA[0]['purchases_paise']);

        // top[] combines POS + Online strictly within Window A (excludes Today Item)
        $topByName = collect($windowARes->json('data.top'))->keyBy('name');
        $this->assertArrayHasKey('Aged Basmati', $topByName->all());
        $this->assertArrayHasKey('Organic Honey', $topByName->all());
        $this->assertArrayNotHasKey('Today Item', $topByName->all());
        $this->assertEqualsWithDelta(3.0, (float) $topByName['Aged Basmati']['qty'], 0.001);
        $this->assertSame(25000, (int) $topByName['Aged Basmati']['total_paise']);
        $this->assertEqualsWithDelta(3.0, (float) $topByName['Organic Honey']['qty'], 0.001);
        $this->assertSame(15000, (int) $topByName['Organic Honey']['total_paise']);

        // customers[] combines POS + Online strictly within Window A
        $custByName = collect($windowARes->json('data.customers'))->keyBy('name');
        $this->assertArrayHasKey('Ramesh POS', $custByName->all());
        $this->assertArrayHasKey('Meera Online', $custByName->all());
        $this->assertArrayNotHasKey('Today Buyer', $custByName->all());
        $this->assertSame(25000, (int) $custByName['Ramesh POS']['total_paise']);
        $this->assertSame(2, (int) $custByName['Ramesh POS']['bills']);
        $this->assertSame(15000, (int) $custByName['Meera Online']['total_paise']);
        $this->assertSame(1, (int) $custByName['Meera Online']['bills']);

        // payments[] combines POS + Online strictly within Window A
        $payByMethod = collect($windowARes->json('data.payments'))->keyBy('method');
        $this->assertArrayHasKey('cash', $payByMethod->all());
        $this->assertArrayHasKey('upi', $payByMethod->all());
        $this->assertArrayNotHasKey('card', $payByMethod->all());
        $this->assertSame(25000, (int) $payByMethod['cash']['amount_paise']);
        $this->assertSame(2, (int) $payByMethod['cash']['bills']);
        $this->assertSame(15000, (int) $payByMethod['upi']['amount_paise']);
        $this->assertSame(1, (int) $payByMethod['upi']['bills']);

        // recent[] contains ONLY Window A records (3 total, excludes INV-S1-TODAY)
        $recentNumbers = collect($windowARes->json('data.recent'))->pluck('number')->all();
        $this->assertCount(3, $recentNumbers);
        $this->assertContains('INV-S1-A', $recentNumbers);
        $this->assertContains('ORD-S1-A1', $recentNumbers);
        $this->assertContains('ORD-S1-A2', $recentNumbers);
        $this->assertNotContains('INV-S1-TODAY', $recentNumbers);

        // 3. Swapped from > to auto-normalizes cleanly, and >366 days clamps to 366 with weekly buckets
        $swappedRes = $this->getJson("/api/v1/reports/dashboard?from={$todayDate}&to={$windowADate}")->assertOk();
        $swappedRes->assertJsonPath('data.range.from', $windowADate)
            ->assertJsonPath('data.range.to', $todayDate)
            ->assertJsonPath('data.range.days_count', 11)
            ->assertJsonPath('data.sales_paise', 90000)
            ->assertJsonPath('data.bills', 4);
        $this->assertCount(11, $swappedRes->json('data.days'));

        $longFrom = Carbon::parse($todayDate)->subDays(500)->format('Y-m-d');
        $clampedRes = $this->getJson("/api/v1/reports/dashboard?from={$longFrom}&to={$todayDate}")->assertOk();
        $clampedRes->assertJsonPath('data.range.days_count', 366)
            ->assertJsonPath('data.range.is_custom', true);
        $clampedDays = $clampedRes->json('data.days');
        $this->assertGreaterThan(40, count($clampedDays));
        $this->assertLessThanOrEqual(54, count($clampedDays));

        // 4. Presets work cleanly
        $preset7d = $this->getJson('/api/v1/reports/dashboard?preset=7d')->assertOk();
        $preset7d->assertJsonPath('data.range.days_count', 7)
            ->assertJsonPath('data.range.is_custom', true);

        $presetYesterday = $this->getJson('/api/v1/reports/dashboard?preset=yesterday')->assertOk();
        $presetYesterday->assertJsonPath('data.range.days_count', 1)
            ->assertJsonPath('data.range.is_custom', true)
            ->assertJsonPath('data.sales_paise', 0);
    }

    public function test_public_catalog_exposes_batch_loaded_combo_components(): void
    {
        $this->bootTenant();

        $chai = $this->createStoreItem('COMP-CHAI', 'Assam Chai 500g', 18000, 10000, 12.0);
        $cookies = $this->createStoreItem('COMP-COOKIES', 'Butter Cookies', 7500, 4000, 8.0);
        $this->createStoreItem('PLAIN-MILK', 'Farm Milk 1L', 6500, 4500, 20.0);

        $this->createStoreItem('COMBO-TEA-TIME', 'Tea Time Family Bundle', 38000, 0, 0.0, [
            'details' => [
                'product_type' => 'Combo',
                'description' => 'Curated evening snack bundle.',
                'combo_components' => [
                    ['store_item_id' => $chai->id, 'qty' => 2],
                    ['sku' => 'COMP-COOKIES', 'qty' => 1],
                ],
            ],
        ]);

        $res = $this->getJson("/api/v1/public/stores/{$this->storeSlug}/items")->assertOk();
        $bySku = collect($res->json('data'))->keyBy('sku');

        $this->assertArrayHasKey('COMBO-TEA-TIME', $bySku->all());
        $comboRow = $bySku['COMBO-TEA-TIME'];

        $expectedComponents = [
            [
                'store_item_id' => (string) $chai->id,
                'name' => 'Assam Chai 500g',
                'sku' => 'COMP-CHAI',
                'qty' => 2,
            ],
            [
                'store_item_id' => (string) $cookies->id,
                'name' => 'Butter Cookies',
                'sku' => 'COMP-COOKIES',
                'qty' => 1,
            ],
        ];

        $this->assertEquals($expectedComponents, $comboRow['combo_components']);
        $this->assertEquals($expectedComponents, $comboRow['details']['combo_components']);
        $this->assertSame('Combo', $comboRow['details']['product_type']);

        // Non-combo item returns empty combo_components array
        $this->assertSame([], $bySku['PLAIN-MILK']['combo_components']);
    }

    public function test_franchise_business_module_enforced_across_portal_auth_and_franchise_login(): void
    {
        $this->bootTenant();

        // Create a franchise branch + franchise user + franchise row
        $franchiseUserId = (string) Str::uuid7();
        $franchiseStoreId = (string) Str::uuid7();
        $franchiseId = (string) Str::uuid7();

        DB::table('users')->insert([
            'id' => $franchiseUserId,
            'name' => 'Rajesh Franchisee',
            'email' => 'partner@s1retail.test',
            'phone_e164' => '+919876509876',
            'password' => Hash::make('FranchisePass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stores')->insert([
            'id' => $franchiseStoreId,
            'tenant_id' => $this->tenantId,
            'name' => 'S1 Franchise Outlet',
            'code' => 'FR01',
            'public_slug' => 's1-franchise-outlet',
            'status' => 'active',
            'is_default' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('franchises')->insert([
            'id' => $franchiseId,
            'tenant_id' => $this->tenantId,
            'store_id' => $franchiseStoreId,
            'franchise_user_id' => $franchiseUserId,
            'franchise_code' => 'FR-S1-001',
            'status' => 'active',
            'owner_name' => 'Rajesh Franchisee',
            'owner_email' => 'partner@s1retail.test',
            'owner_phone' => '9876509876',
            'billing_cycle' => 'monthly',
            'plan_fee_paise' => 500000,
            'setup_fee_paise' => 0,
            'security_deposit_paise' => 0,
            'royalty_bps' => 500,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. With franchise module ENABLED (default)
        $this->getJson('/api/v1/settings/portal-auth')
            ->assertOk()
            ->assertJsonPath('data.franchise_module_enabled', true);

        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => [
                'franchise' => ['email_password' => true, 'mobile_otp' => true],
            ],
        ])->assertOk()
            ->assertJsonPath('data.franchise_module_enabled', true);

        $this->getJson("/api/v1/public/portals/auth-config?store_slug={$this->storeSlug}&portal=franchise")
            ->assertOk()
            ->assertJsonPath('data.franchise_module_enabled', true);

        $loginRes = $this->postJson('/api/v1/franchise-portal/login', [
            'email' => 'partner@s1retail.test',
            'password' => 'FranchisePass123!',
        ])->assertOk();
        $portalToken = (string) $loginRes->json('data.portal_token');
        $this->assertNotEmpty($portalToken);

        $this->withHeaders(['X-Franchise-Token' => $portalToken])
            ->getJson('/api/v1/franchise-portal/dashboard')
            ->assertOk();

        // Issue a valid OTP while enabled so we can verify verifyOtp blocks once disabled
        $otpReq = $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'franchise',
            'identifier' => '9876509876',
            'store_slug' => $this->storeSlug,
        ])->assertOk();
        $validOtp = (string) $otpReq->json('data.dev_otp');
        $this->assertSame(6, strlen($validOtp));

        // 2. Disable the `franchise` business module for this tenant
        DB::table('tenant_module_overrides')->updateOrInsert(
            ['tenant_id' => $this->tenantId, 'module_key' => 'franchise'],
            ['id' => (string) Str::uuid7(), 'enabled' => false, 'created_at' => now(), 'updated_at' => now()]
        );
        BusinessModules::forgetCache($this->tenantId);

        // Settings show & update reflect franchise_module_enabled = false
        $this->getJson('/api/v1/settings/portal-auth')
            ->assertOk()
            ->assertJsonPath('data.franchise_module_enabled', false);

        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => [
                'customer' => ['email_password' => true, 'mobile_otp' => true],
            ],
        ])->assertOk()
            ->assertJsonPath('data.franchise_module_enabled', false);

        // Public config WITHOUT portal=franchise remains 200 with franchise_module_enabled=false
        $this->getJson("/api/v1/public/portals/auth-config?store_slug={$this->storeSlug}")
            ->assertOk()
            ->assertJsonPath('data.franchise_module_enabled', false);

        // Public config WITH portal=franchise -> 403 module.disabled
        $this->getJson("/api/v1/public/portals/auth-config?store_slug={$this->storeSlug}&portal=franchise")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'module.disabled')
            ->assertJsonPath('error.message', 'Franchise Partner Portal is disabled for this store.');

        // OTP request -> 403 module.disabled (both with store_slug and discovered by phone)
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'franchise',
            'identifier' => '9876509876',
            'store_slug' => $this->storeSlug,
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'module.disabled');

        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'franchise',
            'identifier' => '9876509876',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'module.disabled');

        // OTP verify -> 403 module.disabled (even with previously issued valid OTP!)
        $this->postJson('/api/v1/public/portals/otp/verify', [
            'portal' => 'franchise',
            'identifier' => '9876509876',
            'otp' => $validOtp,
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'module.disabled');

        // Franchise portal email/password login -> 403 module.disabled
        $this->postJson('/api/v1/franchise-portal/login', [
            'email' => 'partner@s1retail.test',
            'password' => 'FranchisePass123!',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'module.disabled');

        // Existing Franchise Portal token -> 403 module.disabled on dashboard!
        $this->withHeaders(['X-Franchise-Token' => $portalToken])
            ->getJson('/api/v1/franchise-portal/dashboard')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'module.disabled');
    }

    public function test_print_queue_cancel_and_purge_endpoints_respect_status_permissions_and_tenant_scope(): void
    {
        $this->bootTenant();

        $insertJob = function (string $tenantId, string $storeId, string $status): string {
            $id = (string) Str::uuid7();
            DB::table('print_jobs')->insert([
                'id' => $id,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'kind' => 'receipt',
                'cut' => 'partial',
                'drawer' => false,
                'status' => $status,
                'purpose' => 'sale',
                'retry_count' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $id;
        };

        $queuedJobId = $insertJob($this->tenantId, $this->storeId, 'queued');
        $printingJobId = $insertJob($this->tenantId, $this->storeId, 'printing');
        $printedJobId = $insertJob($this->tenantId, $this->storeId, 'printed');
        $failedJobId = $insertJob($this->tenantId, $this->storeId, 'failed');
        $expiredJobId = $insertJob($this->tenantId, $this->storeId, 'expired');
        $deadLetterJobId = $insertJob($this->tenantId, $this->storeId, 'dead_letter');

        // Another tenant's job for strict cross-tenant isolation
        $otherTenantId = (string) Str::uuid7();
        $otherStoreId = (string) Str::uuid7();
        $otherJobId = $insertJob($otherTenantId, $otherStoreId, 'queued');

        // 1. Cancel queued job -> 200, status='failed', failure_reason='Cancelled by staff'
        $this->postJson("/api/v1/print-jobs/{$queuedJobId}/cancel")
            ->assertOk()
            ->assertJsonPath('data.id', $queuedJobId)
            ->assertJsonPath('data.status', 'failed')
            ->assertJsonPath('data.failure_reason', 'Cancelled by staff');

        $this->assertSame('failed', DB::table('print_jobs')->where('id', $queuedJobId)->value('status'));
        $this->assertSame('Cancelled by staff', DB::table('print_jobs')->where('id', $queuedJobId)->value('failure_reason'));

        // 2. Cancel printing job -> 200, status='failed'
        $this->postJson("/api/v1/print-jobs/{$printingJobId}/cancel")
            ->assertOk()
            ->assertJsonPath('data.status', 'failed')
            ->assertJsonPath('data.failure_reason', 'Cancelled by staff');

        // 3. Cancel already printed job -> 409 conflict
        $this->postJson("/api/v1/print-jobs/{$printedJobId}/cancel")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.transition');

        // 4. Cross-tenant cancel -> 404 (and non-UUID -> 404 PG18-safe)
        $this->postJson("/api/v1/print-jobs/{$otherJobId}/cancel")->assertStatus(404);
        $this->postJson('/api/v1/print-jobs/not-a-uuid/cancel')->assertStatus(404);

        // 5. Create a fresh active queued job that purge MUST NEVER delete
        $activeQueuedId = $insertJob($this->tenantId, $this->storeId, 'queued');

        // Purge with explicit statuses including 'queued' -> deletes ONLY 'printed', NEVER 'queued'!
        $this->postJson('/api/v1/print-jobs/purge', [
            'store_id' => $this->storeId,
            'statuses' => ['printed', 'queued'],
        ])->assertOk()
            ->assertJsonPath('data.deleted', 1);

        $this->assertFalse(DB::table('print_jobs')->where('id', $printedJobId)->exists());
        $this->assertTrue(DB::table('print_jobs')->where('id', $activeQueuedId)->exists());

        // Purge with default statuses -> deletes failed (3: queuedJobId, printingJobId, failedJobId) + expired + dead_letter = 5
        $this->postJson('/api/v1/print-jobs/purge', [
            'store_id' => $this->storeId,
        ])->assertOk()
            ->assertJsonPath('data.deleted', 5);

        // Active queued job AND other tenant's job are completely untouched!
        $this->assertTrue(DB::table('print_jobs')->where('id', $activeQueuedId)->exists());
        $this->assertTrue(DB::table('print_jobs')->where('id', $otherJobId)->exists());
        $this->assertFalse(DB::table('print_jobs')->where('id', $failedJobId)->exists());
        $this->assertFalse(DB::table('print_jobs')->where('id', $expiredJobId)->exists());
        $this->assertFalse(DB::table('print_jobs')->where('id', $deadLetterJobId)->exists());

        // 6. Permission enforcement: staff without settings.printer / settings.manage gets 403
        $limitedRoleId = (string) Str::uuid7();
        DB::table('roles')->insert([
            'id' => $limitedRoleId,
            'tenant_id' => $this->tenantId,
            'name' => 'Counter Clerk',
            'guard_name' => 'web',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $targetStore = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $stSettings = is_array($targetStore->settings) ? $targetStore->settings : [];
        $roleMap = is_array($stSettings['role_permissions'] ?? null) ? $stSettings['role_permissions'] : [];
        $roleMap['Counter Clerk'] = ['pos.sell'];
        $stSettings['role_permissions'] = $roleMap;
        DB::table('stores')->where('id', $this->storeId)->update([
            'settings' => json_encode($stSettings),
            'updated_at' => now(),
        ]);

        $cashierUserId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $cashierUserId,
            'name' => 'No Print Admin Cashier',
            'email' => 'cashier.noprint@s1retail.test',
            'password' => Hash::make('CashierPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'user_id' => $cashierUserId,
            'display_name' => 'No Print Admin Cashier',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'role_id' => $limitedRoleId,
            'model_type' => User::class,
            'model_id' => $cashierUserId,
            'store_id' => $this->storeId,
            'created_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'cashier.noprint@s1retail.test',
            'password' => 'CashierPass123!',
            'slug' => 's1retail',
        ])->assertOk();

        $this->postJson("/api/v1/print-jobs/{$activeQueuedId}/cancel")->assertStatus(403);
        $this->postJson('/api/v1/print-jobs/purge', ['store_id' => $this->storeId])->assertStatus(403);
    }
}
