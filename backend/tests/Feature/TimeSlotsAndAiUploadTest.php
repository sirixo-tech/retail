<?php

namespace Tests\Feature;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class TimeSlotsAndAiUploadTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
    }

    private function setupTenantWithStore(): array
    {
        // 1. Super admin logs in and creates tenant
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kishore Kumar',
            'email' => 'kishore@cafe.test',
            'password' => 'first-pass-1',
            'business_name' => 'Coffee Cafe',
            'slug' => 'coffeecafe',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = $tenantRes->json('data.id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        // 2. Tenant logs in
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'kishore@cafe.test',
            'password' => 'first-pass-1',
            'slug' => 'coffeecafe',
        ])->assertOk();

        $this->changeRequiredPassword();

        $store = Store::query()->where('tenant_id', $tenantId)->first();

        return [$tenantId, $store];
    }

    public function test_time_slots_crud_and_channel_category_restrictions(): void
    {
        [$tenantId, $store] = $this->setupTenantWithStore();

        // Create time slot for Breakfast (POS and Online Store)
        $createRes = $this->postJson('/api/v1/time-slots', [
            'name' => 'Breakfast Window',
            'start_time' => '07:00',
            'end_time' => '11:00',
            'days_of_week' => ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
            'channels' => ['pos', 'online'],
            'category_ids' => ['cat-breakfast-1'],
            'sort_order' => 1,
            'is_active' => true,
        ])->assertCreated();

        $slotId = $createRes->json('data.id');
        $this->assertNotEmpty($slotId);
        $this->assertSame('Breakfast Window', $createRes->json('data.name'));
        $this->assertEquals(['pos', 'online'], $createRes->json('data.channels'));

        // List time slots
        $listRes = $this->getJson('/api/v1/time-slots')->assertOk();
        $this->assertCount(1, $listRes->json('data'));
        $this->assertSame('Breakfast Window', $listRes->json('data.0.name'));

        // Check channel restrictions
        $restRes = $this->getJson('/api/v1/time-slots/restrictions?channel=pos')->assertOk();
        $this->assertIsArray($restRes->json('data.blocked_category_ids'));

        // Update time slot
        $updateRes = $this->putJson("/api/v1/time-slots/{$slotId}", [
            'name' => 'Breakfast & Brunch Window',
            'channels' => ['online'],
        ])->assertOk();
        $this->assertSame('Breakfast & Brunch Window', $updateRes->json('data.name'));

        // Delete time slot
        $this->deleteJson("/api/v1/time-slots/{$slotId}")->assertOk();
        $this->assertDatabaseMissing('time_slots', ['id' => $slotId]);
    }

    public function test_ai_status_and_product_extraction_and_publishing(): void
    {
        [$tenantId, $store] = $this->setupTenantWithStore();

        Http::fake([
            'https://api.openai.com/*' => Http::response([
                'choices' => [[
                    'message' => [
                        'content' => json_encode([
                            'items' => [
                                ['name' => 'Hot Cappuccino', 'category' => 'Beverages', 'selling_price_rupees' => 180, 'mrp_rupees' => 180, 'unit' => 'cup', 'is_veg' => true],
                                ['name' => 'Butter Croissant', 'category' => 'Bakery', 'selling_price_rupees' => 140, 'mrp_rupees' => 140, 'unit' => 'pc', 'is_veg' => true],
                            ],
                        ]),
                    ],
                ]],
            ], 200),
        ]);
        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'openai',
            'openai_api_key' => 'sk-test-openai-key',
            'openai_model' => 'gpt-4o-mini',
        ]);

        // Check AI status
        $statusRes = $this->getJson('/api/v1/ai/status')->assertOk();
        $this->assertNotNull($statusRes->json('data.ready'));

        // Extract products via AI
        $extractRes = $this->postJson('/api/v1/ai/extract-products', [
            'raw_text' => "Hot Cappuccino - Rs 180\nButter Croissant - Rs 140",
        ])->assertOk();

        $items = $extractRes->json('data.items');
        $this->assertNotEmpty($items);
        $this->assertGreaterThanOrEqual(2, count($items));

        // Publish extracted items directly into inventory
        $publishRes = $this->postJson('/api/v1/ai/publish-products', [
            'items' => [
                [
                    'name' => 'Basmati Rice Royal Select (5 kg Bag)',
                    'category' => 'Staples',
                    'selling_price_rupees' => 450,
                    'mrp_rupees' => 520,
                    'unit' => '5 kg',
                    'description' => 'Aged long-grain aromatic rice',
                    'is_veg' => true,
                ],
                [
                    'name' => 'Cold-Pressed Mustard Oil (1 L)',
                    'category' => 'Cooking Oil',
                    'selling_price_rupees' => 210,
                    'mrp_rupees' => 240,
                    'unit' => '1 L',
                    'description' => 'Pure traditional cold pressed oil',
                    'is_veg' => true,
                ],
            ],
        ])->assertCreated();

        $this->assertSame(2, $publishRes->json('data.published_count'));
        $this->assertDatabaseHas('store_items', [
            'tenant_id' => $tenantId,
            'name_override' => 'Basmati Rice Royal Select (5 kg Bag)',
        ]);

        // Test AI Bulk Actions Summary
        $summaryRes = $this->getJson('/api/v1/ai/bulk-summary')->assertOk();
        $this->assertNotNull($summaryRes->json('data.missing.barcodes'));

        // Run AI Bulk Action (assign_barcodes)
        $bulkRunRes = $this->postJson('/api/v1/ai/bulk-run', [
            'action' => 'assign_barcodes',
        ])->assertOk();

        $this->assertSame('assign_barcodes', $bulkRunRes->json('data.action'));
    }
}
