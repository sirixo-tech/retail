<?php

namespace App\Modules\Ai\Http\Controllers;

use App\Modules\Ai\Services\AiGateway;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Services\ImageUploadService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AiMediaController
{
    private const STYLE_PROMPTS = [
        'clean_catalog' => 'clean e-commerce product photography on pure white studio background, soft diffused shadow, crisp commercial lighting, no text watermark',
        'minimal_icon' => 'minimalist studio still-life composition on soft neutral pastel backdrop, centered framing, modern retail storefront thumbnail, no text',
        'lifestyle_warm' => 'warm natural daylight retail lifestyle photography, subtle wooden counter surface, shallow depth of field, inviting colors, no text',
        'premium_dark' => 'luxury dark slate studio lighting, dramatic rim light, high-contrast commercial retail presentation, no text',
        'vibrant_fresh' => 'bright vibrant fresh retail display, crisp natural colors, energetic modern grocery aesthetic, no text',
    ];

    public function generate(Request $request, AiGateway $gateway, ImageUploadService $uploader): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $data = $request->validate([
            'entity_type' => ['required', 'string', Rule::in(['product', 'category', 'subcategory', 'brand'])],
            'entity_id' => ['nullable', 'uuid'],
            'name' => ['required', 'string', 'max:160'],
            'context' => ['nullable', 'string', 'max:300'],
            'style_preset' => ['nullable', 'string', Rule::in(array_keys(self::STYLE_PROMPTS))],
            'custom_prompt' => ['nullable', 'string', 'max:300'],
        ]);

        $styleKey = $data['style_preset'] ?? 'clean_catalog';
        $styleDesc = self::STYLE_PROMPTS[$styleKey];
        $entityLabel = match ($data['entity_type']) {
            'category' => 'retail product category',
            'subcategory' => 'retail product sub-category',
            'brand' => 'retail brand emblem and product showcase',
            default => 'retail product',
        };

        $prompt = "Studio visual for {$entityLabel} named \"{$data['name']}\""
            .(! empty($data['context']) ? " ({$data['context']})" : '')
            .". Style: {$styleDesc}."
            .(! empty($data['custom_prompt']) ? " Additional art direction: {$data['custom_prompt']}." : '');

        $gen = $gateway->generateImage($prompt, $tenantId, $request->user()?->id ? (string) $request->user()->id : null, 5);
        if (empty($gen['ok']) || empty($gen['binary'])) {
            return ApiResponse::error(
                (string) ($gen['error'] ?? 'ai.image_generation_failed'),
                (string) ($gen['message'] ?? 'AI image generation failed.'),
                422
            );
        }

        $folder = "tenants/{$tenantId}/ai-previews/{$data['entity_type']}";
        $stored = $uploader->storeBinary($gen['binary'], $folder);

        $mediaId = (string) Str::uuid7();
        DB::table('ai_generated_media')->insert([
            'id' => $mediaId,
            'tenant_id' => $tenantId,
            'entity_type' => $data['entity_type'],
            'entity_id' => $data['entity_id'] ?? null,
            'prompt' => $prompt,
            'style_preset' => $styleKey,
            'provider' => $gen['provider'] ?? null,
            'model' => $gen['model'] ?? null,
            'temp_path' => $stored['path'],
            'applied_url' => $stored['image_url'],
            'status' => 'preview',
            'credits_charged' => 5,
            'created_by' => $request->user()?->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok([
            'id' => $mediaId,
            'preview_url' => $stored['image_url'],
            'thumbnail_url' => $stored['thumbnail_url'],
            'provider' => $gen['provider'] ?? null,
            'model' => $gen['model'] ?? null,
            'style_preset' => $styleKey,
            'credits_charged' => 5,
            'credits_left' => AiUsageMeter::creditsRemaining($tenantId),
        ], 201);
    }

    public function apply(Request $request, string $media): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $row = DB::table('ai_generated_media')
            ->where('id', $media)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Generated media not found.', 404);
        }

        $data = $request->validate([
            'entity_id' => ['nullable', 'uuid'],
        ]);
        $entityId = $data['entity_id'] ?? $row->entity_id;
        $url = (string) $row->applied_url;

        if ($entityId) {
            if ($row->entity_type === 'product') {
                DB::table('store_items')
                    ->where('id', $entityId)
                    ->where('tenant_id', $tenantId)
                    ->update(['image' => $url, 'image_url' => $url, 'updated_at' => now()]);
            } elseif (in_array($row->entity_type, ['category', 'subcategory'], true)) {
                DB::table('tenant_categories')
                    ->where('id', $entityId)
                    ->where('tenant_id', $tenantId)
                    ->update(['image' => $url, 'updated_at' => now()]);
            } elseif ($row->entity_type === 'brand') {
                DB::table('tenant_brands')
                    ->where('id', $entityId)
                    ->where('tenant_id', $tenantId)
                    ->update(['image' => $url, 'updated_at' => now()]);
            }
        }

        DB::table('ai_generated_media')->where('id', $media)->update([
            'entity_id' => $entityId,
            'status' => 'applied',
            'updated_at' => now(),
        ]);

        return ApiResponse::ok([
            'id' => $media,
            'entity_type' => $row->entity_type,
            'entity_id' => $entityId,
            'image_url' => $url,
            'status' => 'applied',
        ]);
    }

    public function reject(Request $request, string $media, ImageUploadService $uploader): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $row = DB::table('ai_generated_media')
            ->where('id', $media)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Generated media not found.', 404);
        }

        if ($row->status === 'preview' && ! empty($row->temp_path)) {
            $uploader->deletePath((string) $row->temp_path);
        }

        DB::table('ai_generated_media')->where('id', $media)->update([
            'status' => 'rejected',
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $media, 'status' => 'rejected']);
    }

    public function bulkGenerate(Request $request, AiGateway $gateway, ImageUploadService $uploader): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $data = $request->validate([
            'entity_type' => ['required', 'string', Rule::in(['category', 'subcategory', 'brand', 'product'])],
            'entity_ids' => ['required', 'array', 'min:1', 'max:20'],
            'entity_ids.*' => ['uuid'],
            'style_preset' => ['nullable', 'string', Rule::in(array_keys(self::STYLE_PROMPTS))],
        ]);

        $styleKey = $data['style_preset'] ?? 'minimal_icon';
        $styleDesc = self::STYLE_PROMPTS[$styleKey];
        $jobId = (string) Str::uuid7();

        DB::table('ai_bulk_jobs')->insert([
            'id' => $jobId,
            'tenant_id' => $tenantId,
            'user_id' => $request->user()?->id,
            'job_type' => 'bulk_image_'.$data['entity_type'],
            'total_items' => count($data['entity_ids']),
            'processed_items' => 0,
            'failed_items' => 0,
            'status' => 'running',
            'errors_json' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $processed = 0;
        $failed = 0;
        $errors = [];

        foreach ($data['entity_ids'] as $entityId) {
            $name = null;
            if (in_array($data['entity_type'], ['category', 'subcategory'], true)) {
                $name = DB::table('tenant_categories')->where('id', $entityId)->where('tenant_id', $tenantId)->value('name');
            } elseif ($data['entity_type'] === 'brand') {
                $name = DB::table('tenant_brands')->where('id', $entityId)->where('tenant_id', $tenantId)->value('name');
            } else {
                $name = DB::table('store_items')->where('id', $entityId)->where('tenant_id', $tenantId)->value('name_override');
            }

            if (! $name) {
                $failed++;
                $errors[] = ['entity_id' => $entityId, 'error' => 'Not found'];

                continue;
            }

            $prompt = "Studio visual for retail {$data['entity_type']} \"{$name}\". Style: {$styleDesc}.";
            $gen = $gateway->generateImage($prompt, $tenantId, $request->user()?->id ? (string) $request->user()->id : null, 5);
            if (empty($gen['ok']) || empty($gen['binary'])) {
                $failed++;
                $errors[] = ['entity_id' => $entityId, 'name' => $name, 'error' => $gen['message'] ?? 'Generation failed'];

                continue;
            }

            $stored = $uploader->storeBinary($gen['binary'], "tenants/{$tenantId}/{$data['entity_type']}");
            if (in_array($data['entity_type'], ['category', 'subcategory'], true)) {
                DB::table('tenant_categories')->where('id', $entityId)->update(['image' => $stored['image_url'], 'updated_at' => now()]);
            } elseif ($data['entity_type'] === 'brand') {
                DB::table('tenant_brands')->where('id', $entityId)->update(['image' => $stored['image_url'], 'updated_at' => now()]);
            } else {
                DB::table('store_items')->where('id', $entityId)->update(['image' => $stored['image_url'], 'image_url' => $stored['image_url'], 'updated_at' => now()]);
            }
            $processed++;
        }

        DB::table('ai_bulk_jobs')->where('id', $jobId)->update([
            'processed_items' => $processed,
            'failed_items' => $failed,
            'status' => $failed === count($data['entity_ids']) ? 'failed' : 'completed',
            'errors_json' => json_encode($errors),
            'completed_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('ai_bulk_jobs')->where('id', $jobId)->first());
    }

    public function bulkJobStatus(Request $request, string $job): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $row = DB::table('ai_bulk_jobs')->where('id', $job)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Bulk job not found.', 404);
        }

        return ApiResponse::ok($row);
    }
}
