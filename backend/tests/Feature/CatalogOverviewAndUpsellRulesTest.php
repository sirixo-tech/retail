<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Models\RecommendationRule;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class CatalogOverviewAndUpsellRulesTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant_id: string, store_id: string, slug: string}
     */
    private function bootTenantAndLogin(string $slug, string $email, string $businessName): array
    {
        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => $businessName,
            'owner_name' => 'Owner '.$slug,
            'email' => $email,
            'phone' => '98'.str_pad((string) random_int(10000000, 99999999), 8, '0', STR_PAD_LEFT),
            'password' => 'first-pass-1',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $reg->json('data.store_id');
        $storeId = (string) $reg->json('data.branch_id');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $email,
            'password' => 'first-pass-1',
            'store_id' => $tenantId,
            'branch_id' => $storeId,
        ])->assertOk();

        $this->changeRequiredPassword();
        $this->enableStorefront();

        Store::withoutTenancy()->where('id', $storeId)->update([
            'public_slug' => $slug,
            'accepts_online_orders' => true,
        ]);
        Store::forgetPublicCache(null, $slug);

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'slug' => $slug,
        ];
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function createProduct(string $storeId, string $name, string $sku, int $pricePaise = 10000, array $overrides = []): string
    {
        $payload = array_merge([
            'store_id' => $storeId,
            'name' => $name,
            'sku' => $sku,
            'selling_price_paise' => $pricePaise,
            'mrp_paise' => $pricePaise + 1000,
            'cost_paise' => (int) floor($pricePaise * 0.6),
            'gst_bps' => 500,
            'opening_qty' => 25,
            'reorder_point' => 5,
            'online_visible' => true,
            'kiosk_visible' => true,
            'is_available' => true,
            'track_stock' => true,
        ], $overrides);

        $res = $this->postJson('/api/v1/catalog/own/products', $payload)->assertCreated();

        return (string) $res->json('data.id');
    }

    public function test_1_recommendation_rules_crud_toggle_stats_legacy_sync_and_rls_isolation(): void
    {
        $this->seed();

        $tenantA = $this->bootTenantAndLogin('upsell-alpha', 'owner@alpha-upsell.test', 'Alpha Retail');
        $storeA = $tenantA['store_id'];
        $tenantAId = $tenantA['tenant_id'];

        $catMains = (string) $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Mains',
            'code' => 'MAINS',
        ])->assertCreated()->json('data.id');

        $burgerId = $this->createProduct($storeA, 'Classic Burger', 'BRG-01', 19900, ['category_id' => $catMains]);
        $friesId = $this->createProduct($storeA, 'Crispy Fries', 'FRS-01', 9900, ['category_id' => $catMains, 'is_popular' => true]);
        $colaId = $this->createProduct($storeA, 'Cold Cola', 'COL-01', 6900);
        $brownieId = $this->createProduct($storeA, 'Fudge Brownie', 'BRW-01', 12900);

        // Create second tenant (Tenant B) to test cross-tenant ownership rejection and RLS isolation
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $tenantB = $this->bootTenantAndLogin('upsell-beta', 'owner@beta-upsell.test', 'Beta Retail');
        $storeB = $tenantB['store_id'];
        $tenantBId = $tenantB['tenant_id'];
        $betaItemId = $this->createProduct($storeB, 'Beta Coffee', 'BET-01', 15000);
        $betaCatId = (string) $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Beta Drinks',
            'code' => 'BDRK',
        ])->assertCreated()->json('data.id');

        // Re-login as Tenant A
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@alpha-upsell.test',
            'password' => 'second-pass-1',
            'store_id' => $tenantAId,
            'branch_id' => $storeA,
        ])->assertOk();

        // Store with 0 rules retains legacy is_popular flags untouched
        $friesInitialDetails = json_decode((string) DB::table('store_items')->where('id', $friesId)->value('details'), true);
        $this->assertTrue((bool) ($friesInitialDetails['is_popular'] ?? false));

        // Cross-tenant item / category rejected with 422
        $this->postJson("/api/v1/stores/{$storeA}/recommendation-rules", [
            'title' => 'Cross Tenant Bad Suggestion',
            'trigger_type' => 'always',
            'suggested_item_ids' => [$betaItemId],
        ])->assertStatus(422);

        $this->postJson("/api/v1/stores/{$storeA}/recommendation-rules", [
            'title' => 'Cross Tenant Bad Category',
            'trigger_type' => 'category',
            'trigger_category_id' => $betaCatId,
            'suggested_item_ids' => [$friesId],
        ])->assertStatus(422);

        // 1. Create Item rule, Category rule, and Always/Popular rule
        $itemRuleRes = $this->postJson("/api/v1/stores/{$storeA}/recommendation-rules", [
            'title' => 'Burger -> Fries & Cola',
            'trigger_type' => 'item',
            'trigger_item_id' => $burgerId,
            'rule_kind' => 'upsell',
            'suggested_item_ids' => [$friesId, $colaId],
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => false],
            'priority' => 10,
        ])->assertCreated();
        $itemRuleId = (string) $itemRuleRes->json('data.id');
        $this->assertSame($burgerId, $itemRuleRes->json('data.trigger_item.id'));
        $this->assertCount(2, $itemRuleRes->json('data.suggested_items'));

        $catRuleRes = $this->postJson("/api/v1/stores/{$storeA}/recommendation-rules", [
            'title' => 'Mains -> Brownie',
            'trigger_type' => 'category',
            'trigger_category_id' => $catMains,
            'rule_kind' => 'recommended',
            'suggested_item_ids' => [$brownieId],
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => true],
            'priority' => 20,
        ])->assertCreated();
        $catRuleId = (string) $catRuleRes->json('data.id');
        $this->assertSame($catMains, $catRuleRes->json('data.trigger_category.id'));

        $alwaysRuleRes = $this->postJson("/api/v1/stores/{$storeA}/recommendation-rules", [
            'title' => 'Store Favorites',
            'trigger_type' => 'always',
            'rule_kind' => 'popular',
            'suggested_item_ids' => [$colaId, $brownieId],
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => true],
            'priority' => 30,
        ])->assertCreated();
        $alwaysRuleId = (string) $alwaysRuleRes->json('data.id');

        // Legacy is_popular + popular_rank synced from active always/popular rule
        $colaDetails = json_decode((string) DB::table('store_items')->where('id', $colaId)->value('details'), true);
        $brownieDetails = json_decode((string) DB::table('store_items')->where('id', $brownieId)->value('details'), true);
        $friesDetails = json_decode((string) DB::table('store_items')->where('id', $friesId)->value('details'), true);
        $this->assertTrue((bool) ($colaDetails['is_popular'] ?? false));
        $this->assertSame(1, (int) ($colaDetails['popular_rank'] ?? 0));
        $this->assertTrue((bool) ($brownieDetails['is_popular'] ?? false));
        $this->assertSame(2, (int) ($brownieDetails['popular_rank'] ?? 0));
        $this->assertFalse((bool) ($friesDetails['is_popular'] ?? true));

        // 2. Index returns hydrated rules + exact stats
        $listRes = $this->getJson("/api/v1/stores/{$storeA}/recommendation-rules")->assertOk();
        $listRes->assertJsonPath('data.stats.total_rules', 3)
            ->assertJsonPath('data.stats.active_rules', 3)
            ->assertJsonPath('data.stats.paused_rules', 0)
            ->assertJsonPath('data.stats.item_rules', 1)
            ->assertJsonPath('data.stats.category_rules', 1)
            ->assertJsonPath('data.stats.always_on_rules', 1)
            ->assertJsonPath('data.stats.total_suggestions', 5);

        $firstSuggested = $listRes->json('data.rules.0.suggested_items.0');
        $this->assertArrayHasKey('id', $firstSuggested);
        $this->assertArrayHasKey('name', $firstSuggested);
        $this->assertArrayHasKey('sku', $firstSuggested);
        $this->assertArrayHasKey('category', $firstSuggested);
        $this->assertArrayHasKey('image', $firstSuggested);
        $this->assertArrayHasKey('selling_price_paise', $firstSuggested);
        $this->assertArrayHasKey('is_available', $firstSuggested);
        $this->assertArrayHasKey('on_hand', $firstSuggested);

        // 3. Update rule
        $this->putJson("/api/v1/stores/{$storeA}/recommendation-rules/{$itemRuleId}", [
            'title' => 'Burger Combo Upsell',
            'trigger_type' => 'item',
            'trigger_item_id' => $burgerId,
            'rule_kind' => 'upsell',
            'suggested_item_ids' => [$friesId],
            'priority' => 5,
        ])->assertOk()
            ->assertJsonPath('data.title', 'Burger Combo Upsell')
            ->assertJsonPath('data.priority', 5);

        // 4. Toggle rule OFF & check stats + legacy popular sync
        $this->patchJson("/api/v1/stores/{$storeA}/recommendation-rules/{$alwaysRuleId}/toggle")
            ->assertOk()
            ->assertJsonPath('data.is_active', false);

        $listAfterPause = $this->getJson("/api/v1/stores/{$storeA}/recommendation-rules")->assertOk();
        $listAfterPause->assertJsonPath('data.stats.active_rules', 2)
            ->assertJsonPath('data.stats.paused_rules', 1);

        $colaAfterPause = json_decode((string) DB::table('store_items')->where('id', $colaId)->value('details'), true);
        $this->assertFalse((bool) ($colaAfterPause['is_popular'] ?? true));

        // 5. Delete rule
        $this->deleteJson("/api/v1/stores/{$storeA}/recommendation-rules/{$catRuleId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true)
            ->assertJsonPath('data.id', $catRuleId);

        // 6. Verify PostgreSQL RLS & cross-tenant isolation
        $this->assertContains('recommendation_rules', RlsHelper::TENANT_TABLES);

        $visibleForTenantB = app(TenantContext::class)->actingAsTenant(
            $tenantBId,
            static fn (): int => RecommendationRule::query()->count()
        );
        $this->assertSame(0, $visibleForTenantB);

        $visibleForTenantA = app(TenantContext::class)->actingAsTenant(
            $tenantAId,
            static fn (): int => RecommendationRule::query()->count()
        );
        $this->assertSame(2, $visibleForTenantA);

        if (DB::getDriverName() === 'pgsql') {
            $rlsRow = DB::selectOne("
                SELECT relrowsecurity, relforcerowsecurity
                FROM pg_class
                WHERE relname = 'recommendation_rules' AND relkind = 'r'
            ");
            $this->assertNotNull($rlsRow);
            $this->assertTrue((bool) $rlsRow->relrowsecurity);
            $this->assertTrue((bool) $rlsRow->relforcerowsecurity);

            $policy = DB::selectOne("
                SELECT policyname
                FROM pg_policies
                WHERE tablename = 'recommendation_rules' AND policyname = 'tenant_isolation_policy'
            ");
            $this->assertNotNull($policy);
        }
    }

    public function test_2_cart_aware_resolution_specificity_availability_history_fill_and_channels(): void
    {
        $this->seed();

        $env = $this->bootTenantAndLogin('upsell-resolve', 'owner@resolve.test', 'Resolve Mart');
        $storeId = $env['store_id'];
        $tenantId = $env['tenant_id'];
        $slug = $env['slug'];

        $catMains = (string) $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Mains',
            'code' => 'MNS',
        ])->assertCreated()->json('data.id');

        $burgerId = $this->createProduct($storeId, 'Paneer Burger', 'RES-BRG', 22000, ['category_id' => $catMains]);
        $unavailableId = $this->createProduct($storeId, 'Sold Out Shake', 'RES-OOS', 14000, ['is_available' => false]);
        $friesId = $this->createProduct($storeId, 'Peri Peri Fries', 'RES-FRS', 11000);
        $colaId = $this->createProduct($storeId, 'Mint Cola', 'RES-COL', 7000);
        $brownieId = $this->createProduct($storeId, 'Warm Brownie', 'RES-BRW', 13000);
        $coPurchasedId = $this->createProduct($storeId, 'Garlic Dip', 'RES-DIP', 4000);
        $posBestsellerId = $this->createProduct($storeId, 'Masala Chai', 'RES-CHA', 5000);
        $legacyPopularId = $this->createProduct($storeId, 'Signature Cookie', 'RES-COK', 6000);
        $kioskOnlyId = $this->createProduct($storeId, 'Kiosk Express Water', 'RES-WTR', 3000);

        // Rule priorities intentionally inverted (always=1, category=2, item=3) to prove specificity beats raw priority!
        $alwaysRuleId = (string) $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Always Popular',
            'trigger_type' => 'always',
            'rule_kind' => 'popular',
            'suggested_item_ids' => [$burgerId, $brownieId], // burgerId is in cart -> must be excluded
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => true],
            'priority' => 1,
        ])->assertCreated()->json('data.id');

        $catRuleId = (string) $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Mains Category Pair',
            'trigger_type' => 'category',
            'trigger_category_id' => $catMains,
            'rule_kind' => 'recommended',
            'suggested_item_ids' => [$friesId, $colaId], // friesId duplicates item rule -> must dedupe
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => true],
            'priority' => 2,
        ])->assertCreated()->json('data.id');

        $itemRuleId = (string) $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Burger Direct Upsell',
            'trigger_type' => 'item',
            'trigger_item_id' => $burgerId,
            'rule_kind' => 'upsell',
            'suggested_item_ids' => [$unavailableId, $friesId], // unavailableId must be skipped
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => false],
            'priority' => 3,
        ])->assertCreated()->json('data.id');

        $kioskRuleId = (string) $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Kiosk Exclusive Add-on',
            'trigger_type' => 'item',
            'trigger_item_id' => $burgerId,
            'rule_kind' => 'upsell',
            'suggested_item_ids' => [$kioskOnlyId],
            'channels' => ['online' => false, 'pos' => false, 'kiosk' => true],
            'priority' => 1,
        ])->assertCreated()->json('data.id');

        // Mark legacyPopularId with legacy is_popular flag AFTER rules created so it tests final tie-breaker
        DB::table('store_items')->where('id', $legacyPopularId)->update([
            'details' => json_encode(['is_popular' => true, 'popular_rank' => 1]),
        ]);

        // Seed real order history (order_lines co-purchased with burgerId + sale_lines POS bestseller)
        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'number' => 'ORD-HIST-001',
            'status' => 'delivered',
            'fulfillment' => 'pickup',
            'customer_name' => 'Past Shopper',
            'customer_phone' => '9876543210',
            'subtotal_paise' => 26000,
            'delivery_fee_paise' => 0,
            'total_paise' => 26000,
            'payment_status' => 'captured',
            'created_at' => now()->subDays(5),
            'updated_at' => now()->subDays(5),
        ]);
        DB::table('order_lines')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'order_id' => $orderId,
                'store_item_id' => $burgerId,
                'name_snapshot' => 'Paneer Burger',
                'qty' => 1,
                'unit_price_paise' => 22000,
                'created_at' => now()->subDays(5),
                'updated_at' => now()->subDays(5),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'order_id' => $orderId,
                'store_item_id' => $coPurchasedId,
                'name_snapshot' => 'Garlic Dip',
                'qty' => 2,
                'unit_price_paise' => 4000,
                'created_at' => now()->subDays(5),
                'updated_at' => now()->subDays(5),
            ],
        ]);

        $counterId = (string) DB::table('counters')->where('store_id', $storeId)->value('id');
        if ($counterId === '') {
            $counterId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'name' => 'Counter 1',
                'code' => 'C1',
                'kind' => 'pos',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $shiftId = (string) Str::uuid7();
        $userId = (string) DB::table('users')->where('email', 'owner@resolve.test')->value('id');
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterId,
            'user_id' => $userId,
            'opened_at' => now()->subDays(2),
            'opening_cash_paise' => 0,
            'status' => 'closed',
            'created_at' => now()->subDays(2),
            'updated_at' => now()->subDays(2),
        ]);
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
            'number' => 'INV-HIST-001',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 50000,
            'total_paise' => 50000,
            'created_at' => now()->subDays(2),
            'updated_at' => now()->subDays(2),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'sale_id' => $saleId,
            'store_item_id' => $posBestsellerId,
            'description_snapshot' => 'Masala Chai',
            'qty' => 10,
            'unit_price_paise' => 5000,
            'taxable_paise' => 47619,
            'line_total_paise' => 50000,
            'created_at' => now()->subDays(2),
            'updated_at' => now()->subDays(2),
        ]);

        // 1. Public online resolution: item > category > always > co-purchased history > POS history > legacy is_popular
        $onlineRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'channel' => 'online',
            'cart_item_ids' => [$burgerId],
            'limit' => 6,
        ])->assertOk();

        $items = $onlineRes->json('data.items');
        $this->assertCount(6, $items);
        $ids = array_column($items, 'id');

        $this->assertSame([
            $friesId,         // item rule (unavailableId skipped)
            $colaId,          // category rule (friesId deduped)
            $brownieId,       // always rule (burgerId in cart excluded)
            $coPurchasedId,   // order_lines co-purchased history
            $posBestsellerId, // sale_lines overall popular history
            $legacyPopularId, // legacy is_popular tie-breaker
        ], $ids);

        $this->assertNotContains($unavailableId, $ids);
        $this->assertNotContains($burgerId, $ids);
        $this->assertNotContains($kioskOnlyId, $ids);

        $this->assertSame('manual_rule', $items[0]['source']);
        $this->assertSame($itemRuleId, $items[0]['matched_rule_id']);
        $this->assertSame('upsell', $items[0]['rule_kind']);

        $this->assertSame('manual_rule', $items[1]['source']);
        $this->assertSame($catRuleId, $items[1]['matched_rule_id']);
        $this->assertSame('recommended', $items[1]['rule_kind']);

        $this->assertSame('manual_rule', $items[2]['source']);
        $this->assertSame($alwaysRuleId, $items[2]['matched_rule_id']);
        $this->assertSame('popular', $items[2]['rule_kind']);

        $this->assertSame('order_history', $items[3]['source']);
        $this->assertSame('upsell', $items[3]['rule_kind']);
        $this->assertNull($items[3]['matched_rule_id']);

        $this->assertSame('order_history', $items[4]['source']);
        $this->assertSame('popular', $items[4]['rule_kind']);

        $this->assertSame('order_history', $items[5]['source']);
        $this->assertSame('popular', $items[5]['rule_kind']);

        // 2. Authenticated POS recommendations endpoint
        $posRes = $this->postJson("/api/v1/stores/{$storeId}/recommendations", [
            'channel' => 'pos',
            'cart_item_ids' => [$burgerId],
            'limit' => 3,
        ])->assertOk();
        $this->assertSame([$friesId, $colaId, $brownieId], array_column($posRes->json('data.items'), 'id'));

        // 3. Kiosk channel respects channel flags (kioskRuleId active, itemRuleId excluded on kiosk!)
        $kioskRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'channel' => 'kiosk',
            'cart_item_ids' => [$burgerId],
            'limit' => 4,
        ])->assertOk();
        $kioskItems = $kioskRes->json('data.items');
        $this->assertSame($kioskOnlyId, $kioskItems[0]['id']);
        $this->assertSame($kioskRuleId, $kioskItems[0]['matched_rule_id']);
    }

    public function test_3_public_bootstraps_expose_channel_rules_and_is_available_blocks_kiosk_ordering(): void
    {
        $this->seed();

        $env = $this->bootTenantAndLogin('upsell-kiosk', 'owner@kiosk-rules.test', 'Kiosk Rules Mart');
        $storeId = $env['store_id'];
        $slug = $env['slug'];

        $itemA = $this->createProduct($storeId, 'Cold Coffee', 'KRN-01', 12000);
        $itemB = $this->createProduct($storeId, 'Butter Croissant', 'KRN-02', 9500);

        $onlineOnlyRuleId = (string) $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Online Only Upsell',
            'trigger_type' => 'always',
            'rule_kind' => 'upsell',
            'suggested_item_ids' => [$itemB],
            'channels' => ['online' => true, 'pos' => false, 'kiosk' => false],
            'priority' => 10,
        ])->assertCreated()->json('data.id');

        $kioskOnlyRuleId = (string) $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Kiosk Only Upsell',
            'headline' => 'Pair your coffee with a warm croissant',
            'trigger_type' => 'item',
            'trigger_item_id' => $itemA,
            'rule_kind' => 'recommended',
            'suggested_item_ids' => [$itemB],
            'channels' => ['online' => false, 'pos' => false, 'kiosk' => true],
            'hide_out_of_stock' => true,
            'priority' => 5,
        ])->assertCreated()->json('data.id');

        // Paused rule must never appear in public bootstraps
        $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Paused Rule',
            'trigger_type' => 'always',
            'suggested_item_ids' => [$itemA],
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => true],
            'is_active' => false,
        ])->assertCreated();

        // 1. publicStore exposes ONLY active online rules
        $pubStore = $this->getJson("/api/v1/public/stores/{$slug}")->assertOk();
        $onlineRules = $pubStore->json('data.recommendation_rules');
        $this->assertCount(1, $onlineRules);
        $this->assertSame($onlineOnlyRuleId, $onlineRules[0]['id']);

        // 2. Pair a Kiosk terminal and inspect GET /api/v1/kiosk/bootstrap
        $kioskRes = $this->postJson("/api/v1/stores/{$storeId}/terminals", [
            'name' => 'Lobby Kiosk 1',
            'code' => 'K1',
            'kind' => 'kiosk',
            'pin' => '2580',
        ])->assertCreated();
        $kioskId = (string) $kioskRes->json('data.id');
        $pairRes = $this->postJson("/api/v1/stores/{$storeId}/terminals/{$kioskId}/pair", [])->assertOk();
        $claimRes = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairRes->json('data.raw_code'),
            'device_name' => 'Kiosk Test Device',
        ])->assertCreated();
        $kioskToken = (string) $claimRes->json('data.token');

        $boot1 = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $this->flushHeaders();

        $kioskRules = $boot1->json('data.recommendation_rules');
        $this->assertCount(1, $kioskRules);
        $this->assertSame($kioskOnlyRuleId, $kioskRules[0]['id']);
        $this->assertSame('Pair your coffee with a warm croissant', $kioskRules[0]['headline']);
        $this->assertNull($kioskRules[0]['min_cart_paise']);
        $this->assertTrue((bool) $kioskRules[0]['hide_out_of_stock']);

        // 3. Toggle is_available = false on itemA -> reflects unavailable on kiosk bootstrap & blocks kioskOrder with 422 validation.item_unavailable!
        $this->patchJson("/api/v1/catalog/own/products/{$itemA}", [
            'is_available' => false,
        ])->assertOk();

        $boot2 = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $kioskItemA = collect($boot2->json('data.products'))->firstWhere('id', $itemA);
        $this->assertNotNull($kioskItemA);
        $this->assertFalse((bool) $kioskItemA['is_available']);
        $this->assertFalse((bool) $kioskItemA['in_stock']);
        $this->assertFalse((bool) $kioskItemA['can_order']);
        $this->assertEquals(0.0, (float) $kioskItemA['on_hand']);

        // ?available_only=1 excludes is_available=false items completely
        $bootAvailOnly = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap?available_only=1')
            ->assertOk();
        $this->assertNull(collect($bootAvailOnly->json('data.products'))->firstWhere('id', $itemA));

        // Kiosk order with unavailable item MUST return 422 validation.item_unavailable
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'kiosk-unavail-block-01',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'in_store',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'lines' => [['store_item_id' => $itemA, 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.item_unavailable');

        // Re-enable is_available = true -> kiosk order succeeds!
        $this->flushHeaders();
        $this->patchJson("/api/v1/catalog/own/products/{$itemA}", [
            'is_available' => true,
        ])->assertOk();

        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'kiosk-restored-order-01',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'in_store',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'lines' => [['store_item_id' => $itemA, 'qty' => 1]],
        ])->assertCreated();
    }

    public function test_4_catalog_overview_aggregates_and_category_and_item_reorder_persist_live(): void
    {
        $this->seed();

        $env = $this->bootTenantAndLogin('catalog-overview', 'owner@overview.test', 'Overview Mart');
        $storeId = $env['store_id'];
        $tenantId = $env['tenant_id'];
        $slug = $env['slug'];

        $catBev = (string) $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Beverages',
            'code' => 'BEV',
            'sort_order' => 1,
        ])->assertCreated()->json('data.id');

        $catSnacks = (string) $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Snacks',
            'code' => 'SNK',
            'sort_order' => 2,
        ])->assertCreated()->json('data.id');

        $this->postJson('/api/v1/catalog/own/brands', [
            'name' => 'House Roasters',
            'code' => 'HROAST',
        ])->assertCreated();

        DB::table('time_slots')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Morning Brew',
            'start_time' => '07:00',
            'end_time' => '11:30',
            'days_of_week' => json_encode(['Mo', 'Tu', 'We', 'Th', 'Fr']),
            'channels' => json_encode(['online', 'pos', 'kiosk']),
            'category_ids' => json_encode([$catBev]),
            'sort_order' => 1,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 5 items in Beverages (1 unavailable, 1 low stock), 1 in Snacks, 1 uncategorized
        $bev1 = $this->createProduct($storeId, 'Alpha Latte', 'BEV-1', 15000, ['category_id' => $catBev, 'opening_qty' => 20, 'reorder_point' => 5]);
        $bev2 = $this->createProduct($storeId, 'Beta Mocha', 'BEV-2', 16000, ['category_id' => $catBev, 'opening_qty' => 3, 'reorder_point' => 5]); // low stock
        $bev3 = $this->createProduct($storeId, 'Gamma Espresso', 'BEV-3', 12000, ['category_id' => $catBev, 'opening_qty' => 15, 'is_available' => false]); // unavailable
        $bev4 = $this->createProduct($storeId, 'Delta Matcha', 'BEV-4', 18000, ['category_id' => $catBev, 'opening_qty' => 10]);
        $bev5 = $this->createProduct($storeId, 'Epsilon Chai', 'BEV-5', 9000, ['category_id' => $catBev, 'opening_qty' => 10]);

        $snack1 = $this->createProduct($storeId, 'Salted Chips', 'SNK-1', 5000, ['category_id' => $catSnacks, 'opening_qty' => 30]);
        $uncat1 = $this->createProduct($storeId, 'Gift Bag', 'UNC-1', 2500, ['category_id' => null, 'opening_qty' => 50]);

        // 1 active upsell rule
        $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Snack Pairing',
            'trigger_type' => 'always',
            'suggested_item_ids' => [$snack1],
        ])->assertCreated();

        $overviewRes = $this->getJson("/api/v1/stores/{$storeId}/catalog-overview")->assertOk();
        $overviewRes->assertJsonPath('data.stats.categories_count', 2)
            ->assertJsonPath('data.stats.products_count', 7)
            ->assertJsonPath('data.stats.unavailable_count', 1)
            ->assertJsonPath('data.stats.low_stock_count', 1)
            ->assertJsonPath('data.stats.brands_count', 1)
            ->assertJsonPath('data.stats.active_upsell_rules_count', 1)
            ->assertJsonPath('data.stats.time_slots_count', 1);

        $categories = $overviewRes->json('data.categories');
        $this->assertCount(2, $categories);
        $this->assertSame($catBev, $categories[0]['id']);
        $this->assertSame(5, $categories[0]['total_items']);
        $this->assertSame(4, $categories[0]['available_items']);
        $this->assertSame(1, $categories[0]['unavailable_items']);
        $this->assertSame(1, $categories[0]['low_stock_items']);
        $this->assertCount(4, $categories[0]['preview_items']); // capped at top 4
        $this->assertStringContainsString('Morning Brew', (string) $categories[0]['availability_label']);

        $this->assertSame(1, $overviewRes->json('data.uncategorized.total_items'));
        $this->assertSame(1, $overviewRes->json('data.uncategorized.available_items'));
        $this->assertSame(0, $overviewRes->json('data.uncategorized.unavailable_items'));
        $this->assertSame($uncat1, $overviewRes->json('data.uncategorized.preview_items.0.id'));

        // Reorder categories: Snacks first, then Beverages
        $this->putJson('/api/v1/tenant/categories/reorder', [
            'category_ids' => [$catSnacks, $catBev],
        ])->assertOk()
            ->assertJsonPath('data.reordered', true)
            ->assertJsonPath('data.updated_count', 2);

        $this->assertSame(1, (int) DB::table('tenant_categories')->where('id', $catSnacks)->value('sort_order'));
        $this->assertSame(2, (int) DB::table('tenant_categories')->where('id', $catBev)->value('sort_order'));

        // Reorder items inside Beverages: bev5, bev4, bev3, bev2, bev1
        $this->putJson("/api/v1/stores/{$storeId}/items/reorder", [
            'category_id' => $catBev,
            'item_ids' => [$bev5, $bev4, $bev3, $bev2, $bev1],
        ])->assertOk()
            ->assertJsonPath('data.reordered', true)
            ->assertJsonPath('data.updated_count', 5);

        $this->assertSame(1, (int) DB::table('store_items')->where('id', $bev5)->value('sort_order'));
        $this->assertSame(5, (int) DB::table('store_items')->where('id', $bev1)->value('sort_order'));

        // Overview reflects BOTH category order AND top 4 reordered items!
        $overviewAfter = $this->getJson("/api/v1/stores/{$storeId}/catalog-overview")->assertOk();
        $this->assertSame($catSnacks, $overviewAfter->json('data.categories.0.id'));
        $this->assertSame($catBev, $overviewAfter->json('data.categories.1.id'));
        $this->assertSame(
            [$bev5, $bev4, $bev3, $bev2],
            array_column($overviewAfter->json('data.categories.1.preview_items'), 'id')
        );

        // Public storefront items endpoint respects sort_order ASC!
        $pubItems = $this->getJson("/api/v1/public/stores/{$slug}/items?category_id={$catBev}")->assertOk();
        $this->assertSame(
            [$bev5, $bev4, $bev3, $bev2, $bev1],
            array_column($pubItems->json('data'), 'id')
        );

        // Staff catalog items endpoint also respects sort_order ASC!
        $staffItems = $this->getJson("/api/v1/stores/{$storeId}/items")->assertOk();
        $staffBevOrder = collect($staffItems->json('data'))
            ->where('category_id', $catBev)
            ->pluck('id')
            ->values()
            ->all();
        $this->assertSame([$bev5, $bev4, $bev3, $bev2, $bev1], $staffBevOrder);
    }

    public function test_5_migration_rolls_back_and_reapplies_cleanly_on_sqlite_and_postgres(): void
    {
        $this->assertTrue(Schema::hasTable('recommendation_rules'));
        $this->assertTrue(Schema::hasColumn('store_items', 'sort_order'));

        $migration = require database_path('migrations/2026_12_18_000001_create_recommendation_rules_and_item_sort_order.php');

        // Rollback cleanly
        $migration->down();

        $this->assertFalse(Schema::hasTable('recommendation_rules'));
        $this->assertFalse(Schema::hasColumn('store_items', 'sort_order'));

        // Re-apply cleanly
        $migration->up();

        $this->assertTrue(Schema::hasTable('recommendation_rules'));
        $this->assertTrue(Schema::hasColumn('store_items', 'sort_order'));

        if (DB::getDriverName() === 'pgsql') {
            $rlsRow = DB::selectOne("
                SELECT relrowsecurity, relforcerowsecurity
                FROM pg_class
                WHERE relname = 'recommendation_rules' AND relkind = 'r'
            ");
            $this->assertNotNull($rlsRow);
            $this->assertTrue((bool) $rlsRow->relrowsecurity);
            $this->assertTrue((bool) $rlsRow->relforcerowsecurity);

            $policy = DB::selectOne("
                SELECT policyname
                FROM pg_policies
                WHERE tablename = 'recommendation_rules' AND policyname = 'tenant_isolation_policy'
            ");
            $this->assertNotNull($policy);
        }
    }

    public function test_6_retail_cart_value_hide_oos_headline_stock_health_channels_and_duplicate(): void
    {
        $this->seed();

        $env = $this->bootTenantAndLogin('retail-merch', 'owner@retail-merch.test', 'Retail Merch Mart');
        $storeId = $env['store_id'];
        $slug = $env['slug'];

        // Seed products with varied stock levels:
        // - highStock (20 on_hand, 0 reserved => avail 20 -> in_stock)
        // - lowStock (4 on_hand, 0 reserved => avail 4 -> in_stock + low_stock)
        // - zeroStock (0 on_hand, 0 reserved => avail 0 -> out_of_stock)
        // - allReserved (5 on_hand, 5 reserved => avail 0 -> out_of_stock)
        // - alwaysFallback (15 on_hand -> in_stock)
        // - cartAnchor (10 on_hand -> in_stock)
        $cartAnchor = $this->createProduct($storeId, 'Family Atta 10kg', 'RM-ATTA', 45000, ['opening_qty' => 10]);
        $highStock = $this->createProduct($storeId, 'Premium Ghee 500ml', 'RM-GHEE', 32000, ['opening_qty' => 20]);
        $lowStock = $this->createProduct($storeId, 'Cardamom Pack 100g', 'RM-CARD', 18000, ['opening_qty' => 4]);
        $zeroStock = $this->createProduct($storeId, 'Out Of Stock Saffron', 'RM-SAFF', 49000, ['opening_qty' => 0]);
        $allReserved = $this->createProduct($storeId, 'Reserved Dry Fruits', 'RM-DRYF', 35000, ['opening_qty' => 5]);
        $alwaysFallback = $this->createProduct($storeId, 'Daily Sugar 1kg', 'RM-SUGR', 5500, ['opening_qty' => 15]);

        // Reserve all 5 units of $allReserved so available_qty = on_hand - reserved = 0
        DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->where('store_item_id', $allReserved)
            ->update(['reserved' => 5]);

        // Validation: cart_value without min_cart_paise must fail with 422
        $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Missing Threshold Rule',
            'trigger_type' => 'cart_value',
            'suggested_item_ids' => [$highStock],
        ])->assertStatus(422);

        // 1. Create a cart_value rule (>= Rs 500 = 50000 paise) with custom headline and hide_out_of_stock = true
        $cartValueRuleRes = $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Unlock ₹500 Festive Add-Ons',
            'headline' => 'Add a festive treat to your ₹500+ basket',
            'trigger_type' => 'cart_value',
            'min_cart_paise' => 50000,
            'rule_kind' => 'recommended',
            'suggested_item_ids' => [$zeroStock, $allReserved, $lowStock, $highStock],
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => false],
            'hide_out_of_stock' => true,
            'priority' => 20,
        ])->assertCreated();

        $cartValueRuleId = (string) $cartValueRuleRes->json('data.id');
        $cartValueRuleRes->assertJsonPath('data.trigger_type', 'cart_value')
            ->assertJsonPath('data.min_cart_paise', 50000)
            ->assertJsonPath('data.headline', 'Add a festive treat to your ₹500+ basket')
            ->assertJsonPath('data.hide_out_of_stock', true)
            ->assertJsonPath('data.stock_health.total', 4)
            ->assertJsonPath('data.stock_health.in_stock', 2)      // lowStock (4) + highStock (20)
            ->assertJsonPath('data.stock_health.low_stock', 1)     // lowStock (4 <= 5)
            ->assertJsonPath('data.stock_health.out_of_stock', 2); // zeroStock (0) + allReserved (5-5=0)

        // Verify hydrated suggested_items expose available_qty alongside on_hand
        $hydratedById = collect($cartValueRuleRes->json('data.suggested_items'))->keyBy('id');
        $this->assertEquals(0.0, (float) $hydratedById[$allReserved]['available_qty']);
        $this->assertEquals(5.0, (float) $hydratedById[$allReserved]['on_hand']);
        $this->assertEquals(4.0, (float) $hydratedById[$lowStock]['available_qty']);
        $this->assertEquals(20.0, (float) $hydratedById[$highStock]['available_qty']);

        // 2. Create an always rule (higher priority number = lower precedence, or even lower priority number to prove cart_value > always!)
        $alwaysRuleRes = $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Checkout Essentials',
            'trigger_type' => 'always',
            'rule_kind' => 'popular',
            'suggested_item_ids' => [$alwaysFallback],
            'channels' => ['online' => true, 'pos' => false, 'kiosk' => true],
            'hide_out_of_stock' => true,
            'priority' => 1,
        ])->assertCreated();
        $alwaysRuleId = (string) $alwaysRuleRes->json('data.id');

        // 3. Index exposes stats.cart_value_rules and stats.channels coverage
        $indexRes = $this->getJson("/api/v1/stores/{$storeId}/recommendation-rules")->assertOk();
        $indexRes->assertJsonPath('data.stats.total_rules', 2)
            ->assertJsonPath('data.stats.active_rules', 2)
            ->assertJsonPath('data.stats.cart_value_rules', 1)
            ->assertJsonPath('data.stats.always_on_rules', 1)
            ->assertJsonPath('data.stats.channels.online.active_rules', 2)
            ->assertJsonPath('data.stats.channels.online.suggested_skus', 5)
            ->assertJsonPath('data.stats.channels.pos.active_rules', 1)
            ->assertJsonPath('data.stats.channels.pos.suggested_skus', 4)
            ->assertJsonPath('data.stats.channels.kiosk.active_rules', 1)
            ->assertJsonPath('data.stats.channels.kiosk.suggested_skus', 1);

        // 4. Below min_cart_paise (49900 < 50000): cart_value rule MUST NOT fire; only always rule fires with sensible default headline
        $belowRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'channel' => 'online',
            'cart_item_ids' => [$cartAnchor],
            'cart_subtotal_paise' => 49900,
            'limit' => 5,
        ])->assertOk();

        $belowItems = $belowRes->json('data.items');
        $belowIds = array_column($belowItems, 'id');
        $this->assertSame([$alwaysFallback], $belowIds);
        $this->assertSame([$alwaysRuleId], $belowRes->json('data.matched_rule_ids'));
        $this->assertSame('Store favorites', $belowRes->json('data.matched_headline'));
        $this->assertSame('Store favorites', $belowItems[0]['headline']);

        // 5. At/above min_cart_paise (50000 >= 50000): cart_value fires BEFORE always, skips zeroStock & allReserved (hide_out_of_stock=true), propagates custom headline!
        $atRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'channel' => 'online',
            'cart_item_ids' => [$cartAnchor],
            'cart_subtotal_paise' => 50000,
            'limit' => 5,
        ])->assertOk();

        $atItems = $atRes->json('data.items');
        $atIds = array_column($atItems, 'id');
        $this->assertSame([$lowStock, $highStock, $alwaysFallback], $atIds);
        $this->assertNotContains($zeroStock, $atIds);
        $this->assertNotContains($allReserved, $atIds);
        $this->assertSame([$cartValueRuleId, $alwaysRuleId], $atRes->json('data.matched_rule_ids'));
        $this->assertSame('Add a festive treat to your ₹500+ basket', $atRes->json('data.matched_headline'));
        $this->assertSame('Add a festive treat to your ₹500+ basket', $atItems[0]['headline']);
        $this->assertSame('Add a festive treat to your ₹500+ basket', $atItems[1]['headline']);
        $this->assertSame('Store favorites', $atItems[2]['headline']);

        // Authenticated POS resolve also honors cart_subtotal_paise (manual_count = 2 from cart_value rule; kiosk/online-only always rule NOT matched on POS)
        $posRes = $this->postJson("/api/v1/stores/{$storeId}/recommendations", [
            'channel' => 'pos',
            'cart_item_ids' => [$cartAnchor],
            'cart_subtotal_paise' => 75000,
            'limit' => 4,
        ])->assertOk();
        $this->assertSame([$cartValueRuleId], $posRes->json('data.matched_rule_ids'));
        $this->assertSame(2, (int) $posRes->json('data.manual_count'));
        $this->assertSame([$lowStock, $highStock], array_slice(array_column($posRes->json('data.items'), 'id'), 0, 2));
        $this->assertSame('Add a festive treat to your ₹500+ basket', $posRes->json('data.matched_headline'));

        // 6. Updating hide_out_of_stock = false allows 0-stock (still is_available=true) SKUs to appear
        $this->putJson("/api/v1/stores/{$storeId}/recommendation-rules/{$cartValueRuleId}", [
            'hide_out_of_stock' => false,
        ])->assertOk()
            ->assertJsonPath('data.hide_out_of_stock', false);

        $includeOosRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'channel' => 'online',
            'cart_item_ids' => [$cartAnchor],
            'cart_subtotal_paise' => 60000,
            'limit' => 6,
        ])->assertOk();
        $this->assertSame(
            [$zeroStock, $allReserved, $lowStock, $highStock, $alwaysFallback],
            array_column($includeOosRes->json('data.items'), 'id')
        );

        // 7. Public Storefront & Kiosk bootstraps expose min_cart_paise, headline, hide_out_of_stock
        $pubStore = $this->getJson("/api/v1/public/stores/{$slug}")->assertOk();
        $onlineRules = collect($pubStore->json('data.recommendation_rules'))->keyBy('id');
        $this->assertSame(50000, $onlineRules[$cartValueRuleId]['min_cart_paise']);
        $this->assertSame('Add a festive treat to your ₹500+ basket', $onlineRules[$cartValueRuleId]['headline']);
        $this->assertFalse((bool) $onlineRules[$cartValueRuleId]['hide_out_of_stock']);

        // 8. 1-click duplicate endpoint clones rule as paused with " (Copy)" appended (trimmed to max length)
        $dupRes = $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules/{$cartValueRuleId}/duplicate")
            ->assertCreated();

        $dupId = (string) $dupRes->json('data.id');
        $this->assertNotSame($cartValueRuleId, $dupId);
        $dupRes->assertJsonPath('data.is_active', false)
            ->assertJsonPath('data.title', 'Unlock ₹500 Festive Add-Ons (Copy)')
            ->assertJsonPath('data.headline', 'Add a festive treat to your ₹500+ basket (Copy)')
            ->assertJsonPath('data.trigger_type', 'cart_value')
            ->assertJsonPath('data.min_cart_paise', 50000)
            ->assertJsonPath('data.hide_out_of_stock', false)
            ->assertJsonPath('data.stock_health.total', 4);

        // Duplicated rule is paused so active_rules stays 2 while paused_rules becomes 1
        $afterDup = $this->getJson("/api/v1/stores/{$storeId}/recommendation-rules")->assertOk();
        $afterDup->assertJsonPath('data.stats.total_rules', 3)
            ->assertJsonPath('data.stats.active_rules', 2)
            ->assertJsonPath('data.stats.paused_rules', 1)
            ->assertJsonPath('data.stats.cart_value_rules', 2);
    }

    public function test_7_retail_enhancement_migration_rolls_back_and_reapplies_cleanly(): void
    {
        $this->assertTrue(Schema::hasColumn('recommendation_rules', 'min_cart_paise'));
        $this->assertTrue(Schema::hasColumn('recommendation_rules', 'headline'));
        $this->assertTrue(Schema::hasColumn('recommendation_rules', 'hide_out_of_stock'));

        $migration = require database_path('migrations/2026_12_18_100001_enhance_recommendation_rules_for_retail.php');

        $migration->down();

        $this->assertFalse(Schema::hasColumn('recommendation_rules', 'min_cart_paise'));
        $this->assertFalse(Schema::hasColumn('recommendation_rules', 'headline'));
        $this->assertFalse(Schema::hasColumn('recommendation_rules', 'hide_out_of_stock'));

        $migration->up();

        $this->assertTrue(Schema::hasColumn('recommendation_rules', 'min_cart_paise'));
        $this->assertTrue(Schema::hasColumn('recommendation_rules', 'headline'));
        $this->assertTrue(Schema::hasColumn('recommendation_rules', 'hide_out_of_stock'));
    }
}
