<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class RecommendationOosExclusionTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant_id: string, store_id: string, slug: string, user_id: string}
     */
    private function bootStore(): array
    {
        $this->seed();

        $email = 'owner@oos-rec-test.test';
        $slug = 'oos-rec-mart';
        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'OOS Rec Mart',
            'owner_name' => 'Owner OOS',
            'email' => $email,
            'phone' => '9812345678',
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

        $userId = (string) DB::table('users')->where('email', $email)->value('id');

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'slug' => $slug,
            'user_id' => $userId,
        ];
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function createProduct(string $storeId, string $name, string $sku, array $overrides = []): string
    {
        $payload = array_merge([
            'store_id' => $storeId,
            'name' => $name,
            'sku' => $sku,
            'selling_price_paise' => 5000,
            'mrp_paise' => 5500,
            'cost_paise' => 3000,
            'gst_bps' => 500,
            'opening_qty' => 10,
            'reorder_point' => 2,
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
        ], $overrides);

        return (string) $this->postJson('/api/v1/catalog/own/products', $payload)
            ->assertCreated()
            ->json('data.id');
    }

    public function test_tier_2_order_history_and_tier_3_legacy_popular_strictly_exclude_oos_and_hidden_online_items(): void
    {
        $env = $this->bootStore();
        $tenantId = $env['tenant_id'];
        $storeId = $env['store_id'];
        $slug = $env['slug'];

        // Cart anchor
        $milkId = $this->createProduct($storeId, 'Fresh Milk 1L', 'SKU-MILK', ['opening_qty' => 20]);

        // Tier 2 candidates (heavily co-purchased with Milk in recent orders & POS sales):
        $breadOosId = $this->createProduct($storeId, 'Bread', 'SKU-BREAD-OOS', ['opening_qty' => 0]);
        $reservedJamId = $this->createProduct($storeId, 'Reserved Jam', 'SKU-JAM-RES', ['opening_qty' => 4]);
        $negButterId = $this->createProduct($storeId, 'Negative Stock Butter', 'SKU-BUTTER-NEG', ['opening_qty' => 0]);
        $hiddenOnlineId = $this->createProduct($storeId, 'POS Only Bulk Flour', 'SKU-FLOUR-POS', ['opening_qty' => 50, 'online_visible' => false]);
        $untrackedBagId = $this->createProduct($storeId, 'Carry Bag', 'SKU-BAG-UNTRK', ['opening_qty' => 0, 'track_stock' => false]);
        $inStockEggsId = $this->createProduct($storeId, 'Farm Eggs', 'SKU-EGGS-OK', ['opening_qty' => 15]);

        // Set exact stock balances: fully reserved (4-4=0) and negative (-2)
        DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->where('store_item_id', $reservedJamId)
            ->update(['reserved' => 4]);
        DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->where('store_item_id', $negButterId)
            ->update(['on_hand' => -2, 'reserved' => 0]);

        // Tier 3 candidates (legacy is_popular / featured tie-breakers, NO manual rules):
        $popOosId = $this->createProduct($storeId, 'Popular OOS Cake', 'SKU-POP-OOS', ['opening_qty' => 0]);
        $popHiddenId = $this->createProduct($storeId, 'Popular Hidden Biscuit', 'SKU-POP-HID', ['opening_qty' => 30, 'online_visible' => false]);
        $popOkId = $this->createProduct($storeId, 'Popular In-Stock Honey', 'SKU-POP-OK', ['opening_qty' => 12]);

        DB::table('store_items')->where('id', $popOosId)->update([
            'details' => json_encode(['is_popular' => true, 'popular_rank' => 1]),
        ]);
        DB::table('store_items')->where('id', $popHiddenId)->update([
            'details' => json_encode(['is_popular' => true, 'popular_rank' => 2]),
        ]);
        DB::table('store_items')->where('id', $popOkId)->update([
            'details' => json_encode(['is_popular' => true, 'popular_rank' => 3]),
        ]);

        // Seed 90-day order history where OOS Bread, Reserved Jam, Negative Butter, Hidden Flour,
        // Untracked Carry Bag, and In-Stock Eggs were all co-purchased with Milk!
        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'number' => 'ORD-OOS-TEST-001',
            'status' => 'delivered',
            'fulfillment' => 'pickup',
            'customer_name' => 'Shopper',
            'customer_phone' => '9876543210',
            'subtotal_paise' => 50000,
            'delivery_fee_paise' => 0,
            'total_paise' => 50000,
            'payment_status' => 'captured',
            'created_at' => now()->subDays(3),
            'updated_at' => now()->subDays(3),
        ]);

        $lines = [
            [$milkId, 'Fresh Milk 1L', 2],
            [$breadOosId, 'Bread', 25],            // highest qty, but OOS (on_hand = 0)
            [$reservedJamId, 'Reserved Jam', 20],  // fully reserved (4 - 4 = 0)
            [$negButterId, 'Negative Butter', 18], // negative stock (-2)
            [$hiddenOnlineId, 'POS Bulk Flour', 15], // online_visible = false
            [$inStockEggsId, 'Farm Eggs', 5],      // valid in-stock online
            [$untrackedBagId, 'Carry Bag', 3],     // track_stock = false -> always in stock
        ];
        foreach ($lines as [$itemId, $snap, $qty]) {
            DB::table('order_lines')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'order_id' => $orderId,
                'store_item_id' => $itemId,
                'name_snapshot' => $snap,
                'qty' => $qty,
                'unit_price_paise' => 5000,
                'created_at' => now()->subDays(3),
                'updated_at' => now()->subDays(3),
            ]);
        }

        // 1. Online channel: MUST exclude Bread (0 stock), Reserved Jam (0 avail), Negative Butter (-2),
        //    POS-Only Flour (online_visible=false), Popular OOS Cake (0 stock), and Popular Hidden Biscuit!
        $onlineRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'channel' => 'online',
            'cart_item_ids' => [$milkId],
            'limit' => 8,
        ])->assertOk();

        $onlineIds = array_column($onlineRes->json('data.items'), 'id');

        $this->assertNotContains($breadOosId, $onlineIds, 'Tier 2 must never return 0-stock Bread.');
        $this->assertNotContains($reservedJamId, $onlineIds, 'Tier 2 must never return fully reserved items.');
        $this->assertNotContains($negButterId, $onlineIds, 'Tier 2 must never return negative-stock items.');
        $this->assertNotContains($hiddenOnlineId, $onlineIds, 'Tier 2 must never leak online_visible=false items on online channel.');
        $this->assertNotContains($popOosId, $onlineIds, 'Tier 3 must never return 0-stock popular items.');
        $this->assertNotContains($popHiddenId, $onlineIds, 'Tier 3 must never leak online_visible=false popular items on online channel.');

        $this->assertSame([$inStockEggsId, $untrackedBagId, $popOkId], $onlineIds);

        // 2. POS channel: still excludes all OOS items, but DOES allow online_visible=false in-stock items!
        $posRes = $this->postJson("/api/v1/stores/{$storeId}/recommendations", [
            'channel' => 'pos',
            'cart_item_ids' => [$milkId],
            'limit' => 8,
        ])->assertOk();

        $posIds = array_column($posRes->json('data.items'), 'id');

        $this->assertNotContains($breadOosId, $posIds, 'POS Tier 2 must still exclude OOS items.');
        $this->assertNotContains($reservedJamId, $posIds, 'POS Tier 2 must still exclude fully reserved items.');
        $this->assertNotContains($negButterId, $posIds, 'POS Tier 2 must still exclude negative-stock items.');
        $this->assertNotContains($popOosId, $posIds, 'POS Tier 3 must still exclude OOS popular items.');
        $this->assertContains($hiddenOnlineId, $posIds, 'POS channel may recommend online_visible=false in-stock items.');
        $this->assertContains($popHiddenId, $posIds, 'POS channel may recommend online_visible=false popular items.');
        $this->assertContains($inStockEggsId, $posIds);
        $this->assertContains($popOkId, $posIds);

        // 3. Tier 1 manual rule on online channel must ALSO respect online_visible = true
        $this->postJson("/api/v1/stores/{$storeId}/recommendation-rules", [
            'title' => 'Online Visibility Guard Rule',
            'trigger_type' => 'always',
            'rule_kind' => 'upsell',
            'suggested_item_ids' => [$hiddenOnlineId, $inStockEggsId],
            'channels' => ['online' => true, 'pos' => true, 'kiosk' => false],
            'hide_out_of_stock' => true,
            'priority' => 1,
        ])->assertCreated();

        $onlineWithRuleRes = $this->postJson("/api/v1/public/stores/{$slug}/recommendations", [
            'channel' => 'online',
            'cart_item_ids' => [$milkId],
            'limit' => 4,
        ])->assertOk();

        $onlineRuleIds = array_column($onlineWithRuleRes->json('data.items'), 'id');
        $this->assertNotContains($hiddenOnlineId, $onlineRuleIds, 'Tier 1 manual rule must not leak online_visible=false items on online channel.');
        $this->assertSame($inStockEggsId, $onlineRuleIds[0]);
    }
}
