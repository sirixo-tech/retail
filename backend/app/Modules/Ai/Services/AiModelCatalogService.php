<?php

declare(strict_types=1);

namespace App\Modules\Ai\Services;

use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Central AI Model Registry, Safety Validator, Retirement Auto-Upgrader,
 * and Live Provider `/models` Discovery Service (Master Plan v19).
 */
class AiModelCatalogService
{
    /**
     * Retired / EOL provider model IDs mapped to their 2026 live replacements.
     *
     * @var array<string, string>
     */
    public const RETIRED_REPLACEMENTS = [
        // Google Gemini text/vision retired models
        'gemini-2.0-flash' => 'gemini-3.8-flash',
        'gemini-2.0-flash-exp' => 'gemini-3.8-flash',
        'gemini-2.0-flash-lite' => 'gemini-3.8-flash',
        'gemini-1.5-flash' => 'gemini-3.8-flash',
        'gemini-1.5-flash-8b' => 'gemini-3.8-flash',
        'gemini-1.5-pro' => 'gemini-3.8-flash',
        // Google Gemini / Imagen retired image models
        'gemini-2.0-flash-preview-image-generation' => 'gemini-3.1-flash-image',
        'imagen-3.0-generate-002' => 'gemini-3.1-flash-image',
        'imagen-3.0-generate-001' => 'gemini-3.1-flash-image',
        'imagen-3.0-fast-generate-001' => 'gemini-3.1-flash-image',
        // Anthropic Claude 3.x retired models
        'claude-3-5-sonnet-20241022' => 'claude-sonnet-4-5',
        'claude-3-5-sonnet-20240620' => 'claude-sonnet-4-5',
        'claude-3-sonnet-20240229' => 'claude-sonnet-4-5',
        'claude-3-opus-20240229' => 'claude-sonnet-4-5',
        'claude-3-5-haiku-20241022' => 'claude-haiku-4-5',
        'claude-3-haiku-20240307' => 'claude-haiku-4-5',
        // Groq retired models
        'mixtral-8x7b-32768' => 'llama-3.3-70b-versatile',
        'llama3-70b-8192' => 'llama-3.3-70b-versatile',
        'llama3-8b-8192' => 'llama-3.3-70b-versatile',
        'gemma2-9b-it' => 'llama-3.3-70b-versatile',
        // OpenAI retired models
        'gpt-3.5-turbo' => 'gpt-4o-mini',
        'gpt-3.5-turbo-0125' => 'gpt-4o-mini',
        'dall-e-2' => 'gpt-image-1',
    ];

    private const CACHE_TTL_SECONDS = 600;

    /**
     * Validate a model identifier against path traversal, whitespace, and URL injection.
     */
    public static function isValidModelId(string $id): bool
    {
        if ($id === '' || str_contains($id, '..') || str_contains($id, '//')) {
            return false;
        }
        if (str_starts_with($id, '/') || str_ends_with($id, '/') || str_starts_with($id, ':') || str_ends_with($id, ':')) {
            return false;
        }

        return preg_match('/^[a-zA-Z0-9._:\/-]{2,120}$/', $id) === 1;
    }

    public static function isDeprecated(string $model): bool
    {
        return isset(self::RETIRED_REPLACEMENTS[strtolower(trim($model))]);
    }

    public static function replacementFor(string $model): ?string
    {
        return self::RETIRED_REPLACEMENTS[strtolower(trim($model))] ?? null;
    }

    public static function defaultModelFor(string $provider, string $capability = 'chat'): string
    {
        return match (strtolower(trim($provider))) {
            'gemini' => $capability === 'image' ? 'gemini-3.1-flash-image' : 'gemini-3.8-flash',
            'openai' => match ($capability) {
                'image' => 'gpt-image-1',
                'vision' => 'gpt-4o',
                default => 'gpt-4o-mini',
            },
            'anthropic' => $capability === 'image' ? '' : 'claude-sonnet-4-5',
            'groq' => match ($capability) {
                'vision' => 'meta-llama/llama-4-scout-17b-16e-instruct',
                'image' => '',
                default => 'llama-3.3-70b-versatile',
            },
            default => 'gemini-3.8-flash',
        };
    }

