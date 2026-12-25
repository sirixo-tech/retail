<?php

namespace App\Modules\Ai\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Single encrypted source of truth for Super Admin AI configuration.
 * Persists to platform_config_store (with Crypt::encryptString on API keys),
 * caches encrypted settings (60s) + in-memory decrypted snapshot for low-latency reads,
 * supports key revocation via `clear_keys`, preserves `.env` fallback cleanly, and keeps
 * platform_settings.ai_enabled synchronized.
 */
class AiConfigStore
{
    private const DB_KEY = 'platform_ai_config_v2';

    private const CONFIG_CACHE_KEY = 'selfx_ai_config_v2_cache';

    private const LEGACY_CACHE_KEY = 'selfx_platform_ai_config';

    private const CACHE_TTL_SECONDS = 60;

    private const SECRET_FIELDS = [
        'gemini_api_key',
        'openai_api_key',
        'anthropic_api_key',
        'groq_api_key',
    ];

    private const PROVIDERS = ['gemini', 'openai', 'anthropic', 'groq'];

    /**
     * In-memory decrypted snapshot synchronized with Cache stamp so Cache::flush()
     * or multi-worker updates invalidate stale PHP state automatically.
     *
     * @var array<string, mixed>|null
     */
    private static ?array $memoryCache = null;

    private static ?string $memoryStamp = null;

    /**
     * @return array<string, mixed>
     */
    public static function defaults(): array
    {
        return [
            'ai_enabled' => true,
            'guest_chat_enabled' => true,
            'storefront_ai_enabled' => true,
            'voice_agent_enabled' => true,
            'support_ai_enabled' => true,
            'admin_ai_enabled' => true,
            'fallback_to_local_rag' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => (string) config('ai.gemini_api_key', ''),
            'gemini_model' => 'gemini-3.8-flash',
            'openai_api_key' => (string) config('ai.openai_api_key', ''),
            'openai_model' => 'gpt-4o-mini',
            'anthropic_api_key' => (string) config('ai.anthropic_api_key', ''),
            'anthropic_model' => 'claude-sonnet-4-5',
            'groq_api_key' => (string) config('ai.groq_api_key', ''),
            'groq_model' => 'llama-3.3-70b-versatile',
            'vision_model' => 'gemini-3.8-flash',
            'image_model' => 'gemini-3.1-flash-image',
            'temperature' => 0.3,
            'max_tokens' => 900,
            'per_tenant_daily_limit' => 500,
            'monthly_token_budget' => 10_000_000,
            'credits_per_store' => 200,
            'system_prompt_prefix' => '',
            'custom_endpoint' => '',
        ];
    }

    /**
     * Clear both in-memory static cache and Laravel Cache entry.
     */
    public static function forgetCache(): void
    {
        self::$memoryCache = null;
        self::$memoryStamp = null;
        try {
            Cache::forget(self::CONFIG_CACHE_KEY);
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore::forgetCache failed', ['error' => $e->getMessage()]);
        }
    }

