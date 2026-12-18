<?php

namespace App\Modules\Integrations\Http\Controllers;

use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class InboundIntegrationController
{
    public function __construct(private IntegrationController $integrations) {}

    public function woocommerce(Request $request, string $store): JsonResponse
    {
        $model = Store::query()->find($store);
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $record = $this->record($model, 'woocommerce');
        $secret = (string) ($this->secret($record)['webhook_secret'] ?? '');
        $given = (string) $request->header('X-WC-Webhook-Signature', '');
        $expected = base64_encode(hash_hmac('sha256', $request->getContent(), $secret, true));
        if ($secret === '' || ! hash_equals($expected, $given)) {
            return ApiResponse::error('auth.invalid_signature', 'The WooCommerce signature does not match.', 401);
        }
        $product = $request->json()->all();
        if (($product['sku'] ?? '') === '') {
            return ApiResponse::ok(['ignored' => true]);
        }
        $price = (int) round(((float) ($product['price'] ?? 0)) * 100);
        $counts = $this->integrations->importCatalogRows($model, 'woocommerce', [[
            'remote_id' => (string) ($product['id'] ?? $product['sku']),
            'sku' => (string) $product['sku'],
            'name' => (string) ($product['name'] ?? $product['sku']),
            'price_paise' => $price,
            'mrp_paise' => max($price, (int) round(((float) ($product['regular_price'] ?? $product['price'] ?? 0)) * 100)),
            'stock' => (float) ($product['stock_quantity'] ?? 0),
            'image' => (string) ($product['images'][0]['src'] ?? ''),
        ]]);

        return ApiResponse::ok($counts);
    }

    public function shopify(Request $request, string $store): JsonResponse
    {
        $model = Store::query()->find($store);
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $record = $this->record($model, 'shopify');
        $secret = (string) ($this->secret($record)['webhook_secret'] ?? '');
        $given = (string) $request->header('X-Shopify-Hmac-Sha256', '');
        $expected = base64_encode(hash_hmac('sha256', $request->getContent(), $secret, true));
        if ($secret === '' || ! hash_equals($expected, $given)) {
            return ApiResponse::error('auth.invalid_signature', 'The Shopify signature does not match.', 401);
        }
        $product = $request->json()->all();
        $rows = [];
        foreach ($product['variants'] ?? [] as $variant) {
            if (! is_array($variant) || ($variant['sku'] ?? '') === '') {
                continue;
            }
            $price = (int) round(((float) ($variant['price'] ?? 0)) * 100);
            $rows[] = [
                'remote_id' => (string) ($variant['id'] ?? $variant['sku']),
                'sku' => (string) $variant['sku'],
                'name' => trim((string) ($product['title'] ?? '').' '.(string) ($variant['title'] ?? '')),
                'price_paise' => $price,
                'mrp_paise' => $price,
                'stock' => (float) ($variant['inventory_quantity'] ?? 0),
                'image' => (string) ($product['image']['src'] ?? ''),
            ];
        }
        if ($rows === []) {
            return ApiResponse::ok(['ignored' => true]);
        }

        return ApiResponse::ok($this->integrations->importCatalogRows($model, 'shopify', $rows));
    }

    /** @return array<string, mixed> */
    private function record(Store $store, string $provider): array
    {
        $bundle = is_array($store->settings['integrations'] ?? null) ? $store->settings['integrations'] : [];

        return is_array($bundle[$provider] ?? null) ? $bundle[$provider] : [];
    }

    /** @return array<string, string> */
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

    private function signatureMatches(Request $request, string $secret, string $header): bool
    {
        if ($secret === '') {
            return false;
        }
        $given = (string) $request->header($header, '');
        $expected = hash_hmac('sha256', $request->getContent(), $secret);

        return hash_equals($expected, $given);
    }
}
