<?php

namespace App\Modules\Integrations;

use App\Modules\Inventory\Actions\AddStoreItems;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\SafeHttpClient;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/**
 * Two-way apparel sync between a SelfX store and the external Try-On store.
 * POS, kiosk, and the storefront all read the same store_items rows this writes.
 */
class TryOnCatalogSync
{
    public function __construct(
        private AddStoreItems $addStoreItems,
        private PostStock $postStock,
        private IntegrationNotifier $notifier,
    ) {}

    public function sync(Store $store, array $record, string $direction, bool $dry): JsonResponse
    {
        $direction = in_array($direction, ['pull', 'push', 'both'], true) ? $direction : 'pull';
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $apiUrl = rtrim((string) ($fields['api_url'] ?? ''), '/');
        $remoteStore = trim((string) ($fields['store_id'] ?? ''));
        $storePlacement = (string) ($fields['store_id_location'] ?? 'query');

        if ($apiUrl === '' || ($storePlacement !== 'none' && $remoteStore === '')) {
            return ApiResponse::error(
                'validation.failed',
                'Save the Try-On API URL and the Try-On store id before syncing apparel.',
                422
            );
        }

        $pulled = ['created' => 0, 'updated' => 0, 'skipped' => 0, 'remote' => 0];
        $pushed = ['sent' => 0, 'remote_upserted' => 0];
        $errors = [];

        if ($direction === 'pull' || $direction === 'both') {
            $remote = $this->fetchRemoteItems($record);
            if (! $remote['ok']) {
                $this->notifier->log($store->tenant_id, $store->id, 'tryon', 'sync.fashion', 'error', $remote['message'], 'inbound');

                return ApiResponse::error('integration.tryon_unreachable', $remote['message'], 422);
            }
            $pulled = $this->applyRemoteItems($store, $remote['items'], $dry, (string) ($fields['sync_stock'] ?? 'true') !== 'false');
        }

        if ($direction === 'push' || $direction === 'both') {
            $push = $this->pushLinkedItems($store, $record, $dry);
            if (! $push['ok']) {
                $this->notifier->log($store->tenant_id, $store->id, 'tryon', 'sync.fashion', 'error', $push['message'], 'outbound');

                return ApiResponse::error('integration.tryon_push_failed', $push['message'], 422, [
                    'pulled' => $pulled,
                ]);
            }
            $pushed = $push;
        }

        $message = $this->summary($direction, $dry, $pulled, $pushed);
        if (! $dry) {
            $this->touchRecord($store, $record, $message);
        }
        $this->notifier->log($store->tenant_id, $store->id, 'tryon', 'sync.fashion', 'ok', $message, $direction === 'push' ? 'outbound' : 'inbound');

        return ApiResponse::ok([
            'dry_run' => $dry,
            'direction' => $direction,
            'scope' => 'fashion_products',
            'created' => $pulled['created'],
            'updated' => $pulled['updated'],
            'skipped' => $pulled['skipped'],
            'remote_items' => $pulled['remote'],
            'pushed' => $pushed['sent'] ?? 0,
            'message' => $message,
            'errors' => $errors,
        ]);
    }

    /**
     * After a retail product is saved, push it when auto-sync is on and the item is linked apparel.
     */
    public function pushItemIfAuto(Store $store, string $itemId): void
    {
        $record = $this->record($store);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        if (($record['status'] ?? '') !== 'connected') {
            return;
        }
        if (($fields['auto_sync'] ?? 'true') === 'false') {
            return;
        }
        if (rtrim((string) ($fields['api_url'] ?? ''), '/') === '' || trim((string) ($fields['store_id'] ?? '')) === '') {
            return;
        }

        $item = DB::table('store_items')->where('store_id', $store->id)->where('id', $itemId)->whereNull('deleted_at')->first();
        if (! $item) {
            return;
        }
        $details = $this->details($item);
        if (! $this->shouldLink($item, $details, $fields)) {
            return;
        }
        if (empty($details['tryon_enabled'])) {
            $details['tryon_enabled'] = true;
            $details['is_fashion_item'] = true;
            $details['tryon_garment_id'] = $details['tryon_garment_id'] ?? $item->sku;
            $details['tryon_category'] = $details['tryon_category'] ?? $this->guessCategory((string) ($item->name_override ?? ''));
            DB::table('store_items')->where('id', $item->id)->update([
                'details' => json_encode($details),
                'updated_at' => now(),
            ]);
            $item->details = json_encode($details);
        }

        $payload = $this->localPayload($store, $item, $fields);
        $result = $this->upsertRemote($record, [$payload]);
        if ($result['ok']) {
            $details['tryon_synced_at'] = now()->toIso8601String();
            $details['tryon_sync_origin'] = 'retail';
            DB::table('store_items')->where('id', $item->id)->update([
                'details' => json_encode($details),
                'updated_at' => now(),
            ]);
        }
    }

