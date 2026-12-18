<?php

namespace App\Support;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class LocalizationHelper
{
    /**
     * Normalize currency strings such as "INR (₹)", "usd", "USD ($)" into an uppercase ISO code.
     */
    public static function normalizeCurrencyCode(mixed $raw): ?string
    {
        if (! is_string($raw)) {
            return null;
        }
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return null;
        }
        if (preg_match('/^([A-Za-z]{2,10})\b/', $trimmed, $m)) {
            return strtoupper($m[1]);
        }
        $alpha = preg_replace('/[^A-Za-z]/', '', $trimmed) ?? '';

        return $alpha !== '' ? strtoupper(substr($alpha, 0, 10)) : null;
    }

    /**
     * @return array<string, mixed>
     */
    public static function fallbackCurrency(): array
    {
        return [
            'id' => null,
            'code' => 'INR',
            'name' => 'Indian Rupee',
            'symbol' => '₹',
            'position' => 'left',
            'decimals' => 2,
            'thousands_separator' => ',',
            'decimal_separator' => '.',
            'locale' => 'en-IN',
            'is_default' => true,
            'is_active' => true,
            'sort_order' => 1,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function fallbackLanguage(): array
    {
        return [
            'id' => null,
            'code' => 'en',
            'name' => 'English',
            'native_name' => 'English',
            'flag' => 'US',
            'direction' => 'ltr',
            'is_default' => true,
            'is_active' => true,
            'translations' => (object) [],
            'sort_order' => 1,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function presentCurrency(object $row): array
    {
        return [
            'id' => (string) $row->id,
            'code' => strtoupper((string) $row->code),
            'name' => (string) $row->name,
            'symbol' => (string) $row->symbol,
            'position' => (string) ($row->position ?: 'left'),
            'decimals' => (int) ($row->decimals ?? 2),
            'thousands_separator' => (string) ($row->thousands_separator ?? ','),
            'decimal_separator' => (string) ($row->decimal_separator ?? '.'),
            'locale' => (string) ($row->locale ?: 'en-IN'),
            'is_default' => (bool) $row->is_default,
            'is_active' => (bool) $row->is_active,
            'sort_order' => (int) ($row->sort_order ?? 0),
            'created_at' => $row->created_at ?? null,
            'updated_at' => $row->updated_at ?? null,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function presentLanguage(object $row): array
    {
        $translations = [];
        if (is_string($row->translations ?? null) && trim($row->translations) !== '') {
            $decoded = json_decode($row->translations, true);
            if (is_array($decoded)) {
                $translations = $decoded;
            }
        } elseif (is_array($row->translations ?? null)) {
            $translations = $row->translations;
        }

        return [
            'id' => (string) $row->id,
            'code' => (string) $row->code,
            'name' => (string) $row->name,
            'native_name' => (string) $row->native_name,
            'flag' => (string) ($row->flag ?: 'US'),
            'direction' => (string) ($row->direction === 'rtl' ? 'rtl' : 'ltr'),
            'is_default' => (bool) $row->is_default,
            'is_active' => (bool) $row->is_active,
            'translations' => $translations,
            'sort_order' => (int) ($row->sort_order ?? 0),
            'created_at' => $row->created_at ?? null,
            'updated_at' => $row->updated_at ?? null,
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    public static function activeCurrencies(): array
    {
        if (! Schema::hasTable('platform_currencies')) {
            return [self::fallbackCurrency()];
        }

        $rows = DB::table('platform_currencies')
            ->where('is_active', true)
            ->orderByDesc('is_default')
            ->orderBy('sort_order')
            ->orderBy('code')
            ->get();

        if ($rows->isEmpty()) {
            return [self::fallbackCurrency()];
        }

        return $rows->map(fn (object $r): array => self::presentCurrency($r))->values()->all();
    }

    /**
     * @return array<string, mixed>
     */
    public static function defaultCurrency(): array
    {
        if (! Schema::hasTable('platform_currencies')) {
            return self::fallbackCurrency();
        }

        $row = DB::table('platform_currencies')
            ->where('is_default', true)
            ->where('is_active', true)
            ->first()
            ?? DB::table('platform_currencies')->where('is_default', true)->first()
            ?? DB::table('platform_currencies')->where('is_active', true)->orderBy('sort_order')->first()
            ?? DB::table('platform_currencies')->orderBy('sort_order')->first();

        return $row ? self::presentCurrency($row) : self::fallbackCurrency();
    }

    /**
     * @return array<string, mixed>
     */
    public static function resolveCurrency(?string $rawCode = null, bool $activeOnly = false): array
    {
        $code = self::normalizeCurrencyCode($rawCode);
        if ($code !== null && Schema::hasTable('platform_currencies')) {
            $query = DB::table('platform_currencies')->whereRaw('UPPER(code) = ?', [$code]);
            if ($activeOnly) {
                $query->where('is_active', true);
            }
            $row = $query->first();
            if ($row) {
                return self::presentCurrency($row);
            }
        }

        return self::defaultCurrency();
    }

    /**
     * @return list<array<string, mixed>>
     */
    public static function activeLanguages(): array
    {
        if (! Schema::hasTable('platform_languages')) {
            return [self::fallbackLanguage()];
        }

        $rows = DB::table('platform_languages')
            ->where('is_active', true)
            ->orderByDesc('is_default')
            ->orderBy('sort_order')
            ->orderBy('code')
            ->get();

        if ($rows->isEmpty()) {
            return [self::fallbackLanguage()];
        }

        return $rows->map(fn (object $r): array => self::presentLanguage($r))->values()->all();
    }

    /**
     * @return array<string, mixed>
     */
    public static function defaultLanguage(): array
    {
        if (! Schema::hasTable('platform_languages')) {
            return self::fallbackLanguage();
        }

        $row = DB::table('platform_languages')
            ->where('is_default', true)
            ->where('is_active', true)
            ->first()
            ?? DB::table('platform_languages')->where('is_default', true)->first()
            ?? DB::table('platform_languages')->where('is_active', true)->orderBy('sort_order')->first()
            ?? DB::table('platform_languages')->orderBy('sort_order')->first();

        return $row ? self::presentLanguage($row) : self::fallbackLanguage();
    }

    /**
     * Format minor currency units (paise/cents) according to currency metadata.
     *
     * @param  array<string, mixed>|null  $currency
     */
    public static function formatAmount(int $minorUnits, ?array $currency = null): string
    {
        $meta = $currency ?? self::defaultCurrency();
        $decimals = max(0, min(4, (int) ($meta['decimals'] ?? 2)));
        $divisor = (int) pow(10, $decimals);
        $value = $divisor > 0 ? ($minorUnits / $divisor) : (float) $minorUnits;

        $decSep = (string) ($meta['decimal_separator'] ?? '.');
        $thouSep = (string) ($meta['thousands_separator'] ?? ',');
        $formattedNum = number_format($value, $decimals, $decSep, $thouSep);
        $symbol = (string) ($meta['symbol'] ?? '₹');
        $pos = (string) ($meta['position'] ?? 'left');

        return $pos === 'right' ? ($formattedNum.' '.$symbol) : ($symbol.$formattedNum);
    }

    /**
     * Resolve effective currency & language settings for a store, strictly intersected
     * with active platform currencies and active platform languages.
     *
     * @return array{
     *   currency: array<string, mixed>,
     *   currency_code: string,
     *   default_language: string,
     *   default_language_meta: array<string, mixed>,
     *   enabled_languages: list<array<string, mixed>>,
     *   enabled_language_codes: list<string>,
     *   show_language_switcher: bool
     * }
     */
    public static function resolveStoreLocalization(Store $store, ?object $tenant = null): array
    {
        $activeCurrencies = self::activeCurrencies();
        $activeCurrenciesByCode = [];
        foreach ($activeCurrencies as $c) {
            $activeCurrenciesByCode[strtoupper((string) $c['code'])] = $c;
        }
        $defaultCurrency = self::defaultCurrency();

        $settings = is_array($store->settings ?? null) ? $store->settings : [];
        $locCfg = is_array($settings['localization'] ?? null) ? $settings['localization'] : [];
        $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
        $onlineCfg = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];

        if ($tenant === null && ! empty($store->tenant_id)) {
            $tenant = DB::table('tenants')->where('id', $store->tenant_id)->first(['id', 'currency']);
        }

        // Resolution priority: stores.settings.localization.currency_code -> tenants.currency -> stores.settings.tenant.currency -> platform default
        $candidates = [
            self::normalizeCurrencyCode($locCfg['currency_code'] ?? null),
            self::normalizeCurrencyCode($tenant->currency ?? null),
            self::normalizeCurrencyCode($tenantCfg['currency'] ?? null),
        ];

        $resolvedCurrency = null;
        foreach ($candidates as $cand) {
            if ($cand !== null && isset($activeCurrenciesByCode[$cand])) {
                $resolvedCurrency = $activeCurrenciesByCode[$cand];
                break;
            }
        }
        if ($resolvedCurrency === null) {
            $resolvedCurrency = $activeCurrenciesByCode[strtoupper((string) $defaultCurrency['code'])] ?? $defaultCurrency;
        }

        // Resolve active platform languages
        $activeLanguages = self::activeLanguages();
        $activeLangsByCode = [];
        foreach ($activeLanguages as $lang) {
            $activeLangsByCode[strtolower((string) $lang['code'])] = $lang;
        }
        $defaultPlatformLang = self::defaultLanguage();
        $defaultPlatformCode = strtolower((string) $defaultPlatformLang['code']);

        // Raw store enabled languages from localization.enabled_languages or legacy online_store.basics.enabledLanguages
        $rawEnabled = null;
        if (array_key_exists('enabled_languages', $locCfg) && is_array($locCfg['enabled_languages'])) {
            $rawEnabled = $locCfg['enabled_languages'];
        } elseif (isset($onlineCfg['basics']['enabledLanguages']) && is_array($onlineCfg['basics']['enabledLanguages'])) {
            $rawEnabled = $onlineCfg['basics']['enabledLanguages'];
        }

        $enabledLanguages = [];
        $seen = [];
        if (is_array($rawEnabled)) {
            foreach ($rawEnabled as $entry) {
                $code = is_array($entry)
                    ? strtolower(trim((string) ($entry['code'] ?? '')))
                    : strtolower(trim((string) $entry));
                if ($code !== '' && isset($activeLangsByCode[$code]) && ! isset($seen[$code])) {
                    $seen[$code] = true;
                    $enabledLanguages[] = $activeLangsByCode[$code];
                }
            }
        }

        // Fallback to all active platform languages (or default language) if none survived filtering
        if ($enabledLanguages === []) {
            $enabledLanguages = $activeLanguages !== [] ? $activeLanguages : [$defaultPlatformLang];
        }

        $enabledCodes = array_values(array_map(
            static fn (array $l): string => (string) $l['code'],
            $enabledLanguages
        ));
        $enabledByLower = [];
        foreach ($enabledLanguages as $l) {
            $enabledByLower[strtolower((string) $l['code'])] = $l;
        }

        // Resolve default_language validated against enabled active languages
        $rawDefaultLang = strtolower(trim((string) (
            $locCfg['default_language']
            ?? ($onlineCfg['basics']['defaultLanguage'] ?? '')
        )));

        if ($rawDefaultLang !== '' && isset($enabledByLower[$rawDefaultLang])) {
            $resolvedDefaultLangObj = $enabledByLower[$rawDefaultLang];
        } elseif (isset($enabledByLower[$defaultPlatformCode])) {
            $resolvedDefaultLangObj = $enabledByLower[$defaultPlatformCode];
        } else {
            $resolvedDefaultLangObj = $enabledLanguages[0];
        }

        // Resolve show_language_switcher
        if (array_key_exists('show_language_switcher', $locCfg)) {
            $showSwitcher = (bool) $locCfg['show_language_switcher'];
        } elseif (isset($onlineCfg['topbarFooter']) && is_array($onlineCfg['topbarFooter']) && array_key_exists('showLanguageSwitcher', $onlineCfg['topbarFooter'])) {
            $showSwitcher = (bool) $onlineCfg['topbarFooter']['showLanguageSwitcher'];
        } else {
            $showSwitcher = true;
        }

        return [
            'currency' => $resolvedCurrency,
            'currency_code' => (string) $resolvedCurrency['code'],
            'default_language' => (string) $resolvedDefaultLangObj['code'],
            'default_language_meta' => $resolvedDefaultLangObj,
            'enabled_languages' => $enabledLanguages,
            'enabled_language_codes' => $enabledCodes,
            'show_language_switcher' => $showSwitcher,
        ];
    }
}