    /**
     * Check whether a model ID is compatible with a given cloud provider so cross-provider
     * overrides never leak during failover.
     */
    public static function isCompatibleWithProvider(string $provider, string $model): bool
    {
        $p = strtolower(trim($provider));
        $m = strtolower(trim($model));
        if ($m === '' || ! self::isValidModelId($model)) {
            return false;
        }

        return match ($p) {
            'gemini' => str_starts_with($m, 'gemini-')
                || str_starts_with($m, 'imagen-')
                || str_starts_with($m, 'gemma-'),
            'openai' => str_starts_with($m, 'gpt-')
                || str_starts_with($m, 'chatgpt-')
                || str_starts_with($m, 'dall-e-')
                || preg_match('/^o[134]($|-)/', $m) === 1,
            'anthropic' => str_starts_with($m, 'claude-'),
            'groq' => ! str_starts_with($m, 'gemini-')
                && ! str_starts_with($m, 'imagen-')
                && ! str_starts_with($m, 'gpt-')
                && ! str_starts_with($m, 'chatgpt-')
                && ! str_starts_with($m, 'dall-e-')
                && ! str_starts_with($m, 'claude-')
                && preg_match('/^o[134]($|-)/', $m) !== 1,
            default => false,
        };
    }

    /**
     * Resolve a safe active model ID for runtime execution:
     * - Rejects invalid/unsafe model IDs
     * - Auto-upgrades known retired models to their 2026 live replacements
     * - Strips cross-provider mismatched model IDs
     * - Preserves any valid live/future model ID for the target provider
     */
    public static function resolveActiveModel(string $provider, string $model, string $capability = 'chat'): string
    {
        $trimmed = trim($model);
        if ($trimmed === '' || ! self::isValidModelId($trimmed)) {
            return self::defaultModelFor($provider, $capability);
        }

        $replacement = self::replacementFor($trimmed);
        if ($replacement !== null) {
            $trimmed = $replacement;
        }

        if (! self::isCompatibleWithProvider($provider, $trimmed)) {
            return self::defaultModelFor($provider, $capability);
        }

        return $trimmed;
    }

    /**
     * Inspect an AI config array and return actionable warnings for any retired model IDs.
     *
     * @param  array<string, mixed>  $config
     * @return list<array{field: string, model: string, replacement: string, message: string}>
     */
    public static function deprecatedWarningsForConfig(array $config): array
    {
        $fields = [
            'gemini_model',
            'openai_model',
            'anthropic_model',
            'groq_model',
            'vision_model',
            'image_model',
        ];

        $warnings = [];
        foreach ($fields as $field) {
            $val = trim((string) ($config[$field] ?? ''));
            if ($val === '' || ! self::isDeprecated($val)) {
                continue;
            }
            $replacement = self::replacementFor($val) ?? '';
            $warnings[] = [
                'field' => $field,
                'model' => $val,
                'replacement' => $replacement,
                'message' => "Model \"{$val}\" ({$field}) is retired and will automatically run on \"{$replacement}\". Update your AI Settings to use a current model.",
            ];
        }

        return $warnings;
    }

