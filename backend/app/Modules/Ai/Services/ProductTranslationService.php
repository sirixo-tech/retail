<?php

namespace App\Modules\Ai\Services;

use App\Modules\Catalog\Models\Product;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use RuntimeException;

class ProductTranslationService
{
    public function __construct(private readonly AiGateway $gateway) {}

    /**
     * Translate a single product name and optional description into the target language
     * via the centralized AiGateway (respecting Super Admin AI config, quotas, and usage logs).
     *
     * @return array{name: string, description: string, provider: string}
     */
    public function translateSingle(string $name, ?string $description, string $targetLanguage, ?string $tenantId = null): array
    {
        $rows = $this->translateBatch([
            [
                'id' => 'single',
                'name' => $name,
                'description' => (string) ($description ?? ''),
            ],
        ], $targetLanguage, $tenantId);

        $first = $rows['single'] ?? null;
        if (! $first || trim($first['name']) === '') {
            throw new RuntimeException('AI provider returned an empty translation response.');
        }

        return [
            'name' => $first['name'],
            'description' => $first['description'],
            'provider' => $first['provider'],
        ];
    }

    /**
     * Translate a list of store products into the target language in batches of 15 via AiGateway.
     * Supports an optional `$onChunkTranslated` callback invoked immediately after each chunk so
     * callers can commit chunk-by-chunk transactions without losing paid work if a later chunk fails.
     *
     * @param  list<array{id: string, name: string, description?: ?string}>  $items
     * @param  (callable(array<string, array{name: string, description: string, provider: string}>, string): void)|null  $onChunkTranslated
     * @return array<string, array{name: string, description: string, provider: string}>
     */
    public function translateBatch(
        array $items,
        string $targetLanguage,
        ?string $tenantId = null,
        ?callable $onChunkTranslated = null,
    ): array {
        if ($items === []) {
            return [];
        }

        $target = trim($targetLanguage);
        if ($target === '') {
            throw new RuntimeException('Target language is required.');
        }

        $resolvedTenantId = $tenantId ?: TenantContext::currentId();
        $userId = Auth::id() ? (string) Auth::id() : null;
        $system = 'You are an expert retail catalog translator. Output strictly valid JSON only.';

        $results = [];
        foreach (array_chunk($items, 15) as $chunk) {
            $payloadItems = array_map(fn (array $it) => [
                'id' => (string) $it['id'],
                'name' => trim((string) $it['name']),
                'description' => trim((string) ($it['description'] ?? '')),
            ], $chunk);

            $prompt = "Translate the following retail/grocery product names and descriptions accurately into {$target} "
                .'(use native script and natural retail terminology). '
                ."Return ONLY a raw JSON object where each key is the item 'id' and each value is "
                .'{"name": "<translated product name>", "description": "<translated description or empty string>"}. '
                ."Do not include markdown code fences or commentary.\n\n"
                .AiGateway::wrapUntrustedContext(
                    'translation_items',
                    (string) json_encode($payloadItems, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
                );

            $response = $this->gateway->chat(
                systemPrompt: $system,
                userMessage: $prompt,
                history: [],
                options: [
                    'tenant_id' => $resolvedTenantId,
                    'user_id' => $userId,
                    'feature' => 'product_translation',
                    'credits' => 1,
                    'temperature' => 0.2,
                    'max_tokens' => 2400,
                    'timeout' => 30,
                    'json_mode' => true,
                ],
            );

            if (! empty($response['blocked'])) {
                throw new RuntimeException((string) ($response['message'] ?? 'Monthly AI credit quota exceeded.'));
            }
            if (empty($response['ok'])) {
                $err = (string) ($response['error'] ?? 'ai.translation_failed');
                if ($err === 'ai.disabled') {
                    throw new RuntimeException('AI features are disabled. Enable AI in Super Admin → AI Settings.');
                }
                throw new RuntimeException('No active AI API key is configured or provider failed. Check Super Admin → AI Settings.');
            }

            $rawText = (string) ($response['text'] ?? '');
            $provider = (string) ($response['provider'] ?? 'gemini');
            $decoded = $this->parseJsonObject($rawText);

            $chunkResults = [];
            foreach ($payloadItems as $entry) {
                $id = $entry['id'];
                $translated = is_array($decoded[$id] ?? null) ? $decoded[$id] : null;
                $translatedName = trim((string) ($translated['name'] ?? ''));
                $translatedDesc = trim((string) ($translated['description'] ?? ''));

                if ($translatedName !== '') {
                    $row = [
                        'name' => $translatedName,
                        'description' => $translatedDesc,
                        'provider' => $provider,
                    ];
                    $chunkResults[$id] = $row;
                    $results[$id] = $row;
                }
            }

            if ($onChunkTranslated !== null && $chunkResults !== []) {
                $onChunkTranslated($chunkResults, $provider);
            }
        }

        return $results;
    }

    /**
     * Load tenant store items with resolved names (`COALESCE(name_override, master product name, sku)`)
     * and translate + commit chunk-by-chunk (15 items per DB transaction) so earlier paid chunks
     * are preserved if a later chunk fails.
     *
     * @return array{translated_count: int, skipped_count: int, total_count: int, provider: ?string}
     */
    public function translateAndCommitTenantCatalog(
        string $tenantId,
        string $targetLanguage,
        string $languageCode,
        bool $overwrite = false,
        ?string $storeId = null,
        ?string $categoryId = null,
    ): array {
        $productsTable = (new Product)->getTable();
        $langCode = strtolower(trim($languageCode));

        $query = DB::table('store_items as si')
            ->leftJoin("{$productsTable} as p", 'p.id', '=', 'si.master_product_id')
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at');

        if ($storeId !== null && $storeId !== '') {
            $query->where('si.store_id', $storeId);
        }
        if ($categoryId !== null && $categoryId !== '') {
            $query->where('si.category_id', $categoryId);
        }

        $rows = $query
            ->orderBy('si.sku')
            ->get([
                'si.id',
                'si.sku',
                'si.name_override',
                DB::raw("COALESCE(NULLIF(si.name_override, ''), NULLIF(p.name, ''), si.sku) as resolved_name"),
                'si.details',
                'si.translations',
            ]);

        $toTranslate = [];
        $skipped = 0;
        $rowMeta = [];

        foreach ($rows as $row) {
            $details = is_string($row->details) ? (json_decode($row->details, true) ?: []) : (array) ($row->details ?? []);
            $existingTrans = ! empty($row->translations)
                ? (is_string($row->translations) ? (json_decode($row->translations, true) ?: []) : (array) $row->translations)
                : (is_array($details['translations'] ?? null) ? $details['translations'] : []);

            $hasExisting = ! empty($existingTrans[$langCode]['name']);
            if ($hasExisting && ! $overwrite) {
                $skipped++;

                continue;
            }

            $id = (string) $row->id;
            $toTranslate[] = [
                'id' => $id,
                'name' => trim((string) ($row->resolved_name ?: $row->sku)),
                'description' => (string) ($details['description'] ?? ''),
            ];
            $rowMeta[$id] = [
                'details' => $details,
                'translations' => $existingTrans,
            ];
        }

        if ($toTranslate === []) {
            return [
                'translated_count' => 0,
                'skipped_count' => $skipped,
                'total_count' => $rows->count(),
                'provider' => null,
            ];
        }

        $translatedCount = 0;
        $usedProvider = null;

        $this->translateBatch(
            $toTranslate,
            $targetLanguage,
            $tenantId,
            function (array $chunkResults, string $provider) use ($tenantId, $langCode, $rowMeta, &$translatedCount, &$usedProvider): void {
                DB::transaction(function () use ($chunkResults, $provider, $tenantId, $langCode, $rowMeta, &$translatedCount, &$usedProvider): void {
                    foreach ($chunkResults as $itemId => $tr) {
                        if (! isset($rowMeta[$itemId])) {
                            continue;
                        }
                        $meta = $rowMeta[$itemId];
                        $translations = $meta['translations'];
                        $translations[$langCode] = [
                            'name' => $tr['name'],
                            'description' => $tr['description'],
                        ];
                        $details = $meta['details'];
                        $details['translations'] = $translations;

                        DB::table('store_items')
                            ->where('id', $itemId)
                            ->where('tenant_id', $tenantId)
                            ->update([
                                'translations' => json_encode($translations, JSON_UNESCAPED_UNICODE),
                                'details' => json_encode($details, JSON_UNESCAPED_UNICODE),
                                'updated_at' => now(),
                            ]);

                        $translatedCount++;
                        $usedProvider = $provider;
                    }
                });
            },
        );

        return [
            'translated_count' => $translatedCount,
            'skipped_count' => $skipped,
            'total_count' => $rows->count(),
            'provider' => $usedProvider,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function parseJsonObject(string $raw): array
    {
        $clean = AiGateway::stripMarkdownJsonFences($raw);

        $decoded = json_decode($clean, true);
        if (is_array($decoded)) {
            return $decoded;
        }

        if (preg_match('/\{.*\}/s', $clean, $matches)) {
            $fallback = json_decode($matches[0], true);
            if (is_array($fallback)) {
                return $fallback;
            }
        }

        throw new RuntimeException('AI returned invalid JSON while translating products.');
    }
}
