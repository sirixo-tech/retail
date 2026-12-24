<?php

namespace App\Support;

use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

class TenantSettings
{
    /**
     * @return array<string, mixed>
     */
    public static function defaults(bool $existingTenant): array
    {
        return [
            'ecommerce_enabled' => true,
            'show_tracking_live_map' => true,
            'gift_voucher_enabled' => true,
            'online_fulfillment_source' => 'stores',
            'online_smart_auto_preference' => 'nearest_wins',
            'default_fulfillment_warehouse_id' => null,
            'direct_store_purchasing' => false,
            'inhouse_delivery_enabled' => null,
            'outsourced_delivery_enabled' => null,
            'service_area' => null,
            'promise_time_minutes' => null,
            'return_window' => null,
            'reservation_expiry' => null,
            'approval_amount_paise' => null,
            'valuation_method' => null,
            'pick_rule' => 'FEFO',
            'delivery_providers' => [],
            'approvals' => [
                'enabled' => true,
                'popup_enabled' => true,
                'families' => [
                    'purchases' => true,
                    'price_changes' => true,
                    'stock_adjustments' => true,
                    'transfers' => true,
                    'refunds' => true,
                    'write_offs' => true,
                ],
            ],
            'procurement' => [
                'rfq_send_mode' => 'manual',
                'auto_rfq_to_mapped_suppliers' => true,
                'require_grn_qc_approval' => false,
            ],
            'supplier_email' => [
                'use_custom_smtp' => false,
                'smtp_host' => null,
                'smtp_port' => 587,
                'smtp_encryption' => 'tls',
                'smtp_username' => null,
                'smtp_password' => null,
                'from_email' => null,
                'from_name' => null,
                'reply_to' => null,
            ],
            'notification_matrix' => [
                'approval_required' => ['in_app' => true, 'email' => true, 'sms' => false, 'whatsapp' => false],
                'rfq_sent' => ['in_app' => true, 'email' => true, 'whatsapp' => true, 'portal' => true],
                'po_issued' => ['in_app' => true, 'email' => true, 'whatsapp' => true, 'portal' => true],
                'grn_damaged' => ['in_app' => true, 'email' => true, 'whatsapp' => true],
                'return_updated' => ['in_app' => true, 'email' => true, 'whatsapp' => true],
            ],
            'auth_policy' => [
                'staff_email_password' => true,
                'staff_phone_otp' => true,
                'staff_pin_quick_switch' => true,
                'require_two_factor' => false,
                'session_timeout_minutes' => 0,
                'max_failed_login_attempts' => 5,
                'lockout_minutes' => 15,
                'enforce_strong_passwords' => false,
                'allow_concurrent_sessions' => true,
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function forTenant(string $tenantId): array
    {
        $row = DB::table('tenants')->where('id', $tenantId)->first();
        $settings = self::decode($row->settings ?? null);
        $profile = is_array($settings['profile'] ?? null) ? $settings['profile'] : [];
        $defaults = self::defaults(true);

        $merged = array_merge($defaults, $profile, [
            'operating_profile' => (string) ($row->operating_profile ?? 'supermarket'),
        ]);
        unset($merged['wallet_tender_enabled']);

        // Deep merge nested configuration sections so partial updates never erase sibling defaults
        $merged['approvals'] = array_replace_recursive($defaults['approvals'], is_array($profile['approvals'] ?? null) ? $profile['approvals'] : []);
        $merged['procurement'] = array_replace_recursive($defaults['procurement'], is_array($profile['procurement'] ?? null) ? $profile['procurement'] : []);
        $merged['supplier_email'] = array_replace_recursive($defaults['supplier_email'], is_array($profile['supplier_email'] ?? null) ? $profile['supplier_email'] : []);
        $rawSmtpPw = $merged['supplier_email']['smtp_password'] ?? null;
        if (is_string($rawSmtpPw) && str_starts_with($rawSmtpPw, 'enc:')) {
            try {
                $merged['supplier_email']['smtp_password'] = Crypt::decryptString(substr($rawSmtpPw, 4));
            } catch (\Throwable) {
                $merged['supplier_email']['smtp_password'] = null;
            }
        }
        $merged['notification_matrix'] = array_replace_recursive($defaults['notification_matrix'], is_array($profile['notification_matrix'] ?? null) ? $profile['notification_matrix'] : []);
        $merged['auth_policy'] = array_replace_recursive($defaults['auth_policy'], is_array($profile['auth_policy'] ?? null) ? $profile['auth_policy'] : []);

        if (($merged['online_fulfillment_source'] ?? null) === 'dark_stores') {
            $merged['online_fulfillment_source'] = 'warehouses';
        } elseif (($merged['online_fulfillment_source'] ?? null) === 'dark_store_then_store') {
            $merged['online_fulfillment_source'] = 'warehouse_then_store';
        }

        $smartPref = trim((string) ($merged['online_smart_auto_preference'] ?? ''));
        if ($smartPref === 'prefer_warehouse_first' || $smartPref === 'warehouse_first') {
            $merged['online_smart_auto_preference'] = 'warehouse_first';
        } else {
            $merged['online_smart_auto_preference'] = 'nearest_wins';
        }

        $merged['show_tracking_live_map'] = (bool) ($merged['show_tracking_live_map'] ?? true);
        if (self::blank($merged['pick_rule'] ?? null)) {
            $merged['pick_rule'] = 'FEFO';
        }

        return $merged;
    }

    /**
     * @param  array<string, mixed>  $patch
     * @return array<string, mixed>
     */
    public static function merge(string $tenantId, array $patch): array
    {
        $row = DB::table('tenants')->where('id', $tenantId)->first();
        $settings = self::decode($row->settings ?? null);
        $defaults = self::defaults(true);
        $profile = array_merge($defaults, is_array($settings['profile'] ?? null) ? $settings['profile'] : []);
        unset($profile['wallet_tender_enabled']);
        foreach ($patch as $key => $value) {
            if ($key === 'operating_profile' || $key === 'wallet_tender_enabled') {
                continue;
            }
            if (in_array($key, ['approvals', 'procurement', 'supplier_email', 'notification_matrix', 'auth_policy'], true) && is_array($value)) {
                $existing = is_array($profile[$key] ?? null) ? $profile[$key] : ($defaults[$key] ?? []);
                if ($key === 'supplier_email') {
                    if (($value['smtp_password'] ?? null) === '••••••••') {
                        $value['smtp_password'] = $existing['smtp_password'] ?? null;
                    } elseif (is_string($value['smtp_password'] ?? null) && trim($value['smtp_password']) !== '' && ! str_starts_with($value['smtp_password'], 'enc:')) {
                        $value['smtp_password'] = 'enc:'.Crypt::encryptString(trim($value['smtp_password']));
                    }
                }
                $profile[$key] = array_replace_recursive($existing, $value);

                continue;
            }
            $profile[$key] = $value;
        }
        $settings['profile'] = $profile;
        $update = ['settings' => json_encode($settings), 'updated_at' => now()];
        if (isset($patch['operating_profile'])) {
            $update['operating_profile'] = $patch['operating_profile'];
        }
        DB::table('tenants')->where('id', $tenantId)->update($update);

        return self::forTenant($tenantId);
    }

    public static function flag(string $tenantId, string $key): bool
    {
        return (self::forTenant($tenantId)[$key] ?? false) === true;
    }

    public static function blank(mixed $value): bool
    {
        return $value === null || $value === '';
    }

    /**
     * @return array<string, mixed>
     */
    private static function decode(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (! is_string($raw) || $raw === '') {
            return [];
        }
        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $decoded : [];
    }
}