    /**
     * Curated 2026 live model catalog across supported cloud providers.
     *
     * @return array<string, mixed>
     */
    public static function curatedCatalog(?string $provider = null): array
    {
        $catalog = [
            'gemini' => [
                'models' => [
                    'chat' => [
                        ['id' => 'gemini-3.8-flash', 'label' => 'Gemini 3.8 Flash', 'recommended' => true],
                        ['id' => 'gemini-3.5-flash-lite', 'label' => 'Gemini 3.5 Flash-Lite', 'recommended' => false],
                        ['id' => 'gemini-2.5-flash', 'label' => 'Gemini 2.5 Flash', 'recommended' => false],
                        ['id' => 'gemini-2.5-pro', 'label' => 'Gemini 2.5 Pro', 'recommended' => false],
                    ],
                    'vision' => [
                        ['id' => 'gemini-3.8-flash', 'label' => 'Gemini 3.8 Flash', 'recommended' => true],
                        ['id' => 'gemini-3.5-flash-lite', 'label' => 'Gemini 3.5 Flash-Lite', 'recommended' => false],
                        ['id' => 'gemini-2.5-flash', 'label' => 'Gemini 2.5 Flash', 'recommended' => false],
                        ['id' => 'gemini-2.5-pro', 'label' => 'Gemini 2.5 Pro', 'recommended' => false],
                    ],
                    'image' => [
                        ['id' => 'gemini-3.1-flash-image', 'label' => 'Gemini 3.1 Flash Image', 'recommended' => true],
                        ['id' => 'gemini-3-pro-image', 'label' => 'Gemini 3 Pro Image', 'recommended' => false],
                        ['id' => 'gemini-2.5-flash-image', 'label' => 'Gemini 2.5 Flash Image', 'recommended' => false],
                        ['id' => 'imagen-4.0-generate-001', 'label' => 'Imagen 4.0 Generate', 'recommended' => false],
                    ],
                ],
                'recommended' => [
                    'chat' => 'gemini-3.8-flash',
                    'vision' => 'gemini-3.8-flash',
                    'image' => 'gemini-3.1-flash-image',
                ],
            ],
            'openai' => [
                'models' => [
                    'chat' => [
                        ['id' => 'gpt-4o-mini', 'label' => 'GPT-4o mini', 'recommended' => true],
                        ['id' => 'gpt-4o', 'label' => 'GPT-4o', 'recommended' => false],
                        ['id' => 'gpt-4.1-mini', 'label' => 'GPT-4.1 mini', 'recommended' => false],
                        ['id' => 'gpt-4.1', 'label' => 'GPT-4.1', 'recommended' => false],
                        ['id' => 'o4-mini', 'label' => 'o4-mini (Reasoning)', 'recommended' => false],
                    ],
                    'vision' => [
                        ['id' => 'gpt-4o', 'label' => 'GPT-4o', 'recommended' => true],
                        ['id' => 'gpt-4o-mini', 'label' => 'GPT-4o mini', 'recommended' => false],
                        ['id' => 'gpt-4.1', 'label' => 'GPT-4.1', 'recommended' => false],
                    ],
                    'image' => [
                        ['id' => 'gpt-image-1', 'label' => 'GPT Image 1', 'recommended' => true],
                        ['id' => 'dall-e-3', 'label' => 'DALL·E 3', 'recommended' => false],
                    ],
                ],
                'recommended' => [
                    'chat' => 'gpt-4o-mini',
                    'vision' => 'gpt-4o',
                    'image' => 'gpt-image-1',
                ],
            ],
            'anthropic' => [
                'models' => [
                    'chat' => [
                        ['id' => 'claude-sonnet-4-5', 'label' => 'Claude Sonnet 4.5', 'recommended' => true],
                        ['id' => 'claude-haiku-4-5', 'label' => 'Claude Haiku 4.5', 'recommended' => false],
                        ['id' => 'claude-opus-4-5', 'label' => 'Claude Opus 4.5', 'recommended' => false],
                    ],
                    'vision' => [
                        ['id' => 'claude-sonnet-4-5', 'label' => 'Claude Sonnet 4.5', 'recommended' => true],
                        ['id' => 'claude-haiku-4-5', 'label' => 'Claude Haiku 4.5', 'recommended' => false],
                        ['id' => 'claude-opus-4-5', 'label' => 'Claude Opus 4.5', 'recommended' => false],
                    ],
                    'image' => [],
                ],
                'recommended' => [
                    'chat' => 'claude-sonnet-4-5',
                    'vision' => 'claude-sonnet-4-5',
                    'image' => null,
                ],
            ],
            'groq' => [
                'models' => [
                    'chat' => [
                        ['id' => 'llama-3.3-70b-versatile', 'label' => 'Llama 3.3 70B Versatile', 'recommended' => true],
                        ['id' => 'llama-3.1-8b-instant', 'label' => 'Llama 3.1 8B Instant', 'recommended' => false],
                    ],
                    'vision' => [
                        ['id' => 'meta-llama/llama-4-scout-17b-16e-instruct', 'label' => 'Llama 4 Scout 17B Vision', 'recommended' => true],
                    ],
                    'image' => [],
                ],
                'recommended' => [
                    'chat' => 'llama-3.3-70b-versatile',
                    'vision' => 'meta-llama/llama-4-scout-17b-16e-instruct',
                    'image' => null,
                ],
            ],
        ];

        if ($provider !== null) {
            $key = strtolower(trim($provider));

            return $catalog[$key] ?? [
                'models' => ['chat' => [], 'vision' => [], 'image' => []],
                'recommended' => ['chat' => null, 'vision' => null, 'image' => null],
            ];
        }

        return $catalog;
    }

