<?php

namespace App\Modules\Catalog\Sources;

use App\Modules\Catalog\Models\Brand;
use App\Modules\Catalog\Models\Category;
use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Catalog\Models\Identifier;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\ProductVersion;
use App\Modules\Catalog\Models\TaxClass;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Catalog\Support\ProviderSchemaRegistry;
use App\Modules\Catalog\Support\SourceEndpoint;
use App\Modules\Inventory\Actions\AddStoreItems;
use App\Modules\Tenancy\Models\Store;
use App\Support\UrlResolver;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use InvalidArgumentException;

class CatalogIngestor
{
    public function pull(ExternalSource $source, int $page): int
    {
        $stats = $this->pullWithStats($source, $page);

        return $stats['created'] + $stats['updated'];
    }

    /**
     * @return array{fetched: int, created: int, updated: int, skipped: int}
     */
    public function pullWithStats(ExternalSource $source, int $page): array
    {
        if (! ProviderSchemaRegistry::supportsBulkPull($source->provider)) {
            throw new InvalidArgumentException("{$source->provider} is a lookup-only provider and does not support bulk catalogue pulls.");
        }

        $items = $this->search($source, $page);
        $created = 0;
        $updated = 0;
        $skipped = 0;

        foreach ($items as $item) {
            $outcome = $this->upsertWithOutcome($source, $item);
            if ($outcome === 'created') {
                $created++;
            } elseif ($outcome === 'updated') {
                $updated++;
            } else {
                $skipped++;
            }
        }

        return [
            'fetched' => count($items),
            'created' => $created,
            'updated' => $updated,
            'skipped' => $skipped,
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    public function lookup(ExternalSource $source, string $code): ?array
    {
        $gtin = Gtin::normalise($code);
        $rawDigits = preg_replace('/\D+/', '', trim($code)) ?: ltrim($gtin, '0');

        return match ($source->provider) {
            'open_food_facts', 'open_beauty_facts', 'open_products_facts', 'open_pet_food_facts' => $this->openFactsProduct($source, $rawDigits),
            'wikidata' => $this->wikidataLookup($source, $rawDigits),
            'upcitemdb' => $this->upcLookup($source, $rawDigits),
            'gs1' => $this->gs1Lookup($source, $gtin),
            'paid_barcode' => $this->barcodeLookup($source, $rawDigits),
            default => null,
        };
    }

    /**
     * @return array{ok: bool, message: string, latency_ms: int, count: int}
     */
    public function test(ExternalSource $source): array
    {
        $start = microtime(true);
        try {
            if ($source->provider === 'gs1') {
                if ($source->apiKey() === null) {
                    throw new InvalidArgumentException('Add a licensed GS1 GRP APIKey before testing.');
                }
                $testGtin = Gtin::normalise((string) ($source->config['test_gtin'] ?? '08901058000290'));
                $item = $this->gs1Lookup($source, $testGtin, true);
                $latency = (int) round((microtime(true) - $start) * 1000);

                return [
                    'ok' => true,
                    'message' => $item
                        ? "Reached GS1 GRP v3 in {$latency} ms and verified GTIN {$testGtin} ({$item['name']})."
                        : "Reached GS1 GRP v3 in {$latency} ms (authenticated; test GTIN {$testGtin} not in registry).",
                    'latency_ms' => $latency,
                    'count' => $item ? 1 : 0,
                ];
            }

            $items = $this->search($source, 1);
            $latency = (int) round((microtime(true) - $start) * 1000);

            return [
                'ok' => true,
                'message' => 'Reached '.$source->provider.' in '.$latency.' ms and read '.count($items).' product'.(count($items) === 1 ? '' : 's').'.',
                'latency_ms' => $latency,
                'count' => count($items),
            ];
        } catch (\Throwable $e) {
            return [
                'ok' => false,
                'message' => $e->getMessage(),
                'latency_ms' => (int) round((microtime(true) - $start) * 1000),
                'count' => 0,
            ];
        }
    }

    /**
     * @param  list<array<string, mixed>>  $items
     */
    public function ingestPayload(ExternalSource $source, array $items): int
    {
        $count = 0;
        foreach ($items as $item) {
            if (is_array($item) && $this->upsert($source, $this->normalise($item))) {
                $count++;
            }
        }

        return $count;
    }

    /**
     * @param  list<string>  $gtins
     */
    public function recall(ExternalSource $source, array $gtins): int
    {
        $recalled = 0;
        foreach ($gtins as $gtin) {
            try {
                $normalised = Gtin::normalise((string) $gtin);
            } catch (InvalidArgumentException) {
                continue;
            }
            $productId = Identifier::query()->where('value_normalised', $normalised)->value('product_id');
            if (! $productId) {
                continue;
            }
            $product = Product::query()->where('id', $productId)->where('source', $source->provider)->first();
            if (! $product) {
                continue;
            }
            $product->status = 'draft';
            $product->description = 'Recalled by '.$source->provider.' on '.now()->toDateString();
            $product->save();
            $recalled++;
        }

        return $recalled;
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function search(ExternalSource $source, int $page): array
    {
        return match ($source->provider) {
            'open_food_facts', 'open_beauty_facts', 'open_products_facts', 'open_pet_food_facts' => $this->openFactsSearch($source, $page),
            'wikidata' => $this->wikidataSearch($source, $page),
            'upcitemdb' => $this->upcSearch($source, $page),
            'gs1' => $this->requireKeyThen($source, fn () => $this->gs1Search($source, $page)),
            'paid_barcode' => $this->requireKeyThen($source, fn () => $this->barcodeSearch($source, $page)),
            default => throw new InvalidArgumentException('This source does not have an ingest adapter.'),
        };
    }

    /**
     * @param  callable(): list<array<string, mixed>>  $callback
     * @return list<array<string, mixed>>
     */
    private function requireKeyThen(ExternalSource $source, callable $callback): array
    {
        if ($source->apiKey() === null) {
            throw new InvalidArgumentException('Add an API key before using '.$source->provider.'.');
        }

        return $callback();
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function openFactsSearch(ExternalSource $source, int $page): array
    {
        $size = $this->pageSize($source);
        $host = $this->defaultOpenFactsHost($source->provider);
        $base = $host.'/api/v2/search';
        SourceEndpoint::assertAllowed($source->provider, $base);

        $config = is_array($source->config) ? $source->config : [];
        $params = [
            'page_size' => $size,
            'page' => $page,
            'sort_by' => (string) ($config['sort_by'] ?? 'unique_scans_n'),
            'fields' => 'product_name,generic_name,code,brands,categories,categories_tags,quantity,ingredients_text,nutriments,image_front_url,image_url',
        ];
        if (! empty($config['country_tag'])) {
            $params['countries_tags_en'] = preg_replace('/^en:/', '', (string) $config['country_tag']);
        }
        if (! empty($config['category_tag'])) {
            $params['categories_tags_en'] = preg_replace('/^en:/', '', (string) $config['category_tag']);
        }

        $response = Http::timeout(15)->withHeaders($this->headers($source))->get($base, $params);
        if (! $response->successful()) {
            throw new InvalidArgumentException('The catalogue source returned HTTP '.$response->status().'.');
        }
        $rows = [];
        foreach ($response->json('products') ?? [] as $item) {
            if (is_array($item)) {
                $rows[] = $this->fromOpenFacts($item, $config);
            }
        }

        return array_values(array_filter($rows));
    }

    /**
     * @return array<string, mixed>|null
     */
    private function openFactsProduct(ExternalSource $source, string $rawDigits): ?array
    {
        $base = $this->defaultOpenFactsHost($source->provider).'/api/v2/product/'.urlencode($rawDigits).'.json';
        SourceEndpoint::assertAllowed($source->provider, $base);
        $response = Http::timeout(10)->withHeaders($this->headers($source))->get($base, [
            'fields' => 'product_name,generic_name,code,brands,categories,categories_tags,quantity,ingredients_text,nutriments,image_front_url,image_url',
        ]);
        $product = $response->json('product');
        if (! $response->successful() || ! is_array($product)) {
            return null;
        }

        return $this->fromOpenFacts($product, is_array($source->config) ? $source->config : []);
    }

    /**
     * @param  array<string, mixed>  $item
     * @param  array<string, mixed>  $config
     * @return array<string, mixed>|null
     */
    private function fromOpenFacts(array $item, array $config = []): ?array
    {
        $name = trim((string) ($item['product_name'] ?? ''));
        if ($name === '') {
            return null;
        }
        $qty = trim((string) ($item['quantity'] ?? ''));
        if ($qty !== '' && ! str_contains(strtolower($name), strtolower($qty))) {
            $name = $name.' ('.$qty.')';
        }

        $descParts = [];
        if (! empty($item['generic_name'])) {
            $descParts[] = trim((string) $item['generic_name']);
        }
        if (($config['ingest_ingredients'] ?? true) && ! empty($item['ingredients_text'])) {
            $descParts[] = 'Ingredients: '.Str::limit(trim((string) $item['ingredients_text']), 240);
        }
        if (($config['ingest_nutrition'] ?? true) && is_array($item['nutriments'] ?? null)) {
            $n = $item['nutriments'];
            $kcal = $n['energy-kcal_100g'] ?? null;
            $protein = $n['proteins_100g'] ?? null;
            $carbs = $n['carbohydrates_100g'] ?? null;
            $fat = $n['fat_100g'] ?? null;
            $nutriBits = array_filter([
                is_numeric($kcal) ? "Energy {$kcal} kcal/100g" : null,
                is_numeric($protein) ? "Protein {$protein}g" : null,
                is_numeric($carbs) ? "Carbs {$carbs}g" : null,
                is_numeric($fat) ? "Fat {$fat}g" : null,
            ]);
            if ($nutriBits !== []) {
                $descParts[] = 'Nutrition: '.implode(', ', $nutriBits);
            }
        }

        return $this->normalise([
            'name' => $name,
            'gtin' => (string) ($item['code'] ?? ''),
            'brand' => trim(explode(',', (string) ($item['brands'] ?? ''))[0]),
            'category' => $this->openFactsCategory($item),
            'image' => $item['image_front_url'] ?? $item['image_url'] ?? null,
            'description' => implode(' · ', $descParts),
        ]);
    }

    /**
     * @param  array<string, mixed>  $item
     */
    private function openFactsCategory(array $item): string
    {
        $tags = $item['categories_tags'] ?? null;
        if (is_array($tags) && isset($tags[0])) {
            $tag = preg_replace('/^[a-z]{2}:/', '', (string) $tags[0]) ?? 'general';

            return Str::headline(str_replace('-', ' ', $tag));
        }
        $raw = (string) ($item['categories'] ?? 'General');
        $first = trim(explode(',', $raw)[0]);

        return $first !== '' ? $first : 'General';
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function wikidataSearch(ExternalSource $source, int $page): array
    {
        $size = $this->pageSize($source);
        $offset = max(0, ($page - 1) * $size);
        $lang = preg_replace('/[^a-z]/', '', strtolower((string) ($source->config['language'] ?? 'en'))) ?: 'en';
        $imageClause = ! empty($source->config['require_image'])
            ? '?item wdt:P18 ?image .'
            : 'OPTIONAL { ?item wdt:P18 ?image }';

        $query = <<<SPARQL
            SELECT ?item ?itemLabel ?itemDescription ?gtin ?image ?brandLabel ?categoryLabel WHERE {
              ?item wdt:P3962 ?gtin .
              {$imageClause}
              OPTIONAL { ?item wdt:P1716|wdt:P176 ?brand }
              OPTIONAL { ?item wdt:P31 ?category }
              SERVICE wikibase:label { bd:serviceParam wikibase:language "{$lang},en". }
            } ORDER BY ?item LIMIT {$size} OFFSET {$offset}
            SPARQL;
        $rows = $this->wikidata($source, $query);
        $items = [];
        foreach ($rows as $row) {
            $items[] = $this->normalise([
                'name' => (string) ($row['itemLabel']['value'] ?? ''),
                'gtin' => (string) ($row['gtin']['value'] ?? ''),
                'brand' => (string) ($row['brandLabel']['value'] ?? ''),
                'category' => (string) ($row['categoryLabel']['value'] ?? 'General merchandise'),
                'image' => $row['image']['value'] ?? null,
                'description' => (string) ($row['itemDescription']['value'] ?? ''),
            ]);
        }

        return array_values(array_filter($items));
    }

    /**
     * @return array<string, mixed>|null
     */
    private function wikidataLookup(ExternalSource $source, string $rawDigits): ?array
    {
        $safeDigits = preg_replace('/\D+/', '', $rawDigits) ?: '';
        if ($safeDigits === '') {
            return null;
        }
        $lang = preg_replace('/[^a-z]/', '', strtolower((string) ($source->config['language'] ?? 'en'))) ?: 'en';
        $query = <<<SPARQL
            SELECT ?itemLabel ?itemDescription ?image ?brandLabel ?categoryLabel WHERE {
              ?item wdt:P3962 "{$safeDigits}" .
              OPTIONAL { ?item wdt:P18 ?image }
              OPTIONAL { ?item wdt:P1716|wdt:P176 ?brand }
              OPTIONAL { ?item wdt:P31 ?category }
              SERVICE wikibase:label { bd:serviceParam wikibase:language "{$lang},en". }
            } LIMIT 1
            SPARQL;
        $rows = $this->wikidata($source, $query);
        $row = $rows[0] ?? null;
        if (! is_array($row)) {
            return null;
        }

        return $this->normalise([
            'name' => (string) ($row['itemLabel']['value'] ?? ''),
            'gtin' => $safeDigits,
            'brand' => (string) ($row['brandLabel']['value'] ?? ''),
            'category' => (string) ($row['categoryLabel']['value'] ?? 'General merchandise'),
            'image' => $row['image']['value'] ?? null,
            'description' => (string) ($row['itemDescription']['value'] ?? ''),
        ]);
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function wikidata(ExternalSource $source, string $query): array
    {
        $endpoint = 'https://query.wikidata.org/sparql';
        SourceEndpoint::assertAllowed($source->provider, $endpoint);
        $ua = trim((string) ($source->config['user_agent'] ?? ''));
        if ($ua === '') {
            $ua = $this->defaultUserAgent();
        }
        $response = Http::timeout(20)->withHeaders([
            'Accept' => 'application/sparql-results+json',
            'User-Agent' => $ua,
        ])->get($endpoint, ['query' => $query]);
        if (! $response->successful()) {
            throw new InvalidArgumentException('Wikidata returned HTTP '.$response->status().'.');
        }

        return $response->json('results.bindings') ?? [];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function upcSearch(ExternalSource $source, int $page): array
    {
        $tier = (string) ($source->config['tier'] ?? ($source->apiKey() ? 'paid_v1' : 'trial'));
        $isPaid = $tier === 'paid_v1' && $source->apiKey() !== null;
        $base = $isPaid ? 'https://api.upcitemdb.com/prod/v1/search' : 'https://api.upcitemdb.com/prod/trial/search';
        SourceEndpoint::assertAllowed($source->provider, $base);

        $queries = array_values(array_filter(array_map(
            'trim',
            explode(',', (string) ($source->config['search_queries'] ?? ($source->config['search'] ?? 'grocery')))
        )));
        if ($queries === []) {
            $queries = ['grocery'];
        }
        $queryTerm = $queries[($page - 1) % count($queries)];
        $termPage = intdiv($page - 1, count($queries));
        // Trial tier returns at most 10 items per call; never skip items with a larger stride
        $stride = $isPaid ? $this->pageSize($source) : 10;

        $request = Http::timeout(12)->withHeaders($this->headers($source));
        if ($isPaid) {
            $request = $request->withHeaders(['user_key' => (string) $source->apiKey(), 'key_type' => '3scale']);
        }
        $response = $request->get($base, [
            's' => $queryTerm,
            'offset' => max(0, $termPage * $stride),
        ]);
        if (! $response->successful()) {
            throw new InvalidArgumentException('UPCitemdb returned HTTP '.$response->status().'.');
        }

        return $this->upcItems($response->json('items') ?? []);
    }

    /**
     * @return array<string, mixed>|null
     */
    private function upcLookup(ExternalSource $source, string $rawDigits): ?array
    {
        $tier = (string) ($source->config['tier'] ?? ($source->apiKey() ? 'paid_v1' : 'trial'));
        $isPaid = $tier === 'paid_v1' && $source->apiKey() !== null;
        $base = $isPaid ? 'https://api.upcitemdb.com/prod/v1/lookup' : 'https://api.upcitemdb.com/prod/trial/lookup';
        SourceEndpoint::assertAllowed($source->provider, $base);

        $request = Http::timeout(8)->withHeaders($this->headers($source));
        if ($isPaid) {
            $request = $request->withHeaders(['user_key' => (string) $source->apiKey(), 'key_type' => '3scale']);
        }
        $response = $request->get($base, ['upc' => $rawDigits]);
        $items = $this->upcItems($response->json('items') ?? []);

        return $items[0] ?? null;
    }

    /**
     * @param  list<mixed>  $items
     * @return list<array<string, mixed>>
     */
    private function upcItems(array $items): array
    {
        $rows = [];
        foreach ($items as $item) {
            if (! is_array($item)) {
                continue;
            }
            $rows[] = $this->normalise([
                'name' => (string) ($item['title'] ?? ''),
                'gtin' => (string) ($item['ean'] ?? $item['upc'] ?? ''),
                'brand' => (string) ($item['brand'] ?? ''),
                'category' => (string) ($item['category'] ?? 'General'),
                'image' => $item['images'][0] ?? null,
                'description' => (string) ($item['description'] ?? ''),
            ]);
        }

        return array_values(array_filter($rows));
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function gs1Search(ExternalSource $source, int $page): array
    {
        throw new InvalidArgumentException('GS1 Verified by GS1 (GRP v3) is lookup-only and does not offer bulk catalogue dumps. Use barcode lookup or Test Connection.');
    }

    /**
     * Real GS1 Global Registry Platform (GRP v3) GTIN-14 verification lookup.
     *
     * @return array<string, mixed>|null
     */
    private function gs1Lookup(ExternalSource $source, string $gtin14, bool $throwOnAuthError = false): ?array
    {
        $key = $source->apiKey();
        if ($key === null) {
            return null;
        }
        $base = rtrim($this->configuredBase($source, 'https://grp.gs1.org/grp/v3'), '/');
        $url = str_ends_with($base, '/gtins') ? $base.'/'.$gtin14 : $base.'/gtins/'.$gtin14;
        SourceEndpoint::assertAllowed($source->provider, $url);

        $response = Http::timeout(10)->withHeaders([
            'APIKey' => $key,
            'Accept' => 'application/json',
            'User-Agent' => (string) ($source->config['user_agent'] ?? 'SelfX-RetailCatalog/2.0'),
        ])->get($url);

        if ($throwOnAuthError && in_array($response->status(), [401, 403], true)) {
            throw new InvalidArgumentException('GS1 GRP rejected the APIKey (HTTP '.$response->status().').');
        }
        if ($response->status() === 404) {
            return null;
        }
        if (! $response->successful()) {
            if ($throwOnAuthError) {
                throw new InvalidArgumentException('GS1 GRP returned HTTP '.$response->status().'.');
            }

            return null;
        }

        $json = $response->json();
        $items = $this->gs1Items(isset($json['gtin']) || isset($json['productDescription']) ? [$json] : (is_array($json) ? $json : []));

        return $items[0] ?? null;
    }

    /**
     * @param  list<mixed>  $items
     * @return list<array<string, mixed>>
     */
    private function gs1Items(array $items): array
    {
        $rows = [];
        foreach ($items as $item) {
            if (! is_array($item)) {
                continue;
            }
            $name = (string) ($item['productDescription'][0]['value'] ?? $item['productDescription'] ?? $item['name'] ?? '');
            $brand = (string) ($item['brandName'][0]['value'] ?? $item['brandName'] ?? $item['brand'] ?? '');
            $rows[] = $this->normalise([
                'name' => $name,
                'gtin' => (string) ($item['gtin'] ?? $item['id'] ?? ''),
                'brand' => $brand,
                'category' => (string) ($item['gpcCategoryCode'] ?? $item['category'] ?? 'General'),
                'image' => $item['productImageUrl'][0]['value'] ?? $item['image'] ?? null,
            ]);
        }

        return array_values(array_filter($rows));
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function barcodeSearch(ExternalSource $source, int $page): array
    {
        $url = 'https://api.barcodelookup.com/v3/products';
        SourceEndpoint::assertAllowed($source->provider, $url);

        $queries = array_values(array_filter(array_map(
            'trim',
            explode(',', (string) ($source->config['search_queries'] ?? ($source->config['search'] ?? 'grocery')))
        )));
        if ($queries === []) {
            $queries = ['grocery'];
        }
        $queryTerm = $queries[($page - 1) % count($queries)];
        $termPage = intdiv($page - 1, count($queries)) + 1;

        $params = [
            'search' => $queryTerm,
            'page' => $termPage,
            'formatted' => 'y',
            'key' => $source->apiKey(),
        ];
        if (! empty($source->config['category_filter'])) {
            $params['category'] = (string) $source->config['category_filter'];
        }

        $response = Http::timeout(12)->withHeaders($this->headers($source))->get($url, $params);
        if (! $response->successful()) {
            throw new InvalidArgumentException('Barcode Lookup returned HTTP '.$response->status().'.');
        }

        return $this->barcodeItems($response->json('products') ?? []);
    }

    /**
     * @return array<string, mixed>|null
     */
    private function barcodeLookup(ExternalSource $source, string $rawDigits): ?array
    {
        if ($source->apiKey() === null) {
            return null;
        }
        $url = 'https://api.barcodelookup.com/v3/products';
        SourceEndpoint::assertAllowed($source->provider, $url);
        $response = Http::timeout(8)->withHeaders($this->headers($source))->get($url, [
            'barcode' => $rawDigits,
            'formatted' => 'y',
            'key' => $source->apiKey(),
        ]);
        $items = $this->barcodeItems($response->json('products') ?? []);

        return $items[0] ?? null;
    }

    /**
     * @param  list<mixed>  $items
     * @return list<array<string, mixed>>
     */
    private function barcodeItems(array $items): array
    {
        $rows = [];
        foreach ($items as $item) {
            if (! is_array($item)) {
                continue;
            }
            // Only map store price to Indian reference_mrp_paise when currency is explicitly INR
            $inrPrice = null;
            foreach ($item['stores'] ?? [] as $store) {
                if (! is_array($store)) {
                    continue;
                }
                $curr = strtoupper((string) ($store['currency_code'] ?? ''));
                if ($curr === 'INR' && isset($store['price']) && is_numeric($store['price'])) {
                    $inrPrice = $store['price'];
                    break;
                }
            }

            $rows[] = $this->normalise([
                'name' => (string) ($item['product_name'] ?? $item['title'] ?? ''),
                'gtin' => (string) ($item['barcode_number'] ?? $item['barcode'] ?? ''),
                'brand' => (string) ($item['brand'] ?? ''),
                'category' => (string) ($item['category'] ?? 'General'),
                'image' => $item['images'][0] ?? null,
                'description' => (string) ($item['description'] ?? ''),
                'mrp' => $inrPrice,
            ]);
        }

        return array_values(array_filter($rows));
    }

    /**
     * @param  array<string, mixed>  $item
     * @return array<string, mixed>|null
     */
    private function normalise(array $item): ?array
    {
        $name = trim((string) ($item['name'] ?? ''));
        if ($name === '') {
            return null;
        }
        try {
            $gtin = Gtin::normalise((string) ($item['gtin'] ?? ''));
        } catch (InvalidArgumentException) {
            return null;
        }
        $mrp = $item['mrp_paise'] ?? null;
        if ($mrp === null && isset($item['mrp']) && is_numeric($item['mrp'])) {
            $mrp = (int) round(((float) $item['mrp']) * 100);
        }

        return [
            'name' => $name,
            'gtin' => $gtin,
            'gtin_raw' => (string) ($item['gtin'] ?? $gtin),
            'brand' => trim((string) ($item['brand'] ?? '')),
            'category' => trim((string) ($item['category'] ?? 'General')) ?: 'General',
            'image' => is_string($item['image'] ?? null) ? $item['image'] : null,
            'description' => trim((string) ($item['description'] ?? '')),
            'mrp_paise' => is_numeric($mrp) ? (int) $mrp : null,
        ];
    }

    /**
     * @param  array<string, mixed>  $item
     */
    private function upsert(ExternalSource $source, ?array $item, bool $forcePublish = false): bool
    {
        return $this->upsertWithOutcome($source, $item, $forcePublish) !== 'skipped';
    }

    /**
     * @param  array<string, mixed>|null  $item
     * @return 'created'|'updated'|'skipped'
     */
    private function upsertWithOutcome(ExternalSource $source, ?array $item, bool $forcePublish = false): string
    {
        if ($item === null) {
            return 'skipped';
        }
        $config = is_array($source->config) ? $source->config : [];
        $score = $this->score($item);
        $threshold = isset($config['quality_threshold']) ? (int) $config['quality_threshold'] : 0;
        $publish = ($forcePublish || ($config['auto_publish'] ?? false) === true) && ($threshold === 0 || $score >= $threshold);
        $policy = (string) ($config['conflict_policy'] ?? 'enrich_missing');
        $identifier = Identifier::query()->where('value_normalised', $item['gtin'])->first();
        if ($identifier) {
            if (in_array($policy, ['skip', 'skip_existing'], true)) {
                return 'skipped';
            }
            $product = Product::query()->find($identifier->product_id);
            if (! $product) {
                return 'skipped';
            }
            $this->fillProduct($source, $product, $item, $score, $publish, in_array($policy, ['replace', 'overwrite_all'], true));

            return 'updated';
        }

        $category = $this->category($source, (string) $item['category']);
        $brand = $this->brand($source, (string) $item['brand']);
        $taxId = $this->taxClass($source, (string) $item['name'].' '.$item['category']);
        $schema = ProviderSchemaRegistry::forProvider($source->provider);
        $licence = $source->licence_note ?: ($schema['licence_default'] ?? null);

        $product = Product::query()->create([
            'name' => $item['name'],
            'brand_id' => $brand?->id,
            'category_id' => $category->id,
            'tax_class_id' => $taxId,
            'description' => $item['description'] ?: null,
            'status' => $publish ? 'published' : 'draft',
            'source' => $source->provider,
            'licence' => $licence,
            'reference_mrp_paise' => $item['mrp_paise'],
            'quality_score' => $score,
            'image_url' => ($config['ingest_images'] ?? true) ? $item['image'] : null,
            'image_source' => $source->provider,
        ]);
        Identifier::query()->create([
            'product_id' => $product->id,
            'type' => 'gtin',
            'value_raw' => $item['gtin_raw'],
            'value_normalised' => $item['gtin'],
            'is_primary' => true,
        ]);

        if ($publish) {
            ProductVersion::query()->create([
                'product_id' => $product->id,
                'version' => 1,
                'snapshot' => $product->only(['name', 'brand_id', 'category_id', 'tax_class_id', 'description', 'reference_mrp_paise', 'image_url']),
                'actor_id' => null,
            ]);
        }

        return 'created';
    }

    public function resolveForStore(Store $store, string $code, AddStoreItems $items): ?array
    {
        $sources = ExternalSource::query()->where('enabled', true)->get();
        foreach ($sources as $source) {
            if (($source->config['realtime_lookup'] ?? true) === false) {
                continue;
            }
            try {
                $hit = $this->lookup($source, $code);
            } catch (\Throwable) {
                continue;
            }
            if ($hit === null) {
                continue;
            }
            $this->upsert($source, $hit, true);
            $productId = Identifier::query()->where('value_normalised', $hit['gtin'])->value('product_id');
            $product = $productId ? Product::query()->find($productId) : null;
            if (! $product || $product->status !== 'published') {
                continue;
            }
            $added = $items->fromCatalog($store, [[
                'master_product_id' => $product->id,
                'mrp_paise' => (int) ($product->reference_mrp_paise ?? 0),
                'opening_qty' => 0,
            ]], 0);

            return $added['added'][0] ?? null;
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $item
     */
    private function fillProduct(ExternalSource $source, Product $product, array $item, int $score, bool $publish, bool $replace): void
    {
        $config = is_array($source->config) ? $source->config : [];
        $changes = [];
        if ($replace || $product->name === '') {
            $changes['name'] = $item['name'];
        }
        if (($config['ingest_images'] ?? true) && ($replace || ! $product->image_url) && $item['image']) {
            $changes['image_url'] = $item['image'];
            $changes['image_source'] = $source->provider;
        }
        if (($config['ingest_nutrition'] ?? true) && ($replace || ! $product->description) && $item['description'] !== '') {
            $changes['description'] = $item['description'];
        }
        if ($item['mrp_paise'] && ($replace || ! $product->reference_mrp_paise)) {
            $changes['reference_mrp_paise'] = $item['mrp_paise'];
        }
        if (($config['auto_create_brands'] ?? true) && ($replace || ! $product->brand_id)) {
            $brand = $this->brand($source, (string) $item['brand']);
            if ($brand) {
                $changes['brand_id'] = $brand->id;
            }
        }
        $changes['quality_score'] = $score;
        if ($publish && $product->status === 'draft') {
            $changes['status'] = 'published';
        }
        if ($changes !== []) {
            $product->update($changes);
        }
    }

    /**
     * @param  array<string, mixed>  $item
     */
    private function score(array $item): int
    {
        $score = 20;
        $score += $item['gtin'] !== '' ? 20 : 0;
        $score += $item['brand'] !== '' ? 15 : 0;
        $score += $item['category'] !== '' ? 15 : 0;
        $score += $item['image'] ? 15 : 0;
        $score += $item['mrp_paise'] ? 15 : 0;

        return min(100, $score);
    }

    private function category(ExternalSource $source, string $name): Category
    {
        $config = is_array($source->config) ? $source->config : [];
        $label = ($config['auto_map_categories'] ?? true) ? $this->department($name) : ($name !== '' ? $name : 'General');
        $slug = Str::slug($label) ?: 'general';

        return Category::query()->firstOrCreate(
            ['slug' => $slug],
            ['name' => $label, 'path' => $slug],
        );
    }

    private function department(string $name): string
    {
        $haystack = strtolower($name);
        foreach ([
            'beverage' => 'Beverages',
            'drink' => 'Beverages',
            'dairy' => 'Dairy',
            'milk' => 'Dairy',
            'snack' => 'Snacks',
            'personal' => 'Personal care',
            'cosmetic' => 'Personal care',
            'pet' => 'Pet supplies',
            'electronic' => 'Electronics',
        ] as $needle => $department) {
            if (str_contains($haystack, $needle)) {
                return $department;
            }
        }

        return $name !== '' ? $name : 'Groceries';
    }

    private function brand(ExternalSource $source, string $name): ?Brand
    {
        $config = is_array($source->config) ? $source->config : [];
        if ($name === '' || ($config['auto_create_brands'] ?? true) !== true) {
            return null;
        }
        $slug = Str::slug($name);

        return $slug === '' ? null : Brand::query()->firstOrCreate(['slug' => $slug], ['name' => $name]);
    }

    private function taxClass(ExternalSource $source, string $text): ?string
    {
        $config = is_array($source->config) ? $source->config : [];
        if (($config['infer_hsn_tax'] ?? false) !== true) {
            return null;
        }
        $haystack = strtolower($text);
        $match = ['hsn' => '2106', 'gst_bps' => 1800, 'name' => 'Packaged foods 18%'];
        foreach ([
            ['needles' => ['milk', 'curd', 'bread', 'salt'], 'hsn' => '0401', 'gst_bps' => 0, 'name' => 'Basic food 0%'],
            ['needles' => ['ghee', 'butter', 'paneer'], 'hsn' => '0405', 'gst_bps' => 1200, 'name' => 'Dairy fat 12%'],
            ['needles' => ['soap', 'shampoo', 'cosmetic'], 'hsn' => '3401', 'gst_bps' => 1800, 'name' => 'Personal care 18%'],
        ] as $rule) {
            foreach ($rule['needles'] as $needle) {
                if (str_contains($haystack, $needle)) {
                    $match = $rule;
                    break 2;
                }
            }
        }
        $tax = TaxClass::query()->firstOrCreate(
            ['hsn' => $match['hsn'], 'gst_bps' => $match['gst_bps']],
            ['name' => $match['name'], 'cess_bps' => 0, 'effective_from' => now()->toDateString()],
        );

        return $tax->id;
    }

    private function pageSize(ExternalSource $source): int
    {
        $size = (int) ($source->config['batch_chunk_size'] ?? 20);

        return max(10, min(100, $size));
    }

    private function configuredBase(ExternalSource $source, string $fallback): string
    {
        $configured = trim((string) ($source->config['endpoint'] ?? ''));

        return $configured !== '' ? $configured : $fallback;
    }

    private function defaultOpenFactsHost(string $provider): string
    {
        return match ($provider) {
            'open_beauty_facts' => 'https://world.openbeautyfacts.org',
            'open_products_facts' => 'https://world.openproductsfacts.org',
            'open_pet_food_facts' => 'https://world.openpetfoodfacts.org',
            default => 'https://world.openfoodfacts.org',
        };
    }

    /**
     * @return array<string, string>
     */
    private function headers(ExternalSource $source): array
    {
        $ua = trim((string) ($source->config['user_agent'] ?? ''));

        return [
            'User-Agent' => $ua !== '' ? $ua : $this->defaultUserAgent(),
            'Accept' => 'application/json',
        ];
    }

    private function defaultUserAgent(): string
    {
        $short = preg_replace('/[^A-Za-z0-9_-]/', '', (string) config('brand.short_name', 'SelfX')) ?: 'SelfX';
        $origin = UrlResolver::canonicalPublicOrigin();
        $email = trim((string) config('brand.support_email', 'support@sirixo.com')) ?: 'support@sirixo.com';

        return "{$short}-RetailCatalog/2.0 ({$origin}; {$email})";
    }
}
