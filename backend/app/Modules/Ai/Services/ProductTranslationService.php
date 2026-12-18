<?php

namespace App\Modules\Ai\Services;

use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\Auth;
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
     * Translate a list of store products into the target language in batches via AiGateway.
     *
     * @param  list<array{id: string, name: string, description?: ?string}>  $items
     * @return array<string, array{name: string, description: string, provider: string}>
     */
    public function translateBatch(array $items, string $targetLanguage, ?string $tenantId = null): array
    {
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
                    'max_tokens' => 2048,
                    'timeout' => 25,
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

            foreach ($payloadItems as $entry) {
                $id = $entry['id'];
                $translated = is_array($decoded[$id] ?? null) ? $decoded[$id] : null;
                $translatedName = trim((string) ($translated['name'] ?? ''));
                $translatedDesc = trim((string) ($translated['description'] ?? ''));

                if ($translatedName !== '') {
                    $results[$id] = [
                        'name' => $translatedName,
                        'description' => $translatedDesc,
                        'provider' => $provider,
                    ];
                }
            }
        }

        return $results;
    }

    /**
     * @return array<string, mixed>
     */
    private function parseJsonObject(string $raw): array
    {
        $clean = trim($raw);
        $clean = preg_replace('/^```(?:json)?\s*|\s*```$/m', '', $clean) ?? $clean;
        $clean = trim($clean);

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