    /**
     * Discover live models from a provider's `/models` endpoint with 10-minute caching,
     * merging recommended metadata and gracefully falling back to the curated catalog.
     *
     * @return array{
     *   provider: string,
     *   source: 'live'|'curated',
     *   fetched_at: string,
     *   models: array{chat: list<array<string, mixed>>, vision: list<array<string, mixed>>, image: list<array<string, mixed>>},
     *   recommended: array{chat: ?string, vision: ?string, image: ?string},
     *   error: ?string
     * }
     */
    public static function discoverModels(string $provider, ?string $apiKey, bool $forceRefresh = false): array
    {
        $p = strtolower(trim($provider));
        $curated = self::curatedCatalog($p);
        $cleanKey = trim((string) ($apiKey ?? ''));

        if (! in_array($p, ['gemini', 'openai', 'anthropic', 'groq'], true)) {
            return [
                'provider' => $p,
                'source' => 'curated',
                'fetched_at' => now()->toIso8601String(),
                'models' => ['chat' => [], 'vision' => [], 'image' => []],
                'recommended' => ['chat' => null, 'vision' => null, 'image' => null],
                'error' => 'Unsupported AI provider.',
            ];
        }

        if ($cleanKey === '' || str_contains($cleanKey, '••••') || str_contains($cleanKey, '****')) {
            return [
                'provider' => $p,
                'source' => 'curated',
                'fetched_at' => now()->toIso8601String(),
                'models' => $curated['models'],
                'recommended' => $curated['recommended'],
                'error' => null,
            ];
        }

        if (app()->environment('testing') && ! self::isHttpFaked()) {
            return [
                'provider' => $p,
                'source' => 'curated',
                'fetched_at' => now()->toIso8601String(),
                'models' => $curated['models'],
                'recommended' => $curated['recommended'],
                'error' => null,
            ];
        }

        $cacheKey = 'ai_models:'.$p.':'.hash('sha256', $cleanKey);
        if ($forceRefresh) {
            Cache::forget($cacheKey);
        } else {
            $cached = Cache::get($cacheKey);
            if (is_array($cached) && isset($cached['models'], $cached['source'])) {
                return $cached;
            }
        }

        try {
            $fetched = match ($p) {
                'gemini' => self::fetchGeminiModels($cleanKey),
                'openai' => self::fetchOpenAiModels($cleanKey),
                'anthropic' => self::fetchAnthropicModels($cleanKey),
                'groq' => self::fetchGroqModels($cleanKey),
            };

            if (! empty($fetched['error'])) {
                return [
                    'provider' => $p,
                    'source' => 'curated',
                    'fetched_at' => now()->toIso8601String(),
                    'models' => $curated['models'],
                    'recommended' => $curated['recommended'],
                    'error' => AiConfigStore::scrubSecrets((string) $fetched['error']),
                ];
            }

            $merged = self::mergeCuratedMetadata($p, $fetched['models'], $curated);
            $hasAny = ! empty($merged['models']['chat']) || ! empty($merged['models']['vision']) || ! empty($merged['models']['image']);

            if (! $hasAny) {
                return [
                    'provider' => $p,
                    'source' => 'curated',
                    'fetched_at' => now()->toIso8601String(),
                    'models' => $curated['models'],
                    'recommended' => $curated['recommended'],
                    'error' => 'Provider returned no compatible active models; showing curated catalog.',
                ];
            }

            $payload = [
                'provider' => $p,
                'source' => 'live',
                'fetched_at' => now()->toIso8601String(),
                'models' => $merged['models'],
                'recommended' => $merged['recommended'],
                'error' => null,
            ];

            Cache::put($cacheKey, $payload, self::CACHE_TTL_SECONDS);

            return $payload;
        } catch (\Throwable $e) {
            $safeErr = AiConfigStore::scrubSecrets($e->getMessage());
            Log::warning('AiModelCatalogService live discovery failed', [
                'provider' => $p,
                'error' => $safeErr,
            ]);

            return [
                'provider' => $p,
                'source' => 'curated',
                'fetched_at' => now()->toIso8601String(),
                'models' => $curated['models'],
                'recommended' => $curated['recommended'],
                'error' => $safeErr,
            ];
        }
    }

