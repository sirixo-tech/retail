<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class PlatformConfig
{
    private const CACHE_KEY = 'selfx_platform_config_v1';

    /** @var list<string> */
    private const SECRET_KEY_NAMES = [
        'password',
        'auth_token',
        'auth_key',
        'api_key',
        'api_token',
        'sr_api_key',
        'server_api_key',
        'access_key',
        'app_secret',
        'bounce_webhook_secret',
        'secret',
        'secret_key',
        'key_secret',
        'salt_key',
        'merchant_key',
        'merchant_salt',
        'client_secret',
        'encryption_key',
        'webhook_secret',
        'access_token',
        'signing_secret',
        'private_key',
    ];

    public static function all(): array
    {
        $cached = Cache::get(self::CACHE_KEY);
        if (is_array($cached) && $cached !== []) {
            return self::decryptRecursive($cached);
        }

        try {
            if (Schema::hasTable('platform_config_store')) {
                $row = DB::table('platform_config_store')->where('key', self::CACHE_KEY)->first();
                if ($row && is_string($row->value) && $row->value !== '') {
                    $decoded = json_decode($row->value, true);
                    if (is_array($decoded)) {
                        Cache::forever(self::CACHE_KEY, $decoded);

                        return self::decryptRecursive($decoded);
                    }
                }
            }
        } catch (\Throwable) {
            // Fall through to cache/empty when DB is unavailable during boot/migrations
        }

        return is_array($cached) ? self::decryptRecursive($cached) : [];
    }

    /**
     * @param  array<string, mixed>  $config
     */
    public static function put(array $config): void
    {
        $encrypted = self::encryptRecursive($config);
        Cache::forever(self::CACHE_KEY, $encrypted);

        try {
            if (Schema::hasTable('platform_config_store')) {
                DB::table('platform_config_store')->updateOrInsert(
                    ['key' => self::CACHE_KEY],
                    [
                        'value' => json_encode($encrypted),
                        'updated_at' => now(),
                        'created_at' => now(),
                    ]
                );
            }
        } catch (\Throwable) {
            // Cache already updated
        }
    }

    /**
     * Return a copy of platform config with every private secret masked (never exposes raw keys).
     * Excludes public referrer-restricted browser keys such as `maps.api_key` (SET-05).
     *
     * @param  array<string, mixed>  $config
     * @return array<string, mixed>
     */
    public static function maskSecrets(array $config, ?string $parentKey = null): array
    {
        $out = [];
        foreach ($config as $k => $v) {
            $keyLower = strtolower((string) $k);
            if (is_array($v)) {
                $out[$k] = self::maskSecrets($v, $keyLower);
            } elseif (
                is_string($v)
                && in_array($keyLower, self::SECRET_KEY_NAMES, true)
                && ! ($parentKey === 'maps' && $keyLower === 'api_key')
                && trim($v) !== ''
            ) {
                $plain = str_starts_with($v, 'enc:') ? self::tryDecrypt($v) : $v;
                $len = strlen($plain);
                $out[$k] = $len <= 8 ? str_repeat('•', max(4, $len)) : substr($plain, 0, 3).'••••••••'.substr($plain, -3);
            } else {
                $out[$k] = $v;
            }
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private static function encryptRecursive(array $data): array
    {
        $out = [];
        foreach ($data as $k => $v) {
            if (is_array($v)) {
                $out[$k] = self::encryptRecursive($v);
            } elseif (is_string($v) && in_array(strtolower((string) $k), self::SECRET_KEY_NAMES, true)) {
                $trimmed = trim($v);
                if ($trimmed !== '' && ! str_starts_with($trimmed, 'enc:')) {
                    $out[$k] = 'enc:'.Crypt::encryptString($trimmed);
                } else {
                    $out[$k] = $trimmed;
                }
            } else {
                $out[$k] = $v;
            }
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private static function decryptRecursive(array $data): array
    {
        $out = [];
        foreach ($data as $k => $v) {
            if (is_array($v)) {
                $out[$k] = self::decryptRecursive($v);
            } elseif (is_string($v) && str_starts_with($v, 'enc:')) {
                $out[$k] = self::tryDecrypt($v);
            } else {
                $out[$k] = $v;
            }
        }

        return $out;
    }

    private static function tryDecrypt(string $val): string
    {
        try {
            return Crypt::decryptString(substr($val, 4));
        } catch (\Throwable) {
            return '';
        }
    }

    public static function mapsKey(): ?string
    {
        $key = self::all()['maps']['api_key'] ?? '';
        $key = is_string($key) ? trim($key) : '';

        return $key !== '' ? $key : null;
    }

    public static function mapsServerKey(): ?string
    {
        $maps = self::all()['maps'] ?? [];
        $serverKey = is_array($maps) ? ($maps['server_api_key'] ?? '') : '';
        $serverKey = is_string($serverKey) ? trim($serverKey) : '';
        if ($serverKey !== '') {
            return $serverKey;
        }

        return self::mapsKey();
    }

    /**
     * @param  array<string, mixed>|null  $settings
     * @return array<string, mixed>|null
     */
    public static function injectMaps(?array $settings): ?array
    {
        if ($settings === null) {
            return null;
        }
        $contact = is_array($settings['contact'] ?? null) ? $settings['contact'] : [];
        unset($contact['googleMapsApiKey']);
        $basics = is_array($settings['basics'] ?? null) ? $settings['basics'] : [];
        unset($basics['googleMapsApiKey']);
        $settings['contact'] = $contact;
        $settings['basics'] = $basics;
        $key = self::mapsKey();
        if ($key) {
            $settings['contact']['googleMapsApiKey'] = $key;
        }

        return $settings;
    }

    /**
     * @param  array<string, mixed>  $online
     * @return array<string, mixed>
     */
    public static function stripTenantMaps(array $online): array
    {
        if (isset($online['contact']) && is_array($online['contact'])) {
            unset($online['contact']['googleMapsApiKey']);
        }
        if (isset($online['basics']) && is_array($online['basics'])) {
            unset($online['basics']['googleMapsApiKey']);
        }

        return $online;
    }

    /**
     * @return array{email_password: bool, phone_otp: bool}
     */
    public static function authMethods(): array
    {
        $methods = self::all()['auth_methods'] ?? [];

        return [
            'email_password' => ($methods['email_password'] ?? true) !== false,
            'phone_otp' => ($methods['phone_otp'] ?? true) !== false,
        ];
    }

    /**
     * Store onboarding gates. All three are off unless a super admin turns them on.
     *
     * @return array{require_email_verification: bool, require_admin_approval: bool, email_admin_on_signup: bool}
     */
    public static function signup(): array
    {
        $signup = self::all()['signup'] ?? [];

        return [
            'require_email_verification' => ($signup['require_email_verification'] ?? false) === true,
            'require_admin_approval' => ($signup['require_admin_approval'] ?? false) === true,
            'email_admin_on_signup' => ($signup['email_admin_on_signup'] ?? false) === true,
        ];
    }

    /**
     * @param  array<string, mixed>  $config
     * @return array<string, mixed>
     */
    public static function scrubDemo(array $config): array
    {
        $fakes = [
            'msg91_live_98a7bc65d43e21',
            '1201159876543210001',
            'SELFXR',
            'EAAGm0PX4ZCpsBA...',
            '109823471293841',
            '998127364518273',
            'selfx_wa_verify_prod_token',
            'pk_live_51SelfXPlatform',
            'sk_live_51SelfXPlatformSecret',
            'whsec_stripe_platform',
            'rzp_live_SelfXPlatform01',
            'rzp_sec_live_98a7bc65d43e21',
            'whsec_rzp_platform',
            'SELFXONLINE',
            'salt_key_live_phonepe',
            'SELFXR98172635',
            'paytm_sec_key_platform',
            'CF_APP_SELFX_LIVE',
            'cf_sec_key_platform',
            'PAYU_SELFX_KEY',
            'payu_salt_live_98a7bc',
            'AY_SELFX_PAYPAL_CLIENT',
            'paypal_sec_platform',
            'pk_live_paystack_selfx',
            'sk_live_paystack_selfx',
            'FLWPUBK-selfx-live',
            'FLWSECK-selfx-live',
            'flw_enc_key_98a',
            'live_mollie_selfx_platform',
            'dodo_live_selfx_key',
            'whsec_dodo_platform',
            '50200087654321',
            'HDFC0000240',
            'platform-mailer@selfx.in',
            '+91 80 4568 1200',
            'Platform Administrator',
            'Principal Infrastructure Lead',
            'Global Root Super Admin',
            'admin@selfx.in',
        ];

        foreach (['sms', 'whatsapp', 'gateways', 'mail', 'profile', 'general'] as $section) {
            if (isset($config[$section])) {
                $config[$section] = self::scrubValue($config[$section], $fakes);
            }
        }
        if (isset($config['sms']['enabled']) && ($config['sms']['api_key'] ?? '') === '') {
            $config['sms']['enabled'] = false;
        }
        if (isset($config['whatsapp']['enabled']) && ($config['whatsapp']['access_token'] ?? '') === '') {
            $config['whatsapp']['enabled'] = false;
        }

        return $config;
    }

    /**
     * @param  list<string>  $fakes
     */
    private static function scrubValue(mixed $value, array $fakes): mixed
    {
        if (is_string($value)) {
            return in_array($value, $fakes, true) ? '' : $value;
        }
        if (! is_array($value)) {
            return $value;
        }
        $clean = [];
        foreach ($value as $key => $item) {
            $clean[$key] = self::scrubValue($item, $fakes);
        }

        return $clean;
    }
}