    public function deleteItemIfAuto(Store $store, string $sku): void
    {
        $record = $this->record($store);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        if (($fields['auto_sync'] ?? 'true') === 'false') {
            return;
        }
        $apiUrl = rtrim((string) ($fields['api_url'] ?? ''), '/');
        $remoteStore = trim((string) ($fields['store_id'] ?? ''));
        if ($apiUrl === '' || $sku === '') {
            return;
        }
        try {
            $path = str_replace('{sku}', rawurlencode($sku), (string) ($fields['delete_path'] ?? '/api/v1/fashion/items/{sku}'));
            $this->send($record, (string) ($fields['delete_method'] ?? 'DELETE'), $path, [], []);
        } catch (\Throwable) {
            // Local delete already succeeded. The next full push reconciles leftovers.
        }
    }

    /**
     * @return array{ok: bool, message: string, items: list<array<string, mixed>>}
     */
    private function fetchRemoteItems(array $record): array
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        try {
            $response = $this->send(
                $record,
                (string) ($fields['list_method'] ?? 'GET'),
                (string) ($fields['list_path'] ?? '/api/v1/fashion/items'),
                [],
                []
            );
        } catch (\Throwable $e) {
            return ['ok' => false, 'message' => 'Could not reach the Try-On store: '.$e->getMessage(), 'items' => []];
        }
        if (! $response->successful()) {
            return ['ok' => false, 'message' => 'Try-On catalog returned HTTP '.$response->status().'.', 'items' => []];
        }
        $items = $this->extractList($response->json(), (string) ($fields['items_key'] ?? 'auto'));
        $clean = [];
        foreach ($items as $row) {
            if (! is_array($row)) {
                continue;
            }
            $normalized = $this->normalizeRemote($row, $fields);
            if (trim((string) ($normalized['sku'] ?? '')) !== '') {
                $clean[] = $normalized;
            }
        }