    /**
     * Detect whether Laravel Http::fake() stubs are registered (used in testing environment).
     */
    public static function isHttpFaked(): bool
    {
        try {
            $factory = Http::getFacadeRoot();
            $prop = new \ReflectionProperty($factory, 'stubCallbacks');
            $stubs = $prop->getValue($factory);

            return $stubs instanceof Collection && $stubs->isNotEmpty();
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * @return array{models: array{chat: list<array<string, mixed>>, vision: list<array<string, mixed>>, image: list<array<string, mixed>>}, error: ?string}
     */
    private static function fetchGeminiModels(string $apiKey): array
    {
        $res = Http::timeout(10)
            ->withHeaders(['x-goog-api-key' => $apiKey])
            ->get('https://generativelanguage.googleapis.com/v1beta/models', ['pageSize' => 100]);

        if (! $res->successful()) {
            $msg = (string) ($res->json('error.message') ?? ('HTTP '.$res->status()));

            return ['models' => ['chat' => [], 'vision' => [], 'image' => []], 'error' => "Gemini models discovery failed: {$msg}"];
        }

        $chat = [];
        $vision = [];
        $image = [];

        foreach ((array) $res->json('models', []) as $item) {
            if (! is_array($item)) {
                continue;
            }
            $rawName = (string) ($item['name'] ?? '');
            $id = preg_replace('/^models\//', '', $rawName) ?? $rawName;
            if (! self::isValidModelId($id) || self::isDeprecated($id)) {
                continue;
            }

            $lower = strtolower($id);
            if (preg_match('/(embedding|aqa|tts|veo|bison|gecko|learnlm|robotics|computer-use|audio)/i', $lower) === 1) {
                continue;
            }

            $methods = is_array($item['supportedGenerationMethods'] ?? null) ? $item['supportedGenerationMethods'] : [];
            if ($methods !== [] && ! in_array('generateContent', $methods, true) && ! in_array('predict', $methods, true)) {
                continue;
            }

            $label = trim((string) ($item['displayName'] ?? '')) ?: self::humanizeModelId($id);
            $entry = ['id' => $id, 'label' => $label, 'recommended' => false];

            if (str_contains($lower, 'image') || str_starts_with($lower, 'imagen')) {
                $image[] = $entry;
            } elseif (str_starts_with($lower, 'gemini-')) {
                $chat[] = $entry;
                $vision[] = $entry;
            }
        }

        return ['models' => ['chat' => $chat, 'vision' => $vision, 'image' => $image], 'error' => null];
    }

    /**
     * @return array{models: array{chat: list<array<string, mixed>>, vision: list<array<string, mixed>>, image: list<array<string, mixed>>}, error: ?string}
     */
    private static function fetchOpenAiModels(string $apiKey): array
    {
        $res = Http::timeout(10)
            ->withToken($apiKey)
            ->get('https://api.openai.com/v1/models');

        if (! $res->successful()) {
            $msg = (string) ($res->json('error.message') ?? ('HTTP '.$res->status()));

            return ['models' => ['chat' => [], 'vision' => [], 'image' => []], 'error' => "OpenAI models discovery failed: {$msg}"];
        }

        $chat = [];
        $vision = [];
        $image = [];

        foreach ((array) $res->json('data', []) as $item) {
            if (! is_array($item)) {
                continue;
            }
            $id = trim((string) ($item['id'] ?? ''));
            if (! self::isValidModelId($id) || self::isDeprecated($id)) {
                continue;
            }
            $lower = strtolower($id);
            $entry = ['id' => $id, 'label' => self::humanizeModelId($id), 'recommended' => false];

            if (str_starts_with($lower, 'gpt-image') || str_starts_with($lower, 'dall-e-')) {
                $image[] = $entry;

                continue;
            }

            if (preg_match('/(audio|realtime|transcribe|tts|instruct|search|embedding|moderation|whisper|sora|codex)/i', $lower) === 1) {
                continue;
            }

            $isChat = str_starts_with($lower, 'gpt-')
                || str_starts_with($lower, 'chatgpt-')
                || preg_match('/^o[134]($|-)/', $lower) === 1;

            if ($isChat) {
                $chat[] = $entry;
            }

            $isVision = str_starts_with($lower, 'gpt-4o')
                || str_starts_with($lower, 'gpt-4.1')
                || str_starts_with($lower, 'gpt-5')
                || str_starts_with($lower, 'gpt-6')
                || preg_match('/^o[34]($|-)/', $lower) === 1;

            if ($isVision) {
                $vision[] = $entry;
            }
        }

        return ['models' => ['chat' => $chat, 'vision' => $vision, 'image' => $image], 'error' => null];
    }

    /**
     * @return array{models: array{chat: list<array<string, mixed>>, vision: list<array<string, mixed>>, image: list<array<string, mixed>>}, error: ?string}
     */
    private static function fetchAnthropicModels(string $apiKey): array
    {
        $res = Http::timeout(10)
            ->withHeaders([
                'x-api-key' => $apiKey,
                'anthropic-version' => '2023-06-01',
            ])
            ->get('https://api.anthropic.com/v1/models', ['limit' => 100]);

        if (! $res->successful()) {
            $msg = (string) ($res->json('error.message') ?? ('HTTP '.$res->status()));

            return ['models' => ['chat' => [], 'vision' => [], 'image' => []], 'error' => "Anthropic models discovery failed: {$msg}"];
        }

        $chat = [];
        $vision = [];

        foreach ((array) $res->json('data', []) as $item) {
            if (! is_array($item)) {
                continue;
            }
            $id = trim((string) ($item['id'] ?? ''));
            if (! self::isValidModelId($id) || self::isDeprecated($id)) {
                continue;
            }
            if (! str_starts_with(strtolower($id), 'claude-')) {
                continue;
            }
            $label = trim((string) ($item['display_name'] ?? '')) ?: self::humanizeModelId($id);
            $entry = ['id' => $id, 'label' => $label, 'recommended' => false];
            $chat[] = $entry;
            $vision[] = $entry;
        }

        return ['models' => ['chat' => $chat, 'vision' => $vision, 'image' => []], 'error' => null];
    }

    /**
     * @return array{models: array{chat: list<array<string, mixed>>, vision: list<array<string, mixed>>, image: list<array<string, mixed>>}, error: ?string}
     */
    private static function fetchGroqModels(string $apiKey): array
    {
        $res = Http::timeout(10)
            ->withToken($apiKey)
            ->get('https://api.groq.com/openai/v1/models');

        if (! $res->successful()) {
            $msg = (string) ($res->json('error.message') ?? ('HTTP '.$res->status()));

            return ['models' => ['chat' => [], 'vision' => [], 'image' => []], 'error' => "Groq models discovery failed: {$msg}"];
        }

        $chat = [];
        $vision = [];

        foreach ((array) $res->json('data', []) as $item) {
            if (! is_array($item)) {
                continue;
            }
            if (array_key_exists('active', $item) && $item['active'] === false) {
                continue;
            }
            $id = trim((string) ($item['id'] ?? ''));
            if (! self::isValidModelId($id) || self::isDeprecated($id)) {
                continue;
            }
            $lower = strtolower($id);
            if (preg_match('/(whisper|guard|playai|tts|orpheus|safeguard|embedding)/i', $lower) === 1) {
                continue;
            }

            $entry = ['id' => $id, 'label' => self::humanizeModelId($id), 'recommended' => false];
            $chat[] = $entry;

            if (str_contains($lower, 'vision') || str_contains($lower, 'llama-4-scout') || str_contains($lower, 'llama-4-maverick')) {
                $vision[] = $entry;
            }
        }

        return ['models' => ['chat' => $chat, 'vision' => $vision, 'image' => []], 'error' => null];
    }

    /**
     * Deduplicate discovered models, attach curated recommended flags, and sort recommended first.
     *
     * @param  array{chat: list<array<string, mixed>>, vision: list<array<string, mixed>>, image: list<array<string, mixed>>}  $liveModels
     * @param  array<string, mixed>  $curated
     * @return array{models: array{chat: list<array<string, mixed>>, vision: list<array<string, mixed>>, image: list<array<string, mixed>>}, recommended: array{chat: ?string, vision: ?string, image: ?string}}
     */
    private static function mergeCuratedMetadata(string $provider, array $liveModels, array $curated): array
    {
        $curatedRecs = is_array($curated['recommended'] ?? null) ? $curated['recommended'] : [];
        $outModels = ['chat' => [], 'vision' => [], 'image' => []];
        $outRecs = ['chat' => null, 'vision' => null, 'image' => null];

        foreach (['chat', 'vision', 'image'] as $cap) {
            $dedup = [];
            foreach ($liveModels[$cap] ?? [] as $m) {
                $id = (string) ($m['id'] ?? '');
                if ($id === '' || isset($dedup[$id])) {
                    continue;
                }
                $dedup[$id] = [
                    'id' => $id,
                    'label' => (string) ($m['label'] ?? self::humanizeModelId($id)),
                    'recommended' => false,
                ];
            }

            $curatedRecId = isset($curatedRecs[$cap]) && is_string($curatedRecs[$cap]) ? $curatedRecs[$cap] : null;
            $pickedRec = null;

            if ($curatedRecId !== null && isset($dedup[$curatedRecId])) {
                $dedup[$curatedRecId]['recommended'] = true;
                $pickedRec = $curatedRecId;
            } else {
                // Fallback to any curated model present in live results
                foreach ((array) ($curated['models'][$cap] ?? []) as $curatedItem) {
                    $cid = (string) ($curatedItem['id'] ?? '');
                    if ($cid !== '' && isset($dedup[$cid])) {
                        $dedup[$cid]['recommended'] = true;
                        $pickedRec = $cid;
                        break;
                    }
                }
            }

            $list = array_values($dedup);
            usort($list, static function (array $a, array $b): int {
                if ($a['recommended'] !== $b['recommended']) {
                    return $a['recommended'] ? -1 : 1;
                }

                return strcmp((string) $a['id'], (string) $b['id']);
            });

            if ($pickedRec === null && $list !== []) {
                $list[0]['recommended'] = true;
                $pickedRec = (string) $list[0]['id'];
            }

            $outModels[$cap] = $list;
            $outRecs[$cap] = $pickedRec ?? $curatedRecId;
        }

        return [
            'models' => $outModels,
            'recommended' => $outRecs,
        ];
    }

    private static function humanizeModelId(string $id): string
    {
        $clean = str_contains($id, '/') ? substr($id, strrpos($id, '/') + 1) : $id;

        return ucwords(str_replace(['-', '_'], ' ', $clean));
    }
}
