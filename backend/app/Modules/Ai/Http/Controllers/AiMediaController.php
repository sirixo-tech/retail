<?php

namespace App\Modules\Ai\Http\Controllers;

use App\Modules\Ai\Jobs\RunAiBulkMediaJob;
use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiGateway;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Modules\Plans\Support\Entitlement;
use App\Services\ImageUploadService;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;

class AiMediaController
{
    private const STYLE_PROMPTS = [
        'clean_catalog' => 'clean e-commerce product photography on pure white studio background, soft diffused shadow, crisp commercial lighting, no text watermark',
        'minimal_icon' => 'minimalist studio still-life composition on soft neutral pastel backdrop, centered framing, modern retail storefront thumbnail, no text',
        'lifestyle_warm' => 'warm natural daylight retail lifestyle photography, subtle wooden counter surface, shallow depth of field, inviting colors, no text',
        'premium_dark' => 'luxury dark slate studio lighting, dramatic rim light, high-contrast commercial retail presentation, no text',
        'vibrant_fresh' => 'bright vibrant fresh retail display, crisp natural colors, energetic modern grocery aesthetic, no text',
    ];

    public function generate(Request $request, AiGateway $gateway, ImageUploadService $uploader, Entitlement $entitlement): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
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

        // Pre-flight storage check BEFORE charging 5 AI image credits
        try {
            $entitlement->assertStorage($tenantId, 512 * 1024);
        } catch (RuntimeException) {
            return ApiResponse::error(
                'entitlement.limit_exceeded',
                'Storage quota exceeded. Free up space or upgrade your plan before generating new images.',
                422
            );
        }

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
            $errCode = (string) ($gen['error'] ?? 'ai.image_generation_failed');

            return ApiResponse::error(
                $errCode,
                (string) ($gen['message'] ?? 'AI image generation failed.'),
                $this->mapAiErrorStatus($errCode)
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
        if (! Str::isUuid($media)) {
            return ApiResponse::error('resource.not_found', 'Generated media not found.', 404);
        }

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $row = DB::table('ai_generated_media')
            ->where('id', $media)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Generated media not found.', 404);
        }

        if ($row->status === 'rejected') {
            return ApiResponse::error('conflict.invalid_status', 'Rejected media cannot be applied. Generate a new preview instead.', 422);
        }

        $data = $request->validate([
            'entity_id' => ['nullable', 'uuid'],
        ]);
        $entityId = $data['entity_id'] ?? $row->entity_id;
        $url = (string) $row->applied_url;

