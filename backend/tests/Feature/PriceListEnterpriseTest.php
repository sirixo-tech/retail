<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class PriceListEnterpriseTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeAId = '';

    private string $storeBId = '';

    private string $slug = 'plenterprise';

    private string $defaultPriceListId = '';

    private function bootWorkspace(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aarav Mehta',
            'email' => 'owner@plenterprise.test',
            'password' => 'first-pass-1',
            'business_name' => 'Enterprise Price Mart',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $storeA = Store::query()->where('public_slug', $this->slug)->firstOrFail();
        $storeA->update([
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => false,
            'settings' => array_merge(is_array($storeA->settings) ? $storeA->settings : [], [
                'pos' => ['requireOpenShift' => false],
                'online_store' => [
                    'basics' => ['enabled' => true, 'storeName' => 'Enterprise Price Mart'],
                ],
            ]),
        ]);
        $this->tenantId = (string) $storeA->tenant_id;
        $this->storeAId = (string) $storeA->id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@plenterprise.test',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();

        $storeBRes = $this->postJson('/api/v1/stores', [
            'name' => 'Branch B Retail',
            'code' => 'BR-B',
            'location_role' => 'store',
            'timezone' => 'Asia/Kolkata',
        ])->assertCreated();
        $this->storeBId = (string) $storeBRes->json('data.id');

        $defId = DB::table('price_lists')
            ->where('tenant_id', $this->tenantId)
            ->where('is_default', true)
            ->value('id');
        if (! $defId) {
            $defId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $defId,
                'tenant_id' => $this->tenantId,
                'name' => 'Default',
                'is_default' => true,
                'channel' => 'all',
                'priority' => 10,
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $this->defaultPriceListId = (string) $defId;
    }

    /**
     * @param  array<string, mixed>  $extra
     */
    private function seedStoreItem(
        string $storeId,
        string $sku,
        string $name,
        int $sellingPaise,
        int $mrpPaise,
        int $costPaise = 0,
        float $onHand = 50.0,
        array $extra = [],
    ): string {
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert(array_merge([
            'id' => $itemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => $costPaise,
            'online_visible' => true,
            'track_stock' => true,
            'is_available' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ], $extra));

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'price_list_id' => $this->defaultPriceListId,
            'min_qty' => 1,
            'mrp_paise' => $mrpPaise,
            'selling_price_paise' => $sellingPaise,
            'starts_at' => now()->subDay()->toDateTimeString(),
            'ends_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'store_id' => $storeId,
            'on_hand' => $onHand,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $itemId;
    }

    public function test_store_scoped_counts_and_schedule_metadata_in_index_and_items(): void
    {
        $this->bootWorkspace();

        $catId = (string) Str::uuid7();
        DB::table('tenant_categories')->insert([
            'id' => $catId,
            'tenant_id' => $this->tenantId,
            'code' => 'BEV',
            'name' => 'Beverages',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $brandId = (string) Str::uuid7();
        DB::table('tenant_brands')->insert([
            'id' => $brandId,
            'tenant_id' => $this->tenantId,
            'name' => 'Himalaya Brew',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $unitId = (string) Str::uuid7();
        DB::table('tenant_units')->insert([
            'id' => $unitId,
            'tenant_id' => $this->tenantId,
            'name' => 'Pack',
            'short_name' => 'pkt',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $itemA1 = $this->seedStoreItem($this->storeAId, 'TEA-100', 'Assam Tea 250g', 20000, 22000, 14000, 40, [
            'category_id' => $catId,
            'brand_id' => $brandId,
            'unit_id' => $unitId,
        ]);
        $itemA2 = $this->seedStoreItem($this->storeAId, 'COF-100', 'Filter Coffee 250g', 30000, 32000, 26000, 30);
        $deletedItemA = $this->seedStoreItem($this->storeAId, 'DEL-001', 'Archived SKU', 10000, 12000, 7000, 0, [
            'deleted_at' => now(),
        ]);
        $this->seedStoreItem($this->storeBId, 'BRB-001', 'Branch B Juice', 9000, 10000, 6000, 25);

        // Historical expired price row on Default must NOT inflate count
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemA1,
            'price_list_id' => $this->defaultPriceListId,
            'min_qty' => 1,
            'mrp_paise' => 22000,
            'selling_price_paise' => 19000,
            'starts_at' => now()->subDays(10)->toDateTimeString(),
            'ends_at' => now()->subDays(2)->toDateTimeString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Reject ends_at <= starts_at
        $this->postJson('/api/v1/price-lists', [
            'name' => 'Bad Window',
            'channel' => 'online',
            'starts_at' => now()->addDays(5)->toIso8601String(),
            'ends_at' => now()->addDays(2)->toIso8601String(),
        ])->assertStatus(422);

        $b2bId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Wholesale Rate Card',
            'channel' => 'wholesale',
            'priority' => 5,
            'is_active' => true,
        ])->assertCreated()->assertJsonPath('data.schedule_status', 'active')->json('data.id');

        $scheduledId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Diwali Campaign',
            'channel' => 'online',
            'starts_at' => now()->addDays(2)->toIso8601String(),
            'ends_at' => now()->addDays(10)->toIso8601String(),
        ])->assertCreated()->assertJsonPath('data.schedule_status', 'scheduled')->json('data.id');

        $expiredId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Last Month Flash',
            'channel' => 'online',
            'starts_at' => now()->subDays(20)->toIso8601String(),
            'ends_at' => now()->subDays(1)->toIso8601String(),
        ])->assertCreated()->assertJsonPath('data.schedule_status', 'expired')->json('data.id');

        $pausedId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Paused B2B',
            'channel' => 'b2b',
            'is_active' => false,
        ])->assertCreated()->assertJsonPath('data.schedule_status', 'paused')->json('data.id');

        // Assign 2 active store A items + 1 soft-deleted item row onto Wholesale list
        $this->postJson("/api/v1/price-lists/{$b2bId}/items", [
            'items' => [
                ['store_item_id' => $itemA1, 'min_qty' => 1, 'selling_price_paise' => 17000, 'mrp_paise' => 22000],
                ['store_item_id' => $itemA2, 'min_qty' => 1, 'selling_price_paise' => 24000, 'mrp_paise' => 32000],
            ],
        ])->assertOk()->assertJsonPath('data.applied', 2);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $deletedItemA,
            'price_list_id' => $b2bId,
            'min_qty' => 1,
            'mrp_paise' => 12000,
            'selling_price_paise' => 8000,
            'starts_at' => now()->subHour()->toDateTimeString(),
            'ends_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Link 1 active customer + 1 soft-deleted customer to Wholesale list
        DB::table('customers')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'name' => 'Hotel Taj B2B',
                'phone_e164' => '+919900112233',
                'price_list_id' => $b2bId,
                'deleted_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'name' => 'Deleted Corp',
                'phone_e164' => '+919900112244',
                'price_list_id' => $b2bId,
                'deleted_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        // Scoped to Store B: Wholesale has 0 items in Store B, 2 across all stores (deleted item excluded!)
        $indexB = $this->getJson("/api/v1/price-lists?store_id={$this->storeBId}")->assertOk()->json('data');
        $byIdB = collect($indexB)->keyBy('id');

        $this->assertSame(0, $byIdB[$b2bId]['items_count']);
        $this->assertSame(0, $byIdB[$b2bId]['store_items_count']);
        $this->assertSame(2, $byIdB[$b2bId]['all_stores_items_count']);
        $this->assertSame(1, $byIdB[$b2bId]['customers_count']);
        $this->assertSame('active', $byIdB[$b2bId]['schedule_status']);
        $this->assertSame('scheduled', $byIdB[$scheduledId]['schedule_status']);
        $this->assertSame('expired', $byIdB[$expiredId]['schedule_status']);
        $this->assertSame('paused', $byIdB[$pausedId]['schedule_status']);
        // Default list in Store B has 1 item (BRB-001), 3 across all stores (expired & deleted excluded!)
        $this->assertSame(1, $byIdB[$this->defaultPriceListId]['store_items_count']);
        $this->assertSame(3, $byIdB[$this->defaultPriceListId]['all_stores_items_count']);

        // Scoped to Store A: Wholesale shows 2 items
        $indexA = $this->getJson("/api/v1/price-lists?store_id={$this->storeAId}")->assertOk()->json('data');
        $byIdA = collect($indexA)->keyBy('id');
        $this->assertSame(2, $byIdA[$b2bId]['items_count']);
        $this->assertSame(2, $byIdA[$b2bId]['store_items_count']);

        // GET items?store_id=all returns enriched analytics (base price, delta_pct, margin_pct, below_cost)
        $itemsRes = $this->getJson("/api/v1/price-lists/{$b2bId}/items?store_id=all")->assertOk();
        $rows = collect($itemsRes->json('data.items'))->keyBy('sku');
        $this->assertCount(2, $rows);

        $tea = $rows['TEA-100'];
        $this->assertSame('Beverages', $tea['category_name']);
        $this->assertSame('Himalaya Brew', $tea['brand_name']);
        $this->assertSame('pkt', $tea['unit_short']);
        $this->assertSame('Enterprise Price Mart', $tea['store_name']);
        $this->assertSame(20000, $tea['base_selling_price_paise']);
        $this->assertSame(22000, $tea['base_mrp_paise']);
        $this->assertSame(14000, $tea['cost_paise']);
        $this->assertEquals(-15.0, $tea['delta_pct']);
        $this->assertEquals(17.65, $tea['margin_pct']);
        $this->assertFalse($tea['below_cost']);

        $coffee = $rows['COF-100'];
        $this->assertTrue($coffee['below_cost']);
        $this->assertEquals(-20.0, $coffee['delta_pct']);
        $this->assertEquals(-8.33, $coffee['margin_pct']);
    }

    public function test_schedule_filtering_and_precedence_in_resolve_price_list_id_and_simulate(): void
    {
        $this->bootWorkspace();

        $itemId = $this->seedStoreItem($this->storeAId, 'RICE-5KG', 'Aged Basmati 5kg', 50000, 55000, 38000, 100);
        $unlistedItemId = $this->seedStoreItem($this->storeAId, 'SALT-1KG', 'Sea Salt 1kg', 4000, 4500, 2500, 100);

        // Create scheduled (future) + expired + active online lists
        $futureOnlineId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Future Online Flash',
            'channel' => 'online',
            'priority' => 1,
            'starts_at' => now()->addHour()->toIso8601String(),
            'ends_at' => now()->addDays(2)->toIso8601String(),
        ])->assertCreated()->json('data.id');

        $expiredOnlineId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Expired Online Flash',
            'channel' => 'online',
            'priority' => 2,
            'starts_at' => now()->subDays(5)->toIso8601String(),
            'ends_at' => now()->subMinute()->toIso8601String(),
        ])->assertCreated()->json('data.id');

        $activeOnlineId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Online Store Rates',
            'channel' => 'online',
            'priority' => 5,
            'starts_at' => now()->subHour()->toIso8601String(),
            'ends_at' => now()->addDays(5)->toIso8601String(),
        ])->assertCreated()->json('data.id');

        $b2bId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Corporate B2B',
            'channel' => 'b2b',
            'priority' => 3,
        ])->assertCreated()->json('data.id');

        $explicitId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'VIP Cash Counter Rate',
            'channel' => 'wholesale',
            'priority' => 1,
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/price-lists/{$futureOnlineId}/items", [
            'items' => [['store_item_id' => $itemId, 'min_qty' => 1, 'selling_price_paise' => 30000, 'mrp_paise' => 55000]],
        ])->assertOk();
        $this->postJson("/api/v1/price-lists/{$expiredOnlineId}/items", [
            'items' => [['store_item_id' => $itemId, 'min_qty' => 1, 'selling_price_paise' => 31000, 'mrp_paise' => 55000]],
        ])->assertOk();
        $this->postJson("/api/v1/price-lists/{$activeOnlineId}/items", [
            'items' => [['store_item_id' => $itemId, 'min_qty' => 1, 'selling_price_paise' => 45000, 'mrp_paise' => 55000]],
        ])->assertOk();
        $this->postJson("/api/v1/price-lists/{$b2bId}/items", [
            'items' => [
                ['store_item_id' => $itemId, 'min_qty' => 1, 'selling_price_paise' => 42000, 'mrp_paise' => 55000],
                ['store_item_id' => $itemId, 'min_qty' => 10, 'selling_price_paise' => 36000, 'mrp_paise' => 55000],
            ],
        ])->assertOk();
        $this->postJson("/api/v1/price-lists/{$explicitId}/items", [
            'items' => [['store_item_id' => $itemId, 'min_qty' => 1, 'selling_price_paise' => 40000, 'mrp_paise' => 55000]],
        ])->assertOk();

        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $this->tenantId,
            'name' => 'Grand Catering Co',
            'phone_e164' => '+919876543210',
            'price_list_id' => $b2bId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Future & expired lists are skipped; active online list wins for online channel!
        $this->assertSame($activeOnlineId, ActiveItemPrice::resolvePriceListId($this->tenantId, null, 'online'));
        $this->assertFalse(ActiveItemPrice::matchesActivePriceListRate($this->tenantId, $itemId, 30000));
        $this->assertFalse(ActiveItemPrice::matchesActivePriceListRate($this->tenantId, $itemId, 31000));
        $this->assertTrue(ActiveItemPrice::matchesActivePriceListRate($this->tenantId, $itemId, 45000));

        // Time-traveling +2 hours activates Future Online Flash (priority 1 < priority 5)
        $this->assertSame(
            $futureOnlineId,
            ActiveItemPrice::resolvePriceListId($this->tenantId, null, 'online', null, Carbon::now()->addHours(2)),
        );

        // Precedence: Explicit > Customer > Channel > Default
        $this->assertSame($explicitId, ActiveItemPrice::resolvePriceListId($this->tenantId, $customerId, 'online', $explicitId));
        $this->assertSame($b2bId, ActiveItemPrice::resolvePriceListId($this->tenantId, $customerId, 'online'));
        $this->assertSame($this->defaultPriceListId, ActiveItemPrice::resolvePriceListId($this->tenantId, null, 'pos'));

        // Simulate API: Customer B2B beats Online channel + qty=10 triggers bulk min_qty=10 tier (₹360, below ₹380 cost!)
        $simBulk = $this->postJson('/api/v1/price-lists/simulate', [
            'store_id' => $this->storeAId,
            'store_item_id' => $itemId,
            'channel' => 'online',
            'qty' => 10,
            'customer_id' => $customerId,
        ])->assertOk()->json('data');

        $this->assertSame($b2bId, $simBulk['resolved_price_list_id']);
        $this->assertSame('Corporate B2B', $simBulk['resolved_price_list_name']);
        $this->assertSame('b2b', $simBulk['resolved_price_list_channel']);
        $this->assertSame('customer', $simBulk['matched_on']);
        $this->assertSame(36000, $simBulk['selling_price_paise']);
        $this->assertEquals(10.0, $simBulk['min_qty']);
        $this->assertSame(360000, $simBulk['line_total_paise']);
        $this->assertSame(50000, $simBulk['base_selling_price_paise']);
        $this->assertSame(38000, $simBulk['cost_paise']);
        $this->assertSame(14000, $simBulk['savings_paise']);
        $this->assertEquals(-28.0, $simBulk['delta_pct']);
        $this->assertTrue($simBulk['below_cost']);

        // Simulate API: Channel match without customer
        $simChannel = $this->postJson('/api/v1/price-lists/simulate', [
            'store_id' => $this->storeAId,
            'store_item_id' => $itemId,
            'channel' => 'online',
            'qty' => 2,
        ])->assertOk()->json('data');
        $this->assertSame($activeOnlineId, $simChannel['resolved_price_list_id']);
        $this->assertSame('channel', $simChannel['matched_on']);
        $this->assertSame(45000, $simChannel['selling_price_paise']);
        $this->assertSame(90000, $simChannel['line_total_paise']);
        $this->assertFalse($simChannel['below_cost']);

        // Simulate API: Fallback when resolved online list has no override for SALT-1KG
        $simFallback = $this->postJson('/api/v1/price-lists/simulate', [
            'store_id' => $this->storeAId,
            'store_item_id' => $unlistedItemId,
            'channel' => 'online',
            'qty' => 1,
        ])->assertOk()->json('data');
        $this->assertSame($this->defaultPriceListId, $simFallback['resolved_price_list_id']);
        $this->assertSame('fallback', $simFallback['matched_on']);
        $this->assertSame(4000, $simFallback['selling_price_paise']);

        // Simulate API: Explicit price_list_id beats Customer B2B
        $simExplicit = $this->postJson('/api/v1/price-lists/simulate', [
            'store_id' => $this->storeAId,
            'store_item_id' => $itemId,
            'channel' => 'pos',
            'qty' => 1,
            'customer_id' => $customerId,
            'price_list_id' => $explicitId,
        ])->assertOk()->json('data');
        $this->assertSame($explicitId, $simExplicit['resolved_price_list_id']);
        $this->assertSame('explicit', $simExplicit['matched_on']);
        $this->assertSame(40000, $simExplicit['selling_price_paise']);
    }

    public function test_destroy_item_on_custom_list_and_last_base_price_protection_on_default(): void
    {
        $this->bootWorkspace();

        $itemId = $this->seedStoreItem($this->storeAId, 'OIL-1L', 'Groundnut Oil 1L', 25000, 28000, 19000);
        $defaultRowId = (string) DB::table('store_item_prices')
            ->where('store_item_id', $itemId)
            ->where('price_list_id', $this->defaultPriceListId)
            ->value('id');

        // Cannot delete the only active base price on the Default price list!
        $this->deleteJson("/api/v1/price-lists/{$this->defaultPriceListId}/items/{$defaultRowId}")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.last_base_price');

        // Add a bulk tier on Default -> deleting the extra bulk tier is allowed, while original stays protected
        $this->postJson("/api/v1/price-lists/{$this->defaultPriceListId}/items", [
            'items' => [['store_item_id' => $itemId, 'min_qty' => 5, 'selling_price_paise' => 23500, 'mrp_paise' => 28000]],
        ])->assertOk();
        $bulkDefaultRowId = (string) DB::table('store_item_prices')
            ->where('store_item_id', $itemId)
            ->where('price_list_id', $this->defaultPriceListId)
            ->where('min_qty', 5)
            ->value('id');

        $this->deleteJson("/api/v1/price-lists/{$this->defaultPriceListId}/items/{$bulkDefaultRowId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        // Now only 1 active row remains on Default -> protected again!
        $this->deleteJson("/api/v1/price-lists/{$this->defaultPriceListId}/items/{$defaultRowId}")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.last_base_price');

        // Custom list row CAN be deleted cleanly & writes AuditLog
        $customListId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Online Promo',
            'channel' => 'online',
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/price-lists/{$customListId}/items", [
            'items' => [['store_item_id' => $itemId, 'min_qty' => 1, 'selling_price_paise' => 23000, 'mrp_paise' => 28000]],
        ])->assertOk();
        $customRowId = (string) DB::table('store_item_prices')
            ->where('store_item_id', $itemId)
            ->where('price_list_id', $customListId)
            ->value('id');

        $this->deleteJson("/api/v1/price-lists/{$customListId}/items/{$customRowId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true)
            ->assertJsonPath('data.id', $customRowId);

        $this->assertDatabaseMissing('store_item_prices', ['id' => $customRowId]);
        $this->assertTrue(
            DB::table('audit_logs')
                ->where('tenant_id', $this->tenantId)
                ->where('action', 'catalog.price_list_item_deleted')
                ->where('subject_id', $customRowId)
                ->exists(),
        );
    }

    public function test_bulk_generate_preview_dry_run_and_apply_with_rounding_and_below_cost(): void
    {
        $this->bootWorkspace();

        $catId = (string) Str::uuid7();
        DB::table('tenant_categories')->insert([
            'id' => $catId,
            'tenant_id' => $this->tenantId,
            'code' => 'SNK',
            'name' => 'Snacks',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $item1 = $this->seedStoreItem($this->storeAId, 'SNK-01', 'Masala Chips', 10000, 12000, 7500, 50, ['category_id' => $catId]);
        $item2 = $this->seedStoreItem($this->storeAId, 'SNK-02', 'Cashew Pack', 10000, 11000, 9200, 50, ['category_id' => $catId]);
        $this->seedStoreItem($this->storeAId, 'OTH-01', 'No Cost Item', 20000, 22000, 0, 50);

        $wsListId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Wholesale Snacks',
            'channel' => 'wholesale',
        ])->assertCreated()->json('data.id');

        // Reject discount_pct > 95
        $this->postJson("/api/v1/price-lists/{$wsListId}/bulk-generate", [
            'store_id' => $this->storeAId,
            'scope' => 'all',
            'rule_type' => 'discount_pct',
            'percent' => 96,
        ])->assertStatus(422);

        // Preview dry-run: 15% discount on Snacks category, nearest ₹1 -> ₹85 (8500 paise); Cashew (cost ₹92) flagged below_cost!
        $previewRes = $this->postJson("/api/v1/price-lists/{$wsListId}/bulk-generate", [
            'store_id' => $this->storeAId,
            'scope' => 'category',
            'category_id' => $catId,
            'rule_type' => 'discount_pct',
            'percent' => 15,
            'min_qty' => 5,
            'rounding' => 'nearest_1',
            'preview' => true,
        ])->assertOk()->json('data');

        $this->assertSame(2, $previewRes['total_matched']);
        $this->assertSame(0, $previewRes['skipped_count']);
        $this->assertSame(1, $previewRes['below_cost_count']);
        $this->assertCount(2, $previewRes['sample']);
        // Dry-run MUST NOT write to DB!
        $this->assertSame(0, DB::table('store_item_prices')->where('price_list_id', $wsListId)->count());

        $sampleBySku = collect($previewRes['sample'])->keyBy('sku');
        $this->assertSame(8500, $sampleBySku['SNK-01']['generated_selling_paise']);
        $this->assertSame(12000, $sampleBySku['SNK-01']['generated_mrp_paise']);
        $this->assertFalse($sampleBySku['SNK-01']['below_cost']);
        $this->assertTrue($sampleBySku['SNK-02']['below_cost']);

        // Real apply writes 2 rows + AuditLog
        $applyRes = $this->postJson("/api/v1/price-lists/{$wsListId}/bulk-generate", [
            'store_id' => $this->storeAId,
            'scope' => 'category',
            'category_id' => $catId,
            'rule_type' => 'discount_pct',
            'percent' => 15,
            'min_qty' => 5,
            'rounding' => 'nearest_1',
            'preview' => false,
        ])->assertOk()->json('data');

        $this->assertSame(2, $applyRes['applied']);
        $this->assertSame(1, $applyRes['below_cost_count']);
        $this->assertSame(2, DB::table('store_item_prices')->where('price_list_id', $wsListId)->count());
        $this->assertSame(8500, (int) ActiveItemPrice::forItem($item1, null, $wsListId, 5)->selling_price_paise);
        $this->assertSame(8500, (int) ActiveItemPrice::forItem($item2, null, $wsListId, 5)->selling_price_paise);

        // cost_markup_pct skips items without cost_paise and supports ending_99 rounding
        $costPreview = $this->postJson("/api/v1/price-lists/{$wsListId}/bulk-generate", [
            'store_id' => $this->storeAId,
            'scope' => 'all',
            'rule_type' => 'cost_markup_pct',
            'percent' => 20,
            'rounding' => 'ending_99',
            'preview' => true,
        ])->assertOk()->json('data');

        $this->assertSame(2, $costPreview['total_matched']);
        $this->assertSame(1, $costPreview['skipped_count']);
        $costSample = collect($costPreview['sample'])->keyBy('sku');
        // 7500 * 1.2 = 9000 -> ending_99 -> 8999 paise (₹89.99)
        $this->assertSame(8999, $costSample['SNK-01']['generated_selling_paise']);
    }

    public function test_export_csv_sanitization_and_round_trip_reimport(): void
    {
        $this->bootWorkspace();

        $item1 = $this->seedStoreItem($this->storeAId, 'EXP-01', '=CMD|"/C calc"!A0', 15000, 18000, 10000);
        $item2 = $this->seedStoreItem($this->storeAId, 'EXP-02', 'Organic Honey 500g', 32000, 35000, 22000);

        $listId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Online Rate Sheet',
            'channel' => 'online',
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/price-lists/{$listId}/items", [
            'items' => [
                ['store_item_id' => $item1, 'min_qty' => 2, 'selling_price_paise' => 13500, 'mrp_paise' => 18000],
            ],
        ])->assertOk();

        $exportRes = $this->get("/api/v1/price-lists/{$listId}/export?store_id={$this->storeAId}&include_all_store_skus=1")
            ->assertOk();
        $this->assertStringContainsString('text/csv', (string) $exportRes->headers->get('Content-Type'));

        $csv = $exportRes->getContent();
        $this->assertIsString($csv);
        $lines = preg_split('/\r\n|\r|\n/', trim($csv)) ?: [];
        $this->assertSame('sku,min_qty,selling_price_rupees,mrp_rupees,product_name,base_price_rupees', $lines[0]);
        $this->assertCount(3, $lines);

        // Formula injection sanitized with leading single quote
        $row1 = str_getcsv($lines[1]);
        $this->assertSame('EXP-01', $row1[0]);
        $this->assertSame('2', $row1[1]);
        $this->assertSame('135.00', $row1[2]);
        $this->assertSame('180.00', $row1[3]);
        $this->assertStringStartsWith("'=", (string) $row1[4]);
        $this->assertSame('150.00', $row1[5]);

        // Round-trip re-import exported 6-column CSV with edited price for EXP-02
        $modifiedCsv = str_replace('EXP-02,1,320.00,350.00', 'EXP-02,1,295.00,350.00', $csv);
        $this->postJson("/api/v1/price-lists/{$listId}/items", [
            'store_id' => $this->storeAId,
            'csv_text' => $modifiedCsv,
        ])->assertOk()->assertJsonPath('data.applied', 2);

        $this->assertSame(29500, (int) ActiveItemPrice::forItem($item2, null, $listId, 1)->selling_price_paise);
    }

    public function test_online_storefront_catalog_matches_cart_quote_for_online_price_list(): void
    {
        $this->bootWorkspace();

        $itemId = $this->seedStoreItem($this->storeAId, 'SF-MANGO', 'Alphonso Mango Box', 25000, 30000, 15000, 40);

        $onlineListId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Online Store Special',
            'channel' => 'online',
            'priority' => 2,
            'is_active' => true,
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/price-lists/{$onlineListId}/items", [
            'items' => [[
                'store_item_id' => $itemId,
                'min_qty' => 1,
                'selling_price_paise' => 18000,
                'mrp_paise' => 30000,
            ]],
        ])->assertOk();

        // 1. StorefrontPublicCatalogController::publicItems returns online rate (18000, NOT base 25000!)
        $pubItems = $this->getJson("/api/v1/public/stores/{$this->slug}/items")->assertOk()->json('data');
        $mangoItem = collect($pubItems)->firstWhere('id', $itemId);
        $this->assertNotNull($mangoItem);
        $this->assertSame(18000, $mangoItem['selling_price_paise']);

        // 2. PublicShopController::marketplaceItems returns online rate (18000)
        $marketItems = $this->getJson('/api/v1/public/marketplace/items?q=SF-MANGO')->assertOk()->json('data');
        $marketMango = collect($marketItems)->firstWhere('id', $itemId);
        $this->assertNotNull($marketMango);
        $this->assertSame(18000, $marketMango['selling_price_paise']);

        // 3. StorefrontCartQuoteAction returns identical 18000 rate (100% parity!)
        $quoteRes = $this->postJson("/api/v1/public/stores/{$this->slug}/cart/quote", [
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertOk()->json('data');
        $this->assertSame(18000, (int) ($quoteRes['available_lines'][0]['unit_price_paise'] ?? 0));
        $this->assertSame(36000, (int) ($quoteRes['subtotal_paise'] ?? 0));

        // 4. Authenticated B2B customer on storefront sees their customer-assigned B2B rate (16500)
        $b2bListId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Storefront B2B VIP',
            'channel' => 'b2b',
            'priority' => 1,
        ])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/price-lists/{$b2bListId}/items", [
            'items' => [[
                'store_item_id' => $itemId,
                'min_qty' => 1,
                'selling_price_paise' => 16500,
                'mrp_paise' => 30000,
            ]],
        ])->assertOk();

        $b2bCustomerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $b2bCustomerId,
            'tenant_id' => $this->tenantId,
            'name' => 'B2B Buyer',
            'phone_e164' => '+919811223344',
            'price_list_id' => $b2bListId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $b2bToken = app(StorefrontCustomerAuthService::class)->issueSession($this->tenantId, $this->storeAId, $b2bCustomerId);

        $b2bPubItems = $this->withHeader('Authorization', 'Bearer '.$b2bToken)
            ->getJson("/api/v1/public/stores/{$this->slug}/items")
            ->assertOk()
            ->json('data');
        $b2bMango = collect($b2bPubItems)->firstWhere('id', $itemId);
        $this->assertSame(16500, $b2bMango['selling_price_paise']);
    }

    public function test_pos_quote_checkout_and_offline_sync_honor_explicit_price_list_id(): void
    {
        $this->bootWorkspace();

        $itemId = $this->seedStoreItem($this->storeAId, 'POS-WH-01', 'Sugar 5kg Sack', 25000, 28000, 19000, 100);

        $wholesaleId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Cashier Wholesale Card',
            'channel' => 'wholesale',
            'priority' => 3,
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/price-lists/{$wholesaleId}/items", [
            'items' => [[
                'store_item_id' => $itemId,
                'min_qty' => 1,
                'selling_price_paise' => 17000,
                'mrp_paise' => 28000,
            ]],
        ])->assertOk();

        // 1. POS Quote honors explicit price_list_id
        $quote = $this->postJson("/api/v1/stores/{$this->storeAId}/pos/quote", [
            'price_list_id' => $wholesaleId,
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertOk()->json('data');
        $this->assertSame(17000, $quote['lines'][0]['unit_price_paise']);
        $this->assertSame(34000, $quote['subtotal_paise']);

        // 2. POS Sale Checkout honors explicit price_list_id directly (no manual price_reason needed!)
        $saleRes = $this->postJson("/api/v1/stores/{$this->storeAId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 34000,
            'price_list_id' => $wholesaleId,
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 2],
            ],
        ])->assertCreated()->json('data');

        $this->assertSame(34000, (int) $saleRes['total_paise']);
        $saleLine = DB::table('sale_lines')->where('sale_id', $saleRes['id'])->first();
        $this->assertSame(17000, (int) $saleLine->unit_price_paise);

        // 3. Offline POS Sync honors explicit price_list_id
        $syncUuid = (string) Str::uuid7();
        $syncRes = $this->postJson("/api/v1/stores/{$this->storeAId}/sales/sync", [
            'sales' => [[
                'client_uuid' => $syncUuid,
                'cash_tender_paise' => 17000,
                'price_list_id' => $wholesaleId,
                'lines' => [
                    ['store_item_id' => $itemId, 'qty' => 1, 'unit_price_paise' => 17000],
                ],
            ]],
        ])->assertOk()->json('data');

        $this->assertSame(1, $syncRes['synced_count']);
        $syncedSaleId = (string) $syncRes['results'][0]['sale_id'];
        $syncedSale = DB::table('sales')->where('id', $syncedSaleId)->first();
        $this->assertSame(17000, (int) $syncedSale->total_paise);
    }

    public function test_pos_bootstrap_and_receipt_settings_auto_print_defaults_on_and_honors_explicit_false(): void
    {
        $this->bootWorkspace();

        // Fresh store with no printer config -> auto_print defaults to TRUE for POS & Online (and Kiosk)
        $bootFresh = $this->getJson("/api/v1/stores/{$this->storeAId}/pos-bootstrap")->assertOk()->json('data');
        $this->assertTrue($bootFresh['channels']['pos']['auto_print']);
        $this->assertTrue($bootFresh['channels']['online']['auto_print']);
        $this->assertTrue($bootFresh['store']['printer']['channels']['pos']['auto_print']);
        $this->assertTrue($bootFresh['store']['printer']['channels']['online']['auto_print']);

        $receiptFresh = $this->getJson("/api/v1/stores/{$this->storeAId}/receipt")->assertOk()->json('data');
        $this->assertTrue($receiptFresh['printer_settings']['channels']['pos']['auto_print']);
        $this->assertTrue($receiptFresh['printer_settings']['channels']['online']['auto_print']);
        $this->assertTrue($receiptFresh['printer_settings']['channels']['kiosk']['auto_print']);

        // Explicitly turn auto_print OFF -> MUST be honored as false!
        $this->putJson("/api/v1/stores/{$this->storeAId}/receipt", [
            'printer_settings' => [
                'channels' => [
                    'pos' => ['auto_print' => false, 'paper_width_mm' => 80],
                    'online' => ['auto_print' => false],
                ],
            ],
        ])->assertOk();

        $bootDisabled = $this->getJson("/api/v1/stores/{$this->storeAId}/pos-bootstrap")->assertOk()->json('data');
        $this->assertFalse($bootDisabled['channels']['pos']['auto_print']);
        $this->assertFalse($bootDisabled['channels']['online']['auto_print']);
        $this->assertFalse($bootDisabled['store']['printer']['channels']['pos']['auto_print']);
        $this->assertFalse($bootDisabled['store']['printer']['channels']['online']['auto_print']);

        $receiptDisabled = $this->getJson("/api/v1/stores/{$this->storeAId}/receipt")->assertOk()->json('data');
        $this->assertFalse($receiptDisabled['printer_settings']['channels']['pos']['auto_print']);
        $this->assertFalse($receiptDisabled['printer_settings']['channels']['online']['auto_print']);
        $this->assertTrue($receiptDisabled['printer_settings']['channels']['kiosk']['auto_print']);
    }
}
