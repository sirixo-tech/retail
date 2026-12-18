<?php

namespace App\Modules\Ai\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Single encrypted source of truth for Super Admin AI configuration.
 * Persists to platform_config_store (with Crypt::encryptString on API keys),
 * caches decrypted settings in-memory/cache for low-latency reads, and keeps
 * platform_settings.ai_enabled synchronized.
 */
class AiConfigStore
{
    private const DB_KEY = 'platform_ai_config_v2';

    private const LEGACY_CACHE_KEY = 'selfx_platform_ai_config';

    private const SECRET_FIELDS = [
        'gemini_api_key',
        'openai_api_key',
        'anthropic_api_key',
        'groq_api_key',
    ];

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
            'active_provider' => 'gemini',
            'gemini_api_key' => (string) config('ai.gemini_api_key', ''),
            'gemini_model' => 'gemini-2.0-flash',
            'openai_api_key' => (string) config('ai.openai_api_key', ''),
            'openai_model' => 'gpt-4o-mini',
            'anthropic_api_key' => (string) config('ai.anthropic_api_key', ''),
            'anthropic_model' => 'claude-3-5-sonnet-20241022',
            'groq_api_key' => (string) config('ai.groq_api_key', ''),
            'groq_model' => 'llama-3.3-70b-versatile',
            'vision_model' => 'gemini-2.0-flash',
            'image_model' => 'imagen-3.0-generate-002',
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
     * Load decrypted platform AI configuration.
     *
     * @return array<string, mixed>
     */
    public static function get(): array
    {
        $defaults = self::defaults();
        $stored = null;

        try {
            if (Schema::hasTable('platform_config_store')) {
                $row = DB::table('platform_config_store')->where('key', self::DB_KEY)->first();
                if ($row && is_string($row->value) && $row->value !== '') {
                    $decoded = json_decode($row->value, true);
                    if (is_array($decoded)) {
                        $stored = self::decryptSecrets($decoded);
                    }
                }
            }
        } catch (\Throwable) {
            // Fall through to legacy cache if DB unavailable
        }

        // One-time transparent migration from legacy Cache::forever('selfx_platform_ai_config')
        if ($stored === null) {
            $legacy = Cache::get(self::LEGACY_CACHE_KEY);
            if (is_array($legacy) && $legacy !== []) {
                $stored = $legacy;
                self::persist($stored);
            }
        }

        $merged = array_merge($defaults, is_array($stored) ? $stored : []);

        // Sync master kill-switch if platform_settings.ai_enabled is explicitly false
        try {
            if (Schema::hasTable('platform_settings')) {
                $row = DB::table('platform_settings')->first();
                if ($row && isset($row->ai_enabled) && ! (bool) $row->ai_enabled) {
                    $merged['ai_enabled'] = false;
                }
            }
        } catch (\Throwable) {
        }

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

        try {
            if (Schema::hasTable('platform_settings')) {
                $enabled = DB::table('platform_settings')->value('ai_enabled');
                if ($enabled !== null && ! (int) $enabled) {
                    return false;
                }
            }
        } catch (\Throwable) {
        }

        return true;
    }

    /**
     * Save validated settings to encrypted DB storage + sync platform_settings.ai_enabled.
     *
     * @param  array<string, mixed>  $incoming
     * @return array<string, mixed>
     */
    public static function update(array $incoming): array
    {
        $current = self::get();

        // Preserve existing secret keys if incoming value is empty or masked
        foreach (self::SECRET_FIELDS as $field) {
            if (! array_key_exists($field, $incoming)) {
                continue;
            }
            $val = trim((string) ($incoming[$field] ?? ''));
            if ($val === '' || str_contains($val, '••••') || str_contains($val, '****')) {
                $incoming[$field] = $current[$field] ?? '';
            } else {
                $incoming[$field] = $val;
            }
        }

        $merged = array_merge($current, $incoming);
        self::persist($merged);

        // Keep platform_settings.ai_enabled synchronized
        if (array_key_exists('ai_enabled', $merged)) {
            self::syncMasterSwitch((bool) $merged['ai_enabled']);
        }

        return $merged;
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
        } catch (\Throwable) {
        }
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
     * Resolve an image-capable Super Admin provider ('gemini' or 'openai').
     * When active_provider is groq/anthropic, falls back to whichever image-capable key is configured.
     *
     * @return array{provider: string, api_key: string, model: string}|null
     */
    public static function resolveImageProvider(): ?array
    {
        $cfg = self::get();
        if (empty($cfg['ai_enabled'])) {
            return null;
        }

        $active = (string) ($cfg['active_provider'] ?? 'gemini');
        $configuredModel = trim((string) ($cfg['image_model'] ?? ''));
        $geminiKey = trim((string) ($cfg['gemini_api_key'] ?? ''));
        $openaiKey = trim((string) ($cfg['openai_api_key'] ?? ''));

        $isOpenAiModel = str_starts_with($configuredModel, 'dall-e') || str_starts_with($configuredModel, 'gpt-image');
        $isGeminiModel = str_starts_with($configuredModel, 'imagen');

        if ($isOpenAiModel) {
            $order = ['openai', 'gemini'];
        } elseif ($isGeminiModel) {
            $order = ['gemini', 'openai'];
        } else {
            $order = $active === 'openai' ? ['openai', 'gemini'] : ['gemini', 'openai'];
        }

        foreach ($order as $candidate) {
            if ($candidate === 'gemini' && $geminiKey !== '' && ! str_contains($geminiKey, '••••')) {
                $model = $isGeminiModel ? $configuredModel : 'imagen-3.0-generate-002';

                return [
                    'provider' => 'gemini',
                    'api_key' => $geminiKey,
                    'model' => $model,
                ];
            }
            if ($candidate === 'openai' && $openaiKey !== '' && ! str_contains($openaiKey, '••••')) {
                $model = $isOpenAiModel ? $configuredModel : 'gpt-image-1';

                return [
                    'provider' => 'openai',
                    'api_key' => $openaiKey,
                    'model' => $model,
                ];
            }
        }

        return null;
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
        } catch (\Throwable) {
        }

        // Remove legacy plaintext cache entry so keys are never left unencrypted in cache
        Cache::forget(self::LEGACY_CACHE_KEY);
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
                } catch (\Throwable) {
                    $data[$field] = '';
                }
            }
        }

        return $data;
    }
}
