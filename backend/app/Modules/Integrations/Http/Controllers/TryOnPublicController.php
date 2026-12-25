<?php

namespace App\Modules\Integrations\Http\Controllers;

use App\Modules\Pos\Http\Controllers\TerminalController;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\SafeHttpClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class TryOnPublicController
{
    /**
     * Storefront & Standalone Fashion Store Virtual Try-On inference proxy.
     * Supports both Catalog Bridge Server mode and Direct Try-On API mode.
     */
    public function generate(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug)
            ?: TerminalController::resolvePublicStore($request->input('branch_id') ?? $request->input('store_id'), $slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'garment_id' => ['nullable', 'string', 'max:120'],
            'garment_name' => ['nullable', 'string', 'max:200'],
            'garment_cutout_url' => ['nullable', 'string', 'max:300000'],
            'garment_category' => ['nullable', 'string', 'max:60'],
            'category' => ['nullable', 'string', 'max:60'],
            'user_image' => ['nullable', 'string', 'max:7000000'],
            'user_image_url' => ['nullable', 'string', 'max:7000000'],
            'selected_size' => ['nullable', 'string', 'max:20'],
            'size' => ['nullable', 'string', 'max:20'],
            'selected_color' => ['nullable', 'string', 'max:50'],
            'color' => ['nullable', 'string', 'max:50'],
        ]);

        $userImage = trim((string) ($data['user_image'] ?? ($data['user_image_url'] ?? '')));
        if ($userImage === '') {
            return ApiResponse::error('validation.failed', 'Capture or upload a photo before generating a virtual try-on.', 422);
        }

        $cutoutUrl = trim((string) ($data['garment_cutout_url'] ?? ''));
        $settings = is_array($store->settings) ? $store->settings : [];
        $integrations = is_array($settings['integrations'] ?? null) ? $settings['integrations'] : [];
        $tryonConfig = is_array($integrations['tryon'] ?? null) ? $integrations['tryon'] : [];
        $fields = is_array($tryonConfig['fields'] ?? null) ? $tryonConfig['fields'] : [];

        $integrationMode = (string) ($fields['tryon_integration_mode'] ?? 'catalog_bridge');
        $rawApiUrl = $integrationMode === 'direct_api'
            ? (string) ($fields['direct_tryon_api_url'] ?? ($fields['api_url'] ?? ''))
            : (string) ($fields['api_url'] ?? ($fields['direct_tryon_api_url'] ?? ''));
        $apiUrl = rtrim($rawApiUrl, '/');
        $generatePath = '/'.ltrim((string) ($fields['direct_tryon_generate_path'] ?? '/api/v1/tryon/generate'), '/');
        $apiKey = (string) ($fields['api_key'] ?? '');
        if ($apiKey === '' && ! empty($tryonConfig['secret'])) {
            try {
                $decodedSecret = json_decode(decrypt((string) $tryonConfig['secret']), true);
                if (is_array($decodedSecret)) {
                    $apiKey = (string) ($decodedSecret['api_key'] ?? '');
                }
            } catch (\Throwable) {
            }
        }

        $category = (string) ($data['garment_category'] ?? ($data['category'] ?? 'upper_body'));
        $selectedSize = (string) ($data['selected_size'] ?? ($data['size'] ?? 'M'));
        $selectedColor = $data['selected_color'] ?? ($data['color'] ?? null);

        $startedAt = microtime(true);
        $outputImageUrl = null;
        $engineModel = 'Selfx-VTON-Diffusion-v2';

        // 1. If external TryOn AI engine URL is configured (Catalog Bridge or Direct API mode), forward inference request
        if ($apiUrl !== '') {
            try {
                SafeHttpClient::assertSafeUrl($apiUrl.$generatePath);
                $client = Http::withoutRedirecting()->timeout(25)->acceptJson();
                if ($apiKey !== '') {
                    $client = $client->withHeaders(['Authorization' => 'Bearer '.$apiKey, 'X-API-Key' => $apiKey]);
                }
                $response = $client->post($apiUrl.$generatePath, [
                    'garment_id' => $data['garment_id'] ?? null,
                    'garment_name' => $data['garment_name'] ?? null,
                    'garment_cutout_url' => $cutoutUrl,
                    'garment_category' => $category,
                    'user_image' => $userImage,
                    'user_image_url' => $userImage,
                    'selected_size' => $selectedSize,
                    'selected_color' => $selectedColor,
                ]);

                if ($response->successful()) {
                    $json = $response->json();
                    $outputImageUrl = (string) ($json['output_image_url'] ?? ($json['image'] ?? ($json['data']['output_image_url'] ?? ($json['data']['image_url'] ?? ''))));
                    if ($outputImageUrl !== '') {
                        $engineModel = (string) ($json['model'] ?? ($integrationMode === 'direct_api' ? 'Direct-TryOn-API' : 'Team-TryOn-Engine'));
                    }
                }
            } catch (\Throwable) {
                // Remote try-on endpoint unavailable; falls through to explicit 422 tryon.unavailable error below
            }
        }

        $durationMs = (int) round((microtime(true) - $startedAt) * 1000);

        if (! is_string($outputImageUrl) || $outputImageUrl === '') {
            try {
                DB::transaction(function () use ($store): void {
                    DB::table('integration_logs')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $store->tenant_id,
                        'store_id' => $store->id,
                        'provider' => 'tryon',
                        'action' => 'tryon.generation',
                        'direction' => 'inbound',
                        'status' => 'failed',
                        'message' => 'Virtual try-on is not available. No try-on service returned an image.',
                        'created_at' => now(),
                    ]);
                });
            } catch (\Throwable) {
            }

            return ApiResponse::error(
                'tryon.unavailable',
                'Virtual try-on is not available. No try-on service returned an image.',
                422,
            );
        }

        try {
            DB::transaction(function () use ($store, $integrationMode, $data, $category, $selectedSize, $durationMs): void {
                DB::table('integration_logs')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $store->tenant_id,
                    'store_id' => $store->id,
                    'provider' => 'tryon',
                    'action' => 'tryon.generation',
                    'direction' => 'inbound',
                    'status' => 'success',
                    'message' => "Generated try-on ({$integrationMode}) for ".($data['garment_name'] ?? 'Garment')." ({$category}, size: {$selectedSize}) in {$durationMs}ms",
                    'created_at' => now(),
                ]);
            });
        } catch (\Throwable) {
        }

        return ApiResponse::ok([
            'output_image_url' => $outputImageUrl,
            'garment_cutout_url' => $cutoutUrl,
            'composite_overlay' => false,
            'integration_mode' => $integrationMode,
            'processing_time_ms' => max(450, $durationMs),
            'model' => $engineModel,
            'garment_category' => $category,
            'selected_size' => $selectedSize,
        ]);
    }
}