        if ($entityId) {
            if (! $this->entityBelongsToTenant((string) $row->entity_type, (string) $entityId, $tenantId)) {
                return ApiResponse::error('resource.not_found', 'Target entity not found for this tenant.', 404);
            }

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

        DB::table('ai_generated_media')
            ->where('id', $media)
            ->where('tenant_id', $tenantId)
            ->update([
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
        if (! Str::isUuid($media)) {
            return ApiResponse::error('resource.not_found', 'Generated media not found.', 404);
        }

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $row = DB::table('ai_generated_media')
            ->where('id', $media)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Generated media not found.', 404);
        }

        if ($row->status === 'preview' && ! empty($row->temp_path)) {
            $mainPath = (string) $row->temp_path;
            $uploader->deletePath($mainPath);
            // Delete sibling thumbnail (`thumb_<uuid>.webp`) alongside main file
            $dir = dirname($mainPath);
            $base = basename($mainPath);
            if ($base !== '' && ! str_starts_with($base, 'thumb_')) {
                $thumbPath = ($dir !== '' && $dir !== '.') ? "{$dir}/thumb_{$base}" : "thumb_{$base}";
                $uploader->deletePath($thumbPath);
            }
        }

        DB::table('ai_generated_media')
            ->where('id', $media)
            ->where('tenant_id', $tenantId)
            ->update([
                'status' => 'rejected',
                'updated_at' => now(),
            ]);

        return ApiResponse::ok(['id' => $media, 'status' => 'rejected']);
    }

    public function bulkGenerate(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $data = $request->validate([
            'entity_type' => ['required', 'string', Rule::in(['category', 'subcategory', 'brand', 'product'])],
            'entity_ids' => ['required', 'array', 'min:1', 'max:20'],
            'entity_ids.*' => ['uuid'],
            'style_preset' => ['nullable', 'string', Rule::in(array_keys(self::STYLE_PROMPTS))],
            'custom_prompt' => ['nullable', 'string', 'max:300'],
        ]);

        if (AiConfigStore::resolveImageProviders() === []) {
            return ApiResponse::error(
                'ai.image_provider_unconfigured',
                'No image-capable Super Admin AI key (Gemini or OpenAI) is configured.',
                503
            );
        }

        $styleKey = (string) ($data['style_preset'] ?? 'minimal_icon');
        $customPrompt = trim((string) ($data['custom_prompt'] ?? ''));
        $entityIds = array_values(array_unique(array_map('strval', $data['entity_ids'])));
        $jobId = (string) Str::uuid7();

        $insert = [
            'id' => $jobId,
            'tenant_id' => $tenantId,
            'user_id' => $request->user()?->id,
            'job_type' => 'bulk_image_'.$data['entity_type'],
            'total_items' => count($entityIds),
            'processed_items' => 0,
            'failed_items' => 0,
            'status' => 'queued',
            'errors_json' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('ai_bulk_jobs', 'results_json')) {
            $insert['results_json'] = json_encode([]);
        }
        DB::table('ai_bulk_jobs')->insert($insert);

        RunAiBulkMediaJob::dispatch(
            jobId: $jobId,
            tenantId: $tenantId,
            userId: $request->user()?->id ? (string) $request->user()->id : null,
            entityType: (string) $data['entity_type'],
            entityIds: $entityIds,
            stylePreset: $styleKey,
            customPrompt: $customPrompt,
        );

        $row = DB::table('ai_bulk_jobs')->where('id', $jobId)->where('tenant_id', $tenantId)->first();

        return ApiResponse::ok($this->presentBulkJob($row), 202);
    }

    public function bulkJobStatus(Request $request, string $job): JsonResponse
    {
        if (! Str::isUuid($job)) {
            return ApiResponse::error('resource.not_found', 'Bulk job not found.', 404);
        }

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $row = DB::table('ai_bulk_jobs')
            ->where('id', $job)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Bulk job not found.', 404);
        }

        return ApiResponse::ok($this->presentBulkJob($row));
    }

    /**
     * @return array<string, mixed>
     */
    public function presentBulkJob(?object $row): array
    {
        if (! $row) {
            return [];
        }

        $errors = is_string($row->errors_json ?? null) ? (json_decode($row->errors_json, true) ?: []) : [];
        $results = isset($row->results_json) && is_string($row->results_json)
            ? (json_decode($row->results_json, true) ?: [])
            : [];

        return [
            'id' => (string) $row->id,
            'job_id' => (string) $row->id,
            'tenant_id' => (string) $row->tenant_id,
            'user_id' => $row->user_id ? (string) $row->user_id : null,
            'job_type' => (string) $row->job_type,
            'total_items' => (int) $row->total_items,
            'processed_items' => (int) $row->processed_items,
            'completed_items' => (int) $row->processed_items,
            'failed_items' => (int) $row->failed_items,
            'status' => (string) $row->status,
            'errors' => $errors,
            'errors_json' => $row->errors_json,
            'results' => $results,
            'poll_url' => "/api/v1/ai/bulk-jobs/{$row->id}",
            'created_at' => $row->created_at,
            'updated_at' => $row->updated_at,
            'completed_at' => $row->completed_at,
        ];
    }

    private function entityBelongsToTenant(string $entityType, string $entityId, string $tenantId): bool
    {
        if ($entityType === 'product') {
            return DB::table('store_items')
                ->where('id', $entityId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
        }
        if (in_array($entityType, ['category', 'subcategory'], true)) {
            return DB::table('tenant_categories')
                ->where('id', $entityId)
                ->where('tenant_id', $tenantId)
                ->exists();
        }
        if ($entityType === 'brand') {
            return DB::table('tenant_brands')
                ->where('id', $entityId)
                ->where('tenant_id', $tenantId)
                ->exists();
        }

        return false;
    }

    private function mapAiErrorStatus(string $errorCode): int
    {
        return match ($errorCode) {
            'ai.credits_exhausted' => 402,
            'ai.daily_limit_exceeded', 'ai.token_budget_exceeded' => 429,
            'ai.disabled', 'module.disabled', 'ai.image_provider_unconfigured' => 503,
            default => 422,
        };
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? ($request->session()->get('tenant_id') ?: '') : '')
            ?: (app(TenantContext::class)->id() ?: '')
            ?: ($request->user()?->tenant_id ?: '')
        );
    }
}
