<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Jobs\GenerateEInvoiceJob;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Support\PurchaseLifecycleStateMachine;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Batch5PosQuoteDeltaSyncAndCanonicalTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $priceListId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kavya Nair',
            'email' => 'owner@batch5mart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Batch5 Retail Mart',
            'slug' => 'batch5mart',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->tenantId = (string) $tenantRes->json('data.id');
        $store = Store::query()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@batch5mart.store',
            'password' => 'first-pass-1',
            'slug' => 'batch5mart',
        ])->assertOk();
        $this->changeRequiredPassword();

        $this->priceListId = (string) (DB::table('price_lists')
            ->where('tenant_id', $this->tenantId)
            ->orderByDesc('is_default')
            ->value('id') ?: '');

        if ($this->priceListId === '') {
            $this->priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $this->priceListId,
                'tenant_id' => $this->tenantId,
                'name' => 'Standard',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function createItemWithPriceAndStock(
        string $sku,
        string $name,
        int $sellingPricePaise,
        float $onHand,
        float $reorderPoint = 5.0,
        int $gstBps = 1800,
        int $cessBps = 0,
        bool $trackStock = true,
        ?Carbon $timestamp = null,
    ): string {
        $ts = $timestamp ?? now();
        $itemId = (string) Str::uuid7();

        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => max(100, intdiv($sellingPricePaise, 2)),
            'gst_bps' => $gstBps,
            'cess_bps' => $cessBps,
            'reorder_point' => $reorderPoint,
            'track_stock' => $trackStock,
            'online_visible' => true,
            'is_available' => true,
            'status' => 'active',
            'created_at' => $ts,
            'updated_at' => $ts,
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'price_list_id' => $this->priceListId,
            'mrp_paise' => $sellingPricePaise + 500,
            'selling_price_paise' => $sellingPricePaise,
            'starts_at' => $ts->copy()->subHour(),
            'created_at' => $ts,
            'updated_at' => $ts,
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $this->storeId,
            'store_item_id' => $itemId,
            'on_hand' => $onHand,
            'reserved' => 0,
            'created_at' => $ts,
            'updated_at' => $ts,
        ]);

        return $itemId;
    }

    public function test_pos_quote_matches_complete_cash_sale_penny_exact_for_inclusive_and_exclusive_gst(): void
    {
        // Configure loyalty program with caps (max 25% or ₹50 cap, ₹1/pt, min 5 pts) and open shift
        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['loyalty'] = [
            'enabled' => true,
            'posEnabled' => true,
            'onlineEnabled' => true,
            'redeemPaisePerPoint' => 100,
            'minRedeemPoints' => 5,
            'maxRedeemPercent' => 25,
            'maxRedeemRupeesCap' => 50,
        ];
        DB::table('stores')->where('id', $this->storeId)->update([
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => true,
            'state_code' => '29',
            'settings' => json_encode($settings),
            'updated_at' => now(),
        ]);

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 100000,
        ])->assertSuccessful();

        $item1 = $this->createItemWithPriceAndStock('Q-SKU-1', 'Organic Honey 500g', 24950, 50, 5, 1800, 0);
        $item2 = $this->createItemWithPriceAndStock('Q-SKU-2', 'Sparkling Cola 1L', 12535, 50, 5, 1200, 500);

        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $this->tenantId,
            'name' => 'Aarav Menon',
            'phone_e164' => '+919876543210',
            'loyalty_points' => 500,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $validCouponId = (string) Str::uuid7();
        DB::table('coupons')->insert([
            'id' => $validCouponId,
            'tenant_id' => $this->tenantId,
            'code' => 'SAVE10',
            'kind' => 'percent',
            'value' => 10,
            'status' => 'active',
            'max_redemptions' => 10,
            'redeemed_count' => 0,
            'min_order_paise' => 20000,
            'max_discount_paise' => 10000,
            'per_customer_limit' => 2,
            'expires_at' => now()->addDays(10)->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. INCLUSIVE GST: Quote with manual discount + valid coupon + loyalty points (capped!) + shipping + round_to_rupee
        $quotePayload = [
            'lines' => [
                ['store_item_id' => $item1, 'qty' => 2],
                ['store_item_id' => $item2, 'qty' => 1],
            ],
            'customer_id' => $customerId,
            'discount_paise' => 1500,
            'coupon_code' => 'save10',
            'loyalty_points' => 200, // exceeds ₹50 cap -> must cap cleanly at 50 pts (5000 paise)
            'shipping_paise' => 2550,
        ];

        $quoteRes = $this->postJson("/api/v1/stores/{$this->storeId}/pos/quote", $quotePayload)->assertOk();
        $q = $quoteRes->json('data');

        $this->assertSame('inclusive', $q['gst_pricing_mode']);
        $this->assertNull($q['coupon_error']);
        $this->assertSame('SAVE10', $q['applied_coupon']['code']);
        $this->assertSame(200, $q['loyalty_preview']['requested_points']);
        $this->assertSame(50, $q['loyalty_preview']['applied_points']);
        $this->assertSame(5000, $q['loyalty_preview']['discount_paise']);
        $this->assertSame(500, $q['loyalty_preview']['available_points']);
        $this->assertSame(5000, $q['loyalty_discount_paise']);
        $this->assertSame(1500, $q['manual_discount_paise']);
        $this->assertGreaterThan(0, $q['coupon_discount_paise']);
        $this->assertGreaterThan(0, $q['cess_paise']);
        $this->assertCount(2, $q['lines']);

        // Confirm quote is strictly read-only (did NOT increment coupon redeemed_count or touch loyalty)
        $this->assertSame(0, (int) DB::table('coupons')->where('id', $validCouponId)->value('redeemed_count'));
        $this->assertSame(500, (int) DB::table('customers')->where('id', $customerId)->value('loyalty_points'));

        // Execute actual POS sale with the exact same inputs and assert 100% penny-exact match!
        $saleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => (int) $q['total_paise'] + 5000,
            'customer_id' => $customerId,
            'discount_paise' => 1500,
            'discount_reason' => 'VIP customer discount',
            'coupon_code' => 'SAVE10',
            'loyalty_points' => (int) $q['loyalty_preview']['applied_points'],
            'shipping_paise' => 2550,
            'lines' => [
                ['store_item_id' => $item1, 'qty' => 2],
                ['store_item_id' => $item2, 'qty' => 1],
            ],
        ])->assertCreated();

        $saleRow = DB::table('sales')->where('id', $saleRes->json('data.id'))->first();
        $this->assertNotNull($saleRow);
        $this->assertSame((int) $saleRow->subtotal_paise, (int) $q['taxable_paise']);
        $this->assertSame((int) $saleRow->cgst_paise, (int) $q['cgst_paise']);
        $this->assertSame((int) $saleRow->sgst_paise, (int) $q['sgst_paise']);
        $this->assertSame((int) $saleRow->igst_paise, (int) $q['igst_paise']);
        $this->assertSame((int) $saleRow->cess_paise, (int) $q['cess_paise']);
        $this->assertSame((int) $saleRow->discount_paise, (int) $q['total_discount_paise']);
        $this->assertSame((int) $saleRow->shipping_paise, (int) $q['shipping_paise']);
        $this->assertSame((int) $saleRow->round_off_paise, (int) $q['round_off_paise']);
        $this->assertSame((int) $saleRow->total_paise, (int) $q['total_paise']);

        // 2. EXCLUSIVE GST + round_to_rupee=true + flat coupon + loyalty + shipping
        DB::table('stores')->where('id', $this->storeId)->update([
            'gst_pricing_mode' => 'exclusive',
            'round_to_rupee' => true,
            'updated_at' => now(),
        ]);

        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'code' => 'FLAT40',
            'kind' => 'fixed',
            'value' => 40, // ₹40 = 4000 paise
            'status' => 'active',
            'min_order_paise' => 10000,
            'expires_at' => now()->addDays(5)->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $exclQuoteRes = $this->postJson("/api/v1/stores/{$this->storeId}/pos/quote", [
            'lines' => [
                ['store_item_id' => $item1, 'qty' => 1],
                ['store_item_id' => $item2, 'qty' => 2],
            ],
            'customer_id' => $customerId,
            'discount_paise' => 1235,
            'coupon_code' => 'FLAT40',
            'loyalty_points' => 30,
            'shipping_paise' => 1999,
        ])->assertOk();

        $eq = $exclQuoteRes->json('data');
        $this->assertSame('exclusive', $eq['gst_pricing_mode']);
        $this->assertSame(4000, $eq['coupon_discount_paise']);
        $this->assertSame(3000, $eq['loyalty_discount_paise']);

        $exclSaleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => (int) $eq['total_paise'] + 5000,
            'customer_id' => $customerId,
            'discount_paise' => 1235,
            'discount_reason' => 'Exclusive test discount',
            'coupon_code' => 'FLAT40',
            'loyalty_points' => 30,
            'shipping_paise' => 1999,
            'lines' => [
                ['store_item_id' => $item1, 'qty' => 1],
                ['store_item_id' => $item2, 'qty' => 2],
            ],
        ])->assertCreated();

        $exclSaleRow = DB::table('sales')->where('id', $exclSaleRes->json('data.id'))->first();
        $this->assertSame((int) $exclSaleRow->subtotal_paise, (int) $eq['taxable_paise']);
        $this->assertSame((int) $exclSaleRow->cgst_paise, (int) $eq['cgst_paise']);
        $this->assertSame((int) $exclSaleRow->sgst_paise, (int) $eq['sgst_paise']);
        $this->assertSame((int) $exclSaleRow->igst_paise, (int) $eq['igst_paise']);
        $this->assertSame((int) $exclSaleRow->cess_paise, (int) $eq['cess_paise']);
        $this->assertSame((int) $exclSaleRow->discount_paise, (int) $eq['total_discount_paise']);
        $this->assertSame((int) $exclSaleRow->shipping_paise, (int) $eq['shipping_paise']);
        $this->assertSame((int) $exclSaleRow->round_off_paise, (int) $eq['round_off_paise']);
        $this->assertSame((int) $exclSaleRow->total_paise, (int) $eq['total_paise']);

        // 3. Invalid & expired coupons return clean coupon_error without crashing (HTTP 200)
        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'code' => 'EXPIRED99',
            'kind' => 'percent',
            'value' => 20,
            'status' => 'active',
            'expires_at' => now()->subDays(2)->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $expiredRes = $this->postJson("/api/v1/stores/{$this->storeId}/pos/quote", [
            'lines' => [['store_item_id' => $item1, 'qty' => 1]],
            'coupon_code' => 'EXPIRED99',
            'discount_percent' => 10,
        ])->assertOk();

        $this->assertSame(0, (int) $expiredRes->json('data.coupon_discount_paise'));
        $this->assertNull($expiredRes->json('data.applied_coupon'));
        $this->assertStringContainsString('expired', strtolower((string) $expiredRes->json('data.coupon_error')));
        $this->assertSame(2495, (int) $expiredRes->json('data.manual_discount_paise'));

        $unknownRes = $this->postJson("/api/v1/stores/{$this->storeId}/pos/quote", [
            'lines' => [['store_item_id' => $item1, 'qty' => 1, 'unit_price_override_paise' => 20000]],
            'coupon_code' => 'NO_SUCH_CODE',
        ])->assertOk();

        $this->assertSame(0, (int) $unknownRes->json('data.coupon_discount_paise'));
        $this->assertNull($unknownRes->json('data.applied_coupon'));
        $this->assertNotEmpty($unknownRes->json('data.coupon_error'));
        $this->assertSame(20000, (int) $unknownRes->json('data.subtotal_paise'));
        $this->assertSame(20000, (int) $unknownRes->json('data.lines.0.unit_price_paise'));

        // 4. Coupon below min_order_paise & per_customer_limit exhausted return clean coupon_error
        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'code' => 'BIGORDER',
            'kind' => 'fixed',
            'value' => 50,
            'status' => 'active',
            'min_order_paise' => 100000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $minOrderRes = $this->postJson("/api/v1/stores/{$this->storeId}/pos/quote", [
            'lines' => [['store_item_id' => $item1, 'qty' => 1]],
            'coupon_code' => 'BIGORDER',
        ])->assertOk();
        $this->assertSame(0, (int) $minOrderRes->json('data.coupon_discount_paise'));
        $this->assertStringContainsString('minimum order', strtolower((string) $minOrderRes->json('data.coupon_error')));

        $oneUseId = (string) Str::uuid7();
        DB::table('coupons')->insert([
            'id' => $oneUseId,
            'tenant_id' => $this->tenantId,
            'code' => 'ONCEONLY',
            'kind' => 'fixed',
            'value' => 25,
            'status' => 'active',
            'per_customer_limit' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('coupon_redemptions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'coupon_id' => $oneUseId,
            'order_id' => (string) Str::uuid7(),
            'customer_id' => $customerId,
            'customer_phone' => '9876543210',
            'discount_paise' => 2500,
            'status' => 'applied',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $perCustRes = $this->postJson("/api/v1/stores/{$this->storeId}/pos/quote", [
            'lines' => [['store_item_id' => $item1, 'qty' => 1]],
            'customer_id' => $customerId,
            'coupon_code' => 'ONCEONLY',
        ])->assertOk();
        $this->assertSame(0, (int) $perCustRes->json('data.coupon_discount_paise'));
        $this->assertStringContainsString('maximum number of times', strtolower((string) $perCustRes->json('data.coupon_error')));

        // 5. Interstate GST (customer GSTIN state 27 != store state 29) + master product tax class parity with CompleteCashSale
        $taxClassTable = DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes';
        $taxClassId = DB::table($taxClassTable)->where('gst_bps', '>', 0)->value('id');
        $masterItemId = $item1;
        if ($taxClassId) {
            $catalogProductsTable = DB::getDriverName() === 'pgsql' ? 'catalog.products' : 'catalog_products';
            $categoryId = DB::table(DB::getDriverName() === 'pgsql' ? 'catalog.categories' : 'catalog_categories')->value('id');
            if ($categoryId) {
                $masterId = (string) Str::uuid7();
                DB::table($catalogProductsTable)->insert([
                    'id' => $masterId,
                    'name' => 'Catalog Spice Pack',
                    'category_id' => $categoryId,
                    'tax_class_id' => $taxClassId,
                    'status' => 'published',
                    'reference_mrp_paise' => 30000,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                $masterItemId = $this->createItemWithPriceAndStock('Q-MASTER-1', 'Catalog Spice Pack', 30000, 20, 5, 0, 0);
                DB::table('store_items')->where('id', $masterItemId)->update([
                    'master_product_id' => $masterId,
                    'gst_bps' => null, // Inherit master catalog tax class (HIGH-10: non-null 0 means explicit 0% exempt)
                ]);
            }
        }

        $interstateCustomerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $interstateCustomerId,
            'tenant_id' => $this->tenantId,
            'name' => 'Mumbai Buyer',
            'phone_e164' => '+919820012345',
            'gstin' => '27ABCDE1234F1Z5',
            'loyalty_points' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $igstQuote = $this->postJson("/api/v1/stores/{$this->storeId}/pos/quote", [
            'lines' => [['store_item_id' => $masterItemId, 'qty' => 2]],
            'customer_id' => $interstateCustomerId,
        ])->assertOk()->json('data');

        $this->assertGreaterThan(0, (int) $igstQuote['igst_paise']);
        $this->assertSame(0, (int) $igstQuote['cgst_paise']);
        $this->assertSame(0, (int) $igstQuote['sgst_paise']);

        Bus::fake([GenerateEInvoiceJob::class]);
        $igstSaleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => (int) $igstQuote['total_paise'] + 1000,
            'customer_id' => $interstateCustomerId,
            'lines' => [['store_item_id' => $masterItemId, 'qty' => 2]],
        ]);
        $this->assertSame(201, $igstSaleRes->status(), $igstSaleRes->getContent());
        $igstSaleId = (string) $igstSaleRes->json('data.id');

        $igstSaleRow = DB::table('sales')->where('id', $igstSaleId)->first();
        $this->assertSame((int) $igstSaleRow->igst_paise, (int) $igstQuote['igst_paise']);
        $this->assertSame((int) $igstSaleRow->total_paise, (int) $igstQuote['total_paise']);
    }

    public function test_store_items_delta_sync_and_canonical_stock_status(): void
    {
        $t0 = Carbon::parse('2026-12-17 10:00:00', 'UTC');
        Carbon::setTestNow($t0);

        $itemOut = $this->createItemWithPriceAndStock('DS-01', 'Item Out Of Stock', 10000, 0.0, 5.0, 500, 0, true, $t0);
        $itemLow = $this->createItemWithPriceAndStock('DS-02', 'Item Low Stock', 15000, 5.0, 5.0, 500, 0, true, $t0);
        $itemIn = $this->createItemWithPriceAndStock('DS-03', 'Item Healthy Stock', 20000, 25.0, 5.0, 500, 0, true, $t0);
        $itemService = $this->createItemWithPriceAndStock('DS-04', 'Gift Wrap Service', 5000, 0.0, 5.0, 1800, 0, false, $t0);

        // Advance 10 seconds and perform initial full sync
        Carbon::setTestNow($t0->copy()->addSeconds(10));
        $fullRes = $this->getJson("/api/v1/stores/{$this->storeId}/items")->assertOk();

        $cursor = (string) $fullRes->json('meta.sync_cursor');
        $this->assertNotEmpty($cursor);
        $this->assertFalse((bool) $fullRes->json('meta.delta'));

        $byId = collect($fullRes->json('data'))->keyBy('id');
        $this->assertSame('out_of_stock', $byId[$itemOut]['stock_status']);
        $this->assertSame('low_stock', $byId[$itemLow]['stock_status']);
        $this->assertSame('in_stock', $byId[$itemIn]['stock_status']);
        $this->assertSame('in_stock', $byId[$itemService]['stock_status']);

        // Advance another 10 seconds: update ONLY price on itemOut, stock on itemLow, soft-delete itemService, leave itemIn untouched
        $t2 = $t0->copy()->addSeconds(20);
        Carbon::setTestNow($t2);

        DB::table('store_item_prices')
            ->where('store_item_id', $itemOut)
            ->update([
                'selling_price_paise' => 11500,
                'updated_at' => $t2,
            ]);

        DB::table('stock_balances')
            ->where('store_id', $this->storeId)
            ->where('store_item_id', $itemLow)
            ->update([
                'on_hand' => 12.0,
                'updated_at' => $t2,
            ]);

        StoreItem::query()->where('id', $itemService)->firstOrFail()->delete();

        // Delta sync with ?updated_since=<cursor>
        $deltaRes = $this->getJson("/api/v1/stores/{$this->storeId}/items?updated_since={$cursor}")->assertOk();

        $this->assertTrue((bool) $deltaRes->json('meta.delta'));
        $this->assertNotEmpty($deltaRes->json('meta.sync_cursor'));
        $this->assertNotEmpty($deltaRes->json('meta.updated_since'));

        $returnedIds = collect($deltaRes->json('data'))->pluck('id')->sort()->values()->all();
        $expectedIds = collect([$itemOut, $itemLow])->sort()->values()->all();
        $this->assertSame($expectedIds, $returnedIds);

        $deltaById = collect($deltaRes->json('data'))->keyBy('id');
        $this->assertSame(11500, (int) $deltaById[$itemOut]['selling_price_paise']);
        $this->assertSame('in_stock', $deltaById[$itemLow]['stock_status']);
        $this->assertSame([$itemService], $deltaRes->json('meta.deleted_ids'));

        // Malformed ?updated_since= returns HTTP 422 validation.invalid_date
        $this->getJson("/api/v1/stores/{$this->storeId}/items?updated_since=not-a-date")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');
    }

    public function test_batch_and_expiry_report_return_canonical_days_to_expiry_and_buckets_in_store_timezone(): void
    {
        // Freeze time at 2026-12-17 20:00:00 UTC -> 2026-12-18 01:30:00 Asia/Kolkata!
        // This proves store timezone (2026-12-18) is honored rather than UTC (2026-12-17).
        Carbon::setTestNow(Carbon::parse('2026-12-17 20:00:00', 'UTC'));
        DB::table('stores')->where('id', $this->storeId)->update([
            'timezone' => 'Asia/Kolkata',
            'updated_at' => now(),
        ]);

        $itemId = $this->createItemWithPriceAndStock('EXP-01', 'Fresh Milk 1L', 6500, 100.0, 10.0);

        $storeToday = Carbon::now('Asia/Kolkata')->startOfDay(); // 2026-12-18
        $specs = [
            ['num' => 'B-EXPIRED', 'date' => $storeToday->copy()->subDays(2)->toDateString(), 'days' => -2, 'bucket' => 'expired'],
            ['num' => 'B-CRIT7', 'date' => $storeToday->copy()->addDays(5)->toDateString(), 'days' => 5, 'bucket' => 'critical_7d'],
            ['num' => 'B-WARN30', 'date' => $storeToday->copy()->addDays(20)->toDateString(), 'days' => 20, 'bucket' => 'warning_30d'],
            ['num' => 'B-UP90', 'date' => $storeToday->copy()->addDays(60)->toDateString(), 'days' => 60, 'bucket' => 'upcoming_90d'],
            ['num' => 'B-HEALTHY', 'date' => $storeToday->copy()->addDays(120)->toDateString(), 'days' => 120, 'bucket' => 'healthy'],
            ['num' => 'B-NOEXP', 'date' => null, 'days' => null, 'bucket' => 'no_expiry'],
        ];

        foreach ($specs as $s) {
            DB::table('stock_batches')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'store_item_id' => $itemId,
                'batch_number' => $s['num'],
                'expiry_date' => $s['date'],
                'qty_purchased' => 10,
                'qty_remaining' => 10,
                'cost_paise' => 4000,
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // 1. BatchController::index
        $indexRes = $this->getJson("/api/v1/inventory/items/{$itemId}/batches")->assertOk();
        $indexByNum = collect($indexRes->json('data'))->keyBy('batch_number');
        foreach ($specs as $s) {
            $this->assertSame($s['days'], $indexByNum[$s['num']]['days_to_expiry'], "index days mismatch for {$s['num']}");
            $this->assertSame($s['bucket'], $indexByNum[$s['num']]['expiry_bucket'], "index bucket mismatch for {$s['num']}");
        }

        // 2. BatchController::expiring
        $expiringRes = $this->getJson('/api/v1/inventory/batches/expiring?days=95')->assertOk();
        $expByNum = collect($expiringRes->json('data'))->keyBy('batch_number');
        $this->assertSame(-2, $expByNum['B-EXPIRED']['days_to_expiry']);
        $this->assertSame('expired', $expByNum['B-EXPIRED']['expiry_bucket']);
        $this->assertSame(5, $expByNum['B-CRIT7']['days_to_expiry']);
        $this->assertSame('critical_7d', $expByNum['B-CRIT7']['expiry_bucket']);
        $this->assertSame(20, $expByNum['B-WARN30']['days_to_expiry']);
        $this->assertSame('warning_30d', $expByNum['B-WARN30']['expiry_bucket']);
        $this->assertSame(60, $expByNum['B-UP90']['days_to_expiry']);
        $this->assertSame('upcoming_90d', $expByNum['B-UP90']['expiry_bucket']);

        // 3. ReportsV2Controller::expiry
        $reportRes = $this->getJson('/api/v1/reports/v2/expiry')->assertOk();
        $repByNum = collect($reportRes->json('data.rows'))->keyBy('batch_number');
        foreach ($specs as $s) {
            if ($s['date'] === null) {
                continue; // expiry report filters whereNotNull('expiry_date')
            }
            $this->assertSame($s['days'], $repByNum[$s['num']]['days_to_expiry'], "report days mismatch for {$s['num']}");
            $this->assertSame($s['bucket'], $repByNum[$s['num']]['expiry_bucket'], "report bucket mismatch for {$s['num']}");
        }

        // Verify canonical expiry_bucket filter on ReportsV2Controller::expiry
        $critReportRes = $this->getJson('/api/v1/reports/v2/expiry?bucket=critical_7d')->assertOk();
        $this->assertSame(['B-CRIT7'], collect($critReportRes->json('data.rows'))->pluck('batch_number')->all());
    }

    public function test_supplier_workspace_returns_canonical_ui_stage_allowed_actions_and_next_step_label(): void
    {
        DB::table('stores')->where('id', $this->storeId)->update(['location_role' => 'warehouse']);
        $itemId = $this->createItemWithPriceAndStock('SUP-ITEM-1', 'Premium Tea 1kg', 45000, 10.0, 5.0);

        $supplierEmail = 'supplier@batch5mart.test';
        $supplierPass = 'SupplierPass#2026';

        $supRes = $this->postJson('/api/v1/suppliers', [
            'name' => 'Malabar Tea Suppliers',
            'phone' => '9876511122',
            'email' => $supplierEmail,
            'login_password' => $supplierPass,
        ])->assertCreated();
        $supplierId = (string) $supRes->json('data.id');

        // 1. Retailer creates PO -> po_created -> ui_stage = new_po
        $poRes = $this->postJson('/api/v1/purchases', [
            'store_id' => $this->storeId,
            'supplier_id' => $supplierId,
            'status' => 'quotation_requested',
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 10, 'cost_paise' => 22500],
            ],
        ])->assertCreated();
        $poId = (string) ($poRes->json('data.id') ?? $poRes->json('data.purchase_order.id'));

        // Create a second PO and cancel it to verify cancelled canonical state
        $cancelPoRes = $this->postJson('/api/v1/purchases', [
            'store_id' => $this->storeId,
            'supplier_id' => $supplierId,
            'status' => 'quotation_requested',
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 2, 'cost_paise' => 22500],
            ],
        ])->assertCreated();
        $cancelPoId = (string) ($cancelPoRes->json('data.id') ?? $cancelPoRes->json('data.purchase_order.id'));
        $cancelPoRow = DB::table('purchase_orders')->where('id', $cancelPoId)->first();
        PurchaseLifecycleStateMachine::transition($cancelPoRow, 'cancelled', 'retailer', null, 'Duplicate request');

        // Switch to Supplier login
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $supplierEmail,
            'password' => $supplierPass,
            'slug' => 'batch5mart',
        ])->assertOk();

        // Check po_created & cancelled in list and show
        $listNew = $this->getJson('/api/v1/supplier-workspace/orders')->assertOk();
        $listById = collect($listNew->json('data.orders'))->keyBy('id');
        $this->assertSame('new_po', $listById[$poId]['ui_stage']);
        $this->assertSame(['submit_quotation', 'accept_order'], $listById[$poId]['allowed_actions']);
        $this->assertNotEmpty($listById[$poId]['next_step_label']);

        $this->assertSame('cancelled', $listById[$cancelPoId]['ui_stage']);
        $this->assertSame([], $listById[$cancelPoId]['allowed_actions']);

        $this->getJson("/api/v1/supplier-workspace/orders/{$poId}")
            ->assertOk()
            ->assertJsonPath('data.ui_stage', 'new_po')
            ->assertJsonPath('data.order.ui_stage', 'new_po')
            ->assertJsonPath('data.allowed_actions', ['submit_quotation', 'accept_order']);

        // 2. Supplier submits quotation -> quotation_sent -> ui_stage = quoted
        $quoteRes = $this->postJson('/api/v1/supplier-workspace/quotations', [
            'purchase_order_id' => $poId,
            'expected_delivery_date' => now()->addDays(4)->toDateString(),
            'lines' => [
                ['store_item_id' => $itemId, 'item_name' => 'Premium Tea 1kg', 'qty' => 10, 'unit_cost_paise' => 22000],
            ],
        ])->assertCreated();
        $quotationId = (string) $quoteRes->json('data.id');

        $this->getJson("/api/v1/supplier-workspace/orders/{$poId}")
            ->assertOk()
            ->assertJsonPath('data.ui_stage', 'quoted')
            ->assertJsonPath('data.order.ui_stage', 'quoted')
            ->assertJsonPath('data.allowed_actions', ['submit_quotation']);

        // 3. Retailer accepts quotation -> quotation_accepted -> ui_stage = accepted_dispatch
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@batch5mart.store',
            'password' => 'second-pass-1',
            'slug' => 'batch5mart',
        ])->assertOk();
        $this->postJson("/api/v1/supplier-workspace/quotations/{$quotationId}/accept")->assertOk();

        // Switch back to Supplier
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $supplierEmail,
            'password' => $supplierPass,
            'slug' => 'batch5mart',
        ])->assertOk();

        $this->getJson("/api/v1/supplier-workspace/orders/{$poId}")
            ->assertOk()
            ->assertJsonPath('data.ui_stage', 'accepted_dispatch')
            ->assertJsonPath('data.allowed_actions', ['confirm_order', 'set_delivery_date']);

        // 4. Supplier confirms order -> order_confirmed -> ui_stage = accepted_dispatch
        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'order_confirmed',
        ])->assertOk()
            ->assertJsonPath('data.ui_stage', 'accepted_dispatch')
            ->assertJsonPath('data.allowed_actions', ['set_delivery_date', 'mark_in_transit', 'mark_delivered']);

        // 5. Supplier sets delivery date -> delivery_date_set -> ui_stage = accepted_dispatch
        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/delivery-date", [
            'delivery_date' => now()->addDays(3)->toDateString(),
            'tracking_number' => 'TRK-B5-991',
        ])->assertOk()
            ->assertJsonPath('data.ui_stage', 'accepted_dispatch')
            ->assertJsonPath('data.allowed_actions', ['set_delivery_date', 'mark_delivered']);

        // 6. Supplier marks delivered -> order_delivered -> ui_stage = delivered_completed
        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'order_delivered',
        ])->assertOk()
            ->assertJsonPath('data.ui_stage', 'delivered_completed')
            ->assertJsonPath('data.allowed_actions', ['show_delivery_qr']);

        // 7. Retailer accepts GRN (payment_clearance) -> delivered_completed, no further supplier actions
        $deliveredRow = DB::table('purchase_orders')->where('id', $poId)->first();
        PurchaseLifecycleStateMachine::transition($deliveredRow, 'payment_clearance', 'retailer', null, 'GRN verified');

        $finalShow = $this->getJson("/api/v1/supplier-workspace/orders/{$poId}")->assertOk();
        $finalShow
            ->assertJsonPath('data.ui_stage', 'delivered_completed')
            ->assertJsonPath('data.order.ui_stage', 'delivered_completed')
            ->assertJsonPath('data.allowed_actions', []);
        $this->assertNotEmpty($finalShow->json('data.next_step_label'));
    }
}
