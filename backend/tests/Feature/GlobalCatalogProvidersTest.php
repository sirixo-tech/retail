<?php

namespace Tests\Feature;

use App\Modules\Catalog\Jobs\IngestCatalogPage;
use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\ProductVersion;
use App\Modules\Catalog\Sources\CatalogIngestor;
use App\Modules\Catalog\Support\ProviderSchemaRegistry;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class GlobalCatalogProvidersTest extends TestCase
{
    use RefreshDatabase;

    public function test_all_eight_providers_have_accurate_provider_specific_schemas(): void
    {
        $all = ProviderSchemaRegistry::all();
        $this->assertCount(8, $all);

        $this->assertFalse($all['open_food_facts']['credentials_required']);
        $this->assertTrue($all['open_food_facts']['supports_bulk_pull']);
        $this->assertTrue($all['gs1']['credentials_required']);
        $this->assertFalse($all['gs1']['supports_bulk_pull']);
        $this->assertTrue($all['paid_barcode']['credentials_required']);

        foreach ($all as $provider => $schema) {
            $keys = array_column($schema['fields'], 'key');
            $this->assertNotContains('rate_limit_rpm', $keys, "{$provider} must not expose dead rate_limit_rpm field.");
        }
    }

    public function test_open_food_facts_pull_writes_sync_run_advances_cursor_and_versions_published_product(): void
    {
        $source = ExternalSource::query()->create([
            'provider' => 'open_food_facts',
            'enabled' => true,
            'licence_note' => 'ODbL',
            'config' => [
                'country_tag' => 'en:india',
                'auto_publish' => true,
                'ingest_nutrition' => true,
                'ingest_ingredients' => true,
            ],
        ]);

        Http::fake([
            'https://world.openfoodfacts.org/api/v2/search*' => Http::response([
                'products' => [
                    [
                        'code' => '8901058000290',
                        'product_name' => 'Maggi 2-Minute Noodles',
                        'generic_name' => 'Instant Masala Noodles',
                        'quantity' => '70g',
                        'brands' => 'Nestle',
                        'categories_tags' => ['en:instant-noodles'],
                        'ingredients_text' => 'Wheat flour, palm oil, salt, spices',
                        'nutriments' => ['energy-kcal_100g' => 427, 'proteins_100g' => 8.2],
                        'image_front_url' => 'https://images.openfoodfacts.org/maggi.jpg',
                    ],
                ],
            ], 200),
        ]);

        (new IngestCatalogPage('open_food_facts', 1, 'manual', null, IngestCatalogPage::MAX_PAGES - 1))->handle(app(CatalogIngestor::class));

        $source->refresh();
        $this->assertSame(2, (int) $source->last_cursor_page);
        $this->assertSame(1, (int) $source->imported_count);
        $this->assertNull($source->last_error);

        $product = Product::query()->first();
        $this->assertNotNull($product);
        $this->assertSame('published', $product->status);
        $this->assertSame('open_food_facts', $product->source);
        $this->assertStringContainsString('70g', $product->name);
        $this->assertStringContainsString('Instant Masala Noodles', (string) $product->description);
        $this->assertSame(1, ProductVersion::query()->where('product_id', $product->id)->count());

        $run = DB::table('catalog_sync_runs')->where('provider', 'open_food_facts')->first();
        $this->assertNotNull($run);
        $this->assertSame('completed', $run->status);
        $this->assertSame(1, (int) $run->items_created);
    }

    public function test_gs1_uses_grp_v3_lookup_contract_and_blocks_bulk_pull(): void
    {
        $source = ExternalSource::query()->create([
            'provider' => 'gs1',
            'enabled' => true,
            'licence_note' => 'Commercial GS1 Licence',
            'secret' => Crypt::encryptString(json_encode(['api_key' => 'gs1_live_key_abc'])),
            'config' => ['test_gtin' => '08901058000290'],
        ]);

        Http::fake([
            'https://grp.gs1.org/grp/v3/gtins/08901058000290' => function ($request) {
                $this->assertSame('gs1_live_key_abc', $request->header('APIKey')[0] ?? null);
                $this->assertEmpty($request->header('Authorization'));

                return Http::response([
                    'gtin' => '08901058000290',
                    'productDescription' => [['value' => 'Verified GS1 Product']],
                    'brandName' => [['value' => 'Nestle']],
                ], 200);
            },
        ]);

        $ingestor = app(CatalogIngestor::class);
        $testRes = $ingestor->test($source);
        $this->assertTrue($testRes['ok']);
        $this->assertSame(1, $testRes['count']);

        $this->expectException(\InvalidArgumentException::class);
        $ingestor->pullWithStats($source, 1);
    }

    public function test_paid_barcode_does_not_map_usd_price_into_inr_paise(): void
    {
        $source = ExternalSource::query()->create([
            'provider' => 'paid_barcode',
            'enabled' => true,
            'licence_note' => 'Barcode Lookup Subscription',
            'secret' => Crypt::encryptString(json_encode(['api_key' => 'bl_key_123'])),
            'config' => ['search_queries' => 'snacks'],
        ]);

        Http::fake([
            'https://api.barcodelookup.com/v3/products*' => Http::response([
                'products' => [
                    [
                        'barcode_number' => '0012345678905',
                        'product_name' => 'US Imported Snack',
                        'brand' => 'SnackCo',
                        'category' => 'Food',
                        'stores' => [
                            ['store_name' => 'US Store', 'currency_code' => 'USD', 'price' => '4.99'],
                        ],
                    ],
                ],
            ], 200),
        ]);

        $stats = app(CatalogIngestor::class)->pullWithStats($source, 1);
        $this->assertSame(1, $stats['created']);

        $product = Product::query()->first();
        $this->assertNotNull($product);
        $this->assertNull($product->reference_mrp_paise);
    }
}
