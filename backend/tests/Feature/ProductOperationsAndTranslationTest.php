<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class ProductOperationsAndTranslationTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeSlug;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantResponse = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kavya Rao',
            'email' => 'kavya@freshmart.test',
            'password' => 'first-pass-1',
            'business_name' => 'FreshMart Superstore',
            'slug' => 'freshmart-ops',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->tenantId = (string) $tenantResponse->json('data.id');
        $store = Store::query()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->storeSlug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'kavya@freshmart.test',
            'password' => 'first-pass-1',
            'slug' => 'freshmart-ops',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();
    }

    public function test_availability_toggle_enforces_out_of_stock_across_all_channels_and_checkout(): void
    {
        $createRes = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Banana Boost Milkshake',
            'sku' => '8901112223334',
            'selling_price_paise' => 12000,
            'mrp_paise' => 14000,
            'opening_qty' => 25,
            'online_visible' => true,
            'kiosk_visible' => true,
            'fashion_enabled' => true,
            'track_stock' => true,
            'details' => [
                'fashion_enabled' => true,
                'is_fashion_item' => true,
                'gender' => 'Women',
                'fashion_category' => 'Outerwear',
            ],
        ])->assertCreated();

        $itemId = (string) $createRes->json('data.id');

        // Initially available across Storefront, Kiosk, and Fashion Store
        $onlineInitial = $this->getJson("/api/v1/public/stores/{$this->storeSlug}/items")->assertOk();
        $onlineEntry = collect($onlineInitial->json('data'))->firstWhere('id', $itemId);
        $this->assertNotNull($onlineEntry);
        $this->assertTrue((bool) $onlineEntry['is_available']);
        $this->assertTrue((bool) $onlineEntry['in_stock']);
        $this->assertSame(25.0, (float) $onlineEntry['on_hand']);

        // Toggle OFF
        $this->patchJson("/api/v1/catalog/own/products/{$itemId}", [
            'is_available' => false,
        ])->assertOk();

        // Store items endpoint reflects is_available = false
        $staffItems = $this->getJson("/api/v1/stores/{$this->storeId}/items")->assertOk();
        $staffRow = collect($staffItems->json('data'))->firstWhere('id', $itemId);
        $this->assertFalse((bool) $staffRow['is_available']);

        // Online Storefront reflects Out of Stock
        $onlineAfter = $this->getJson("/api/v1/public/stores/{$this->storeSlug}/items")->assertOk();
        $onlineOos = collect($onlineAfter->json('data'))->firstWhere('id', $itemId);
        $this->assertFalse((bool) $onlineOos['is_available']);
        $this->assertFalse((bool) $onlineOos['in_stock']);
        $this->assertEquals(0.0, (float) $onlineOos['on_hand']);

        // Kiosk App Bootstrap reflects Out of Stock (via paired Kiosk App Sanctum token — W4.5)
        $kioskCreate = $this->postJson("/api/v1/stores/{$this->storeId}/terminals", [
            'name' => 'Availability Kiosk',
            'code' => 'KAV1',
            'kind' => 'kiosk',
            'pin' => '1234',
        ])->assertCreated();
        $kioskPair = $this->postJson("/api/v1/stores/{$this->storeId}/terminals/{$kioskCreate->json('data.id')}/pair", [])->assertOk();
        $kioskClaim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $kioskPair->json('data.raw_code'),
        ])->assertCreated();
        $kioskRes = $this->withHeader('Authorization', 'Bearer '.$kioskClaim->json('data.token'))
            ->getJson('/api/v1/kiosk/bootstrap')->assertOk();
        $this->flushHeaders();
        $kioskItem = collect($kioskRes->json('data.products'))->firstWhere('id', $itemId);
        $this->assertNotNull($kioskItem);
        $this->assertFalse((bool) $kioskItem['is_available']);
        $this->assertFalse((bool) $kioskItem['in_stock']);
        $this->assertEquals(0.0, (float) $kioskItem['on_hand']);

        // Fashion Store Bootstrap reflects Out of Stock
        $fashionRes = $this->getJson("/api/v1/public/fashion-store/bootstrap?store={$this->storeSlug}")->assertOk();
        $fashionItem = collect($fashionRes->json('data.products'))->firstWhere('id', $itemId);
        $this->assertNotNull($fashionItem);
        $this->assertFalse((bool) $fashionItem['is_available']);
        $this->assertFalse((bool) $fashionItem['in_stock']);
        $this->assertEquals(0.0, (float) $fashionItem['on_hand']);

        // Online Checkout rejects unavailable product
        $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Asha',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertStatus(422);

        // POS Cash Sale rejects unavailable product even when shift is open and physical stock > 0
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 50000,
        ])->assertCreated();

        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid(),
            'cash_tender_paise' => 15000,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertStatus(422);

        // Toggle back ON -> restores in_stock across channels
        $this->patchJson("/api/v1/catalog/own/products/{$itemId}", [
            'is_available' => true,
        ])->assertOk();

        $onlineRestored = $this->getJson("/api/v1/public/stores/{$this->storeSlug}/items")->assertOk();
        $restoredRow = collect($onlineRestored->json('data'))->firstWhere('id', $itemId);
        $this->assertTrue((bool) $restoredRow['is_available']);
        $this->assertTrue((bool) $restoredRow['in_stock']);
        $this->assertSame(25.0, (float) $restoredRow['on_hand']);
    }

    public function test_duplicate_product_clones_item_with_unique_sku_price_and_translations(): void
    {
        $createRes = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Filter Coffee',
            'sku' => '8904445556667',
            'selling_price_paise' => 12000,
            'mrp_paise' => 13000,
            'cost_paise' => 6000,
            'translations' => [
                'kn' => ['name' => 'ಫಿಲ್ಟರ್ ಕಾಫಿ', 'description' => 'ತಾಜಾ ಡಿಕಾಕ್ಷನ್'],
            ],
        ])->assertCreated();

        $sourceId = (string) $createRes->json('data.id');

        $dupRes = $this->postJson("/api/v1/catalog/own/products/{$sourceId}/duplicate")
            ->assertCreated();

        $cloneId = (string) $dupRes->json('data.id');
        $this->assertNotSame($sourceId, $cloneId);
        $this->assertSame('Filter Coffee (Copy)', $dupRes->json('data.name'));
        $this->assertNotSame('8904445556667', $dupRes->json('data.sku'));

        $clonedPrice = (int) DB::table('store_item_prices')
            ->where('store_item_id', $cloneId)
            ->value('selling_price_paise');
        $this->assertSame(12000, $clonedPrice);

        $listRes = $this->getJson("/api/v1/stores/{$this->storeId}/items")->assertOk();
        $clonedRow = collect($listRes->json('data'))->firstWhere('id', $cloneId);
        $this->assertNotNull($clonedRow);
        $this->assertSame('ಫಿಲ್ಟರ್ ಕಾಫಿ', $clonedRow['translations']['kn']['name'] ?? null);
    }

    public function test_ai_single_and_bulk_translation_use_super_admin_provider_config(): void
    {
        Cache::forget('selfx_platform_ai_config');

        // Without any configured Super Admin API key, returns clear 422
        $this->postJson('/api/v1/ai/translate-product', [
            'name' => 'BANANA BOOST',
            'description' => 'Fresh banana milkshake',
            'target_language' => 'Kannada',
            'language_code' => 'kn',
        ])->assertStatus(422);

        $firstRes = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Existing Translated Coffee',
            'sku' => '8909990001111',
            'selling_price_paise' => 8000,
            'translations' => [
                'kn' => ['name' => 'ಹಳೆಯ ಕಾಫಿ', 'description' => ''],
            ],
        ])->assertCreated();
        $firstId = (string) $firstRes->json('data.id');

        $secondRes = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Banana Apple Mix',
            'sku' => '8909990002222',
            'selling_price_paise' => 12000,
            'details' => ['description' => 'Blended fresh banana and apple'],
        ])->assertCreated();
        $secondId = (string) $secondRes->json('data.id');

        $this->postJson('/api/v1/ai/translate-all-products', [
            'target_language' => 'Kannada',
            'language_code' => 'kn',
        ])->assertStatus(422);

        // Configure Super Admin Gemini provider key
        Cache::put('selfx_platform_ai_config', [
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'test-gemini-key-999',
            'gemini_model' => 'gemini-1.5-flash',
        ], now()->addHour());

        Http::fake([
            'generativelanguage.googleapis.com/*' => Http::sequence()
                ->push([
                    'candidates' => [[
                        'content' => [
                            'parts' => [[
                                'text' => json_encode([
                                    'single' => [
                                        'name' => 'ಬನಾನಾ ಬೂಸ್ಟ್',
                                        'description' => 'ತಾಜಾ ಬಾಳೆಹಣ್ಣು ಮಿಲ್ಕ್ ಶೇಕ್',
                                    ],
                                ], JSON_UNESCAPED_UNICODE),
                            ]],
                        ],
                    ]],
                    'usageMetadata' => ['totalTokenCount' => 42],
                ], 200)
                ->push([
                    'candidates' => [[
                        'content' => [
                            'parts' => [[
                                'text' => json_encode([
                                    $secondId => [
                                        'name' => 'ಬನಾನಾ ಆಪಲ್ ಮಿಕ್ಸ್',
                                        'description' => 'ತಾಜಾ ಬಾಳೆಹಣ್ಣು ಮತ್ತು ಸೇಬು ಮಿಶ್ರಣ',
                                    ],
                                ], JSON_UNESCAPED_UNICODE),
                            ]],
                        ],
                    ]],
                    'usageMetadata' => ['totalTokenCount' => 58],
                ], 200),
        ]);

        // Single translation endpoint
        $singleRes = $this->postJson('/api/v1/ai/translate-product', [
            'name' => 'BANANA BOOST',
            'description' => 'Fresh banana milkshake',
            'target_language' => 'Kannada',
            'language_code' => 'kn',
            'store_item_id' => $secondId,
        ])->assertOk();

        $this->assertSame('ಬನಾನಾ ಬೂಸ್ಟ್', $singleRes->json('data.name'));
        $this->assertSame('ತಾಜಾ ಬಾಳೆಹಣ್ಣು ಮಿಲ್ಕ್ ಶೇಕ್', $singleRes->json('data.description'));
        $this->assertSame('gemini', $singleRes->json('data.provider'));

        // Bulk translation endpoint skips first (already translated) and persists second
        $bulkRes = $this->postJson('/api/v1/ai/translate-all-products', [
            'target_language' => 'Kannada',
            'language_code' => 'kn',
            'overwrite' => false,
        ])->assertOk();

        $this->assertSame(1, $bulkRes->json('data.translated_count'));
        $this->assertSame(1, $bulkRes->json('data.skipped_count'));
        $this->assertSame(2, $bulkRes->json('data.total_count'));
        $this->assertSame('gemini', $bulkRes->json('data.provider'));

        $firstTranslations = json_decode((string) DB::table('store_items')->where('id', $firstId)->value('translations'), true);
        $secondTranslations = json_decode((string) DB::table('store_items')->where('id', $secondId)->value('translations'), true);

        $this->assertSame('ಹಳೆಯ ಕಾಫಿ', $firstTranslations['kn']['name'] ?? null);
        $this->assertSame('ಬನಾನಾ ಆಪಲ್ ಮಿಕ್ಸ್', $secondTranslations['kn']['name'] ?? null);
    }
}