    /**
     * Load decrypted platform AI configuration.
     *
     * @return array<string, mixed>
     */
    public static function get(): array
    {
        // One-time transparent migration from legacy Cache::put('selfx_platform_ai_config', ...)
        try {
            $legacy = Cache::get(self::LEGACY_CACHE_KEY);
            if (is_array($legacy) && $legacy !== []) {
                $existingRaw = self::loadEncryptedFromDb() ?? [];
                $existingDecrypted = self::decryptSecrets($existingRaw);
                $migrated = array_merge($existingDecrypted, $legacy);
                self::persist($migrated);
            }
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore legacy cache check failed', ['error' => $e->getMessage()]);
        }

        $envelope = null;
        try {
            $cached = Cache::get(self::CONFIG_CACHE_KEY);
            if (is_array($cached) && isset($cached['stamp'])) {
                $envelope = $cached;
            }
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore cache read failed', ['error' => $e->getMessage()]);
        }

        if ($envelope !== null && self::$memoryCache !== null && self::$memoryStamp === $envelope['stamp']) {
            return self::$memoryCache;
        }

        if ($envelope === null) {
            $rawEncrypted = self::loadEncryptedFromDb();
            $platformAiEnabled = self::loadPlatformMasterSwitch();
            $stamp = (string) Str::uuid();
            $envelope = [
                'raw' => $rawEncrypted,
                'platform_ai_enabled' => $platformAiEnabled,
                'stamp' => $stamp,
            ];
            try {
                Cache::put(self::CONFIG_CACHE_KEY, $envelope, self::CACHE_TTL_SECONDS);
            } catch (\Throwable $e) {
                Log::warning('AiConfigStore cache write failed', ['error' => $e->getMessage()]);
            }
        }

        $defaults = self::defaults();
        $rawStored = is_array($envelope['raw'] ?? null) ? $envelope['raw'] : null;
        $stored = $rawStored !== null ? self::decryptSecrets($rawStored) : [];
        $clearedMap = is_array($stored['_cleared_keys'] ?? null) ? $stored['_cleared_keys'] : [];
        unset($stored['_cleared_keys']);

        $merged = array_merge($defaults, $stored);

        // Preserve .env fallback (`config('ai.*')`) when DB key is empty AND NOT explicitly cleared via clear_keys
        foreach (self::PROVIDERS as $provider) {
            $field = "{$provider}_api_key";
            $isCleared = ! empty($clearedMap[$provider]);
            if ($isCleared) {
                $merged[$field] = '';
            } elseif (trim((string) ($merged[$field] ?? '')) === '') {
                $merged[$field] = (string) config("ai.{$field}", '');
            }
        }

        // Sync master kill-switch if platform_settings.ai_enabled is explicitly false
        if ($envelope['platform_ai_enabled'] === false) {
            $merged['ai_enabled'] = false;
        }

        self::$memoryCache = $merged;
        self::$memoryStamp = (string) $envelope['stamp'];

        return $merged;
    }

    /**
     * Global platform AI kill-switch check (reads encrypted config + platform_settings.ai_enabled).
     */
    public static function isEnabled(): bool
    {
        $cfg = self::get();
        if (empty($cfg['ai_enabled'])) {
            return false;
        }

        $master = self::loadPlatformMasterSwitch();
        if ($master === false) {
            return false;
        }

        return true;
    }

    /**
     * Save validated settings to encrypted DB storage + sync platform_settings.ai_enabled.
     * Supports `clear_keys` (list of provider names to permanently revoke) and preserves `.env`
     * fallbacks without writing empty strings over them on unrelated saves.
     *
     * @param  array<string, mixed>  $incoming
     * @return array<string, mixed>
     */
    public static function update(array $incoming): array
    {
        $rawStored = self::loadEncryptedFromDb() ?? [];
        $storedDecrypted = self::decryptSecrets($rawStored);
        $clearedMap = is_array($storedDecrypted['_cleared_keys'] ?? null) ? $storedDecrypted['_cleared_keys'] : [];
        unset($storedDecrypted['_cleared_keys']);

        $clearKeys = [];
        if (isset($incoming['clear_keys']) && is_array($incoming['clear_keys'])) {
            foreach ($incoming['clear_keys'] as $p) {
                $norm = strtolower(trim((string) $p));
                if (in_array($norm, self::PROVIDERS, true)) {
                    $clearKeys[] = $norm;
                }
            }
        }
        unset($incoming['clear_keys']);

        // Handle explicit key revocations and secret preservation cleanly
        foreach (self::PROVIDERS as $provider) {
            $field = "{$provider}_api_key";
            if (in_array($provider, $clearKeys, true)) {
                $incoming[$field] = '';
                $clearedMap[$provider] = true;

                continue;
            }

            if (! array_key_exists($field, $incoming)) {
                continue;
            }

            $val = trim((string) ($incoming[$field] ?? ''));
            if ($val === '' || str_contains($val, '••••') || str_contains($val, '****')) {
                // Keep whatever was previously stored in DB (do not overwrite or copy .env secret into DB)
                unset($incoming[$field]);
            } else {
                $incoming[$field] = $val;
                unset($clearedMap[$provider]);
            }
        }

        // Build base persisted document from non-secret defaults + existing DB values + incoming patch
        $nonSecretDefaults = self::defaults();
        foreach (self::SECRET_FIELDS as $sf) {
            $nonSecretDefaults[$sf] = '';
        }

        $toPersist = array_merge($nonSecretDefaults, $storedDecrypted, $incoming);
        if ($clearedMap !== []) {
            $toPersist['_cleared_keys'] = $clearedMap;
        } else {
            unset($toPersist['_cleared_keys']);
        }

        self::persist($toPersist);

        // Keep platform_settings.ai_enabled synchronized
        if (array_key_exists('ai_enabled', $toPersist)) {
            self::syncMasterSwitch((bool) $toPersist['ai_enabled']);
        }

        return self::get();
    }

