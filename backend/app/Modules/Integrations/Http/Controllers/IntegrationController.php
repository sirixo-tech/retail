<?php

namespace App\Modules\Integrations\Http\Controllers;

use App\Modules\Integrations\IntegrationNotifier;
use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Integrations\TryOnCatalogSync;
use App\Modules\Inventory\Actions\AddStoreItems;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SafeHttpClient;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class IntegrationController
{
    /** @var list<string> */
    private const PROVIDERS = ['woocommerce', 'shopify', 'telegram', 'whatsapp', 'email', 'sms', 'voice_calling', 'webhooks', 'google_sheets', 'tryon'];

    public function __construct(
        private IntegrationNotifier $notifier,
        private AddStoreItems $addStoreItems,
    ) {}

    public function channelStatus(Request $request): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        return ApiResponse::ok([
            'tenant_id' => $store->tenant_id,
            'store_id' => $store->id,
            'channels' => TenantIntegrationStore::channelStatus($store->tenant_id, $store->id),
        ]);
    }

    public function index(Request $request): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $bundle = $this->bundle($store);

        return ApiResponse::ok([
            'store_id' => $store->id,
            'store_name' => $store->name,
            'integrations' => array_map(
                fn (string $provider) => $this->present($provider, is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [], $store),
                self::PROVIDERS,
            ),
        ]);
    }

    public function show(Request $request, string $provider): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        if (! in_array($provider, self::PROVIDERS, true)) {
            return ApiResponse::error('resource.not_found', 'That integration is not available.', 404);
        }

        $bundle = $this->bundle($store);
        $record = is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];

        $logs = DB::table('integration_logs')
            ->where('store_id', $store->id)
            ->where('provider', $provider)
            ->orderByDesc('created_at')
            ->limit(80)
            ->get(['id', 'action', 'direction', 'status', 'message', 'created_at']);

        return ApiResponse::ok([
            'store' => [
                'id' => $store->id,
                'name' => $store->name,
                'code' => $store->code,
            ],
            'integration' => $this->present($provider, $record, $store),
            'stats' => $this->buildStats($store, $provider, $record),
            'entities' => $this->buildEntities($store, $provider, $record),
            'activity_14d' => $this->buildActivity14d($store->id, $provider),
            'logs' => $logs,
            'guide' => $this->guide($provider),
        ]);
    }

    public function update(Request $request, string $provider): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        if (! in_array($provider, self::PROVIDERS, true)) {
            return ApiResponse::error('resource.not_found', 'That integration is not available.', 404);
        }

        $fields = $request->input('fields', []);
        $secrets = $request->input('secrets', []);
        $tuning = $request->input('tuning');
        $events = $request->input('events');
        $templates = $request->input('templates');

        if (! is_array($fields)) {
            $fields = [];
        }
        if (! is_array($secrets)) {
            $secrets = [];
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = $this->bundle($store);
        $current = is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];
        $currentFields = is_array($current['fields'] ?? null) ? $current['fields'] : [];

        // If store URL or shop domain changed, reset mappings as documented in the WooCommerce/Shopify Notes
        $urlChanged = false;
        if ($provider === 'woocommerce' && isset($fields['store_url']) && isset($currentFields['store_url']) && $currentFields['store_url'] !== '' && rtrim((string) $fields['store_url'], '/') !== rtrim((string) $currentFields['store_url'], '/')) {
            $urlChanged = true;
        }

        $mergedFields = array_merge($currentFields, $fields);

        // SSRF defense at save time for all user-supplied external integration URLs
        $urlFieldByProvider = [
            'webhooks' => 'url',
            'woocommerce' => 'store_url',
            'tryon' => 'api_url',
            'sms' => 'endpoint_url',
        ];
        $urlKey = $urlFieldByProvider[$provider] ?? null;
        if ($urlKey !== null && ! empty($mergedFields[$urlKey])) {
            try {
                SafeHttpClient::assertSafeUrl((string) $mergedFields[$urlKey]);
            } catch (\InvalidArgumentException $e) {
                return ApiResponse::error('validation.failed', $e->getMessage(), 422);
            }
        }
        if ($provider === 'shopify' && ! empty($mergedFields['shop_domain'])) {
            $normalizedShop = $this->shopHost((string) $mergedFields['shop_domain']);
            if (! $this->isValidShopifyHost($normalizedShop)) {
                return ApiResponse::error('validation.failed', 'Shopify shop_domain must be a valid *.myshopify.com hostname.', 422);
            }
            $mergedFields['shop_domain'] = $normalizedShop;
        }
        $beforeSecrets = $this->secret($current);
        $kept = $beforeSecrets;
        foreach ($secrets as $key => $value) {
            if (is_string($value) && $value !== '' && ! str_contains($value, '•')) {
                $kept[$key] = $value;
            }
        }

        $beforeIntegration = [
            'fields' => $currentFields,
            'secrets' => $beforeSecrets,
            'tuning' => $current['tuning'] ?? $this->defaultTuning($provider),
            'events' => $current['events'] ?? $this->defaultEvents($provider),
            'templates' => $current['templates'] ?? [],
        ];

        $bundle[$provider] = [
            'status' => $current['status'] ?? 'disconnected',
            'fields' => $mergedFields,
            'secret' => $kept === [] ? '' : encrypt(json_encode($kept)),
            'tuning' => is_array($tuning) ? $tuning : ($current['tuning'] ?? $this->defaultTuning($provider)),
            'events' => is_array($events) ? $events : ($current['events'] ?? $this->defaultEvents($provider)),
            'templates' => is_array($templates) ? $templates : ($current['templates'] ?? []),
            'mappings' => $urlChanged ? [] : ($current['mappings'] ?? []),
            'stores' => $current['stores'] ?? [],
            'last_tested_at' => $current['last_tested_at'] ?? null,
            'last_synced_at' => $current['last_synced_at'] ?? null,
            'last_error' => $current['last_error'] ?? null,
            'remote' => $current['remote'] ?? [],
        ];

        $settings['integrations'] = $bundle;
        $store->settings = $settings;
        $store->save();

        TenantIntegrationStore::put($store->tenant_id, $provider, $bundle[$provider], $store->id);

        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            'settings.saved',
            'ok',
            $urlChanged ? 'Credentials saved and store mappings reset for new URL.' : 'Configuration and credentials saved.',
            'outbound'
        );

        $afterIntegration = [
            'fields' => $mergedFields,
            'secrets' => $kept,
            'tuning' => $bundle[$provider]['tuning'],
            'events' => $bundle[$provider]['events'],
            'templates' => $bundle[$provider]['templates'],
        ];
        $intDiff = SettingsDiffHelper::diff($beforeIntegration, $afterIntegration, array_keys($kept));
        ActivityLogger::record(
            tenantId: (string) $store->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'integrations',
            action: 'integration.updated',
            entityType: 'integration',
            entityId: (string) $store->id,
            entityLabel: $provider,
            before: $intDiff['before'],
            after: $intDiff['after'],
            metadata: ['provider' => $provider, 'url_changed' => $urlChanged],
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok([
            'integration' => $this->present($provider, $bundle[$provider], $store),
            'stats' => $this->buildStats($store, $provider, $bundle[$provider]),
        ]);
    }

    public function saveShop(Request $request, string $provider): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        if ($provider !== 'shopify') {
            return ApiResponse::error('validation.failed', 'Multi-store management is supported for Shopify.', 422);
        }

        $data = $request->validate([
            'id' => ['nullable', 'string'],
            'name' => ['required', 'string', 'max:120'],
            'shop_domain' => ['required', 'string', 'max:180'],
            'auth_mode' => ['nullable', 'string', 'in:client_credentials,access_token'],
            'client_id' => ['nullable', 'string'],
            'client_secret' => ['nullable', 'string'],
            'access_token' => ['nullable', 'string'],
            'api_version' => ['nullable', 'string', 'max:24'],
            'webhook_secret' => ['nullable', 'string'],
            'where_data_lands' => ['nullable', 'array'],
            'what_to_sync' => ['nullable', 'array'],
            'automatic_sync' => ['nullable', 'array'],
        ]);

        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = $this->bundle($store);
        $current = is_array($bundle['shopify'] ?? null) ? $bundle['shopify'] : [];
        $kept = $this->secret($current);

        $shopDomain = $this->shopHost($data['shop_domain']);
        if (! $this->isValidShopifyHost($shopDomain)) {
            return ApiResponse::error('validation.failed', 'Shopify shop_domain must be a valid *.myshopify.com hostname.', 422);
        }
        $apiVersion = trim((string) ($data['api_version'] ?? '2024-10')) ?: '2024-10';
        if (preg_match('/^\d{4}-\d{2}$/', $apiVersion) !== 1) {
            return ApiResponse::error('validation.failed', 'Invalid Shopify API version format (expected YYYY-MM).', 422);
        }

        foreach (['client_id', 'client_secret', 'access_token', 'webhook_secret'] as $sKey) {
            $val = (string) ($data[$sKey] ?? '');
            if ($val !== '' && ! str_contains($val, '•')) {
                $kept[$sKey] = $val;
            }
        }

        $fields = is_array($current['fields'] ?? null) ? $current['fields'] : [];
        $fields['name'] = $data['name'];
        $fields['shop_domain'] = $shopDomain;
        $fields['auth_mode'] = $data['auth_mode'] ?? 'client_credentials';
        $fields['api_version'] = $apiVersion;

        $probeResult = $this->probeShopify($fields, $kept);

        $stores = is_array($current['stores'] ?? null) ? $current['stores'] : [];
        $shopId = (string) ($data['id'] ?? '');
        if ($shopId === '') {
            foreach ($stores as $existingShop) {
                if (is_array($existingShop) && ($existingShop['shop_domain'] ?? '') === $shopDomain) {
                    $shopId = (string) ($existingShop['id'] ?? '');
                    break;
                }
            }
        }
        if ($shopId === '') {
            $shopId = (string) Str::uuid7();
        }

        $shopEntry = [
            'id' => $shopId,
            'name' => $data['name'],
            'shop_domain' => $shopDomain,
            'auth_mode' => $data['auth_mode'] ?? 'client_credentials',
            'api_version' => $apiVersion,
            'status' => $probeResult['ok'] ? 'connected' : 'disconnected',
            'last_error' => $probeResult['ok'] ? null : $probeResult['message'],
            'where_data_lands' => $data['where_data_lands'] ?? [
                'warehouse' => $store->name,
                'default_category' => 'Shopify Imported',
                'price_mapping' => 'selling_and_mrp',
                'tax_mode' => 'inclusive',
            ],
            'what_to_sync' => $data['what_to_sync'] ?? [
                'products' => true,
                'inventory' => true,
                'customers' => true,
                'orders' => true,
                'collections' => true,
                'fulfillments' => true,
                'create_missing_products' => true,
            ],
            'automatic_sync' => $data['automatic_sync'] ?? [
                'enabled' => true,
                'interval' => 'every_15_minutes',
                'push_stock_on_sale' => true,
                'pull_orders_auto' => true,
            ],
            'updated_at' => now()->toIso8601String(),
        ];

        $replaced = false;
        foreach ($stores as $idx => $s) {
            if (is_array($s) && ($s['id'] ?? '') === $shopId) {
                $stores[$idx] = array_merge($s, $shopEntry);
                $replaced = true;
                break;
            }
        }
        if (! $replaced) {
            $stores[] = $shopEntry;
        }

        $current['fields'] = $fields;
        $current['secret'] = $kept === [] ? '' : encrypt(json_encode($kept));
        $current['stores'] = array_values($stores);
        $current['automatic_sync'] = $shopEntry['automatic_sync'];
        $current['status'] = $probeResult['ok'] ? 'connected' : ($current['status'] ?? 'disconnected');
        $current['last_tested_at'] = now()->toIso8601String();
        $current['last_error'] = $probeResult['ok'] ? null : $probeResult['message'];
        $current['remote'] = array_merge(is_array($current['remote'] ?? null) ? $current['remote'] : [], $probeResult['remote']);

        $bundle['shopify'] = $current;
        $settings['integrations'] = $bundle;
        $store->settings = $settings;
        $store->save();

        TenantIntegrationStore::put($store->tenant_id, $provider, $bundle[$provider], $store->id);

        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            'shopify',
            'store.connect',
            $probeResult['ok'] ? 'ok' : 'error',
            $probeResult['ok']
                ? 'Connected Shopify store '.$data['name'].' ('.$shopDomain.').'
                : 'Saved Shopify store '.$data['name'].' ('.$shopDomain.') — '.$probeResult['message'],
            'outbound'
        );

        ActivityLogger::record(
            tenantId: (string) $store->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'integrations',
            action: 'integration.shop_saved',
            entityType: 'integration_shop',
            entityId: $shopId,
            entityLabel: $data['name'].' ('.$shopDomain.')',
            after: [
                'provider' => 'shopify',
                'name' => $data['name'],
                'shop_domain' => $shopDomain,
                'status' => $shopEntry['status'],
            ],
            status: $probeResult['ok'] ? 'success' : 'failed',
            severity: $probeResult['ok'] ? 'info' : 'warning',
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok([
            'integration' => $this->present('shopify', $current, $store),
            'stats' => $this->buildStats($store, 'shopify', $current),
            'message' => $probeResult['message'],
            'ok' => $probeResult['ok'],
        ]);
    }

    public function removeShop(Request $request, string $provider, string $shopId): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = $this->bundle($store);
        $current = is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];
        $stores = is_array($current['stores'] ?? null) ? $current['stores'] : [];
        $filtered = array_values(array_filter($stores, fn ($s) => is_array($s) && ($s['id'] ?? '') !== $shopId));
        $current['stores'] = $filtered;
        if ($filtered === []) {
            $current['status'] = 'disconnected';
        }
        $bundle[$provider] = $current;
        $settings['integrations'] = $bundle;
        $store->settings = $settings;
        $store->save();

        TenantIntegrationStore::put($store->tenant_id, $provider, $bundle[$provider], $store->id);

        $this->notifier->log($store->tenant_id, $store->id, $provider, 'store.removed', 'ok', 'Removed connected store '.$shopId.'.', 'outbound');

        ActivityLogger::record(
            tenantId: (string) $store->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'integrations',
            action: 'integration.shop_removed',
            entityType: 'integration_shop',
            entityId: $shopId,
            entityLabel: $provider.':'.$shopId,
            severity: 'warning',
            metadata: ['provider' => $provider],
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok([
            'integration' => $this->present($provider, $current, $store),
            'stats' => $this->buildStats($store, $provider, $current),
        ]);
    }

    public function resetMappings(Request $request, string $provider): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = $this->bundle($store);
        $current = is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];
        $current['mappings'] = [];
        $bundle[$provider] = $current;
        $settings['integrations'] = $bundle;
        $store->settings = $settings;
        $store->save();

        TenantIntegrationStore::put($store->tenant_id, $provider, $bundle[$provider], $store->id);

        $this->notifier->log($store->tenant_id, $store->id, $provider, 'mappings.reset', 'ok', 'Reset all entity link mappings for '.$provider.'.', 'outbound');

        ActivityLogger::record(
            tenantId: (string) $store->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'integrations',
            action: 'integration.mappings_reset',
            entityType: 'integration',
            entityId: (string) $store->id,
            entityLabel: $provider,
            severity: 'warning',
            metadata: ['provider' => $provider],
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok([
            'message' => 'All entity mappings have been reset.',
            'stats' => $this->buildStats($store, $provider, $current),
        ]);
    }

    public function clearLogs(Request $request, string $provider): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        DB::table('integration_logs')
            ->where('store_id', $store->id)
            ->where('provider', $provider)
            ->delete();

        return ApiResponse::ok(['message' => 'Activity logs cleared.']);
    }

    public function test(Request $request, string $provider): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $bundle = $this->bundle($store);
        $record = is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];
        $result = $this->probe($provider, $record);

        $record['status'] = $result['ok'] ? 'connected' : 'error';
        $record['last_tested_at'] = now()->toIso8601String();
        $record['last_error'] = $result['ok'] ? null : $result['message'];
        $record['remote'] = $result['remote'];

        if ($provider === 'shopify' && is_array($record['stores'] ?? null) && count($record['stores']) > 0) {
            foreach ($record['stores'] as $idx => $s) {
                if (is_array($s)) {
                    $record['stores'][$idx]['status'] = $result['ok'] ? 'connected' : 'error';
                    $record['stores'][$idx]['last_error'] = $result['ok'] ? null : $result['message'];
                }
            }
        }

        $bundle[$provider] = $record;
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['integrations'] = $bundle;
        $store->settings = $settings;
        $store->save();

        TenantIntegrationStore::put($store->tenant_id, $provider, $bundle[$provider], $store->id);

        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            'connection.test',
            $result['ok'] ? 'ok' : 'error',
            $result['message'],
            'outbound'
        );

        ActivityLogger::record(
            tenantId: (string) $store->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'integrations',
            action: 'integration.tested',
            entityType: 'integration',
            entityId: (string) $store->id,
            entityLabel: $provider,
            after: ['ok' => (bool) $result['ok'], 'status' => $record['status'], 'message' => $result['message']],
            status: $result['ok'] ? 'success' : 'failed',
            severity: $result['ok'] ? 'info' : 'warning',
            metadata: ['provider' => $provider],
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok([
            'integration' => $this->present($provider, $record, $store),
            'stats' => $this->buildStats($store, $provider, $record),
            'message' => $result['message'],
            'ok' => $result['ok'],
        ]);
    }

    public function sync(Request $request, string $provider): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        if (! in_array($provider, self::PROVIDERS, true)) {
            return ApiResponse::error('resource.not_found', 'That integration is not available.', 404);
        }

        $scope = (string) $request->input('scope', 'products');
        $direction = (string) $request->input('direction', 'pull');
        $dry = $request->boolean('dry_run');
        $createMissing = $request->boolean('create_missing', false);
        $onlyUnsynced = $request->boolean('only_unsynced', false);
        $itemId = $request->input('item_id');

        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = $this->bundle($store);
        $record = is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];

        // Messaging, Webhook & Sheets live sync actions
        if ($provider === 'google_sheets') {
            return $this->syncGoogleSheets($store, $record, $scope);
        }
        if ($provider === 'tryon') {
            return app(TryOnCatalogSync::class)->sync($store, $record, $direction, $dry);
        }
        if (in_array($provider, ['telegram', 'whatsapp', 'webhooks'], true)) {
            return $this->dispatchChannelAction($store, $provider, $record, $scope);
        }

        // E-commerce platforms (WooCommerce & Shopify)
        if ($scope === 'categories') {
            return $this->syncCategories($store, $provider, $record, $direction, $dry);
        }
        if ($scope === 'brands') {
            return $this->syncBrands($store, $provider, $record, $direction, $dry);
        }
        if ($scope === 'customers') {
            return $this->syncCustomers($store, $provider, $record, $direction, $dry);
        }
        if ($scope === 'orders') {
            return $this->syncOrders($store, $provider, $record, $dry);
        }

        // Products or Stock sync
        if ($direction === 'push') {
            return $this->pushProductsOrStock($store, $provider, $record, $scope, $onlyUnsynced, $dry, is_string($itemId) ? $itemId : null);
        }

        // Default: Pull products / stock from WooCommerce or Shopify
        $errors = [];
        try {
            $rows = $provider === 'woocommerce' ? $this->wooProducts($record) : $this->shopifyProducts($record);
        } catch (\Throwable $e) {
            Log::warning('Integration product pull failed', [
                'provider' => $provider,
                'store_id' => $store->id,
                'error' => $e->getMessage(),
            ]);
            $rows = [];
            $errors[] = [
                'scope' => $scope,
                'provider' => $provider,
                'error' => $e->getMessage(),
            ];
        }
        $linked = 0;
        $created = 0;
        $unmatched = 0;
        $productMappings = is_array($mappings['products'] ?? null) ? $mappings['products'] : [];

        foreach ($rows as $row) {
            $sku = trim((string) ($row['sku'] ?? ''));
            if ($sku === '') {
                continue;
            }
            $item = DB::table('store_items')
                ->where('store_id', $store->id)
                ->where('sku', $sku)
                ->whereNull('deleted_at')
                ->first();

            $mappingMeta = array_filter([
                'remote_id' => (string) ($row['remote_id'] ?? $sku),
                'remote_product_id' => ! empty($row['remote_product_id']) ? (string) $row['remote_product_id'] : null,
                'remote_variant_id' => ! empty($row['remote_variant_id']) ? (string) $row['remote_variant_id'] : null,
                'inventory_item_id' => ! empty($row['inventory_item_id']) ? (string) $row['inventory_item_id'] : null,
            ], static fn ($v): bool => $v !== null && $v !== '');

            if (! $item) {
                if ($createMissing && $scope !== 'stock') {
                    if (! $dry) {
                        try {
                            $catId = ! empty($row['category']) ? $this->ensureCategory($store->tenant_id, (string) $row['category']) : null;
                            $brandId = ! empty($row['brand']) ? $this->ensureBrand($store->tenant_id, (string) $row['brand']) : null;
                            $detailsPayload = [
                                $provider.'_id' => (string) ($row['remote_id'] ?? $sku),
                                $provider.'_synced_at' => now()->toIso8601String(),
                            ];
                            if (! empty($row['remote_product_id'])) {
                                $detailsPayload[$provider.'_product_id'] = (string) $row['remote_product_id'];
                            }
                            if (! empty($row['remote_variant_id'])) {
                                $detailsPayload[$provider.'_variant_id'] = (string) $row['remote_variant_id'];
                            }
                            if (! empty($row['inventory_item_id'])) {
                                $detailsPayload[$provider.'_inventory_item_id'] = (string) $row['inventory_item_id'];
                            }
                            $newItem = $this->addStoreItems->manual($store, [
                                'name' => (string) ($row['name'] ?? $sku),
                                'sku' => $sku,
                                'selling_price_paise' => max(100, (int) ($row['price_paise'] ?? 100)),
                                'mrp_paise' => max(100, (int) ($row['mrp_paise'] ?? $row['price_paise'] ?? 100)),
                                'opening_qty' => max(0, (float) ($row['stock'] ?? 0)),
                                'category_id' => $catId,
                                'brand_id' => $brandId,
                                'online_visible' => true,
                                'image' => $row['image'] ?? null,
                                'details' => $detailsPayload,
                            ]);
                            $productMappings[$sku] = array_merge($mappingMeta, [
                                'store_item_id' => $newItem['id'] ?? null,
                                'synced_at' => now()->toIso8601String(),
                                'direction' => 'inbound',
                            ]);
                            $created++;
                            $linked++;
                        } catch (\Throwable $e) {
                            Log::warning('Integration product import failed for SKU', [
                                'provider' => $provider,
                                'store_id' => $store->id,
                                'sku' => $sku,
                                'error' => $e->getMessage(),
                            ]);
                            $errors[] = [
                                'sku' => $sku,
                                'provider' => $provider,
                                'error' => $e->getMessage(),
                            ];
                            $unmatched++;
                        }
                    } else {
                        $created++;
                        $linked++;
                    }
                } else {
                    $unmatched++;
                }

                continue;
            }

            $linked++;
            if (! $dry) {
                if ($scope !== 'stock') {
                    $price = DB::table('store_item_prices')->where('store_item_id', $item->id)->orderByDesc('starts_at')->first();
                    if ($price && ($row['price_paise'] ?? 0) > 0) {
                        DB::table('store_item_prices')->where('id', $price->id)->update([
                            'selling_price_paise' => $row['price_paise'],
                            'mrp_paise' => max((int) $row['price_paise'], (int) ($row['mrp_paise'] ?? $price->mrp_paise)),
                            'updated_at' => now(),
                        ]);
                    }
                }
                $itemModel = StoreItem::query()->find($item->id);
                if ($itemModel) {
                    app(PostStock::class)->setExactQty(
                        $itemModel,
                        (float) $row['stock'],
                        'adjustment',
                        $itemModel->cost_paise ? (int) $itemModel->cost_paise : null,
                        'integration_sync',
                        $provider,
                    );
                }

                $productMappings[$sku] = array_merge($mappingMeta, [
                    'store_item_id' => $item->id,
                    'synced_at' => now()->toIso8601String(),
                    'direction' => 'inbound',
                ]);
            }
        }

        if (! $dry) {
            $mappings['products'] = $productMappings;
            $record['mappings'] = $mappings;
            $record['last_synced_at'] = now()->toIso8601String();
            $record['last_error'] = $errors !== [] ? (string) ($errors[0]['error'] ?? 'Product pull completed with errors.') : null;
            $this->saveProviderRecord($store, $provider, $record);
        }

        $message = ($dry ? 'Dry run. ' : '')
            .count($rows).' remote products. '
            .$linked.' matched a local SKU'
            .($created > 0 ? ' ('.$created.' newly imported into store).' : '.')
            .' '.$unmatched.' are not in this store yet.';

        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            $dry ? 'sync.dry_run' : ($scope === 'stock' ? 'sync.stock' : 'sync'),
            ($errors !== [] && $linked === 0) ? 'error' : 'ok',
            $message,
            'inbound'
        );

        return ApiResponse::ok([
            'remote' => count($rows),
            'linked' => $linked,
            'created' => $created,
            'unmatched' => $unmatched,
            'errors' => $errors,
            'message' => $message,
        ]);
    }

    /**
     * Push local ERP products or stock levels to WooCommerce or Shopify
     *
     * @param  array<string, mixed>  $record
     */
    private function pushProductsOrStock(
        Store $store,
        string $provider,
        array $record,
        string $scope,
        bool $onlyUnsynced,
        bool $dry,
        ?string $itemId
    ): JsonResponse {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];
        $productMappings = is_array($mappings['products'] ?? null) ? $mappings['products'] : [];

        $query = DB::table('store_items')
            ->leftJoin('store_item_prices', 'store_item_prices.store_item_id', '=', 'store_items.id')
            ->leftJoin('stock_balances', function ($join) use ($store) {
                $join->on('stock_balances.store_item_id', '=', 'store_items.id')
                    ->where('stock_balances.store_id', '=', $store->id);
            })
            ->where('store_items.store_id', $store->id)
            ->whereNull('store_items.deleted_at');

        if ($itemId) {
            $query->where('store_items.id', $itemId);
        }

        $items = $query
            ->select([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                'store_items.image',
                'store_items.details',
                'store_item_prices.selling_price_paise',
                'store_item_prices.mrp_paise',
                'stock_balances.on_hand',
            ])
            ->limit(100)
            ->get()
            ->unique('id');

        $pushed = 0;
        $skipped = 0;
        $errors = [];

        foreach ($items as $item) {
            $sku = (string) $item->sku;
            if ($onlyUnsynced && isset($productMappings[$sku])) {
                $skipped++;

                continue;
            }

            if ($dry) {
                $pushed++;

                continue;
            }

            $priceRupees = number_format(((int) ($item->selling_price_paise ?? 0)) / 100, 2, '.', '');
            $mrpRupees = number_format(((int) ($item->mrp_paise ?? $item->selling_price_paise ?? 0)) / 100, 2, '.', '');
            $stockQty = (int) round((float) ($item->on_hand ?? 0));
            $name = (string) ($item->name_override ?: $sku);
            $details = is_string($item->details ?? null)
                ? (json_decode($item->details, true) ?: [])
                : (is_array($item->details ?? null) ? $item->details : []);
            $existingMap = is_array($productMappings[$sku] ?? null) ? $productMappings[$sku] : [];

            try {
                if ($provider === 'woocommerce') {
                    $url = rtrim((string) ($fields['store_url'] ?? ''), '/');
                    $consumerKey = trim((string) ($secret['consumer_key'] ?? ''));
                    if ($url === '' || $consumerKey === '') {
                        $errMsg = 'WooCommerce store URL or consumer key is missing.';
                        Log::warning('WooCommerce push skipped: missing credentials', [
                            'store_id' => $store->id,
                            'sku' => $sku,
                        ]);
                        $errors[] = [
                            'sku' => $sku,
                            'store_item_id' => (string) $item->id,
                            'provider' => 'woocommerce',
                            'status' => null,
                            'error' => $errMsg,
                        ];
                        $skipped++;

                        continue;
                    }

                    $payload = $scope === 'stock'
                        ? ['manage_stock' => true, 'stock_quantity' => $stockQty]
                        : [
                            'name' => $name,
                            'sku' => $sku,
                            'type' => 'simple',
                            'regular_price' => $mrpRupees,
                            'sale_price' => $priceRupees,
                            'manage_stock' => true,
                            'stock_quantity' => $stockQty,
                        ];

                    $rawRemoteId = trim((string) ($existingMap['remote_id'] ?? ($details['woocommerce_id'] ?? '')));
                    $existingRemoteId = ($rawRemoteId !== '' && ctype_digit($rawRemoteId)) ? $rawRemoteId : '';
                    $endpoint = $existingRemoteId !== ''
                        ? $url.'/wp-json/wc/v3/products/'.$existingRemoteId
                        : $url.'/wp-json/wc/v3/products';
                    $client = SafeHttpClient::client($endpoint, 15)
                        ->withBasicAuth($consumerKey, (string) ($secret['consumer_secret'] ?? ''));
                    $res = $existingRemoteId !== ''
                        ? $client->put($endpoint, $payload)
                        : $client->post($endpoint, $payload);

                    if ($res->successful()) {
                        $resolvedRemoteId = trim((string) ($res->json('id') ?? $existingRemoteId));
                        if ($resolvedRemoteId === '') {
                            $errMsg = 'WooCommerce succeeded without returning a remote product ID.';
                            Log::warning($errMsg, ['store_id' => $store->id, 'sku' => $sku]);
                            $errors[] = [
                                'sku' => $sku,
                                'store_item_id' => (string) $item->id,
                                'provider' => 'woocommerce',
                                'status' => $res->status(),
                                'error' => $errMsg,
                            ];
                            $skipped++;

                            continue;
                        }
                        $productMappings[$sku] = [
                            'remote_id' => $resolvedRemoteId,
                            'store_item_id' => $item->id,
                            'synced_at' => now()->toIso8601String(),
                            'direction' => 'outbound',
                        ];
                        $pushed++;
                    } else {
                        $errMsg = (string) ($res->json('message') ?? $res->json('error') ?? ('WooCommerce returned HTTP '.$res->status()));
                        Log::warning('WooCommerce product push failed', [
                            'store_id' => $store->id,
                            'sku' => $sku,
                            'status' => $res->status(),
                            'error' => $errMsg,
                        ]);
                        $errors[] = [
                            'sku' => $sku,
                            'store_item_id' => (string) $item->id,
                            'provider' => 'woocommerce',
                            'status' => $res->status(),
                            'error' => $errMsg,
                        ];
                        $skipped++;
                    }
                } elseif ($provider === 'shopify') {
                    $shop = $this->shopHost((string) ($fields['shop_domain'] ?? ''));
                    $version = $this->safeShopifyVersion((string) ($fields['api_version'] ?? '2024-10'));
                    $token = $this->isValidShopifyHost($shop) ? $this->resolveShopifyToken($shop, $secret) : '';

                    if (! $this->isValidShopifyHost($shop) || $token === '') {
                        $errMsg = ! $this->isValidShopifyHost($shop)
                            ? 'Shopify shop_domain is missing or invalid.'
                            : 'Shopify access token is missing or could not be issued.';
                        Log::warning('Shopify push skipped: missing/invalid credentials', [
                            'store_id' => $store->id,
                            'sku' => $sku,
                            'error' => $errMsg,
                        ]);
                        $errors[] = [
                            'sku' => $sku,
                            'store_item_id' => (string) $item->id,
                            'provider' => 'shopify',
                            'status' => null,
                            'error' => $errMsg,
                        ];
                        $skipped++;

                        continue;
                    }

                    $rawProductId = trim((string) (
                        $existingMap['remote_product_id']
                        ?? $existingMap['remote_id']
                        ?? ($details['shopify_product_id'] ?? ($details['shopify_id'] ?? ''))
                    ));
                    $existingRemoteId = ($rawProductId !== '' && ctype_digit($rawProductId)) ? $rawProductId : '';
                    $rawVariantId = trim((string) ($existingMap['remote_variant_id'] ?? ($details['shopify_variant_id'] ?? '')));
                    $existingVariantId = ($rawVariantId !== '' && ctype_digit($rawVariantId)) ? $rawVariantId : '';
                    $rawInventoryItemId = trim((string) ($existingMap['inventory_item_id'] ?? ($details['shopify_inventory_item_id'] ?? '')));
                    $existingInventoryItemId = ($rawInventoryItemId !== '' && ctype_digit($rawInventoryItemId)) ? $rawInventoryItemId : '';
                    $rawLocationId = trim((string) ($fields['location_id'] ?? ($existingMap['location_id'] ?? '')));
                    $locationId = ($rawLocationId !== '' && ctype_digit($rawLocationId)) ? $rawLocationId : '';

                    if ($scope === 'stock' && $existingInventoryItemId !== '' && $locationId !== '') {
                        $targetUrl = "https://{$shop}/admin/api/{$version}/inventory_levels/set.json";
                        $res = SafeHttpClient::client($targetUrl, 15, true)
                            ->withHeaders(['X-Shopify-Access-Token' => $token])
                            ->post($targetUrl, [
                                'location_id' => (int) $locationId,
                                'inventory_item_id' => (int) $existingInventoryItemId,
                                'available' => $stockQty,
                            ]);
                    } elseif ($existingRemoteId !== '') {
                        $variantPayload = [
                            'sku' => $sku,
                            'price' => $priceRupees,
                            'compare_at_price' => $mrpRupees,
                            'inventory_management' => 'shopify',
                            'inventory_quantity' => $stockQty,
                        ];
                        if ($existingVariantId !== '') {
                            $variantPayload['id'] = (int) $existingVariantId;
                        }
                        $targetUrl = "https://{$shop}/admin/api/{$version}/products/{$existingRemoteId}.json";
                        $res = SafeHttpClient::client($targetUrl, 15, true)
                            ->withHeaders(['X-Shopify-Access-Token' => $token])
                            ->put($targetUrl, [
                                'product' => [
                                    'id' => (int) $existingRemoteId,
                                    'title' => $name,
                                    'variants' => [$variantPayload],
                                ],
                            ]);
                    } else {
                        $targetUrl = "https://{$shop}/admin/api/{$version}/products.json";
                        $res = SafeHttpClient::client($targetUrl, 15, true)
                            ->withHeaders(['X-Shopify-Access-Token' => $token])
                            ->post($targetUrl, [
                                'product' => [
                                    'title' => $name,
                                    'status' => 'active',
                                    'variants' => [
                                        [
                                            'sku' => $sku,
                                            'price' => $priceRupees,
                                            'compare_at_price' => $mrpRupees,
                                            'inventory_management' => 'shopify',
                                            'inventory_quantity' => $stockQty,
                                        ],
                                    ],
                                ],
                            ]);
                    }

                    if ($res->successful()) {
                        $resolvedProductId = trim((string) ($res->json('product.id') ?? $existingRemoteId));
                        $resolvedVariantId = trim((string) ($res->json('product.variants.0.id') ?? $existingVariantId));
                        $resolvedInventoryItemId = trim((string) (
                            $res->json('product.variants.0.inventory_item_id')
                            ?? $res->json('inventory_level.inventory_item_id')
                            ?? $existingInventoryItemId
                        ));
                        $primaryRemoteId = $resolvedProductId !== '' ? $resolvedProductId : $resolvedInventoryItemId;
                        if ($primaryRemoteId === '') {
                            $errMsg = 'Shopify succeeded without returning a remote product or inventory ID.';
                            Log::warning($errMsg, ['store_id' => $store->id, 'sku' => $sku]);
                            $errors[] = [
                                'sku' => $sku,
                                'store_item_id' => (string) $item->id,
                                'provider' => 'shopify',
                                'status' => $res->status(),
                                'error' => $errMsg,
                            ];
                            $skipped++;

                            continue;
                        }
                        $productMappings[$sku] = array_filter([
                            'remote_id' => $primaryRemoteId,
                            'remote_product_id' => $resolvedProductId !== '' ? $resolvedProductId : null,
                            'remote_variant_id' => $resolvedVariantId !== '' ? $resolvedVariantId : null,
                            'inventory_item_id' => $resolvedInventoryItemId !== '' ? $resolvedInventoryItemId : null,
                            'store_item_id' => $item->id,
                            'synced_at' => now()->toIso8601String(),
                            'direction' => 'outbound',
                        ], static fn ($v): bool => $v !== null && $v !== '');
                        $pushed++;
                    } else {
                        $rawErr = $res->json('errors') ?? $res->json('error');
                        $errMsg = is_string($rawErr)
                            ? $rawErr
                            : (is_array($rawErr) ? (json_encode($rawErr) ?: ('Shopify returned HTTP '.$res->status())) : ('Shopify returned HTTP '.$res->status()));
                        Log::warning('Shopify product/stock push failed', [
                            'store_id' => $store->id,
                            'sku' => $sku,
                            'scope' => $scope,
                            'status' => $res->status(),
                            'error' => $errMsg,
                        ]);
                        $errors[] = [
                            'sku' => $sku,
                            'store_item_id' => (string) $item->id,
                            'provider' => 'shopify',
                            'status' => $res->status(),
                            'error' => $errMsg,
                        ];
                        $skipped++;
                    }
                }
            } catch (\Throwable $e) {
                Log::warning('Integration product/stock push threw exception', [
                    'provider' => $provider,
                    'store_id' => $store->id,
                    'sku' => $sku,
                    'scope' => $scope,
                    'error' => $e->getMessage(),
                ]);
                $errors[] = [
                    'sku' => $sku,
                    'store_item_id' => (string) $item->id,
                    'provider' => $provider,
                    'status' => null,
                    'error' => $e->getMessage(),
                ];
                $skipped++;
            }
        }

        if (! $dry) {
            $mappings['products'] = $productMappings;
            $record['mappings'] = $mappings;
            $record['last_synced_at'] = now()->toIso8601String();
            $record['last_error'] = $errors !== [] ? (string) ($errors[0]['error'] ?? 'Push completed with errors.') : null;
            $this->saveProviderRecord($store, $provider, $record);
        }

        $msg = ($dry ? 'Dry run: ' : '')."Pushed {$pushed} ".($scope === 'stock' ? 'stock records' : 'products').' to '.ucfirst($provider)
            .($skipped > 0 ? " ({$skipped} skipped" : '')
            .($errors !== [] ? ', '.count($errors).' failed' : '')
            .($skipped > 0 ? ').' : '.');
        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            'push.'.$scope,
            ($errors !== [] && $pushed === 0) ? 'error' : 'ok',
            $msg,
            'outbound'
        );

        return ApiResponse::ok([
            'pushed' => $pushed,
            'skipped' => $skipped,
            'linked' => count($productMappings),
            'errors' => $errors,
            'message' => $msg,
        ]);
    }

    /** @param  array<string, mixed>  $record */
    private function syncCategories(Store $store, string $provider, array $record, string $direction, bool $dry): JsonResponse
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];
        $catMappings = is_array($mappings['categories'] ?? null) ? $mappings['categories'] : [];
        $synced = 0;
        $skipped = 0;
        $errors = [];

        if ($direction === 'pull') {
            $remoteCategories = [];
            try {
                if ($provider === 'woocommerce') {
                    $url = rtrim((string) ($fields['store_url'] ?? ''), '/');
                    $endpoint = $url.'/wp-json/wc/v3/products/categories';
                    $res = SafeHttpClient::client($endpoint, 15)
                        ->withBasicAuth((string) ($secret['consumer_key'] ?? ''), (string) ($secret['consumer_secret'] ?? ''))
                        ->get($endpoint, ['per_page' => 50]);
                    if (! $res->successful()) {
                        $errMsg = (string) ($res->json('message') ?? ('WooCommerce categories pull returned HTTP '.$res->status()));
                        Log::warning($errMsg, ['store_id' => $store->id]);
                        $errors[] = ['provider' => 'woocommerce', 'status' => $res->status(), 'error' => $errMsg];
                    } else {
                        foreach ($res->json() ?? [] as $c) {
                            if (is_array($c) && ! empty($c['name']) && ! empty($c['id'])) {
                                $remoteCategories[] = ['id' => (string) $c['id'], 'name' => (string) $c['name']];
                            }
                        }
                    }
                } else {
                    $shop = $this->assertValidShopifyHost($this->shopHost((string) ($fields['shop_domain'] ?? '')));
                    $version = $this->safeShopifyVersion((string) ($fields['api_version'] ?? '2024-10'));
                    $token = $this->resolveShopifyToken($shop, $secret);
                    $endpoint = "https://{$shop}/admin/api/{$version}/custom_collections.json";
                    $res = SafeHttpClient::client($endpoint, 15, true)
                        ->withHeaders(['X-Shopify-Access-Token' => $token])
                        ->get($endpoint, ['limit' => 50]);
                    if (! $res->successful()) {
                        $errMsg = 'Shopify collections pull returned HTTP '.$res->status();
                        Log::warning($errMsg, ['store_id' => $store->id]);
                        $errors[] = ['provider' => 'shopify', 'status' => $res->status(), 'error' => $errMsg];
                    } else {
                        foreach ($res->json('custom_collections') ?? [] as $c) {
                            if (is_array($c) && ! empty($c['title']) && ! empty($c['id'])) {
                                $remoteCategories[] = ['id' => (string) $c['id'], 'name' => (string) $c['title']];
                            }
                        }
                    }
                }
            } catch (\Throwable $e) {
                Log::warning('Integration category pull exception', [
                    'provider' => $provider,
                    'store_id' => $store->id,
                    'error' => $e->getMessage(),
                ]);
                $errors[] = ['provider' => $provider, 'status' => null, 'error' => $e->getMessage()];
            }

            foreach ($remoteCategories as $rc) {
                if (! $dry) {
                    $localId = $this->ensureCategory($store->tenant_id, $rc['name']);
                    if ($localId) {
                        $catMappings[$localId] = [
                            'remote_id' => $rc['id'],
                            'name' => $rc['name'],
                            'synced_at' => now()->toIso8601String(),
                        ];
                    }
                }
                $synced++;
            }
        } else {
            $localCats = DB::table('tenant_categories')->where('tenant_id', $store->tenant_id)->get();
            foreach ($localCats as $cat) {
                if ($dry) {
                    $synced++;

                    continue;
                }

                $rawExistingCatId = trim((string) ($catMappings[$cat->id]['remote_id'] ?? ''));
                $existingCatId = ($rawExistingCatId !== '' && ctype_digit($rawExistingCatId)) ? $rawExistingCatId : '';

                try {
                    if ($provider === 'woocommerce') {
                        $url = rtrim((string) ($fields['store_url'] ?? ''), '/');
                        $consumerKey = trim((string) ($secret['consumer_key'] ?? ''));
                        if ($url === '' || $consumerKey === '') {
                            $errMsg = 'WooCommerce store URL or consumer key is missing.';
                            Log::warning('WooCommerce category push skipped: missing credentials', ['store_id' => $store->id, 'category_id' => $cat->id]);
                            $errors[] = ['category_id' => (string) $cat->id, 'name' => (string) $cat->name, 'status' => null, 'error' => $errMsg];
                            $skipped++;

                            continue;
                        }
                        $endpoint = $existingCatId !== ''
                            ? $url.'/wp-json/wc/v3/products/categories/'.$existingCatId
                            : $url.'/wp-json/wc/v3/products/categories';
                        $client = SafeHttpClient::client($endpoint, 15)
                            ->withBasicAuth($consumerKey, (string) ($secret['consumer_secret'] ?? ''));
                        $res = $existingCatId !== ''
                            ? $client->put($endpoint, ['name' => (string) $cat->name])
                            : $client->post($endpoint, ['name' => (string) $cat->name]);
                        $remoteId = trim((string) ($res->json('id') ?? $existingCatId));
                        if ($res->successful() && $remoteId !== '') {
                            $catMappings[$cat->id] = [
                                'remote_id' => $remoteId,
                                'name' => $cat->name,
                                'synced_at' => now()->toIso8601String(),
                            ];
                            $synced++;
                        } else {
                            $errMsg = (string) ($res->json('message') ?? ('WooCommerce category push returned HTTP '.$res->status()));
                            Log::warning('WooCommerce category push failed', ['store_id' => $store->id, 'category_id' => $cat->id, 'status' => $res->status(), 'error' => $errMsg]);
                            $errors[] = ['category_id' => (string) $cat->id, 'name' => (string) $cat->name, 'status' => $res->status(), 'error' => $errMsg];
                            $skipped++;
                        }
                    } else {
                        $shop = $this->shopHost((string) ($fields['shop_domain'] ?? ''));
                        $version = $this->safeShopifyVersion((string) ($fields['api_version'] ?? '2024-10'));
                        $token = $this->isValidShopifyHost($shop) ? $this->resolveShopifyToken($shop, $secret) : '';
                        if (! $this->isValidShopifyHost($shop) || $token === '') {
                            $errMsg = 'Shopify shop domain or access token is missing.';
                            Log::warning('Shopify collection push skipped: missing credentials', ['store_id' => $store->id, 'category_id' => $cat->id]);
                            $errors[] = ['category_id' => (string) $cat->id, 'name' => (string) $cat->name, 'status' => null, 'error' => $errMsg];
                            $skipped++;

                            continue;
                        }
                        if ($existingCatId !== '') {
                            $endpoint = "https://{$shop}/admin/api/{$version}/custom_collections/{$existingCatId}.json";
                            $res = SafeHttpClient::client($endpoint, 15, true)
                                ->withHeaders(['X-Shopify-Access-Token' => $token])
                                ->put($endpoint, ['custom_collection' => ['id' => (int) $existingCatId, 'title' => (string) $cat->name]]);
                        } else {
                            $endpoint = "https://{$shop}/admin/api/{$version}/custom_collections.json";
                            $res = SafeHttpClient::client($endpoint, 15, true)
                                ->withHeaders(['X-Shopify-Access-Token' => $token])
                                ->post($endpoint, ['custom_collection' => ['title' => (string) $cat->name]]);
                        }
                        $remoteId = trim((string) ($res->json('custom_collection.id') ?? $existingCatId));
                        if ($res->successful() && $remoteId !== '') {
                            $catMappings[$cat->id] = [
                                'remote_id' => $remoteId,
                                'name' => $cat->name,
                                'synced_at' => now()->toIso8601String(),
                            ];
                            $synced++;
                        } else {
                            $rawErr = $res->json('errors') ?? $res->json('error');
                            $errMsg = is_string($rawErr) ? $rawErr : ('Shopify collection push returned HTTP '.$res->status());
                            Log::warning('Shopify collection push failed', ['store_id' => $store->id, 'category_id' => $cat->id, 'status' => $res->status(), 'error' => $errMsg]);
                            $errors[] = ['category_id' => (string) $cat->id, 'name' => (string) $cat->name, 'status' => $res->status(), 'error' => $errMsg];
                            $skipped++;
                        }
                    }
                } catch (\Throwable $e) {
                    Log::warning('Integration category push threw exception', [
                        'provider' => $provider,
                        'store_id' => $store->id,
                        'category_id' => $cat->id,
                        'error' => $e->getMessage(),
                    ]);
                    $errors[] = ['category_id' => (string) $cat->id, 'name' => (string) $cat->name, 'status' => null, 'error' => $e->getMessage()];
                    $skipped++;
                }
            }
        }

        if (! $dry) {
            $mappings['categories'] = $catMappings;
            $record['mappings'] = $mappings;
            $record['last_synced_at'] = now()->toIso8601String();
            $record['last_error'] = $errors !== [] ? (string) ($errors[0]['error'] ?? 'Category sync completed with errors.') : null;
            $this->saveProviderRecord($store, $provider, $record);
        }

        $msg = ($dry ? 'Dry run: ' : '').($direction === 'pull' ? "Pulled {$synced} categories from " : "Pushed {$synced} categories to ").ucfirst($provider)
            .($skipped > 0 ? " ({$skipped} skipped)." : '.');
        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            'sync.categories',
            ($errors !== [] && $synced === 0) ? 'error' : 'ok',
            $msg,
            $direction === 'pull' ? 'inbound' : 'outbound'
        );

        return ApiResponse::ok([
            'synced' => $synced,
            'skipped' => $skipped,
            'errors' => $errors,
            'message' => $msg,
        ]);
    }

    /** @param  array<string, mixed>  $record */
    private function syncBrands(Store $store, string $provider, array $record, string $direction, bool $dry): JsonResponse
    {
        $localCount = (int) DB::table('tenant_brands')->where('tenant_id', $store->tenant_id)->count();
        $msg = ucfirst($provider).' does not provide a standalone brands API; brands are synced automatically via product vendor metadata during product pull.';
        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            'sync.brands',
            'ok',
            $msg,
            $direction === 'pull' ? 'inbound' : 'outbound'
        );

        return ApiResponse::ok([
            'synced' => 0,
            'skipped' => $localCount,
            'skipped_reason' => 'pull_only_scope',
            'errors' => [],
            'message' => $msg,
        ]);
    }

    /** @param  array<string, mixed>  $record */
    private function syncCustomers(Store $store, string $provider, array $record, string $direction, bool $dry): JsonResponse
    {
        if ($direction !== 'pull') {
            $localCount = (int) DB::table('customers')->where('tenant_id', $store->tenant_id)->whereNull('deleted_at')->count();
            $msg = 'Customer sync for '.ucfirst($provider).' is pull-only; no local customers were pushed and no placeholder mappings were created.';
            $this->notifier->log($store->tenant_id, $store->id, $provider, 'sync.customers', 'ok', $msg, 'outbound');

            return ApiResponse::ok([
                'synced' => 0,
                'skipped' => $localCount,
                'skipped_reason' => 'pull_only_scope',
                'errors' => [],
                'message' => $msg,
            ]);
        }

        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];
        $custMappings = is_array($mappings['customers'] ?? null) ? $mappings['customers'] : [];
        $synced = 0;
        $errors = [];

        $remoteCustomers = [];
        try {
            if ($provider === 'woocommerce') {
                $url = rtrim((string) ($fields['store_url'] ?? ''), '/');
                $endpoint = $url.'/wp-json/wc/v3/customers';
                $res = SafeHttpClient::client($endpoint, 15)
                    ->withBasicAuth((string) ($secret['consumer_key'] ?? ''), (string) ($secret['consumer_secret'] ?? ''))
                    ->get($endpoint, ['per_page' => 50]);
                if (! $res->successful()) {
                    $errMsg = (string) ($res->json('message') ?? ('WooCommerce customers pull returned HTTP '.$res->status()));
                    Log::warning($errMsg, ['store_id' => $store->id]);
                    $errors[] = ['provider' => 'woocommerce', 'status' => $res->status(), 'error' => $errMsg];
                } else {
                    foreach ($res->json() ?? [] as $c) {
                        if (is_array($c) && ! empty($c['id'])) {
                            $name = trim(($c['first_name'] ?? '').' '.($c['last_name'] ?? '')) ?: (string) ($c['username'] ?? 'Customer');
                            $remoteCustomers[] = [
                                'id' => (string) $c['id'],
                                'name' => $name,
                                'email' => (string) ($c['email'] ?? ''),
                                'phone' => (string) ($c['billing']['phone'] ?? ''),
                            ];
                        }
                    }
                }
            } else {
                $shop = $this->assertValidShopifyHost($this->shopHost((string) ($fields['shop_domain'] ?? '')));
                $version = $this->safeShopifyVersion((string) ($fields['api_version'] ?? '2024-10'));
                $token = $this->resolveShopifyToken($shop, $secret);
                $endpoint = "https://{$shop}/admin/api/{$version}/customers.json";
                $res = SafeHttpClient::client($endpoint, 15, true)
                    ->withHeaders(['X-Shopify-Access-Token' => $token])
                    ->get($endpoint, ['limit' => 50]);
                if (! $res->successful()) {
                    $errMsg = 'Shopify customers pull returned HTTP '.$res->status();
                    Log::warning($errMsg, ['store_id' => $store->id]);
                    $errors[] = ['provider' => 'shopify', 'status' => $res->status(), 'error' => $errMsg];
                } else {
                    foreach ($res->json('customers') ?? [] as $c) {
                        if (is_array($c) && ! empty($c['id'])) {
                            $name = trim(($c['first_name'] ?? '').' '.($c['last_name'] ?? '')) ?: (string) ($c['email'] ?? 'Customer');
                            $remoteCustomers[] = [
                                'id' => (string) $c['id'],
                                'name' => $name,
                                'email' => (string) ($c['email'] ?? ''),
                                'phone' => (string) ($c['phone'] ?? ''),
                            ];
                        }
                    }
                }
            }
        } catch (\Throwable $e) {
            Log::warning('Integration customer pull exception', [
                'provider' => $provider,
                'store_id' => $store->id,
                'error' => $e->getMessage(),
            ]);
            $errors[] = ['provider' => $provider, 'status' => null, 'error' => $e->getMessage()];
        }

        foreach ($remoteCustomers as $rc) {
            if (! $dry) {
                $digits = preg_replace('/\D+/', '', $rc['phone']) ?: null;
                $existing = $digits
                    ? DB::table('customers')->where('tenant_id', $store->tenant_id)->where('phone_e164', $digits)->first()
                    : null;
                if (! $existing && $rc['email'] !== '') {
                    $existing = DB::table('customers')->where('tenant_id', $store->tenant_id)->where('email', $rc['email'])->first();
                }
                $custId = $existing ? $existing->id : (string) Str::uuid7();
                if (! $existing) {
                    DB::table('customers')->insertOrIgnore([
                        'id' => $custId,
                        'tenant_id' => $store->tenant_id,
                        'name' => $rc['name'],
                        'phone_e164' => $digits,
                        'email' => $rc['email'] ?: null,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
                $custMappings[$custId] = [
                    'remote_id' => $rc['id'],
                    'synced_at' => now()->toIso8601String(),
                ];
            }
            $synced++;
        }

        if (! $dry) {
            $mappings['customers'] = $custMappings;
            $record['mappings'] = $mappings;
            $record['last_synced_at'] = now()->toIso8601String();
            $record['last_error'] = $errors !== [] ? (string) ($errors[0]['error'] ?? 'Customer pull completed with errors.') : null;
            $this->saveProviderRecord($store, $provider, $record);
        }

        $msg = ($dry ? 'Dry run: ' : '')."Pulled {$synced} customer records from ".ucfirst($provider).'.';
        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            'sync.customers',
            ($errors !== [] && $synced === 0) ? 'error' : 'ok',
            $msg,
            'inbound'
        );

        return ApiResponse::ok([
            'synced' => $synced,
            'errors' => $errors,
            'message' => $msg,
        ]);
    }

    /** @param  array<string, mixed>  $record */
    private function syncOrders(Store $store, string $provider, array $record, bool $dry): JsonResponse
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];
        $orderMappings = is_array($mappings['orders'] ?? null) ? $mappings['orders'] : [];
        $imported = 0;
        $errors = [];

        $remoteOrders = [];
        try {
            if ($provider === 'woocommerce') {
                $url = rtrim((string) ($fields['store_url'] ?? ''), '/');
                $endpoint = $url.'/wp-json/wc/v3/orders';
                $res = SafeHttpClient::client($endpoint, 15)
                    ->withBasicAuth((string) ($secret['consumer_key'] ?? ''), (string) ($secret['consumer_secret'] ?? ''))
                    ->get($endpoint, ['per_page' => 30]);
                if (! $res->successful()) {
                    $errMsg = (string) ($res->json('message') ?? ('WooCommerce orders pull returned HTTP '.$res->status()));
                    Log::warning($errMsg, ['store_id' => $store->id]);
                    $errors[] = ['provider' => 'woocommerce', 'status' => $res->status(), 'error' => $errMsg];
                } else {
                    foreach ($res->json() ?? [] as $o) {
                        if (is_array($o) && ! empty($o['id'])) {
                            $remoteOrders[] = [
                                'remote_id' => (string) $o['id'],
                                'number' => 'WOO-'.($o['number'] ?? $o['id']),
                                'customer_name' => trim(($o['billing']['first_name'] ?? '').' '.($o['billing']['last_name'] ?? '')) ?: 'WooCommerce Customer',
                                'customer_phone' => (string) ($o['billing']['phone'] ?? '0000000000'),
                                'total_paise' => (int) round(((float) ($o['total'] ?? 0)) * 100),
                                'status' => ($o['status'] ?? '') === 'completed' ? 'delivered' : 'placed',
                                'payment_status' => ! empty($o['date_paid']) ? 'paid' : 'unpaid',
                            ];
                        }
                    }
                }
            } else {
                $shop = $this->assertValidShopifyHost($this->shopHost((string) ($fields['shop_domain'] ?? '')));
                $version = $this->safeShopifyVersion((string) ($fields['api_version'] ?? '2024-10'));
                $token = $this->resolveShopifyToken($shop, $secret);
                $endpoint = "https://{$shop}/admin/api/{$version}/orders.json";
                $res = SafeHttpClient::client($endpoint, 15, true)
                    ->withHeaders(['X-Shopify-Access-Token' => $token])
                    ->get($endpoint, ['status' => 'any', 'limit' => 30]);
                if (! $res->successful()) {
                    $errMsg = 'Shopify orders pull returned HTTP '.$res->status();
                    Log::warning($errMsg, ['store_id' => $store->id]);
                    $errors[] = ['provider' => 'shopify', 'status' => $res->status(), 'error' => $errMsg];
                } else {
                    foreach ($res->json('orders') ?? [] as $o) {
                        if (is_array($o) && ! empty($o['id'])) {
                            $remoteOrders[] = [
                                'remote_id' => (string) $o['id'],
                                'number' => 'SHP-'.ltrim((string) ($o['name'] ?? $o['order_number'] ?? $o['id']), '#'),
                                'customer_name' => trim(($o['customer']['first_name'] ?? '').' '.($o['customer']['last_name'] ?? '')) ?: 'Shopify Customer',
                                'customer_phone' => (string) ($o['customer']['phone'] ?? $o['billing_address']['phone'] ?? '0000000000'),
                                'total_paise' => (int) round(((float) ($o['total_price'] ?? 0)) * 100),
                                'status' => ($o['fulfillment_status'] ?? '') === 'fulfilled' ? 'delivered' : 'placed',
                                'payment_status' => ($o['financial_status'] ?? '') === 'paid' ? 'paid' : 'unpaid',
                            ];
                        }
                    }
                }
            }
        } catch (\Throwable $e) {
            Log::warning('Integration order pull exception', [
                'provider' => $provider,
                'store_id' => $store->id,
                'error' => $e->getMessage(),
            ]);
            $errors[] = ['provider' => $provider, 'status' => null, 'error' => $e->getMessage()];
        }

        foreach ($remoteOrders as $ro) {
            if (! $dry) {
                $exists = DB::table('orders')->where('tenant_id', $store->tenant_id)->where('number', $ro['number'])->first();
                $orderId = $exists ? $exists->id : (string) Str::uuid7();
                if (! $exists) {
                    DB::table('orders')->insert([
                        'id' => $orderId,
                        'tenant_id' => $store->tenant_id,
                        'store_id' => $store->id,
                        'number' => $ro['number'],
                        'status' => $ro['status'],
                        'fulfillment' => 'delivery',
                        'customer_name' => $ro['customer_name'],
                        'customer_phone' => $ro['customer_phone'],
                        'address_snapshot' => json_encode(['source' => $provider, 'remote_id' => $ro['remote_id']]),
                        'subtotal_paise' => $ro['total_paise'],
                        'delivery_fee_paise' => 0,
                        'total_paise' => $ro['total_paise'],
                        'payment_status' => $ro['payment_status'],
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
                $orderMappings[$ro['number']] = [
                    'remote_id' => $ro['remote_id'],
                    'order_id' => $orderId,
                    'synced_at' => now()->toIso8601String(),
                ];
            }
            $imported++;
        }

        if (! $dry) {
            $mappings['orders'] = $orderMappings;
            $record['mappings'] = $mappings;
            $record['last_synced_at'] = now()->toIso8601String();
            $record['last_error'] = $errors !== [] ? (string) ($errors[0]['error'] ?? 'Order pull completed with errors.') : null;
            $this->saveProviderRecord($store, $provider, $record);
        }

        $msg = ($dry ? 'Dry run: ' : '')."Pulled {$imported} remote orders from ".ucfirst($provider).'.';
        $this->notifier->log(
            $store->tenant_id,
            $store->id,
            $provider,
            'sync.orders',
            ($errors !== [] && $imported === 0) ? 'error' : 'ok',
            $msg,
            'inbound'
        );

        return ApiResponse::ok([
            'imported' => $imported,
            'errors' => $errors,
            'message' => $msg,
        ]);
    }

    /** @param  array<string, mixed>  $record */
    private function syncGoogleSheets(Store $store, array $record, string $scope): JsonResponse
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        $email = (string) (($secret['client_email'] ?? '') ?: ($fields['client_email'] ?? ''));
        $privateKey = (string) ($secret['private_key'] ?? '');
        $sheetId = (string) ($fields['spreadsheet_id'] ?? '');
        $token = $this->sheetToken($email, $privateKey);

        if ($sheetId === '' || $token === '') {
            return ApiResponse::error('validation.failed', 'Save a valid Google Service Account email, private key, and Spreadsheet ID before exporting.', 422);
        }

        $rows = [];
        $tabName = (string) ($fields['tab'] ?? 'Orders');

        if ($scope === 'products') {
            $tabName = (string) ($fields['products_tab'] ?? 'Products');
            $rows[] = ['SKU', 'Product Name', 'Category', 'MRP (INR)', 'Selling Price (INR)', 'On-Hand Stock', 'Exported At'];
            $items = DB::table('store_items')
                ->leftJoin('store_item_prices', 'store_item_prices.store_item_id', '=', 'store_items.id')
                ->leftJoin('tenant_categories', 'tenant_categories.id', '=', 'store_items.category_id')
                ->leftJoin('stock_balances', function ($join) use ($store) {
                    $join->on('stock_balances.store_item_id', '=', 'store_items.id')
                        ->where('stock_balances.store_id', '=', $store->id);
                })
                ->where('store_items.store_id', $store->id)
                ->whereNull('store_items.deleted_at')
                ->select([
                    'store_items.sku',
                    'store_items.name_override',
                    'tenant_categories.name as category_name',
                    'store_item_prices.mrp_paise',
                    'store_item_prices.selling_price_paise',
                    'stock_balances.on_hand',
                ])
                ->limit(250)
                ->get();
            foreach ($items as $i) {
                $rows[] = [
                    (string) $i->sku,
                    (string) ($i->name_override ?: $i->sku),
                    (string) ($i->category_name ?: 'General'),
                    number_format(((int) ($i->mrp_paise ?? 0)) / 100, 2, '.', ''),
                    number_format(((int) ($i->selling_price_paise ?? 0)) / 100, 2, '.', ''),
                    (float) ($i->on_hand ?? 0),
                    now()->toDateTimeString(),
                ];
            }
        } elseif ($scope === 'customers') {
            $tabName = (string) ($fields['customers_tab'] ?? 'Customers');
            $rows[] = ['Customer Name', 'Phone', 'Email', 'Created At'];
            $customers = DB::table('customers')->where('tenant_id', $store->tenant_id)->whereNull('deleted_at')->limit(250)->get();
            foreach ($customers as $c) {
                $rows[] = [
                    (string) $c->name,
                    (string) ($c->phone_e164 ?? ''),
                    (string) ($c->email ?? ''),
                    (string) $c->created_at,
                ];
            }
        } else {
            $rows[] = ['Date', 'Order Number', 'Customer', 'Phone', 'Fulfillment', 'Status', 'Total (INR)'];
            $orders = DB::table('orders')->where('store_id', $store->id)->orderByDesc('created_at')->limit(200)->get();
            foreach ($orders as $o) {
                $rows[] = [
                    (string) $o->created_at,
                    (string) $o->number,
                    (string) $o->customer_name,
                    (string) $o->customer_phone,
                    (string) $o->fulfillment,
                    (string) $o->status,
                    number_format(((int) $o->total_paise) / 100, 2, '.', ''),
                ];
            }
        }

        $range = rawurlencode($tabName.'!A1');
        $response = Http::timeout(15)->withToken($token)->post(
            "https://sheets.googleapis.com/v4/spreadsheets/{$sheetId}/values/{$range}:append?valueInputOption=USER_ENTERED",
            ['values' => $rows],
        );

        $ok = $response->successful();
        $exportedCount = max(0, count($rows) - 1);
        $msg = $ok
            ? "Exported {$exportedCount} {$scope} rows to Google Sheet tab '{$tabName}'."
            : 'Google Sheets API returned HTTP '.$response->status().'. Ensure the tab "'.$tabName.'" exists and the service account has Editor access.';

        $this->notifier->log($store->tenant_id, $store->id, 'google_sheets', 'export.'.$scope, $ok ? 'ok' : 'error', $msg, 'outbound');

        return ApiResponse::ok([
            'ok' => $ok,
            'exported' => $exportedCount,
            'message' => $msg,
        ]);
    }

    /** @param  array<string, mixed>  $record */
    private function dispatchChannelAction(Store $store, string $provider, array $record, string $scope): JsonResponse
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);

        $productsCount = DB::table('store_items')->where('store_id', $store->id)->whereNull('deleted_at')->count();
        $ordersCount = DB::table('orders')->where('store_id', $store->id)->count();
        $todaySalesPaise = (int) DB::table('sales')
            ->where('store_id', $store->id)
            ->whereDate('created_at', now()->toDateString())
            ->sum('total_paise');

        $summaryText = "📊 {$store->name} Live Store Snapshot\n"
            ."• Active Products: {$productsCount}\n"
            ."• Online Orders: {$ordersCount}\n"
            ."• Today's POS Sales: ₹".number_format($todaySalesPaise / 100, 2)."\n"
            .'• Timestamp: '.now()->toDateTimeString();

        try {
            if ($provider === 'telegram') {
                $botToken = (string) ($secret['bot_token'] ?? '');
                $chatId = (string) (($secret['chat_id'] ?? '') ?: ($fields['chat_id'] ?? ''));
                if ($botToken === '' || $chatId === '') {
                    return ApiResponse::error('validation.failed', 'Save your Bot Token and Chat ID first.', 422);
                }
                $res = Http::timeout(12)->post("https://api.telegram.org/bot{$botToken}/sendMessage", [
                    'chat_id' => $chatId,
                    'text' => $summaryText,
                ]);
                $ok = $res->successful();
                $msg = $ok ? 'Live store snapshot delivered to Telegram chat.' : 'Telegram rejected the message ('.$res->status().').';
                $this->notifier->log($store->tenant_id, $store->id, 'telegram', 'dispatch.'.$scope, $ok ? 'ok' : 'error', $msg, 'outbound');

                return ApiResponse::ok(['ok' => $ok, 'message' => $msg]);
            }

            if ($provider === 'whatsapp') {
                $token = (string) ($secret['access_token'] ?? '');
                $phoneId = (string) ($fields['phone_number_id'] ?? '');
                $to = preg_replace('/\D+/', '', (string) ($fields['notify_phone'] ?? ''));
                if ($token === '' || $phoneId === '' || $to === '') {
                    return ApiResponse::error('validation.failed', 'Save your Phone Number ID, Access Token, and Staff Notify Phone first.', 422);
                }
                $res = Http::timeout(12)->withToken($token)->post("https://graph.facebook.com/v21.0/{$phoneId}/messages", [
                    'messaging_product' => 'whatsapp',
                    'to' => $to,
                    'type' => 'text',
                    'text' => ['body' => $summaryText],
                ]);
                $ok = $res->successful();
                $msg = $ok ? 'Live store alert sent via WhatsApp Cloud API.' : 'WhatsApp Cloud API returned HTTP '.$res->status().'.';
                $this->notifier->log($store->tenant_id, $store->id, 'whatsapp', 'dispatch.'.$scope, $ok ? 'ok' : 'error', $msg, 'outbound');

                return ApiResponse::ok(['ok' => $ok, 'message' => $msg]);
            }

            if ($provider === 'webhooks') {
                $url = (string) ($fields['url'] ?? '');
                if ($url === '') {
                    return ApiResponse::error('validation.failed', 'Save your Webhook Endpoint URL first.', 422);
                }
                $payload = json_encode([
                    'event' => $scope ?: 'store.snapshot',
                    'store' => ['id' => $store->id, 'name' => $store->name, 'code' => $store->code],
                    'metrics' => [
                        'products_count' => $productsCount,
                        'orders_count' => $ordersCount,
                        'today_sales_paise' => $todaySalesPaise,
                    ],
                    'sent_at' => now()->toIso8601String(),
                ]);
                try {
                    $client = SafeHttpClient::client($url, 12);
                } catch (\InvalidArgumentException $e) {
                    return ApiResponse::error('validation.failed', $e->getMessage(), 422);
                }
                $sig = hash_hmac('sha256', (string) $payload, (string) ($secret['signing_secret'] ?? ''));
                $headerName = trim((string) ($fields['header_name'] ?? 'X-SelfX-Signature')) ?: 'X-SelfX-Signature';
                $res = $client->withHeaders([$headerName => $sig])->withBody((string) $payload, 'application/json')->post($url);
                $ok = $res->successful();
                $msg = $ok ? "Webhook event '{$scope}' accepted by endpoint (HTTP ".$res->status().').' : 'Endpoint returned HTTP '.$res->status().'.';
                $this->notifier->log($store->tenant_id, $store->id, 'webhooks', 'webhook.'.$scope, $ok ? 'ok' : 'error', $msg, 'outbound');

                return ApiResponse::ok(['ok' => $ok, 'message' => $msg]);
            }
        } catch (\Throwable $e) {
            $this->notifier->log($store->tenant_id, $store->id, $provider, 'dispatch.error', 'error', $e->getMessage(), 'outbound');

            return ApiResponse::ok(['ok' => false, 'message' => $e->getMessage()]);
        }

        return ApiResponse::ok(['ok' => false, 'message' => 'Unsupported action.']);
    }

    /**
     * Build real database statistics for the integration dashboard & status views
     *
     * @param  array<string, mixed>  $record
     * @return array<string, mixed>
     */
    private function buildStats(Store $store, string $provider, array $record): array
    {
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];
        $productMappings = is_array($mappings['products'] ?? null) ? $mappings['products'] : [];
        $categoryMappings = is_array($mappings['categories'] ?? null) ? $mappings['categories'] : [];
        $brandMappings = is_array($mappings['brands'] ?? null) ? $mappings['brands'] : [];
        $customerMappings = is_array($mappings['customers'] ?? null) ? $mappings['customers'] : [];
        $orderMappings = is_array($mappings['orders'] ?? null) ? $mappings['orders'] : [];

        $localProducts = (int) DB::table('store_items')
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->count();
        $tryonLinked = 0;
        if ($provider === 'tryon') {
            $tryonLinked = (int) DB::table('store_items')
                ->where('store_id', $store->id)
                ->whereNull('deleted_at')
                ->where('details->tryon_enabled', true)
                ->count();
        }
        $syncedProducts = $provider === 'tryon' ? $tryonLinked : min($localProducts, count($productMappings));
        $unsyncedProducts = max(0, $localProducts - $syncedProducts);

        $localCategories = (int) DB::table('tenant_categories')->where('tenant_id', $store->tenant_id)->count();
        $localBrands = (int) DB::table('tenant_brands')->where('tenant_id', $store->tenant_id)->count();
        $localCustomers = (int) DB::table('customers')->where('tenant_id', $store->tenant_id)->whereNull('deleted_at')->count();
        $localOrders = (int) DB::table('orders')->where('store_id', $store->id)->count();

        $syncs30d = (int) DB::table('integration_logs')
            ->where('store_id', $store->id)
            ->where('provider', $provider)
            ->where('created_at', '>=', now()->subDays(30))
            ->count();

        $syncs7d = (int) DB::table('integration_logs')
            ->where('store_id', $store->id)
            ->where('provider', $provider)
            ->where('created_at', '>=', now()->subDays(7))
            ->count();

        $errors7d = (int) DB::table('integration_logs')
            ->where('store_id', $store->id)
            ->where('provider', $provider)
            ->where('status', 'error')
            ->where('created_at', '>=', now()->subDays(7))
            ->count();

        $storesList = is_array($record['stores'] ?? null) ? $record['stores'] : [];
        $connectedStoresCount = 0;
        foreach ($storesList as $s) {
            if (is_array($s) && ($s['status'] ?? '') === 'connected') {
                $connectedStoresCount++;
            }
        }
        if ($connectedStoresCount === 0 && ($record['status'] ?? '') === 'connected') {
            $connectedStoresCount = 1;
        }
        $totalStoresCount = max(count($storesList), ($record['fields']['shop_domain'] ?? '') !== '' ? 1 : 0);

        $linkedTotal = $syncedProducts + count($categoryMappings) + count($brandMappings) + count($customerMappings) + count($orderMappings);

        return [
            'local_products' => $localProducts,
            'synced_products' => $syncedProducts,
            'unsynced_products' => $unsyncedProducts,
            'local_categories' => $localCategories,
            'synced_categories' => count($categoryMappings),
            'local_brands' => $localBrands,
            'synced_brands' => count($brandMappings),
            'local_customers' => $localCustomers,
            'synced_customers' => count($customerMappings),
            'local_orders' => $localOrders,
            'imported_orders' => count($orderMappings),
            'linked_records' => $linkedTotal,
            'stores_connected' => $connectedStoresCount,
            'stores_total' => $totalStoresCount,
            'syncs_30d' => $syncs30d,
            'syncs_7d' => $syncs7d,
            'errors_7d' => $errors7d,
        ];
    }

    /**
     * Build live store entity lists for Products, Stock, Category, Brand, Customers, and Orders tabs
     *
     * @param  array<string, mixed>  $record
     * @return array<string, mixed>
     */
    private function buildEntities(Store $store, string $provider, array $record): array
    {
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];
        $productMappings = is_array($mappings['products'] ?? null) ? $mappings['products'] : [];
        $categoryMappings = is_array($mappings['categories'] ?? null) ? $mappings['categories'] : [];
        $brandMappings = is_array($mappings['brands'] ?? null) ? $mappings['brands'] : [];
        $customerMappings = is_array($mappings['customers'] ?? null) ? $mappings['customers'] : [];
        $orderMappings = is_array($mappings['orders'] ?? null) ? $mappings['orders'] : [];

        $products = DB::table('store_items')
            ->leftJoin('store_item_prices', 'store_item_prices.store_item_id', '=', 'store_items.id')
            ->leftJoin('tenant_categories', 'tenant_categories.id', '=', 'store_items.category_id')
            ->leftJoin('tenant_brands', 'tenant_brands.id', '=', 'store_items.brand_id')
            ->leftJoin('stock_balances', function ($join) use ($store) {
                $join->on('stock_balances.store_item_id', '=', 'store_items.id')
                    ->where('stock_balances.store_id', '=', $store->id);
            })
            ->where('store_items.store_id', $store->id)
            ->whereNull('store_items.deleted_at')
            ->orderBy('store_items.sku')
            ->select([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                'tenant_categories.name as category_name',
                'tenant_brands.name as brand_name',
                'store_item_prices.selling_price_paise',
                'store_item_prices.mrp_paise',
                'stock_balances.on_hand',
            ])
            ->limit(150)
            ->get()
            ->unique('id')
            ->values()
            ->map(function ($row) use ($productMappings) {
                $sku = (string) $row->sku;
                $map = $productMappings[$sku] ?? null;

                return [
                    'id' => $row->id,
                    'sku' => $sku,
                    'name' => $row->name_override ?: $sku,
                    'category_name' => $row->category_name ?: 'Uncategorized',
                    'brand_name' => $row->brand_name ?: '—',
                    'selling_price_paise' => (int) ($row->selling_price_paise ?? 0),
                    'mrp_paise' => (int) ($row->mrp_paise ?? 0),
                    'on_hand' => (float) ($row->on_hand ?? 0),
                    'synced' => is_array($map),
                    'remote_id' => is_array($map) ? ($map['remote_id'] ?? null) : null,
                    'synced_at' => is_array($map) ? ($map['synced_at'] ?? null) : null,
                ];
            });

        $catCounts = DB::table('store_items')
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->selectRaw('category_id, count(*) as total')
            ->groupBy('category_id')
            ->pluck('total', 'category_id');

        $categories = DB::table('tenant_categories')
            ->where('tenant_id', $store->tenant_id)
            ->orderBy('name')
            ->get()
            ->map(function ($cat) use ($catCounts, $categoryMappings) {
                $map = $categoryMappings[$cat->id] ?? null;

                return [
                    'id' => $cat->id,
                    'code' => $cat->code,
                    'name' => $cat->name,
                    'products_count' => (int) ($catCounts[$cat->id] ?? 0),
                    'synced' => is_array($map),
                    'remote_id' => is_array($map) ? ($map['remote_id'] ?? null) : null,
                    'synced_at' => is_array($map) ? ($map['synced_at'] ?? null) : null,
                ];
            });

        $brandCounts = DB::table('store_items')
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->selectRaw('brand_id, count(*) as total')
            ->groupBy('brand_id')
            ->pluck('total', 'brand_id');

        $brands = DB::table('tenant_brands')
            ->where('tenant_id', $store->tenant_id)
            ->orderBy('name')
            ->get()
            ->map(function ($brd) use ($brandCounts, $brandMappings) {
                $map = $brandMappings[$brd->id] ?? null;

                return [
                    'id' => $brd->id,
                    'code' => $brd->code ?? '',
                    'name' => $brd->name,
                    'products_count' => (int) ($brandCounts[$brd->id] ?? 0),
                    'synced' => is_array($map),
                    'remote_id' => is_array($map) ? ($map['remote_id'] ?? null) : null,
                    'synced_at' => is_array($map) ? ($map['synced_at'] ?? null) : null,
                ];
            });

        $customers = DB::table('customers')
            ->where('tenant_id', $store->tenant_id)
            ->whereNull('deleted_at')
            ->orderByDesc('created_at')
            ->limit(100)
            ->get()
            ->map(function ($c) use ($customerMappings) {
                $map = $customerMappings[$c->id] ?? null;

                return [
                    'id' => $c->id,
                    'name' => $c->name,
                    'phone' => $c->phone_e164 ?? '—',
                    'email' => $c->email ?? '—',
                    'created_at' => $c->created_at,
                    'synced' => is_array($map),
                    'remote_id' => is_array($map) ? ($map['remote_id'] ?? null) : null,
                    'synced_at' => is_array($map) ? ($map['synced_at'] ?? null) : null,
                ];
            });

        $orders = DB::table('orders')
            ->where('store_id', $store->id)
            ->orderByDesc('created_at')
            ->limit(80)
            ->get()
            ->map(function ($o) use ($orderMappings) {
                $map = $orderMappings[$o->number] ?? null;

                return [
                    'id' => $o->id,
                    'number' => $o->number,
                    'customer_name' => $o->customer_name,
                    'customer_phone' => $o->customer_phone,
                    'total_paise' => (int) $o->total_paise,
                    'status' => $o->status,
                    'payment_status' => $o->payment_status,
                    'fulfillment' => $o->fulfillment,
                    'created_at' => $o->created_at,
                    'synced' => is_array($map),
                    'remote_id' => is_array($map) ? ($map['remote_id'] ?? null) : null,
                ];
            });

        return [
            'products' => $products,
            'categories' => $categories,
            'brands' => $brands,
            'customers' => $customers,
            'orders' => $orders,
        ];
    }

    /**
     * Build 14-day activity series for the Shopify / Integration Dashboard chart
     *
     * @return list<array{date: string, runs: int, records_synced: int}>
     */
    private function buildActivity14d(string $storeId, string $provider): array
    {
        $start = Carbon::today()->subDays(13);
        $logs = DB::table('integration_logs')
            ->where('store_id', $storeId)
            ->where('provider', $provider)
            ->where('created_at', '>=', $start->startOfDay())
            ->get(['action', 'message', 'created_at']);

        $byDate = [];
        for ($i = 0; $i < 14; $i++) {
            $d = $start->copy()->addDays($i)->format('Y-m-d');
            $byDate[$d] = ['date' => $d, 'runs' => 0, 'records_synced' => 0];
        }

        foreach ($logs as $log) {
            $d = Carbon::parse($log->created_at)->format('Y-m-d');
            if (! isset($byDate[$d])) {
                continue;
            }
            $byDate[$d]['runs']++;
            if (preg_match('/(\d+)\s+(?:matched|remote|pushed|synced|imported|exported)/i', (string) $log->message, $m)) {
                $byDate[$d]['records_synced'] += (int) $m[1];
            }
        }

        return array_values($byDate);
    }

    /** @param  array<string, mixed>  $record */
    private function saveProviderRecord(Store $store, string $provider, array $record): void
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = $this->bundle($store);
        $bundle[$provider] = $record;
        $settings['integrations'] = $bundle;
        $store->settings = $settings;
        $store->save();

        TenantIntegrationStore::put($store->tenant_id, $provider, $record, $store->id);
    }

    private function store(Request $request): Store|JsonResponse
    {
        $storeId = $request->attributes->get('integration_store');
        if ($storeId instanceof Store) {
            return $storeId;
        }
        $storeId = (string) ($request->query('store_id') ?: $request->session()->get('active_store_id') ?: $request->session()->get('store_id'));
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = $storeId !== ''
            ? Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first()
            : Store::query()->where('tenant_id', $tenantId)->where('is_default', true)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Choose a branch before connecting an integration.', 404);
        }

        return $store;
    }

    /** @return array<string, mixed> */
    private function bundle(Store $store): array
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $storeBundle = is_array($settings['integrations'] ?? null) ? $settings['integrations'] : [];
        $tenantBundle = TenantIntegrationStore::allForTenant($store->tenant_id);

        $merged = $storeBundle;
        foreach ($tenantBundle as $provider => $tenantRec) {
            if (! is_array($tenantRec)) {
                continue;
            }
            $storeRec = is_array($merged[$provider] ?? null) ? $merged[$provider] : [];
            $merged[$provider] = array_merge($storeRec, $tenantRec);
        }

        return $merged;
    }

    /** @param  array<string, mixed>  $record */
    private function present(string $provider, array $record, Store $store): array
    {
        $secret = $this->secret($record);
        $stores = is_array($record['stores'] ?? null) ? $record['stores'] : [];
        if ($provider === 'shopify' && $stores === [] && ! empty($record['fields']['shop_domain'])) {
            $stores = [
                [
                    'id' => 'primary-shopify',
                    'name' => $record['fields']['name'] ?? $record['fields']['shop_domain'],
                    'shop_domain' => $record['fields']['shop_domain'],
                    'auth_mode' => $record['fields']['auth_mode'] ?? 'client_credentials',
                    'api_version' => $record['fields']['api_version'] ?? '2024-10',
                    'status' => $record['status'] ?? 'disconnected',
                    'warehouse' => $store->name,
                    'updated_at' => $record['last_tested_at'] ?? null,
                ],
            ];
        }

        $status = (string) ($record['status'] ?? 'disconnected');
        if ($provider === 'voice_calling') {
            $enabled = array_key_exists('enabled', $record) ? (bool) $record['enabled'] : false;
            if (! $enabled) {
                $status = 'disconnected';
            }
        }

        return [
            'provider' => $provider,
            'status' => $status,
            'fields' => is_array($record['fields'] ?? null) ? $record['fields'] : [],
            'secret_keys' => array_keys($secret),
            'tuning' => is_array($record['tuning'] ?? null) ? $record['tuning'] : $this->defaultTuning($provider),
            'events' => is_array($record['events'] ?? null) ? $record['events'] : $this->defaultEvents($provider),
            'templates' => is_array($record['templates'] ?? null) ? $record['templates'] : [],
            'stores' => $stores,
            'last_tested_at' => $record['last_tested_at'] ?? null,
            'last_synced_at' => $record['last_synced_at'] ?? null,
            'last_error' => $record['last_error'] ?? null,
            'remote' => is_array($record['remote'] ?? null) ? $record['remote'] : [],
            'inbound_url' => match ($provider) {
                'woocommerce' => UrlResolver::webhookUrl('/api/v1/public/integrations/woocommerce/'.$store->id),
                'shopify' => UrlResolver::webhookUrl('/api/v1/public/integrations/shopify/'.$store->id),
                'whatsapp' => UrlResolver::webhookUrl('/api/v1/public/integrations/whatsapp/'.$store->tenant_id.'/webhook'),
                default => null,
            },
        ];
    }

    /** @return array<string, mixed> */
    private function defaultTuning(string $provider): array
    {
        return [
            'batch_size' => 50,
            'timeout_seconds' => 20,
            'sync_direction' => 'bidirectional',
            'price_tier' => 'selling_price',
            'auto_create_products' => true,
            'attach_wp_media' => true,
            'cron_enabled' => false,
            'provider' => $provider,
        ];
    }

    /** @return array<string, bool> */
    private function defaultEvents(string $provider): array
    {
        return [
            'order_placed' => true,
            'order_status_changed' => true,
            'pos_sale_completed' => $provider === 'webhooks' || $provider === 'google_sheets',
            'low_stock_alert' => true,
            'customer_created' => false,
            'daily_summary' => false,
        ];
    }

    /**
     * @param  array<string, mixed>  $record
     * @return array<string, string>
     */
    private function secret(array $record): array
    {
        $raw = (string) ($record['secret'] ?? '');
        if ($raw === '') {
            return [];
        }
        try {
            $decoded = json_decode(decrypt($raw), true);
        } catch (\Throwable) {
            return [];
        }

        return is_array($decoded) ? $decoded : [];
    }

    /**
     * @param  array<string, mixed>  $record
     * @return array{ok: bool, message: string, remote: array<string, mixed>}
     */
    private function probe(string $provider, array $record): array
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        try {
            return match ($provider) {
                'woocommerce' => $this->probeWoo($fields, $secret),
                'shopify' => $this->probeShopify($fields, $secret),
                'telegram' => $this->probeTelegram($fields, $secret),
                'whatsapp' => $this->probeWhatsapp($fields, $secret),
                'email' => $this->probeEmail($fields, $secret),
                'sms' => $this->probeSms($fields, $secret),
                'webhooks' => $this->probeWebhook($fields, $secret),
                'google_sheets' => $this->probeSheets($fields, $secret),
                'tryon' => $this->probeTryon($fields, $secret),
                default => ['ok' => false, 'message' => 'Unknown integration.', 'remote' => []],
            };
        } catch (\Throwable $e) {
            return ['ok' => false, 'message' => $e->getMessage(), 'remote' => []];
        }
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeWoo(array $fields, array $secret): array
    {
        $url = rtrim((string) ($fields['store_url'] ?? ''), '/');
        if ($url === '') {
            return ['ok' => false, 'message' => 'Enter your WooCommerce Store URL first.', 'remote' => []];
        }
        $endpoint = $url.'/wp-json/wc/v3/products';
        $response = SafeHttpClient::client($endpoint, 12)
            ->withBasicAuth((string) ($secret['consumer_key'] ?? ''), (string) ($secret['consumer_secret'] ?? ''))
            ->get($endpoint, ['per_page' => 1]);
        if (! $response->successful()) {
            return ['ok' => false, 'message' => 'WooCommerce refused the keys ('.$response->status().').', 'remote' => []];
        }

        return [
            'ok' => true,
            'message' => 'WooCommerce accepted the keys.',
            'remote' => ['products' => (int) $response->header('X-WP-Total')],
        ];
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeShopify(array $fields, array $secret): array
    {
        $shop = $this->shopHost((string) ($fields['shop_domain'] ?? ''));
        if ($shop === '' || ! $this->isValidShopifyHost($shop)) {
            return ['ok' => false, 'message' => 'Enter a valid Shopify shop domain (e.g. acme.myshopify.com).', 'remote' => []];
        }
        $version = $this->safeShopifyVersion((string) ($fields['api_version'] ?? '2024-10'));
        $token = $this->resolveShopifyToken($shop, $secret);
        $endpoint = "https://{$shop}/admin/api/{$version}/shop.json";
        $response = SafeHttpClient::client($endpoint, 12, true)
            ->withHeaders(['X-Shopify-Access-Token' => $token])
            ->get($endpoint);
        if (! $response->successful()) {
            return ['ok' => false, 'message' => 'Shopify refused the credentials ('.$response->status().').', 'remote' => []];
        }
        $name = (string) ($response->json('shop.name') ?? $shop);

        return ['ok' => true, 'message' => 'Connected to '.$name.'.', 'remote' => ['shop_name' => $name]];
    }

    /** @param  array<string, string>  $secret */
    private function resolveShopifyToken(string $shop, array $secret): string
    {
        $shop = $this->assertValidShopifyHost($shop);
        $token = (string) ($secret['access_token'] ?? '');
        if ($token === '' && ($secret['client_id'] ?? '') !== '') {
            $tokenUrl = "https://{$shop}/admin/oauth/access_token";
            $tokenResponse = SafeHttpClient::client($tokenUrl, 12, true)->post($tokenUrl, [
                'grant_type' => 'client_credentials',
                'client_id' => $secret['client_id'],
                'client_secret' => $secret['client_secret'] ?? '',
            ]);
            $token = (string) $tokenResponse->json('access_token');
        }

        return $token;
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeTelegram(array $fields, array $secret): array
    {
        $botToken = (string) ($secret['bot_token'] ?? '');
        $chatId = (string) (($secret['chat_id'] ?? '') !== '' ? $secret['chat_id'] : ($fields['chat_id'] ?? ''));
        $response = Http::timeout(12)->get('https://api.telegram.org/bot'.$botToken.'/getMe');
        if (! $response->successful() || ! $response->json('ok')) {
            return ['ok' => false, 'message' => 'Telegram did not accept that bot token.', 'remote' => []];
        }
        $botUsername = (string) ($response->json('result.username') ?? '');
        $sent = Http::timeout(12)->post('https://api.telegram.org/bot'.$botToken.'/sendMessage', [
            'chat_id' => $chatId,
            'text' => 'SelfX Retail is connected to this chat.',
        ]);

        return [
            'ok' => $sent->successful(),
            'message' => $sent->successful() ? 'Test message sent.' : 'The bot is valid, but the chat id rejected the message.',
            'remote' => ['bot_username' => $botUsername],
        ];
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeWhatsapp(array $fields, array $secret): array
    {
        $phoneId = trim((string) ($fields['phone_number_id'] ?? ''));
        $token = trim((string) ($secret['access_token'] ?? ''));
        if ($phoneId === '' || $token === '') {
            return ['ok' => false, 'message' => 'Enter your Phone Number ID and Access Token first.', 'remote' => []];
        }
        $version = trim((string) ($fields['api_version'] ?? 'v21.0')) ?: 'v21.0';
        $response = Http::timeout(12)->withToken($token)
            ->get("https://graph.facebook.com/{$version}/{$phoneId}");
        if (! $response->successful()) {
            return ['ok' => false, 'message' => 'WhatsApp Cloud API refused the token ('.$response->status().').', 'remote' => []];
        }
        $displayPhone = (string) ($response->json('display_phone_number') ?? ($fields['sender_number'] ?? ''));

        return [
            'ok' => true,
            'message' => 'WhatsApp number '.$displayPhone.' is reachable.',
            'remote' => ['display_phone_number' => $displayPhone],
        ];
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeEmail(array $fields, array $secret): array
    {
        $host = trim((string) ($fields['host'] ?? ''));
        $port = (int) ($fields['port'] ?? 587);
        $from = trim((string) ($fields['from_email'] ?? ''));
        if ($host === '' || $from === '' || ! filter_var($from, FILTER_VALIDATE_EMAIL)) {
            return ['ok' => false, 'message' => 'Enter a valid SMTP host and From email address first.', 'remote' => []];
        }
        if ($port <= 0 || $port > 65535) {
            return ['ok' => false, 'message' => 'SMTP port must be between 1 and 65535.', 'remote' => []];
        }

        $encryption = strtolower(trim((string) ($fields['encryption'] ?? 'tls')));
        $target = ($encryption === 'ssl' ? 'ssl://' : '').$host;
        $errno = 0;
        $errstr = '';
        $socket = @fsockopen($target, $port, $errno, $errstr, 6);
        if (! $socket) {
            return [
                'ok' => false,
                'message' => "Could not reach SMTP server {$host}:{$port} ({$errstr}).",
                'remote' => [],
            ];
        }
        $banner = trim((string) fgets($socket, 256));
        fclose($socket);

        return [
            'ok' => true,
            'message' => "Connected to SMTP server {$host}:{$port}.",
            'remote' => [
                'host' => $host,
                'port' => $port,
                'from_email' => $from,
                'banner' => mb_substr($banner, 0, 120),
            ],
        ];
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeSms(array $fields, array $secret): array
    {
        $provider = strtolower(trim((string) ($fields['provider'] ?? '')));
        $apiKey = trim((string) ($secret['api_key'] ?? ''));
        $senderHeader = strtoupper(trim((string) ($fields['sender_header'] ?? '')));
        $dltEntityId = trim((string) ($fields['dlt_entity_id'] ?? ''));

        if ($provider === '') {
            return ['ok' => false, 'message' => 'Select an SMS gateway provider first.', 'remote' => []];
        }
        if ($provider !== 'log' && $apiKey === '') {
            return ['ok' => false, 'message' => 'Enter your SMS gateway API key / auth token first.', 'remote' => []];
        }
        if ($senderHeader !== '' && ! preg_match('/^[A-Z0-9]{6}$/', $senderHeader)) {
            return ['ok' => false, 'message' => 'TRAI SMS Sender Header must be exactly 6 uppercase alphanumeric characters.', 'remote' => []];
        }

        if ($provider === 'log') {
            return [
                'ok' => true,
                'message' => 'SMS Log driver verified (messages will be recorded in logs).',
                'remote' => ['provider' => 'log', 'sender_header' => $senderHeader, 'dlt_entity_id' => $dltEntityId],
            ];
        }

        if ($provider === 'twilio') {
            $sid = trim((string) ($fields['account_sid'] ?? ''));
            if ($sid === '') {
                return ['ok' => false, 'message' => 'Enter your Twilio Account SID.', 'remote' => []];
            }
            $response = Http::timeout(10)->withBasicAuth($sid, $apiKey)
                ->get("https://api.twilio.com/2010-04-01/Accounts/{$sid}.json");
            if (! $response->successful()) {
                return ['ok' => false, 'message' => 'Twilio rejected the credentials ('.$response->status().').', 'remote' => []];
            }

            return [
                'ok' => true,
                'message' => 'Twilio account verified.',
                'remote' => ['provider' => 'twilio', 'friendly_name' => (string) ($response->json('friendly_name') ?? $sid)],
            ];
        }

        if ($provider === 'msg91') {
            $response = Http::timeout(10)->withHeaders(['authkey' => $apiKey])
                ->get('https://control.msg91.com/api/v5/user/getBalance');
            if (! $response->successful()) {
                return ['ok' => false, 'message' => 'MSG91 rejected the auth key ('.$response->status().').', 'remote' => []];
            }

            return [
                'ok' => true,
                'message' => 'MSG91 gateway credentials verified.',
                'remote' => ['provider' => 'msg91', 'sender_header' => $senderHeader, 'dlt_entity_id' => $dltEntityId],
            ];
        }

        if ($provider === 'fast2sms') {
            $response = Http::timeout(10)->withHeaders(['authorization' => $apiKey])
                ->get('https://www.fast2sms.com/dev/wallet');
            if (! $response->successful()) {
                return ['ok' => false, 'message' => 'Fast2SMS rejected the API key ('.$response->status().').', 'remote' => []];
            }

            return [
                'ok' => true,
                'message' => 'Fast2SMS wallet reachable (balance: '.($response->json('wallet') ?? 'ok').').',
                'remote' => ['provider' => 'fast2sms', 'wallet' => $response->json('wallet'), 'sender_header' => $senderHeader],
            ];
        }

        if ($provider === 'custom_http') {
            $endpoint = trim((string) ($fields['endpoint_url'] ?? ''));
            if ($endpoint === '' || ! filter_var($endpoint, FILTER_VALIDATE_URL)) {
                return ['ok' => false, 'message' => 'Enter a valid Custom HTTP SMS endpoint URL.', 'remote' => []];
            }

            return [
                'ok' => true,
                'message' => 'Custom HTTP SMS gateway configuration saved and validated.',
                'remote' => ['provider' => 'custom_http', 'endpoint_url' => $endpoint, 'sender_header' => $senderHeader],
            ];
        }

        return [
            'ok' => true,
            'message' => strtoupper($provider).' SMS gateway configuration validated.',
            'remote' => ['provider' => $provider, 'sender_header' => $senderHeader, 'dlt_entity_id' => $dltEntityId],
        ];
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeWebhook(array $fields, array $secret): array
    {
        $url = (string) ($fields['url'] ?? '');
        $body = json_encode(['event' => 'integration.test', 'sent_at' => now()->toIso8601String()]);
        $signature = hash_hmac('sha256', (string) $body, (string) ($secret['signing_secret'] ?? ''));
        $headerName = trim((string) ($fields['header_name'] ?? 'X-SelfX-Signature')) ?: 'X-SelfX-Signature';
        $response = SafeHttpClient::client($url, 12)->withHeaders([$headerName => $signature])->withBody((string) $body, 'application/json')->post($url);

        return [
            'ok' => $response->successful(),
            'message' => $response->successful() ? 'The endpoint accepted the signed test.' : 'The endpoint returned '.$response->status().'.',
            'remote' => [],
        ];
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeSheets(array $fields, array $secret): array
    {
        $email = (string) (($secret['client_email'] ?? '') ?: ($fields['client_email'] ?? ''));
        $token = $this->sheetToken($email, (string) ($secret['private_key'] ?? ''));
        if ($token === '') {
            return ['ok' => false, 'message' => 'Google did not issue a token for that service account.', 'remote' => []];
        }
        $id = (string) ($fields['spreadsheet_id'] ?? '');
        $response = Http::timeout(12)->withToken($token)->get("https://sheets.googleapis.com/v4/spreadsheets/{$id}");
        $title = (string) $response->json('properties.title');

        return [
            'ok' => $response->successful(),
            'message' => $response->successful() ? 'Spreadsheet '.$title.' is readable.' : 'Google Sheets returned '.$response->status().'.',
            'remote' => ['spreadsheet_title' => $title],
        ];
    }

    /** @param  array<string, mixed>  $fields @param  array<string, string>  $secret */
    private function probeTryon(array $fields, array $secret): array
    {
        return app(TryOnCatalogSync::class)->probe($fields, $secret);
    }

    /**
     * @param  array<string, mixed>  $record
     * @return list<array<string, mixed>>
     */
    private function wooProducts(array $record): array
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        $url = rtrim((string) ($fields['store_url'] ?? ''), '/');
        $batchSize = max(10, min(100, (int) ($record['tuning']['batch_size'] ?? 50)));
        $timeout = max(5, min(60, (int) ($record['tuning']['timeout_seconds'] ?? 20)));
        $endpoint = $url.'/wp-json/wc/v3/products';
        $response = SafeHttpClient::client($endpoint, $timeout)
            ->withBasicAuth((string) ($secret['consumer_key'] ?? ''), (string) ($secret['consumer_secret'] ?? ''))
            ->get($endpoint, ['per_page' => $batchSize]);
        if (! $response->successful()) {
            throw new \RuntimeException((string) ($response->json('message') ?? ('WooCommerce products API returned HTTP '.$response->status())));
        }
        $rows = [];
        foreach ($response->json() ?? [] as $product) {
            if (! is_array($product) || ($product['sku'] ?? '') === '') {
                continue;
            }
            $pricePaise = (int) round(((float) ($product['price'] ?? 0)) * 100);
            $mrpPaise = (int) round(((float) ($product['regular_price'] ?? $product['price'] ?? 0)) * 100);
            $rows[] = [
                'remote_id' => (string) ($product['id'] ?? $product['sku']),
                'sku' => (string) $product['sku'],
                'name' => (string) ($product['name'] ?? $product['sku']),
                'price_paise' => $pricePaise,
                'mrp_paise' => max($pricePaise, $mrpPaise),
                'stock' => (float) ($product['stock_quantity'] ?? 0),
                'category' => (string) ($product['categories'][0]['name'] ?? ''),
                'image' => (string) ($product['images'][0]['src'] ?? ''),
            ];
        }

        return $rows;
    }

    /**
     * @param  array<string, mixed>  $record
     * @return list<array<string, mixed>>
     */
    private function shopifyProducts(array $record): array
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secret = $this->secret($record);
        $shop = $this->assertValidShopifyHost($this->shopHost((string) ($fields['shop_domain'] ?? '')));
        $version = $this->safeShopifyVersion((string) ($fields['api_version'] ?? '2024-10'));
        $token = $this->resolveShopifyToken($shop, $secret);
        $endpoint = "https://{$shop}/admin/api/{$version}/products.json";
        $response = SafeHttpClient::client($endpoint, 20, true)
            ->withHeaders(['X-Shopify-Access-Token' => $token])
            ->get($endpoint, ['limit' => 50]);
        if (! $response->successful()) {
            throw new \RuntimeException('Shopify products API returned HTTP '.$response->status());
        }
        $rows = [];
        foreach ($response->json('products') ?? [] as $product) {
            $productTitle = (string) ($product['title'] ?? '');
            $vendor = (string) ($product['vendor'] ?? '');
            $productType = (string) ($product['product_type'] ?? '');
            $img = (string) ($product['image']['src'] ?? '');
            foreach ($product['variants'] ?? [] as $variant) {
                if (($variant['sku'] ?? '') === '') {
                    continue;
                }
                $pricePaise = (int) round(((float) ($variant['price'] ?? 0)) * 100);
                $mrpPaise = (int) round(((float) ($variant['compare_at_price'] ?? $variant['price'] ?? 0)) * 100);
                $variantTitle = (string) ($variant['title'] ?? '');
                $fullName = ($variantTitle !== '' && $variantTitle !== 'Default Title')
                    ? "{$productTitle} ({$variantTitle})"
                    : ($productTitle ?: (string) $variant['sku']);
                $rows[] = [
                    'remote_id' => (string) ($product['id'] ?? $variant['id'] ?? $variant['sku']),
                    'remote_product_id' => ! empty($product['id']) ? (string) $product['id'] : '',
                    'remote_variant_id' => ! empty($variant['id']) ? (string) $variant['id'] : '',
                    'inventory_item_id' => ! empty($variant['inventory_item_id']) ? (string) $variant['inventory_item_id'] : '',
                    'sku' => (string) $variant['sku'],
                    'name' => $fullName,
                    'price_paise' => $pricePaise,
                    'mrp_paise' => max($pricePaise, $mrpPaise),
                    'stock' => (float) ($variant['inventory_quantity'] ?? 0),
                    'category' => $productType,
                    'brand' => $vendor,
                    'image' => $img,
                ];
            }
        }

        return $rows;
    }

    private function shopHost(string $domain): string
    {
        $domain = preg_replace('#^https?://#i', '', trim($domain)) ?? '';

        return strtolower(rtrim(explode('/', $domain)[0] ?? '', '/'));
    }

    private function isValidShopifyHost(string $host): bool
    {
        return preg_match('/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i', $host) === 1;
    }

    private function assertValidShopifyHost(string $host): string
    {
        if (! $this->isValidShopifyHost($host)) {
            throw new \InvalidArgumentException('Shopify shop_domain must be a valid *.myshopify.com hostname.');
        }

        return $host;
    }

    private function safeShopifyVersion(string $version): string
    {
        $trimmed = trim($version);

        return preg_match('/^\d{4}-\d{2}$/', $trimmed) === 1 ? $trimmed : '2024-10';
    }

    private function sheetToken(string $email, string $privateKey): string
    {
        if ($email === '' || $privateKey === '') {
            return '';
        }
        $privateKey = str_replace('\n', "\n", $privateKey);
        $now = time();
        $header = rtrim(strtr(base64_encode((string) json_encode(['alg' => 'RS256', 'typ' => 'JWT'])), '+/', '-_'), '=');
        $claim = rtrim(strtr(base64_encode((string) json_encode([
            'iss' => $email,
            'scope' => 'https://www.googleapis.com/auth/spreadsheets',
            'aud' => 'https://oauth2.googleapis.com/token',
            'iat' => $now,
            'exp' => $now + 3600,
        ])), '+/', '-_'), '=');
        if (! @openssl_sign($header.'.'.$claim, $signature, $privateKey, OPENSSL_ALGO_SHA256)) {
            return '';
        }
        $jwt = $header.'.'.$claim.'.'.rtrim(strtr(base64_encode($signature), '+/', '-_'), '=');
        $response = Http::asForm()->timeout(12)->post('https://oauth2.googleapis.com/token', [
            'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            'assertion' => $jwt,
        ]);

        return (string) $response->json('access_token');
    }

    private function ensureCategory(string $tenantId, string $name): ?string
    {
        $name = trim($name);
        if ($name === '') {
            return null;
        }
        $existing = DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('name', $name)->value('id');
        if ($existing) {
            return (string) $existing;
        }
        $id = (string) Str::uuid7();
        $base = Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $name) ?: 'CAT', 0, 8));
        $code = $base.'-'.Str::upper(Str::substr($id, 0, 4));
        DB::table('tenant_categories')->insertOrIgnore([
            'id' => $id,
            'tenant_id' => $tenantId,
            'parent_id' => null,
            'code' => $code,
            'name' => $name,
            'online_visible' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function ensureBrand(string $tenantId, string $name): ?string
    {
        $name = trim($name);
        if ($name === '') {
            return null;
        }
        $existing = DB::table('tenant_brands')->where('tenant_id', $tenantId)->where('name', $name)->value('id');
        if ($existing) {
            return (string) $existing;
        }
        $id = (string) Str::uuid7();
        DB::table('tenant_brands')->insertOrIgnore([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $name,
            'description' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    /** @return list<string> */
    private function guide(string $provider): array
    {
        return match ($provider) {
            'woocommerce' => [
                'In WooCommerce open Settings, then Advanced, then REST API.',
                'Create a key with Read/Write permission and copy the consumer key and secret.',
                'Paste the store URL, including https, and save before testing the connection.',
                'Sync can pull products into your store catalog or update price and stock for existing SKUs.',
            ],
            'shopify' => [
                'Create an app in the Shopify Dev Dashboard for this shop and install it on the store.',
                'Copy the Admin API access token, or the client id and client secret from the same organisation.',
                'The shop domain can be the myshopify.com host.',
                'Sync imports new Shopify products or updates variants whose SKU already exists in this branch.',
            ],
            'telegram' => [
                'Create a bot with BotFather and copy the token.',
                'Send a message to the bot, then use that chat id so order alerts have a destination.',
                'The connection test sends one message. Later orders send the order number and total.',
            ],
            'whatsapp' => [
                'In Meta for Developers, open the WhatsApp product and copy your Phone Number ID, WABA ID, and a Permanent System User Token.',
                'Enter your WhatsApp Business Sender Number (with country code) so invoices, supplier PO alerts, and online store updates display clearly.',
                'The connection test verifies your Phone Number ID and token directly against the Meta Graph API.',
            ],
            'email' => [
                'Enter your SMTP server host, port (587 for TLS or 465 for SSL), encryption mode, and credentials.',
                'Set the From Email and From Name used for customer receipts, online store updates, low-stock digests, supplier POs, and marketing campaigns.',
                'Note: Portal sign-in OTP emails always use the Super Admin platform mailer automatically.',
            ],
            'sms' => [
                'Choose your SMS provider (MSG91, Fast2SMS, Twilio, or Custom HTTP) and enter your API key.',
                'For Indian TRAI DLT compliance, enter your Principal Entity ID and approved 6-character Sender Header.',
                'Used for Tenant ↔ Customer, Online Store ↔ Customer, Tenant ↔ Supplier, and Marketing SMS. Sign-in OTP SMS always uses Super Admin.',
            ],
            'webhooks' => [
                'Paste the HTTPS endpoint that should receive order events.',
                'Set a signing secret. Each delivery includes an X-SelfX-Signature HMAC of the raw JSON body.',
                'The connection test posts an integration.test event. Placed orders post order.placed.',
            ],
            'google_sheets' => [
                'Create a Google Cloud service account and enable the Google Sheets API.',
                'Share the spreadsheet with the service account email as an editor.',
                'Paste the spreadsheet id from the sheet URL, the service account email, and the private key.',
                'Connected stores append one row for each online order: time, number, customer, phone, and total.',
            ],
            default => [],
        };
    }

    public function runDueSyncs(): int
    {
        $tenantContext = app(TenantContext::class);

        return $tenantContext->withoutTenantScope(function () use ($tenantContext): int {
            $ran = 0;
            foreach (Store::query()->whereNotNull('settings')->cursor() as $store) {
                $bundle = $this->bundle($store);
                foreach (['woocommerce', 'shopify'] as $provider) {
                    $record = $bundle[$provider] ?? null;
                    if (! is_array($record) || ($record['status'] ?? '') !== 'connected') {
                        continue;
                    }
                    $auto = is_array($record['automatic_sync'] ?? null)
                        ? $record['automatic_sync']
                        : (is_array($record['stores'][0]['automatic_sync'] ?? null) ? $record['stores'][0]['automatic_sync'] : []);
                    if (empty($auto['enabled'])) {
                        continue;
                    }
                    $minutes = match ((string) ($auto['interval'] ?? 'every_15_minutes')) {
                        'every_5_minutes', 'realtime_webhook' => 5,
                        'hourly' => 60,
                        'daily' => 1440,
                        'every_30_minutes' => 30,
                        default => 15,
                    };
                    $last = $record['last_synced_at'] ?? null;
                    if (is_string($last) && $last !== '' && now()->diffInMinutes(Carbon::parse($last)) < $minutes) {
                        continue;
                    }
                    $tenantContext->actingAsTenant((string) $store->tenant_id, function () use ($store, $provider): void {
                        $this->syncStore($store, $provider);
                    });
                    $ran++;
                }
            }

            return $ran;
        });
    }

    /** @param  array<string, mixed>  $input */
    public function syncStore(Store $store, string $provider, array $input = []): JsonResponse
    {
        $request = Request::create('/', 'POST', array_merge([
            'scope' => 'products',
            'direction' => 'pull',
            'create_missing' => true,
        ], $input));
        $request->attributes->set('integration_store', $store);

        return $this->sync($request, $provider);
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return array{created: int, updated: int}
     */
    public function importCatalogRows(Store $store, string $provider, array $rows): array
    {
        $bundle = $this->bundle($store);
        $record = is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];
        $created = 0;
        $updated = 0;
        $mappings = is_array($record['mappings'] ?? null) ? $record['mappings'] : [];
        $productMappings = is_array($mappings['products'] ?? null) ? $mappings['products'] : [];
        foreach ($rows as $row) {
            $sku = trim((string) ($row['sku'] ?? ''));
            if ($sku === '') {
                continue;
            }
            $item = DB::table('store_items')->where('store_id', $store->id)->where('sku', $sku)->whereNull('deleted_at')->first();
            if (! $item) {
                try {
                    $newItem = $this->addStoreItems->manual($store, [
                        'name' => (string) ($row['name'] ?? $sku),
                        'sku' => $sku,
                        'selling_price_paise' => max(100, (int) ($row['price_paise'] ?? 100)),
                        'mrp_paise' => max(100, (int) ($row['mrp_paise'] ?? $row['price_paise'] ?? 100)),
                        'opening_qty' => max(0, (float) ($row['stock'] ?? 0)),
                        'online_visible' => true,
                        'image' => $row['image'] ?? null,
                        'details' => [$provider.'_id' => (string) ($row['remote_id'] ?? $sku)],
                    ]);
                    $productMappings[$sku] = ['remote_id' => (string) ($row['remote_id'] ?? $sku), 'store_item_id' => $newItem['id'] ?? null, 'synced_at' => now()->toIso8601String(), 'direction' => 'inbound'];
                    $created++;
                } catch (\Throwable) {
                    continue;
                }
            } else {
                if (($row['price_paise'] ?? 0) > 0) {
                    DB::table('store_item_prices')->where('store_item_id', $item->id)->update([
                        'selling_price_paise' => (int) $row['price_paise'],
                        'mrp_paise' => max((int) $row['price_paise'], (int) ($row['mrp_paise'] ?? 0)),
                        'updated_at' => now(),
                    ]);
                }
                if (array_key_exists('stock', $row)) {
                    $itemModel = StoreItem::query()->find($item->id);
                    if ($itemModel) {
                        app(PostStock::class)->setExactQty(
                            $itemModel,
                            (float) $row['stock'],
                            'adjustment',
                            $itemModel->cost_paise ? (int) $itemModel->cost_paise : null,
                            'integration_sync',
                            $provider,
                        );
                    }
                }
                $productMappings[$sku] = ['remote_id' => (string) ($row['remote_id'] ?? $sku), 'store_item_id' => $item->id, 'synced_at' => now()->toIso8601String(), 'direction' => 'inbound'];
                $updated++;
            }
        }
        $mappings['products'] = $productMappings;
        $record['mappings'] = $mappings;
        $record['last_synced_at'] = now()->toIso8601String();
        $this->saveProviderRecord($store, $provider, $record);

        return ['created' => $created, 'updated' => $updated];
    }

    /** @param  list<string>  $skus */
    public function pushStockAfterSale(Store $store, array $skus): void
    {
        $bundle = $this->bundle($store);
        foreach (['woocommerce', 'shopify'] as $provider) {
            $record = $bundle[$provider] ?? null;
            if (! is_array($record) || ($record['status'] ?? '') !== 'connected') {
                continue;
            }
            $auto = is_array($record['automatic_sync'] ?? null) ? $record['automatic_sync'] : [];
            if (empty($auto['push_stock_on_sale'])) {
                continue;
            }
            foreach ($skus as $sku) {
                $item = DB::table('store_items')->where('store_id', $store->id)->where('sku', $sku)->whereNull('deleted_at')->first();
                if ($item) {
                    $this->pushProductsOrStock($store, $provider, $record, 'stock', false, false, (string) $item->id);
                }
            }
        }
    }
}
