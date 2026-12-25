<?php

declare(strict_types=1);

namespace App\Modules\Ai\Jobs;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiGateway;
use App\Modules\Catalog\Models\Product;
use App\Modules\Plans\Support\Entitlement;
use App\Services\ImageUploadService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use RuntimeException;

/**
 * Queued background worker for AI bulk image generation across products, categories,
 * subcategories, and brands (Master Plan v19 — Q1 Option A).
 */
class RunAiBulkMediaJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 1;

    public int $timeout = 300;

    private const STYLE_PROMPTS = [
        'clean_catalog' => 'clean e-commerce product photography on pure white studio background, soft diffused shadow, crisp commercial lighting, no text watermark',
        'minimal_icon' => 'minimalist studio still-life composition on soft neutral pastel backdrop, centered framing, modern retail storefront thumbnail, no text',
        'lifestyle_warm' => 'warm natural daylight retail lifestyle photography, subtle wooden counter surface, shallow depth of field, inviting colors, no text',
        'premium_dark' => 'luxury dark slate studio lighting, dramatic rim light, high-contrast commercial retail presentation, no text',
        'vibrant_fresh' => 'bright vibrant fresh retail display, crisp natural colors, energetic modern grocery aesthetic, no text',
    ];

    private const ABORT_ERROR_CODES = [
        'ai.credits_exhausted',
        'ai.image_provider_unconfigured',
        'ai.disabled',
        'module.disabled',
        'ai.daily_limit_exceeded',
        'ai.token_budget_exceeded',
    ];

    /**
     * @param  list<string>  $entityIds
     */
    public function __construct(
        public readonly string $jobId,
        public readonly string $tenantId,
        public readonly ?string $userId,
        public readonly string $entityType,
        public readonly array $entityIds,
        public readonly string $stylePreset = 'minimal_icon',
        public readonly string $customPrompt = '',
    ) {}

    public function handle(AiGateway $gateway, ImageUploadService $uploader, Entitlement $entitlement): void
    {
        app(TenantContext::class)->actingAsTenant($this->tenantId, function () use ($gateway, $uploader, $entitlement): void {
            $hasResultsCol = Schema::hasColumn('ai_bulk_jobs', 'results_json');
            $styleDesc = self::STYLE_PROMPTS[$this->stylePreset] ?? self::STYLE_PROMPTS['clean_catalog'];
            $productsTable = (new Product)->getTable();

            $updateJob = function (array $fields) use ($hasResultsCol): void {
                if (! $hasResultsCol) {
                    unset($fields['results_json']);
                }
                $fields['updated_at'] = now();
                DB::table('ai_bulk_jobs')
                    ->where('id', $this->jobId)
                    ->where('tenant_id', $this->tenantId)
                    ->update($fields);
            };

            $updateJob(['status' => 'running']);

            $processed = 0;
            $failed = 0;
            $errors = [];
            $results = [];
            $aborted = false;

            foreach ($this->entityIds as $entityId) {
                $name = $this->resolveEntityName($entityId, $productsTable);

                if ($name === null || $name === '') {
                    $failed++;
                    $errors[] = ['entity_id' => $entityId, 'error' => 'Entity not found'];
                    $results[] = ['entity_id' => $entityId, 'status' => 'failed', 'error' => 'Entity not found'];
                    $updateJob([
                        'processed_items' => $processed,
                        'failed_items' => $failed,
                        'errors_json' => json_encode($errors, JSON_UNESCAPED_UNICODE),
                        'results_json' => json_encode($results, JSON_UNESCAPED_UNICODE),
                    ]);

                    continue;
                }

                // Pre-flight storage check BEFORE charging AI image credits
                try {
                    $entitlement->assertStorage($this->tenantId, 512 * 1024);
                } catch (RuntimeException) {
                    $failed++;
                    $msg = 'Storage quota exceeded. Upgrade plan or free up space before generating more images.';
                    $errors[] = ['entity_id' => $entityId, 'name' => $name, 'code' => 'entitlement.limit_exceeded', 'error' => $msg];
                    $results[] = ['entity_id' => $entityId, 'name' => $name, 'status' => 'failed', 'error' => $msg];
                    $aborted = true;
                    break;
                }

                $entityLabel = match ($this->entityType) {
                    'category' => 'retail product category',
                    'subcategory' => 'retail product sub-category',
                    'brand' => 'retail brand showcase',
                    default => 'retail product',
                };
                $prompt = "Studio visual for {$entityLabel} \"{$name}\". Style: {$styleDesc}."
                    .($this->customPrompt !== '' ? " Additional direction: {$this->customPrompt}." : '');

                $gen = $gateway->generateImage($prompt, $this->tenantId, $this->userId, 5);
                if (empty($gen['ok']) || empty($gen['binary'])) {
                    $errCode = (string) ($gen['error'] ?? 'ai.image_generation_failed');
                    $errMsg = (string) ($gen['message'] ?? 'Image generation failed.');
                    $failed++;
                    $errors[] = ['entity_id' => $entityId, 'name' => $name, 'code' => $errCode, 'error' => $errMsg];
                    $results[] = ['entity_id' => $entityId, 'name' => $name, 'status' => 'failed', 'code' => $errCode, 'error' => $errMsg];

                    if (in_array($errCode, self::ABORT_ERROR_CODES, true)) {
                        $aborted = true;
                        break;
                    }

                    $updateJob([
                        'processed_items' => $processed,
                        'failed_items' => $failed,
                        'errors_json' => json_encode($errors, JSON_UNESCAPED_UNICODE),
                        'results_json' => json_encode($results, JSON_UNESCAPED_UNICODE),
                    ]);

                    continue;
                }

                try {
                    $folder = match ($this->entityType) {
                        'category', 'subcategory' => "tenants/{$this->tenantId}/categories",
                        'brand' => "tenants/{$this->tenantId}/brands",
                        default => "tenants/{$this->tenantId}/products",
                    };
                    $stored = $uploader->storeBinary((string) $gen['binary'], $folder);
                    $this->persistImageUrl($entityId, $stored['image_url']);

                    $processed++;
                    $results[] = [
                        'entity_id' => $entityId,
                        'name' => $name,
                        'status' => 'ok',
                        'image_url' => $stored['image_url'],
                        'thumbnail_url' => $stored['thumbnail_url'] ?? null,
                        'provider' => $gen['provider'] ?? null,
                        'model' => $gen['model'] ?? null,
                    ];
                } catch (\Throwable $e) {
                    $failed++;
                    $safeMsg = AiConfigStore::scrubSecrets($e->getMessage());
                    Log::warning('RunAiBulkMediaJob image storage failed', [
                        'job_id' => $this->jobId,
                        'tenant_id' => $this->tenantId,
                        'entity_id' => $entityId,
                        'error' => $safeMsg,
                    ]);
                    $errors[] = ['entity_id' => $entityId, 'name' => $name, 'error' => 'Failed to store generated image.'];
                    $results[] = ['entity_id' => $entityId, 'name' => $name, 'status' => 'failed', 'error' => 'Failed to store generated image.'];
                }

                $updateJob([
                    'processed_items' => $processed,
                    'failed_items' => $failed,
                    'errors_json' => json_encode($errors, JSON_UNESCAPED_UNICODE),
                    'results_json' => json_encode($results, JSON_UNESCAPED_UNICODE),
                ]);
            }

            $finalStatus = ($processed === 0 && ($failed > 0 || $aborted)) ? 'failed' : 'completed';

            $updateJob([
                'processed_items' => $processed,
                'failed_items' => $failed,
                'status' => $finalStatus,
                'errors_json' => json_encode($errors, JSON_UNESCAPED_UNICODE),
                'results_json' => json_encode($results, JSON_UNESCAPED_UNICODE),
                'completed_at' => now(),
            ]);
        });
    }

    public function failed(\Throwable $e): void
    {
        $safeMsg = AiConfigStore::scrubSecrets($e->getMessage());
        Log::error('RunAiBulkMediaJob crashed', [
            'job_id' => $this->jobId,
            'tenant_id' => $this->tenantId,
            'error' => $safeMsg,
        ]);

        try {
            app(TenantContext::class)->withoutTenantScope(function () use ($safeMsg): void {
                DB::table('ai_bulk_jobs')
                    ->where('id', $this->jobId)
                    ->where('tenant_id', $this->tenantId)
                    ->update([
                        'status' => 'failed',
                        'errors_json' => json_encode([['error' => $safeMsg]]),
                        'completed_at' => now(),
                        'updated_at' => now(),
                    ]);
            });
        } catch (\Throwable) {
        }
    }

    private function resolveEntityName(string $entityId, string $productsTable): ?string
    {
        if (in_array($this->entityType, ['category', 'subcategory'], true)) {
            $name = DB::table('tenant_categories')
                ->where('id', $entityId)
                ->where('tenant_id', $this->tenantId)
                ->value('name');

            return $name !== null ? trim((string) $name) : null;
        }

        if ($this->entityType === 'brand') {
            $name = DB::table('tenant_brands')
                ->where('id', $entityId)
                ->where('tenant_id', $this->tenantId)
                ->value('name');

            return $name !== null ? trim((string) $name) : null;
        }

        $name = DB::table('store_items as si')
            ->leftJoin("{$productsTable} as p", 'p.id', '=', 'si.master_product_id')
            ->where('si.id', $entityId)
            ->where('si.tenant_id', $this->tenantId)
            ->whereNull('si.deleted_at')
            ->selectRaw("COALESCE(NULLIF(si.name_override, ''), NULLIF(p.name, ''), si.sku) as resolved_name")
            ->value('resolved_name');

        return $name !== null ? trim((string) $name) : null;
    }

    private function persistImageUrl(string $entityId, string $imageUrl): void
    {
        if (in_array($this->entityType, ['category', 'subcategory'], true)) {
            DB::table('tenant_categories')
                ->where('id', $entityId)
                ->where('tenant_id', $this->tenantId)
                ->update(['image' => $imageUrl, 'updated_at' => now()]);

            return;
        }

        if ($this->entityType === 'brand') {
            DB::table('tenant_brands')
                ->where('id', $entityId)
                ->where('tenant_id', $this->tenantId)
                ->update(['image' => $imageUrl, 'updated_at' => now()]);

            return;
        }

        DB::table('store_items')
            ->where('id', $entityId)
            ->where('tenant_id', $this->tenantId)
            ->update([
                'image' => $imageUrl,
                'image_url' => $imageUrl,
                'updated_at' => now(),
            ]);
    }
}