    public static function syncMasterSwitch(bool $enabled): void
    {
        try {
            if (Schema::hasTable('platform_settings')) {
                $exists = DB::table('platform_settings')->exists();
                if ($exists) {
                    DB::table('platform_settings')->update([
                        'ai_enabled' => $enabled,
                        'updated_at' => now(),
                    ]);
                } else {
                    DB::table('platform_settings')->insert([
                        'id' => (string) Str::uuid7(),
                        'ai_enabled' => $enabled,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore::syncMasterSwitch failed', ['error' => $e->getMessage()]);
        }

        self::forgetCache();
    }

    /**
     * Return safe, masked copy of AI settings (never leaks raw API keys).
     *
     * @return array<string, mixed>
     */
    public static function masked(): array
    {
        $cfg = self::get();
        foreach (self::SECRET_FIELDS as $field) {
            $raw = trim((string) ($cfg[$field] ?? ''));
            $cfg["has_{$field}"] = $raw !== '';
            $cfg[$field] = self::maskKey($raw);
        }

        return $cfg;
    }

    public static function maskKey(string $key): string
    {
        if ($key === '') {
            return '';
        }
        $len = strlen($key);
        if ($len <= 8) {
            return str_repeat('•', $len);
        }

        return substr($key, 0, 4).'••••••••'.substr($key, -4);
    }

    /**
     * Resolve an ordered list of ALL configured image-capable Super Admin providers
     * ('gemini' and/or 'openai') with validated, live model IDs so AiGateway::generateImage()
     * can cleanly fail over from primary to secondary image providers.
     *
     * @param  array<string, mixed>|null  $config
     * @return list<array{provider: string, api_key: string, model: string}>
     */
    public static function resolveImageProviders(?array $config = null): array
    {
        $cfg = $config ?? self::get();
        if (empty($cfg['ai_enabled'])) {
            return [];
        }

        $active = (string) ($cfg['active_provider'] ?? 'gemini');
        $configuredModel = trim((string) ($cfg['image_model'] ?? ''));
        $lowerModel = strtolower($configuredModel);
        $geminiKey = trim((string) ($cfg['gemini_api_key'] ?? ''));
        $openaiKey = trim((string) ($cfg['openai_api_key'] ?? ''));

        $isOpenAiModel = str_starts_with($lowerModel, 'dall-e') || str_starts_with($lowerModel, 'gpt-image');
        $isGeminiModel = str_starts_with($lowerModel, 'imagen')
            || (str_starts_with($lowerModel, 'gemini') && str_contains($lowerModel, 'image'));

        if ($isOpenAiModel) {
            $order = ['openai', 'gemini'];
        } elseif ($isGeminiModel) {
            $order = ['gemini', 'openai'];
        } else {
            $order = $active === 'openai' ? ['openai', 'gemini'] : ['gemini', 'openai'];
        }

        $providers = [];
        foreach ($order as $candidate) {
            if ($candidate === 'gemini' && $geminiKey !== '' && ! str_contains($geminiKey, '••••')) {
                $model = $isGeminiModel
                    ? AiModelCatalogService::resolveActiveModel('gemini', $configuredModel, 'image')
                    : 'gemini-3.1-flash-image';

                $providers[] = [
                    'provider' => 'gemini',
                    'api_key' => $geminiKey,
                    'model' => $model,
                ];
            } elseif ($candidate === 'openai' && $openaiKey !== '' && ! str_contains($openaiKey, '••••')) {
                $model = $isOpenAiModel
                    ? AiModelCatalogService::resolveActiveModel('openai', $configuredModel, 'image')
                    : 'gpt-image-1';

                $providers[] = [
                    'provider' => 'openai',
                    'api_key' => $openaiKey,
                    'model' => $model,
                ];
            }
        }

        return $providers;
    }

    /**
     * Resolve the highest-priority image-capable Super Admin provider ('gemini' or 'openai').
     *
     * @param  array<string, mixed>|null  $config
     * @return array{provider: string, api_key: string, model: string}|null
     */
    public static function resolveImageProvider(?array $config = null): ?array
    {
        return self::resolveImageProviders($config)[0] ?? null;
    }

    /**
     * Scrub any configured API key from error strings before logging or returning.
     */
    public static function scrubSecrets(string $message): string
    {
        $cfg = self::get();
        foreach (self::SECRET_FIELDS as $field) {
            $key = trim((string) ($cfg[$field] ?? ''));
            if ($key !== '' && strlen($key) >= 6) {
                $message = str_replace($key, '[REDACTED]', $message);
            }
        }

        return preg_replace('/([?&]key=)[^&\s]+/i', '$1[REDACTED]', $message) ?? $message;
    }

    /**
     * @return array<string, mixed>|null
     */
    private static function loadEncryptedFromDb(): ?array
    {
        try {
            if (Schema::hasTable('platform_config_store')) {
                $row = DB::table('platform_config_store')->where('key', self::DB_KEY)->first();
                if ($row && is_string($row->value) && $row->value !== '') {
                    $decoded = json_decode($row->value, true);
                    if (is_array($decoded)) {
                        return $decoded;
                    }
                }
            }
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore::loadEncryptedFromDb failed', ['error' => $e->getMessage()]);
        }

        return null;
    }

    private static function loadPlatformMasterSwitch(): ?bool
    {
        try {
            if (Schema::hasTable('platform_settings')) {
                $val = DB::table('platform_settings')->value('ai_enabled');
                if ($val !== null) {
                    return (bool) (int) $val;
                }
            }
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore::loadPlatformMasterSwitch failed', ['error' => $e->getMessage()]);
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $plain
     */
    private static function persist(array $plain): void
    {
        $encrypted = self::encryptSecrets($plain);

        try {
            if (Schema::hasTable('platform_config_store')) {
                DB::table('platform_config_store')->updateOrInsert(
                    ['key' => self::DB_KEY],
                    [
                        'value' => json_encode($encrypted),
                        'updated_at' => now(),
                        'created_at' => now(),
                    ]
                );
            }
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore::persist failed', ['error' => $e->getMessage()]);
        }

        // Remove legacy plaintext cache entry and clear active config caches
        try {
            Cache::forget(self::LEGACY_CACHE_KEY);
        } catch (\Throwable $e) {
            Log::warning('AiConfigStore failed to forget legacy cache key', ['error' => $e->getMessage()]);
        }

        self::forgetCache();
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private static function encryptSecrets(array $data): array
    {
        foreach (self::SECRET_FIELDS as $field) {
            $raw = trim((string) ($data[$field] ?? ''));
            if ($raw !== '' && ! str_starts_with($raw, 'enc:')) {
                $data[$field] = 'enc:'.Crypt::encryptString($raw);
            }
        }

        return $data;
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private static function decryptSecrets(array $data): array
    {
        foreach (self::SECRET_FIELDS as $field) {
            $val = (string) ($data[$field] ?? '');
            if (str_starts_with($val, 'enc:')) {
                try {
                    $data[$field] = Crypt::decryptString(substr($val, 4));
                } catch (\Throwable $e) {
                    Log::warning('AiConfigStore failed to decrypt secret field', [
                        'field' => $field,
                        'error' => $e->getMessage(),
                    ]);
                    $data[$field] = '';
                }
            }
        }

        return $data;
    }
}