        return ['ok' => true, 'message' => 'ok', 'items' => $clean];
    }

    /**
     * @param  list<array<string, mixed>>  $items
     * @return array{created: int, updated: int, skipped: int, remote: int}
     */
    private function applyRemoteItems(Store $store, array $items, bool $dry, bool $syncStock): array
    {
        $created = 0;
        $updated = 0;
        $skipped = 0;
        foreach ($items as $row) {
            $sku = trim((string) ($row['sku'] ?? ''));
            if ($sku === '') {
                $skipped++;

                continue;
            }
            $existing = DB::table('store_items')
                ->where('store_id', $store->id)
                ->where('sku', $sku)
                ->whereNull('deleted_at')
                ->first();
            $details = $this->garmentDetails($row);
            $catId = ! empty($row['category']) ? $this->ensureCategory($store->tenant_id, (string) $row['category']) : null;

            if ($existing) {
                $current = $this->details($existing);
                if (($current['tryon_sync_origin'] ?? '') === 'retail' && ! empty($current['tryon_synced_at'])) {
                    $localStamp = strtotime((string) $existing->updated_at);
                    $remoteStamp = strtotime((string) ($row['updated_at'] ?? ''));
                    if ($remoteStamp && $localStamp && $localStamp > $remoteStamp) {
                        $skipped++;

                        continue;
                    }
                }
                if (! $dry) {
                    $merged = array_merge($current, $details);
                    DB::table('store_items')->where('id', $existing->id)->update([
                        'name_override' => (string) ($row['name'] ?? $existing->name_override),
                        'category_id' => $catId ?: $existing->category_id,
                        'online_visible' => true,
                        'image' => $row['image'] ?? $existing->image,
                        'details' => json_encode($merged),
                        'updated_at' => now(),
                    ]);
                    if (isset($row['price_paise'])) {
                        DB::table('store_item_prices')->where('store_item_id', $existing->id)->whereNull('ends_at')->update([
                            'selling_price_paise' => (int) $row['price_paise'],
                            'mrp_paise' => (int) ($row['mrp_paise'] ?? $row['price_paise']),
                            'updated_at' => now(),
                        ]);
                    }
                    if ($syncStock && isset($row['stock'])) {
                        $this->alignStock($existing->id, (float) $row['stock']);
                    }
                }
                $updated++;
            } else {
                if (! $dry) {
                    $this->addStoreItems->manual($store, [
                        'name' => (string) ($row['name'] ?? $sku),
                        'sku' => $sku,
                        'selling_price_paise' => max(100, (int) ($row['price_paise'] ?? 100)),
                        'mrp_paise' => max(100, (int) ($row['mrp_paise'] ?? $row['price_paise'] ?? 100)),
                        'opening_qty' => $syncStock ? max(0, (float) ($row['stock'] ?? 0)) : 0,
                        'category_id' => $catId,
                        'online_visible' => true,
                        'image' => $row['image'] ?? null,
                        'details' => $details,
                    ]);
                }
                $created++;
            }
        }

        return ['created' => $created, 'updated' => $updated, 'skipped' => $skipped, 'remote' => count($items)];
    }

    /**
     * @return array{ok: bool, message: string, sent: int, remote_upserted: int}
     */
    private function pushLinkedItems(Store $store, array $record, bool $dry): array
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $rows = DB::table('store_items')->where('store_id', $store->id)->whereNull('deleted_at')->get();
        $payload = [];
        foreach ($rows as $item) {
            $details = $this->details($item);
            if (! $this->shouldLink($item, $details, $fields)) {
                continue;
            }
            $payload[] = $this->localPayload($store, $item, $fields);
        }
        if ($payload === []) {
            return ['ok' => true, 'message' => 'No linked apparel to push.', 'sent' => 0, 'remote_upserted' => 0];
        }
        if ($dry) {
            return ['ok' => true, 'message' => 'dry', 'sent' => count($payload), 'remote_upserted' => 0];
        }
        $result = $this->upsertRemote($record, $payload);
        if ($result['ok']) {
            foreach ($rows as $item) {
                $details = $this->details($item);
                if (! $this->shouldLink($item, $details, $fields)) {
                    continue;
                }
                $details['tryon_enabled'] = true;
                $details['is_fashion_item'] = true;
                $details['tryon_synced_at'] = now()->toIso8601String();
                $details['tryon_sync_origin'] = 'retail';
                $details['tryon_garment_id'] = $details['tryon_garment_id'] ?? $item->sku;
                DB::table('store_items')->where('id', $item->id)->update([
                    'details' => json_encode($details),
                    'updated_at' => now(),
                ]);
            }
        }

        return $result + ['sent' => count($payload)];
    }

    /**
     * @param  list<array<string, mixed>>  $items
     * @return array{ok: bool, message: string, remote_upserted: int}
     */
    private function upsertRemote(array $record, array $items): array
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $listKey = (string) ($fields['push_items_key'] ?? 'items');
        if (! in_array($listKey, ['items', 'data', 'products', 'garments'], true)) {
            $listKey = 'items';
        }
        try {
            $response = $this->send(
                $record,
                (string) ($fields['upsert_method'] ?? 'POST'),
                (string) ($fields['upsert_path'] ?? '/api/v1/fashion/items'),
                [],
                [$listKey => $items]
            );
        } catch (\Throwable $e) {
            return ['ok' => false, 'message' => 'Could not push apparel: '.$e->getMessage(), 'remote_upserted' => 0];
        }
        if (! $response->successful()) {
            return ['ok' => false, 'message' => 'Try-On store rejected the apparel push (HTTP '.$response->status().').', 'remote_upserted' => 0];
        }
        $count = (int) ($response->json('upserted') ?? $response->json('data.upserted') ?? count($items));

        return ['ok' => true, 'message' => 'pushed', 'remote_upserted' => $count];
    }

    /**
     * @return array{ok: bool, message: string, remote: array<string, mixed>}
     */
    public function probe(array $fields, array $secret): array
    {
        $apiUrl = rtrim((string) ($fields['api_url'] ?? ''), '/');
        if ($apiUrl === '') {
            return ['ok' => false, 'message' => 'Enter the Try-On API URL first.', 'remote' => []];
        }
        $record = ['fields' => $fields, 'secret' => $secret === [] ? '' : encrypt(json_encode($secret))];
        $start = microtime(true);
        try {
            $response = $this->send($record, 'GET', (string) ($fields['health_path'] ?? '/api/v1/health'), [], [], false);
        } catch (\Throwable $e) {
            return ['ok' => false, 'message' => 'Could not reach Try-On server: '.$e->getMessage(), 'remote' => []];
        }
        $latency = (int) round((microtime(true) - $start) * 1000);
        if (! $response->successful()) {
            return ['ok' => false, 'message' => 'Try-On server returned HTTP '.$response->status().'.', 'remote' => []];
        }
        $json = $response->json();
        $json = is_array($json) ? $json : [];

        return [
            'ok' => true,
            'message' => 'Connected to Try-On Engine ('.$latency.'ms).',
            'remote' => [
                'version' => $json['version'] ?? ($json['data']['version'] ?? null),
                'gpu_status' => $json['gpu_status'] ?? ($json['data']['gpu_status'] ?? null),
                'latency_ms' => $latency,
            ],
        ];
    }

    /**
     * @param  array<string, mixed>  $query
     * @param  array<string, mixed>  $body
     */
    private function send(array $record, string $method, string $path, array $query, array $body, bool $withStore = true): Response
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $apiUrl = rtrim((string) ($fields['api_url'] ?? ''), '/');
        $path = '/'.ltrim($path, '/');
        $storeId = trim((string) ($fields['store_id'] ?? ''));
        $param = trim((string) ($fields['store_id_param'] ?? 'store_id')) ?: 'store_id';
        $where = (string) ($fields['store_id_location'] ?? 'query');
        if ($withStore && $storeId !== '' && $where === 'path') {
            $path = str_replace('{store_id}', rawurlencode($storeId), $path);
        }
        $headers = [];
        if ($withStore && $storeId !== '' && $where === 'header') {
            $headers[$param] = $storeId;
        }
        if ($withStore && $storeId !== '' && $where === 'query') {
            $query[$param] = $storeId;
        }
        $secret = $this->secret($record);
        if ((string) ($fields['auth_mode'] ?? '') === 'query' && ($secret['api_key'] ?? '') !== '') {
            $keyName = trim((string) ($fields['api_key_query'] ?? 'api_key')) ?: 'api_key';
            $query[$keyName] = (string) $secret['api_key'];
        }
        if ($withStore && $storeId !== '' && $where === 'body') {
            $body[$param] = $storeId;
        }
        $pending = $this->client($record)->withHeaders($headers);
        $url = $apiUrl.$path;
        $method = strtoupper($method);

        return match ($method) {
            'POST' => $pending->post($url.($query === [] ? '' : '?'.http_build_query($query)), $body),
            'PUT' => $pending->put($url.($query === [] ? '' : '?'.http_build_query($query)), $body),
            'PATCH' => $pending->patch($url.($query === [] ? '' : '?'.http_build_query($query)), $body),
            'DELETE' => $pending->delete($url.($query === [] ? '' : '?'.http_build_query($query)), $body),
            default => $pending->get($url, $query),
        };
    }

    /** @param  mixed  $json @return list<array<string, mixed>> */
    private function extractList(mixed $json, string $key): array
    {
        if (! is_array($json)) {
            return [];
        }
        if ($key !== 'auto' && $key !== 'root' && is_array($json[$key] ?? null)) {
            return array_values(array_filter($json[$key], 'is_array'));
        }
        if ($key === 'root' && array_is_list($json)) {
            return array_values(array_filter($json, 'is_array'));
        }
        foreach (['data', 'items', 'products', 'garments', 'results'] as $candidate) {
            if (is_array($json[$candidate] ?? null)) {
                $list = $json[$candidate];
                if (isset($list['data']) && is_array($list['data'])) {
                    $list = $list['data'];
                }

                return array_values(array_filter($list, 'is_array'));
            }
        }

        return array_is_list($json) ? array_values(array_filter($json, 'is_array')) : [];
    }

    /**
     * @param  array<string, mixed>  $row
     * @param  array<string, mixed>  $fields
     * @return array<string, mixed>
     */
    private function normalizeRemote(array $row, array $fields): array
    {
        $pick = function (string $mapKey, string $fallback, array $aliases) use ($row, $fields): mixed {
            $wanted = trim((string) ($fields[$mapKey] ?? ''));
            $names = array_values(array_unique(array_filter([$wanted !== '' ? $wanted : $fallback, ...$aliases])));
            foreach ($names as $name) {
                if (array_key_exists($name, $row) && $row[$name] !== null && $row[$name] !== '') {
                    return $row[$name];
                }
            }

            return null;
        };
        $price = $pick('map_price', 'price_paise', ['price_paise', 'price', 'selling_price', 'selling_price_paise']);
        $mrp = $pick('map_mrp', 'mrp_paise', ['mrp_paise', 'mrp', 'compare_at_price']);
        $unit = (string) ($fields['price_unit'] ?? 'paise');
        $toPaise = function (mixed $value) use ($unit): ?int {
            if ($value === null || $value === '' || ! is_numeric($value)) {
                return null;
            }

            return $unit === 'rupees' ? (int) round(((float) $value) * 100) : (int) round((float) $value);
        };

        return [
            'sku' => (string) ($pick('map_sku', 'sku', ['sku', 'code', 'product_code', 'id']) ?? ''),
            'remote_id' => (string) ($pick('map_remote_id', 'remote_id', ['remote_id', 'id', 'garment_id', 'product_id']) ?? ''),
            'name' => (string) ($pick('map_name', 'name', ['name', 'title', 'product_name']) ?? ''),
            'category' => (string) ($pick('map_category', 'category', ['category', 'category_name', 'collection']) ?? ''),
            'price_paise' => $toPaise($price),
            'mrp_paise' => $toPaise($mrp),
            'stock' => $pick('map_stock', 'stock', ['stock', 'quantity', 'qty', 'inventory']),
            'image' => (string) ($pick('map_image', 'image', ['image', 'image_url', 'photo', 'thumbnail']) ?? ''),
            'tryon_cutout_url' => (string) ($pick('map_cutout', 'tryon_cutout_url', ['tryon_cutout_url', 'cutout_url', 'cutout', 'garment_url']) ?? ''),
            'tryon_category' => (string) ($pick('map_tryon_category', 'tryon_category', ['tryon_category', 'garment_type', 'type']) ?? ''),
            'fabric' => (string) ($pick('map_fabric', 'fabric', ['fabric', 'material']) ?? ''),
            'fit_type' => (string) ($pick('map_fit', 'fit_type', ['fit_type', 'fit']) ?? ''),
            'gender' => (string) ($pick('map_gender', 'gender', ['gender', 'audience']) ?? ''),
            'sizes' => $pick('map_sizes', 'sizes', ['sizes', 'size_options']) ?? [],
            'colors' => $pick('map_colors', 'colors', ['colors', 'color_options']) ?? [],
            'updated_at' => (string) ($pick('map_updated_at', 'updated_at', ['updated_at', 'modified_at']) ?? ''),
        ];
    }

    private function client(array $record): PendingRequest
    {
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $apiUrl = trim((string) ($fields['api_url'] ?? ''));
        if ($apiUrl !== '') {
            SafeHttpClient::assertSafeUrl($apiUrl);
        }
        $secret = $this->secret($record);
        $apiKey = (string) ($secret['api_key'] ?? '');
        $mode = (string) ($fields['auth_mode'] ?? 'bearer_and_header');
        $client = Http::withoutRedirecting()->timeout(20)->acceptJson();
        if ($apiKey !== '' && $mode === 'bearer') {
            $client = $client->withToken($apiKey);
        } elseif ($apiKey !== '' && $mode === 'header') {
            $name = trim((string) ($fields['api_key_header'] ?? 'X-API-Key')) ?: 'X-API-Key';
            $client = $client->withHeaders([$name => $apiKey]);
        } elseif ($mode === 'basic') {
            $client = $client->withBasicAuth((string) ($fields['basic_username'] ?? ''), (string) ($secret['basic_password'] ?? $apiKey));
        } elseif ($apiKey !== '' && $mode !== 'none') {
            $client = $client->withHeaders([
                'Authorization' => 'Bearer '.$apiKey,
                'X-API-Key' => $apiKey,
            ]);
        }

        return $client;
    }

    /** @param  array<string, mixed>  $row */
    private function garmentDetails(array $row): array
    {
        return [
            'is_fashion_item' => true,
            'tryon_enabled' => true,
            'tryon_garment_id' => (string) ($row['remote_id'] ?? $row['sku'] ?? ''),
            'tryon_category' => (string) ($row['tryon_category'] ?? 'upper_body'),
            'tryon_cutout_url' => (string) ($row['tryon_cutout_url'] ?? ($row['image'] ?? '')),
            'fabric' => (string) ($row['fabric'] ?? ''),
            'fit_type' => (string) ($row['fit_type'] ?? ''),
            'gender' => (string) ($row['gender'] ?? 'unisex'),
            'sizes' => is_array($row['sizes'] ?? null) ? $row['sizes'] : [],
            'colors' => is_array($row['colors'] ?? null) ? $row['colors'] : [],
            'tryon_synced_at' => now()->toIso8601String(),
            'tryon_sync_origin' => 'tryon',
            'kiosk_visible' => true,
        ];
    }

    /** @param  array<string, mixed>  $fields */
    private function localPayload(Store $store, object $item, array $fields): array
    {
        $details = $this->details($item);
        $price = DB::table('store_item_prices')->where('store_item_id', $item->id)->whereNull('ends_at')->orderByDesc('starts_at')->first();
        $onHand = DB::table('stock_balances')->where('store_item_id', $item->id)->where('store_id', $store->id)->value('on_hand');
        $category = $item->category_id
            ? (string) DB::table('tenant_categories')->where('id', $item->category_id)->value('name')
            : '';

        return [
            'sku' => (string) $item->sku,
            'remote_id' => (string) ($details['tryon_garment_id'] ?? $item->sku),
            'name' => (string) ($item->name_override ?: $item->sku),
            'category' => $category,
            'price_paise' => (int) ($price->selling_price_paise ?? 0),
            'mrp_paise' => (int) ($price->mrp_paise ?? $price->selling_price_paise ?? 0),
            'stock' => (float) ($onHand ?? 0),
            'image' => (string) ($item->image ?: ($item->image_url ?? '')),
            'tryon_category' => (string) ($details['tryon_category'] ?? $this->guessCategory((string) ($item->name_override ?? ''))),
            'tryon_cutout_url' => (string) ($details['tryon_cutout_url'] ?? ($item->image ?: '')),
            'fabric' => (string) ($details['fabric'] ?? ''),
            'fit_type' => (string) ($details['fit_type'] ?? ''),
            'gender' => (string) ($details['gender'] ?? 'unisex'),
            'sizes' => $details['sizes'] ?? [],
            'colors' => $details['colors'] ?? [],
            'updated_at' => (string) $item->updated_at,
            'store_id' => (string) ($fields['store_id'] ?? ''),
        ];
    }

    /** @param  array<string, mixed>  $fields */
    private function shouldLink(object $item, array $details, array $fields): bool
    {
        if (! empty($details['tryon_enabled']) || ! empty($details['is_fashion_item'])) {
            return true;
        }
        if (($fields['auto_link_fashion'] ?? 'true') === 'false') {
            return false;
        }
        $name = strtolower((string) ($item->name_override ?? '').' '.$this->categoryName($item));

        return (bool) preg_match('/shirt|dress|kurti|jeans|trouser|jacket|apparel|fashion|saree|lehenga|hoodie|blouse|skirt|ethnic|gown|tee|t-shirt/', $name);
    }

    private function categoryName(object $item): string
    {
        if (empty($item->category_id)) {
            return '';
        }

        return (string) DB::table('tenant_categories')->where('id', $item->category_id)->value('name');
    }

    private function guessCategory(string $name): string
    {
        $n = strtolower($name);
        if (preg_match('/dress|kurti|gown|saree|lehenga|jumpsuit/', $n)) {
            return 'dress';
        }
        if (preg_match('/jacket|blazer|coat|cardigan/', $n)) {
            return 'outerwear';
        }
        if (preg_match('/jean|trouser|pant|skirt|short/', $n)) {
            return 'lower_body';
        }

        return 'upper_body';
    }

    private function alignStock(string $itemId, float $target): void
    {
        $model = StoreItem::query()->find($itemId);
        if (! $model) {
            return;
        }
        $current = (float) (DB::table('stock_balances')->where('store_item_id', $itemId)->where('store_id', $model->store_id)->value('on_hand') ?? 0);
        $delta = round($target - $current, 3);
        if (abs($delta) < 0.001) {
            return;
        }
        try {
            $this->postStock->post($model, $delta, 'adjustment', null, true);
        } catch (\Throwable) {
            // Price and garment metadata still sync if stock posting is rejected.
        }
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
        DB::table('tenant_categories')->insertOrIgnore([
            'id' => $id,
            'tenant_id' => $tenantId,
            'parent_id' => null,
            'code' => $base.'-'.Str::upper(Str::substr($id, 0, 4)),
            'name' => $name,
            'online_visible' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function details(object $item): array
    {
        $raw = $item->details ?? null;
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : [];
        }

        return [];
    }

    /** @param  array<string, mixed>  $record */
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

    /** @return array<string, mixed> */
    private function record(Store $store): array
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = is_array($settings['integrations'] ?? null) ? $settings['integrations'] : [];

        return is_array($bundle['tryon'] ?? null) ? $bundle['tryon'] : [];
    }

    /** @param  array<string, mixed>  $record */
    private function touchRecord(Store $store, array $record, string $message): void
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $bundle = is_array($settings['integrations'] ?? null) ? $settings['integrations'] : [];
        $record['last_synced_at'] = now()->toIso8601String();
        $record['last_error'] = null;
        $record['status'] = $record['status'] ?? 'connected';
        $remote = is_array($record['remote'] ?? null) ? $record['remote'] : [];
        $remote['last_sync_message'] = $message;
        $record['remote'] = $remote;
        $bundle['tryon'] = $record;
        $settings['integrations'] = $bundle;
        $store->settings = $settings;
        $store->save();
    }

    /** @param  array{created: int, updated: int, skipped: int, remote: int}  $pulled @param  array{sent?: int, remote_upserted?: int}  $pushed */
    private function summary(string $direction, bool $dry, array $pulled, array $pushed): string
    {
        $prefix = $dry ? 'Dry run. ' : '';
        if ($direction === 'pull') {
            return $prefix."Pulled {$pulled['remote']} garments. {$pulled['created']} added, {$pulled['updated']} updated, {$pulled['skipped']} left unchanged.";
        }
        if ($direction === 'push') {
            return $prefix.'Pushed '.($pushed['sent'] ?? 0).' linked apparel items to the Try-On store.';
        }

        return $prefix."Two-way sync: {$pulled['created']} added, {$pulled['updated']} updated from Try-On, ".($pushed['sent'] ?? 0).' retail items pushed.';
    }
}
