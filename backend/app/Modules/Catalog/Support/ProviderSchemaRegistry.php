<?php

namespace App\Modules\Catalog\Support;

use App\Support\UrlResolver;

class ProviderSchemaRegistry
{
    /**
     * Authoritative, provider-specific schema for all 8 Global Catalogue integrations.
     * Exposes ONLY options that genuinely apply to each provider's real API.
     *
     * @return array<string, array<string, mixed>>
     */
    public static function all(): array
    {
        return [
            'open_food_facts' => self::openFactsSchema(
                key: 'open_food_facts',
                label: 'Open Food Facts',
                host: 'https://world.openfoodfacts.org',
                licence: 'ODbL (Open Database License)',
                docsUrl: 'https://openfoodfacts.github.io/openfoodfacts-server/api/',
                includeNutrition: true,
                includeIngredients: true,
            ),
            'open_beauty_facts' => self::openFactsSchema(
                key: 'open_beauty_facts',
                label: 'Open Beauty Facts',
                host: 'https://world.openbeautyfacts.org',
                licence: 'ODbL (Open Database License)',
                docsUrl: 'https://openfoodfacts.github.io/openfoodfacts-server/api/',
                includeNutrition: false,
                includeIngredients: true,
            ),
            'open_products_facts' => self::openFactsSchema(
                key: 'open_products_facts',
                label: 'Open Products Facts',
                host: 'https://world.openproductsfacts.org',
                licence: 'ODbL (Open Database License)',
                docsUrl: 'https://openfoodfacts.github.io/openfoodfacts-server/api/',
                includeNutrition: false,
                includeIngredients: false,
            ),
            'open_pet_food_facts' => self::openFactsSchema(
                key: 'open_pet_food_facts',
                label: 'Open Pet Food Facts',
                host: 'https://world.openpetfoodfacts.org',
                licence: 'ODbL (Open Database License)',
                docsUrl: 'https://openfoodfacts.github.io/openfoodfacts-server/api/',
                includeNutrition: true,
                includeIngredients: true,
            ),
            'wikidata' => [
                'provider' => 'wikidata',
                'label' => 'Wikidata SPARQL Graph',
                'auth_mode' => 'none',
                'credentials_required' => false,
                'supports_bulk_pull' => true,
                'supports_realtime_lookup' => true,
                'default_endpoint' => 'https://query.wikidata.org/sparql',
                'licence_default' => 'CC0 1.0 Public Domain',
                'docs_url' => 'https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service',
                'rate_limit_note' => 'Wikimedia Robot Policy: descriptive User-Agent with contact URL/email required (~1 req/s).',
                'notice' => null,
                'fields' => [
                    ['key' => 'user_agent', 'label' => 'User-Agent (with contact URL/email)', 'type' => 'text', 'required' => true, 'placeholder' => self::defaultUserAgentPlaceholder(true)],
                    ['key' => 'language', 'label' => 'Label Language (ISO 639-1)', 'type' => 'text', 'default' => 'en', 'placeholder' => 'en'],
                    ['key' => 'batch_chunk_size', 'label' => 'Items per Pull (10–100)', 'type' => 'select', 'options' => ['10', '25', '50', '100'], 'default' => '25'],
                    ['key' => 'require_image', 'label' => 'Only import items with Wikimedia image', 'type' => 'boolean', 'default' => false],
                    ['key' => 'cron_sync', 'label' => 'Scheduled Pull Cadence', 'type' => 'select', 'options' => ['off', 'daily', 'weekly'], 'default' => 'off'],
                    ['key' => 'realtime_lookup', 'label' => 'Enable Realtime Barcode Lookup', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_publish', 'label' => 'Auto-publish Imported Products', 'type' => 'boolean', 'default' => false],
                    ['key' => 'conflict_policy', 'label' => 'Duplicate GTIN Policy', 'type' => 'select', 'options' => ['enrich_missing', 'skip_existing', 'overwrite_all'], 'default' => 'enrich_missing'],
                    ['key' => 'ingest_images', 'label' => 'Ingest Product Images', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_map_categories', 'label' => 'Auto-map Categories', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_create_brands', 'label' => 'Auto-create Brands', 'type' => 'boolean', 'default' => true],
                ],
            ],
            'upcitemdb' => [
                'provider' => 'upcitemdb',
                'label' => 'UPCitemdb API',
                'auth_mode' => 'optional_key',
                'credentials_required' => false,
                'supports_bulk_pull' => true,
                'supports_realtime_lookup' => true,
                'default_endpoint' => 'https://api.upcitemdb.com/prod/trial',
                'licence_default' => 'UPCitemdb API Terms (Trial: 100 req/day, 10 items/search; Paid v1: 3scale key)',
                'docs_url' => 'https://www.upcitemdb.com/wp/docs/main/development/getting-started/',
                'rate_limit_note' => 'Trial tier: 100 req/day, 6 req/min, max 10 items/search. Paid v1: per-plan quota.',
                'notice' => 'Trial tier works without a key (max 100 req/day). Switch Tier to Paid v1 and supply your 3scale User Key for production quotas.',
                'fields' => [
                    ['key' => 'tier', 'label' => 'API Tier', 'type' => 'select', 'options' => ['trial', 'paid_v1'], 'default' => 'trial'],
                    ['key' => 'api_key', 'label' => '3scale User Key (Paid v1 only)', 'type' => 'secret', 'required' => false, 'placeholder' => 'Leave blank for Trial tier'],
                    ['key' => 'search_queries', 'label' => 'Batch Search Keywords (comma-separated)', 'type' => 'text', 'default' => 'grocery,snacks,beverages', 'placeholder' => 'grocery,snacks,personal care'],
                    ['key' => 'batch_chunk_size', 'label' => 'Items per Pull (Trial capped at 10)', 'type' => 'select', 'options' => ['10', '25', '50', '100'], 'default' => '10'],
                    ['key' => 'cron_sync', 'label' => 'Scheduled Pull Cadence', 'type' => 'select', 'options' => ['off', 'daily', 'weekly'], 'default' => 'off'],
                    ['key' => 'realtime_lookup', 'label' => 'Enable Realtime Barcode Lookup', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_publish', 'label' => 'Auto-publish Imported Products', 'type' => 'boolean', 'default' => false],
                    ['key' => 'conflict_policy', 'label' => 'Duplicate GTIN Policy', 'type' => 'select', 'options' => ['enrich_missing', 'skip_existing', 'overwrite_all'], 'default' => 'enrich_missing'],
                    ['key' => 'ingest_images', 'label' => 'Ingest Product Images', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_map_categories', 'label' => 'Auto-map Categories', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_create_brands', 'label' => 'Auto-create Brands', 'type' => 'boolean', 'default' => true],
                    ['key' => 'infer_hsn_tax', 'label' => 'Infer Indian HSN / GST Class', 'type' => 'boolean', 'default' => true],
                ],
            ],
            'gs1' => [
                'provider' => 'gs1',
                'label' => 'GS1 Verified by GS1 (GRP v3)',
                'auth_mode' => 'required_key',
                'credentials_required' => true,
                'supports_bulk_pull' => false,
                'supports_realtime_lookup' => true,
                'default_endpoint' => 'https://grp.gs1.org/grp/v3',
                'licence_default' => 'Commercial GS1 Member Organisation Licence Required',
                'docs_url' => 'https://www.gs1.org/services/verified-by-gs1',
                'rate_limit_note' => 'Per-contract GS1 GRP quota. Lookup & verification only — GS1 does not offer bulk catalogue dumps.',
                'notice' => 'Credentials Required · Lookup Only: GS1 GRP v3 verifies individual GTIN-14 barcodes and does not provide bulk search/dump endpoints.',
                'fields' => [
                    ['key' => 'endpoint', 'label' => 'GS1 GRP Base URL', 'type' => 'text', 'default' => 'https://grp.gs1.org/grp/v3', 'placeholder' => 'https://grp.gs1.org/grp/v3'],
                    ['key' => 'api_key', 'label' => 'GS1 GRP APIKey (Required)', 'type' => 'secret', 'required' => true, 'placeholder' => 'Enter licensed GS1 GRP APIKey'],
                    ['key' => 'test_gtin', 'label' => 'Test GTIN-14 (for Connection Check)', 'type' => 'text', 'default' => '08901058000290', 'placeholder' => '14-digit GTIN'],
                    ['key' => 'realtime_lookup', 'label' => 'Enable Realtime Barcode Verification', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_publish', 'label' => 'Auto-publish Verified Products', 'type' => 'boolean', 'default' => false],
                    ['key' => 'conflict_policy', 'label' => 'Duplicate GTIN Policy', 'type' => 'select', 'options' => ['enrich_missing', 'skip_existing', 'overwrite_all'], 'default' => 'enrich_missing'],
                    ['key' => 'auto_create_brands', 'label' => 'Auto-create Brands', 'type' => 'boolean', 'default' => true],
                ],
            ],
            'paid_barcode' => [
                'provider' => 'paid_barcode',
                'label' => 'Barcode Lookup API v3',
                'auth_mode' => 'required_key',
                'credentials_required' => true,
                'supports_bulk_pull' => true,
                'supports_realtime_lookup' => true,
                'default_endpoint' => 'https://api.barcodelookup.com/v3/products',
                'licence_default' => 'Commercial Barcode Lookup API Subscription Required',
                'docs_url' => 'https://www.barcodelookup.com/api-documentation',
                'rate_limit_note' => 'Paid subscription required (no free tier). 10 results/page on keyword search; INR-only MRP mapping.',
                'notice' => 'Credentials Required: Barcode Lookup v3 requires a paid API key. Store prices are mapped to Reference MRP only when currency is INR.',
                'fields' => [
                    ['key' => 'api_key', 'label' => 'Barcode Lookup API Key (Required)', 'type' => 'secret', 'required' => true, 'placeholder' => 'Enter Barcode Lookup v3 key'],
                    ['key' => 'search_queries', 'label' => 'Batch Search Keywords (comma-separated)', 'type' => 'text', 'default' => 'grocery,snacks,electronics', 'placeholder' => 'grocery,beverages,electronics'],
                    ['key' => 'category_filter', 'label' => 'Category Filter (optional)', 'type' => 'text', 'default' => '', 'placeholder' => 'Food, Beverages & Tobacco'],
                    ['key' => 'cron_sync', 'label' => 'Scheduled Pull Cadence', 'type' => 'select', 'options' => ['off', 'daily', 'weekly'], 'default' => 'off'],
                    ['key' => 'realtime_lookup', 'label' => 'Enable Realtime Barcode Lookup', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_publish', 'label' => 'Auto-publish Imported Products', 'type' => 'boolean', 'default' => false],
                    ['key' => 'conflict_policy', 'label' => 'Duplicate GTIN Policy', 'type' => 'select', 'options' => ['enrich_missing', 'skip_existing', 'overwrite_all'], 'default' => 'enrich_missing'],
                    ['key' => 'ingest_images', 'label' => 'Ingest Product Images', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_map_categories', 'label' => 'Auto-map Categories', 'type' => 'boolean', 'default' => true],
                    ['key' => 'auto_create_brands', 'label' => 'Auto-create Brands', 'type' => 'boolean', 'default' => true],
                    ['key' => 'infer_hsn_tax', 'label' => 'Infer Indian HSN / GST Class', 'type' => 'boolean', 'default' => true],
                ],
            ],
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function forProvider(string $provider): ?array
    {
        return self::all()[$provider] ?? null;
    }

    public static function supportsBulkPull(string $provider): bool
    {
        return (bool) (self::all()[$provider]['supports_bulk_pull'] ?? false);
    }

    /**
     * @return array<string, mixed>
     */
    private static function openFactsSchema(
        string $key,
        string $label,
        string $host,
        string $licence,
        string $docsUrl,
        bool $includeNutrition,
        bool $includeIngredients,
    ): array {
        $fields = [
            ['key' => 'user_agent', 'label' => 'User-Agent (with contact email)', 'type' => 'text', 'required' => true, 'placeholder' => self::defaultUserAgentPlaceholder(false)],
            ['key' => 'country_tag', 'label' => 'Country / Market Filter', 'type' => 'select', 'options' => ['', 'en:india', 'en:united-states', 'en:united-kingdom', 'en:france', 'en:germany'], 'default' => 'en:india'],
            ['key' => 'category_tag', 'label' => 'Category Tag Filter (optional)', 'type' => 'text', 'default' => '', 'placeholder' => 'e.g. en:beverages, en:snacks'],
            ['key' => 'sort_by', 'label' => 'Sort Order', 'type' => 'select', 'options' => ['unique_scans_n', 'last_modified_t', 'popularity_key'], 'default' => 'unique_scans_n'],
            ['key' => 'batch_chunk_size', 'label' => 'Items per Pull (10–100)', 'type' => 'select', 'options' => ['10', '25', '50', '100'], 'default' => '25'],
            ['key' => 'cron_sync', 'label' => 'Scheduled Pull Cadence', 'type' => 'select', 'options' => ['off', 'hourly', 'daily', 'weekly'], 'default' => 'off'],
            ['key' => 'realtime_lookup', 'label' => 'Enable Realtime Barcode Lookup', 'type' => 'boolean', 'default' => true],
            ['key' => 'auto_publish', 'label' => 'Auto-publish Imported Products', 'type' => 'boolean', 'default' => false],
            ['key' => 'conflict_policy', 'label' => 'Duplicate GTIN Policy', 'type' => 'select', 'options' => ['enrich_missing', 'skip_existing', 'overwrite_all'], 'default' => 'enrich_missing'],
            ['key' => 'ingest_images', 'label' => 'Ingest Product Images', 'type' => 'boolean', 'default' => true],
        ];

        if ($includeNutrition) {
            $fields[] = ['key' => 'ingest_nutrition', 'label' => 'Ingest Nutrition Facts', 'type' => 'boolean', 'default' => true];
        }
        if ($includeIngredients) {
            $fields[] = ['key' => 'ingest_ingredients', 'label' => 'Ingest Ingredients List', 'type' => 'boolean', 'default' => true];
        }

        $fields[] = ['key' => 'auto_map_categories', 'label' => 'Auto-map Categories', 'type' => 'boolean', 'default' => true];
        $fields[] = ['key' => 'auto_create_brands', 'label' => 'Auto-create Brands', 'type' => 'boolean', 'default' => true];
        $fields[] = ['key' => 'infer_hsn_tax', 'label' => 'Infer Indian HSN / GST Class', 'type' => 'boolean', 'default' => true];

        return [
            'provider' => $key,
            'label' => $label,
            'auth_mode' => 'none',
            'credentials_required' => false,
            'supports_bulk_pull' => true,
            'supports_realtime_lookup' => true,
            'default_endpoint' => $host.'/api/v2/search',
            'licence_default' => $licence,
            'docs_url' => $docsUrl,
            'rate_limit_note' => 'Free public API (ODbL): 10 req/min search, 100 req/min product lookup. No API key needed.',
            'notice' => null,
            'fields' => $fields,
        ];
    }

    private static function defaultUserAgentPlaceholder(bool $includeOrigin): string
    {
        $short = preg_replace('/[^A-Za-z0-9_-]/', '', (string) config('brand.short_name', 'SelfX')) ?: 'SelfX';
        $email = trim((string) config('brand.support_email', 'support@sirixo.com')) ?: 'support@sirixo.com';
        if ($includeOrigin) {
            $origin = UrlResolver::canonicalPublicOrigin();

            return "{$short}-RetailCatalog/2.0 ({$origin}; {$email})";
        }

        return "{$short}-RetailCatalog/2.0 ({$email})";
    }
}
