<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\LocalizationHelper;
use App\Support\PlatformConfig;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class LocalizationController
{
    /**
     * Curated catalog of Indian & global languages available for quick installation.
     *
     * @var list<array{code: string, name: string, native_name: string, flag: string, direction: string}>
     */
    private const LANGUAGE_CATALOG = [
        ['code' => 'en', 'name' => 'English', 'native_name' => 'English', 'flag' => 'US', 'direction' => 'ltr'],
        ['code' => 'hi', 'name' => 'Hindi', 'native_name' => 'हिन्दी', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'kn', 'name' => 'Kannada', 'native_name' => 'ಕನ್ನಡ', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'ta', 'name' => 'Tamil', 'native_name' => 'தமிழ்', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'te', 'name' => 'Telugu', 'native_name' => 'తెలుగు', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'ml', 'name' => 'Malayalam', 'native_name' => 'മലയാളം', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'mr', 'name' => 'Marathi', 'native_name' => 'मराठी', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'gu', 'name' => 'Gujarati', 'native_name' => 'ગુજરાતી', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'bn', 'name' => 'Bengali', 'native_name' => 'বাংলা', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'pa', 'name' => 'Punjabi', 'native_name' => 'ਪੰਜਾਬੀ', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'or', 'name' => 'Odia', 'native_name' => 'ଓଡ଼ିଆ', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'as', 'name' => 'Assamese', 'native_name' => 'অসমীয়া', 'flag' => 'IN', 'direction' => 'ltr'],
        ['code' => 'ur', 'name' => 'Urdu', 'native_name' => 'اردو', 'flag' => 'IN', 'direction' => 'rtl'],
        ['code' => 'ar', 'name' => 'Arabic', 'native_name' => 'العربية', 'flag' => 'SA', 'direction' => 'rtl'],
        ['code' => 'es', 'name' => 'Spanish', 'native_name' => 'Español', 'flag' => 'ES', 'direction' => 'ltr'],
        ['code' => 'fr', 'name' => 'French', 'native_name' => 'Français', 'flag' => 'FR', 'direction' => 'ltr'],
        ['code' => 'de', 'name' => 'German', 'native_name' => 'Deutsch', 'flag' => 'DE', 'direction' => 'ltr'],
        ['code' => 'pt', 'name' => 'Portuguese', 'native_name' => 'Português', 'flag' => 'PT', 'direction' => 'ltr'],
        ['code' => 'it', 'name' => 'Italian', 'native_name' => 'Italiano', 'flag' => 'IT', 'direction' => 'ltr'],
        ['code' => 'nl', 'name' => 'Dutch', 'native_name' => 'Nederlands', 'flag' => 'NL', 'direction' => 'ltr'],
        ['code' => 'tr', 'name' => 'Turkish', 'native_name' => 'Türkçe', 'flag' => 'TR', 'direction' => 'ltr'],
        ['code' => 'ru', 'name' => 'Russian', 'native_name' => 'Русский', 'flag' => 'RU', 'direction' => 'ltr'],
        ['code' => 'zh', 'name' => 'Chinese (Simplified)', 'native_name' => '中文', 'flag' => 'CN', 'direction' => 'ltr'],
        ['code' => 'ja', 'name' => 'Japanese', 'native_name' => '日本語', 'flag' => 'JP', 'direction' => 'ltr'],
        ['code' => 'ko', 'name' => 'Korean', 'native_name' => '한국어', 'flag' => 'KR', 'direction' => 'ltr'],
        ['code' => 'th', 'name' => 'Thai', 'native_name' => 'ไทย', 'flag' => 'TH', 'direction' => 'ltr'],
        ['code' => 'vi', 'name' => 'Vietnamese', 'native_name' => 'Tiếng Việt', 'flag' => 'VN', 'direction' => 'ltr'],
        ['code' => 'id', 'name' => 'Indonesian', 'native_name' => 'Bahasa Indonesia', 'flag' => 'ID', 'direction' => 'ltr'],
        ['code' => 'ms', 'name' => 'Malay', 'native_name' => 'Bahasa Melayu', 'flag' => 'MY', 'direction' => 'ltr'],
        ['code' => 'he', 'name' => 'Hebrew', 'native_name' => 'עברית', 'flag' => 'IL', 'direction' => 'rtl'],
        ['code' => 'fa', 'name' => 'Persian', 'native_name' => 'فارسی', 'flag' => 'IR', 'direction' => 'rtl'],
    ];

    /**
     * GET /api/v1/public/localization
     */
    public function publicCatalog(): JsonResponse
    {
        return ApiResponse::ok([
            'currencies' => LocalizationHelper::activeCurrencies(),
            'default_currency' => LocalizationHelper::defaultCurrency(),
            'languages' => LocalizationHelper::activeLanguages(),
            'default_language' => LocalizationHelper::defaultLanguage(),
        ]);
    }

    /**
     * GET /api/v1/platform/currencies
     */
    public function indexCurrencies(): JsonResponse
    {
        $rows = DB::table('platform_currencies')
            ->orderByDesc('is_default')
            ->orderBy('sort_order')
            ->orderBy('code')
            ->get()
            ->map(fn (object $r): array => LocalizationHelper::presentCurrency($r))
            ->values();

        $default = $rows->firstWhere('is_default', true) ?? $rows->first() ?? LocalizationHelper::fallbackCurrency();

        return ApiResponse::ok([
            'currencies' => $rows,
            'default_currency' => $default,
            'stats' => [
                'total' => $rows->count(),
                'active' => $rows->where('is_active', true)->count(),
                'default_code' => $default['code'] ?? 'INR',
            ],
        ]);
    }

    /**
     * POST /api/v1/platform/currencies
     */
    public function storeCurrency(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'max:10', 'regex:/^[A-Za-z]{2,10}$/'],
            'name' => ['required', 'string', 'max:80'],
            'symbol' => ['required', 'string', 'max:16'],
            'position' => ['nullable', 'in:left,right'],
            'decimals' => ['nullable', 'integer', 'min:0', 'max:4'],
            'thousands_separator' => ['nullable', 'string', 'max:4'],
            'decimal_separator' => ['nullable', 'string', 'max:4'],
            'locale' => ['nullable', 'string', 'max:16'],
            'is_default' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'sort_order' => ['nullable', 'integer', 'min:0', 'max:9999'],
        ]);

        $code = strtoupper(trim((string) $data['code']));
        if (DB::table('platform_currencies')->whereRaw('UPPER(code) = ?', [$code])->exists()) {
            return ApiResponse::error('conflict.duplicate', "Currency '{$code}' already exists.", 422);
        }

        $isDefault = (bool) ($data['is_default'] ?? false);
        $isActive = $isDefault ? true : (($data['is_active'] ?? true) !== false);
        $maxSort = (int) DB::table('platform_currencies')->max('sort_order');
        $id = (string) Str::uuid7();
        $now = now();

        DB::transaction(function () use ($id, $code, $data, $isDefault, $isActive, $maxSort, $now): void {
            if ($isDefault) {
                DB::table('platform_currencies')->update(['is_default' => false, 'updated_at' => $now]);
            }

            DB::table('platform_currencies')->insert([
                'id' => $id,
                'code' => $code,
                'name' => trim((string) $data['name']),
                'symbol' => trim((string) $data['symbol']),
                'position' => (string) ($data['position'] ?? 'left'),
                'decimals' => (int) ($data['decimals'] ?? 2),
                'thousands_separator' => (string) ($data['thousands_separator'] ?? ','),
                'decimal_separator' => (string) ($data['decimal_separator'] ?? '.'),
                'locale' => trim((string) ($data['locale'] ?? 'en-US')) ?: 'en-US',
                'is_default' => $isDefault,
                'is_active' => $isActive,
                'sort_order' => isset($data['sort_order']) ? (int) $data['sort_order'] : ($maxSort + 1),
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        });

        if ($isDefault) {
            $this->syncDefaultCurrencyConfig($code);
        }

        AuditLog::write(null, $request->user()?->id, 'platform.currency_created', $code, ['currency_id' => $id, 'is_default' => $isDefault]);

        $created = DB::table('platform_currencies')->where('id', $id)->first();

        return ApiResponse::ok(LocalizationHelper::presentCurrency($created), 201);
    }

    /**
     * PUT /api/v1/platform/currencies/{currency}
     */
    public function updateCurrency(Request $request, string $currency): JsonResponse
    {
        $row = $this->findCurrency($currency);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Currency not found.', 404);
        }

        $data = $request->validate([
            'code' => ['sometimes', 'required', 'string', 'max:10', 'regex:/^[A-Za-z]{2,10}$/'],
            'name' => ['sometimes', 'required', 'string', 'max:80'],
            'symbol' => ['sometimes', 'required', 'string', 'max:16'],
            'position' => ['sometimes', 'in:left,right'],
            'decimals' => ['sometimes', 'integer', 'min:0', 'max:4'],
            'thousands_separator' => ['sometimes', 'string', 'max:4'],
            'decimal_separator' => ['sometimes', 'string', 'max:4'],
            'locale' => ['sometimes', 'string', 'max:16'],
            'is_default' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'sort_order' => ['sometimes', 'integer', 'min:0', 'max:9999'],
        ]);

        $newCode = isset($data['code']) ? strtoupper(trim((string) $data['code'])) : strtoupper((string) $row->code);
        if ($newCode !== strtoupper((string) $row->code)) {
            $dup = DB::table('platform_currencies')
                ->whereRaw('UPPER(code) = ?', [$newCode])
                ->where('id', '!=', $row->id)
                ->exists();
            if ($dup) {
                return ApiResponse::error('conflict.duplicate', "Currency '{$newCode}' already exists.", 422);
            }
        }

        $wantsDefault = array_key_exists('is_default', $data) ? (bool) $data['is_default'] : (bool) $row->is_default;
        $wantsActive = array_key_exists('is_active', $data) ? (bool) $data['is_active'] : (bool) $row->is_active;

        if ((bool) $row->is_default && array_key_exists('is_default', $data) && ! $wantsDefault) {
            return ApiResponse::error('validation.failed', 'Set another currency as default before unsetting the current default.', 422);
        }
        if ($wantsDefault && ! $wantsActive) {
            if (array_key_exists('is_active', $data) && ! $data['is_active']) {
                return ApiResponse::error('validation.failed', 'The default currency cannot be deactivated.', 422);
            }
            $wantsActive = true;
        }
        if ((bool) $row->is_active && ! $wantsActive) {
            $otherActive = DB::table('platform_currencies')
                ->where('id', '!=', $row->id)
                ->where('is_active', true)
                ->count();
            if ($otherActive < 1) {
                return ApiResponse::error('validation.failed', 'At least one active currency must remain enabled.', 422);
            }
        }

        $now = now();
        $patch = [
            'code' => $newCode,
            'is_default' => $wantsDefault,
            'is_active' => $wantsActive,
            'updated_at' => $now,
        ];
        foreach (['name', 'symbol', 'position', 'thousands_separator', 'decimal_separator', 'locale'] as $strField) {
            if (array_key_exists($strField, $data)) {
                $patch[$strField] = trim((string) $data[$strField]);
            }
        }
        if (array_key_exists('decimals', $data)) {
            $patch['decimals'] = (int) $data['decimals'];
        }
        if (array_key_exists('sort_order', $data)) {
            $patch['sort_order'] = (int) $data['sort_order'];
        }

        DB::transaction(function () use ($row, $patch, $wantsDefault, $now): void {
            if ($wantsDefault) {
                DB::table('platform_currencies')
                    ->where('id', '!=', $row->id)
                    ->update(['is_default' => false, 'updated_at' => $now]);
            }
            DB::table('platform_currencies')->where('id', $row->id)->update($patch);
        });

        if ($wantsDefault) {
            $this->syncDefaultCurrencyConfig($newCode);
        }

        AuditLog::write(null, $request->user()?->id, 'platform.currency_updated', $newCode, ['currency_id' => $row->id, 'is_default' => $wantsDefault]);

        $fresh = DB::table('platform_currencies')->where('id', $row->id)->first();

        return ApiResponse::ok(LocalizationHelper::presentCurrency($fresh));
    }

    /**
     * DELETE /api/v1/platform/currencies/{currency}
     */
    public function destroyCurrency(Request $request, string $currency): JsonResponse
    {
        $row = $this->findCurrency($currency);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Currency not found.', 404);
        }
        if ((bool) $row->is_default) {
            return ApiResponse::error('validation.failed', 'Cannot delete the default platform currency. Promote another currency to default first.', 422);
        }
        if ((bool) $row->is_active) {
            $otherActive = DB::table('platform_currencies')
                ->where('id', '!=', $row->id)
                ->where('is_active', true)
                ->count();
            if ($otherActive < 1) {
                return ApiResponse::error('validation.failed', 'Cannot delete the last active platform currency.', 422);
            }
        }

        DB::table('platform_currencies')->where('id', $row->id)->delete();
        AuditLog::write(null, $request->user()?->id, 'platform.currency_deleted', (string) $row->code, ['currency_id' => $row->id]);

        return ApiResponse::ok(['deleted' => true, 'id' => (string) $row->id, 'code' => (string) $row->code]);
    }

    /**
     * GET /api/v1/platform/languages
     */
    public function indexLanguages(): JsonResponse
    {
        $rows = DB::table('platform_languages')
            ->orderByDesc('is_default')
            ->orderBy('sort_order')
            ->orderBy('code')
            ->get()
            ->map(fn (object $r): array => LocalizationHelper::presentLanguage($r))
            ->values();

        $installedCodes = $rows->pluck('code')->map(fn ($c) => strtolower((string) $c))->all();
        $availableCatalog = array_values(array_filter(
            self::LANGUAGE_CATALOG,
            static fn (array $item): bool => ! in_array(strtolower($item['code']), $installedCodes, true)
        ));

        $defaultRow = $rows->firstWhere('is_default', true) ?? $rows->first();

        return ApiResponse::ok([
            'languages' => $rows,
            'available_catalog' => $availableCatalog,
            'stats' => [
                'total' => $rows->count(),
                'active' => $rows->where('is_active', true)->count(),
                'default_code' => $defaultRow['code'] ?? 'en',
                'rtl_count' => $rows->where('direction', 'rtl')->count(),
            ],
        ]);
    }

    /**
     * POST /api/v1/platform/languages
     */
    public function storeLanguage(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'max:16', 'regex:/^[a-z]{2,5}(?:-[A-Za-z]{2,4})?$/'],
            'name' => ['required', 'string', 'max:80'],
            'native_name' => ['required', 'string', 'max:80'],
            'flag' => ['nullable', 'string', 'max:16'],
            'direction' => ['nullable', 'in:ltr,rtl'],
            'is_default' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'translations' => ['nullable', 'array'],
            'sort_order' => ['nullable', 'integer', 'min:0', 'max:9999'],
        ]);

        $code = trim((string) $data['code']);
        if (DB::table('platform_languages')->whereRaw('LOWER(code) = ?', [strtolower($code)])->exists()) {
            return ApiResponse::error('conflict.duplicate', "Language '{$code}' is already installed.", 422);
        }

        $isDefault = (bool) ($data['is_default'] ?? false);
        $isActive = $isDefault ? true : (($data['is_active'] ?? true) !== false);
        $maxSort = (int) DB::table('platform_languages')->max('sort_order');
        $id = (string) Str::uuid7();
        $now = now();
        $translationsJson = isset($data['translations']) && is_array($data['translations'])
            ? json_encode($data['translations'], JSON_UNESCAPED_UNICODE)
            : null;

        DB::transaction(function () use ($id, $code, $data, $isDefault, $isActive, $maxSort, $translationsJson, $now): void {
            if ($isDefault) {
                DB::table('platform_languages')->update(['is_default' => false, 'updated_at' => $now]);
            }

            DB::table('platform_languages')->insert([
                'id' => $id,
                'code' => $code,
                'name' => trim((string) $data['name']),
                'native_name' => trim((string) $data['native_name']),
                'flag' => strtoupper(trim((string) ($data['flag'] ?? 'US'))) ?: 'US',
                'direction' => (string) ($data['direction'] ?? 'ltr'),
                'is_default' => $isDefault,
                'is_active' => $isActive,
                'translations' => $translationsJson,
                'sort_order' => isset($data['sort_order']) ? (int) $data['sort_order'] : ($maxSort + 1),
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        });

        if ($isDefault) {
            $this->syncDefaultLanguageConfig($code);
        }

        AuditLog::write(null, $request->user()?->id, 'platform.language_created', $code, ['language_id' => $id, 'is_default' => $isDefault]);

        $created = DB::table('platform_languages')->where('id', $id)->first();

        return ApiResponse::ok(LocalizationHelper::presentLanguage($created), 201);
    }

    /**
     * PUT /api/v1/platform/languages/{language}
     */
    public function updateLanguage(Request $request, string $language): JsonResponse
    {
        $row = $this->findLanguage($language);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Language not found.', 404);
        }

        $data = $request->validate([
            'code' => ['sometimes', 'required', 'string', 'max:16', 'regex:/^[a-z]{2,5}(?:-[A-Za-z]{2,4})?$/'],
            'name' => ['sometimes', 'required', 'string', 'max:80'],
            'native_name' => ['sometimes', 'required', 'string', 'max:80'],
            'flag' => ['sometimes', 'string', 'max:16'],
            'direction' => ['sometimes', 'in:ltr,rtl'],
            'is_default' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'translations' => ['sometimes', 'nullable', 'array'],
            'sort_order' => ['sometimes', 'integer', 'min:0', 'max:9999'],
        ]);

        $newCode = isset($data['code']) ? trim((string) $data['code']) : (string) $row->code;
        if (strtolower($newCode) !== strtolower((string) $row->code)) {
            $dup = DB::table('platform_languages')
                ->whereRaw('LOWER(code) = ?', [strtolower($newCode)])
                ->where('id', '!=', $row->id)
                ->exists();
            if ($dup) {
                return ApiResponse::error('conflict.duplicate', "Language '{$newCode}' already exists.", 422);
            }
        }

        $wantsDefault = array_key_exists('is_default', $data) ? (bool) $data['is_default'] : (bool) $row->is_default;
        $wantsActive = array_key_exists('is_active', $data) ? (bool) $data['is_active'] : (bool) $row->is_active;

        if ((bool) $row->is_default && array_key_exists('is_default', $data) && ! $wantsDefault) {
            return ApiResponse::error('validation.failed', 'Set another language as default before unsetting the current default.', 422);
        }
        if ($wantsDefault && ! $wantsActive) {
            if (array_key_exists('is_active', $data) && ! $data['is_active']) {
                return ApiResponse::error('validation.failed', 'The default language cannot be deactivated.', 422);
            }
            $wantsActive = true;
        }
        if ((bool) $row->is_active && ! $wantsActive) {
            $otherActive = DB::table('platform_languages')
                ->where('id', '!=', $row->id)
                ->where('is_active', true)
                ->count();
            if ($otherActive < 1) {
                return ApiResponse::error('validation.failed', 'At least one active language must remain enabled.', 422);
            }
        }

        $now = now();
        $patch = [
            'code' => $newCode,
            'is_default' => $wantsDefault,
            'is_active' => $wantsActive,
            'updated_at' => $now,
        ];
        if (array_key_exists('name', $data)) {
            $patch['name'] = trim((string) $data['name']);
        }
        if (array_key_exists('native_name', $data)) {
            $patch['native_name'] = trim((string) $data['native_name']);
        }
        if (array_key_exists('flag', $data)) {
            $patch['flag'] = strtoupper(trim((string) $data['flag'])) ?: 'US';
        }
        if (array_key_exists('direction', $data)) {
            $patch['direction'] = (string) $data['direction'];
        }
        if (array_key_exists('sort_order', $data)) {
            $patch['sort_order'] = (int) $data['sort_order'];
        }
        if (array_key_exists('translations', $data)) {
            $patch['translations'] = is_array($data['translations'])
                ? json_encode($data['translations'], JSON_UNESCAPED_UNICODE)
                : null;
        }

        DB::transaction(function () use ($row, $patch, $wantsDefault, $now): void {
            if ($wantsDefault) {
                DB::table('platform_languages')
                    ->where('id', '!=', $row->id)
                    ->update(['is_default' => false, 'updated_at' => $now]);
            }
            DB::table('platform_languages')->where('id', $row->id)->update($patch);
        });

        if ($wantsDefault) {
            $this->syncDefaultLanguageConfig($newCode);
        }

        AuditLog::write(null, $request->user()?->id, 'platform.language_updated', $newCode, ['language_id' => $row->id, 'is_default' => $wantsDefault]);

        $fresh = DB::table('platform_languages')->where('id', $row->id)->first();

        return ApiResponse::ok(LocalizationHelper::presentLanguage($fresh));
    }

    /**
     * DELETE /api/v1/platform/languages/{language}
     */
    public function destroyLanguage(Request $request, string $language): JsonResponse
    {
        $row = $this->findLanguage($language);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Language not found.', 404);
        }
        if ((bool) $row->is_default) {
            return ApiResponse::error('validation.failed', 'Cannot delete the default platform language. Set another language as default first.', 422);
        }
        if ((bool) $row->is_active) {
            $otherActive = DB::table('platform_languages')
                ->where('id', '!=', $row->id)
                ->where('is_active', true)
                ->count();
            if ($otherActive < 1) {
                return ApiResponse::error('validation.failed', 'Cannot delete the last active platform language.', 422);
            }
        }

        DB::table('platform_languages')->where('id', $row->id)->delete();
        AuditLog::write(null, $request->user()?->id, 'platform.language_deleted', (string) $row->code, ['language_id' => $row->id]);

        return ApiResponse::ok(['deleted' => true, 'id' => (string) $row->id, 'code' => (string) $row->code]);
    }

    private function findCurrency(string $idOrCode): ?object
    {
        if (Str::isUuid($idOrCode)) {
            $byId = DB::table('platform_currencies')->where('id', $idOrCode)->first();
            if ($byId) {
                return $byId;
            }
        }

        return DB::table('platform_currencies')->whereRaw('UPPER(code) = ?', [strtoupper(trim($idOrCode))])->first();
    }

    private function findLanguage(string $idOrCode): ?object
    {
        if (Str::isUuid($idOrCode)) {
            $byId = DB::table('platform_languages')->where('id', $idOrCode)->first();
            if ($byId) {
                return $byId;
            }
        }

        return DB::table('platform_languages')->whereRaw('LOWER(code) = ?', [strtolower(trim($idOrCode))])->first();
    }

    private function syncDefaultCurrencyConfig(string $code): void
    {
        $cfg = PlatformConfig::all();
        if (! isset($cfg['general']) || ! is_array($cfg['general'])) {
            $cfg['general'] = [];
        }
        $cfg['general']['default_currency'] = $code;
        PlatformConfig::put($cfg);
    }

    private function syncDefaultLanguageConfig(string $code): void
    {
        $cfg = PlatformConfig::all();
        if (! isset($cfg['languages']) || ! is_array($cfg['languages'])) {
            $cfg['languages'] = [];
        }
        $cfg['languages']['default_language'] = $code;
        PlatformConfig::put($cfg);
    }
}
