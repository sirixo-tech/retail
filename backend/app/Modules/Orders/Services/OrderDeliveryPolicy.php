<?php

declare(strict_types=1);

namespace App\Modules\Orders\Services;

use App\Modules\Tenancy\Models\Store;

/**
 * Single Source of Truth (SSOT) for delivery OTP enforcement across storefront checkout,
 * console transitions, delivery desk dispatch, driver PWA, and fleet trips.
 */
final class OrderDeliveryPolicy
{
    /**
     * Resolve whether a store requires customer OTP verification on delivery completion.
     * Precedence:
     *   1. store.settings.online_store.delivery.requireOtp (canonical)
     *   2. store.settings.online_store.delivery.require_otp (snake_case fallback)
     *   3. store.settings.delivery.require_otp (legacy fallback)
     *   4. store.settings.gateway_configs.cod.require_otp (legacy fallback)
     *   5. default true
     */
    public static function storeRequiresDeliveryOtp(?Store $store): bool
    {
        if (! $store) {
            return true;
        }

        return self::settingsRequireDeliveryOtp($store->settings ?? null);
    }

    /**
     * Same SSOT evaluation for raw DB::table('stores') stdClass rows.
     */
    public static function storeObjectRequiresDeliveryOtp(?object $storeRow): bool
    {
        if (! $storeRow) {
            return true;
        }

        return self::settingsRequireDeliveryOtp($storeRow->settings ?? null);
    }

    /**
     * Resolve whether a specific order requires customer OTP verification on delivery.
     * If the store explicitly disabled `requireOtp` (false) OR the order explicitly has
     * `otp_required === false`, return false; otherwise honor the store setting (default true).
     *
     * @param  object|array<string, mixed>  $order
     */
    public static function orderRequiresDeliveryOtp(?Store $store, object|array $order): bool
    {
        if ($store !== null && ! self::storeRequiresDeliveryOtp($store)) {
            return false;
        }

        if (self::orderExplicitlyDisablesOtp($order)) {
            return false;
        }

        return self::storeRequiresDeliveryOtp($store);
    }

    /**
     * Same order-level SSOT check accepting a raw DB::table('stores') stdClass row.
     *
     * @param  object|array<string, mixed>  $order
     */
    public static function orderRequiresDeliveryOtpForStoreRow(?object $storeRow, object|array $order): bool
    {
        if ($storeRow !== null && ! self::storeObjectRequiresDeliveryOtp($storeRow)) {
            return false;
        }

        if (self::orderExplicitlyDisablesOtp($order)) {
            return false;
        }

        return self::storeObjectRequiresDeliveryOtp($storeRow);
    }

    public static function settingsRequireDeliveryOtp(mixed $rawSettings): bool
    {
        $settings = is_string($rawSettings)
            ? (json_decode($rawSettings, true) ?: [])
            : (is_array($rawSettings) ? $rawSettings : []);

        $onlineDeliveryCfg = is_array($settings['online_store']['delivery'] ?? null)
            ? $settings['online_store']['delivery']
            : [];
        $legacyDeliveryCfg = is_array($settings['delivery'] ?? null)
            ? $settings['delivery']
            : [];
        $legacyCodCfg = is_array($settings['gateway_configs']['cod'] ?? null)
            ? $settings['gateway_configs']['cod']
            : [];

        if (array_key_exists('requireOtp', $onlineDeliveryCfg) && $onlineDeliveryCfg['requireOtp'] !== null) {
            return (bool) $onlineDeliveryCfg['requireOtp'];
        }
        if (array_key_exists('require_otp', $onlineDeliveryCfg) && $onlineDeliveryCfg['require_otp'] !== null) {
            return (bool) $onlineDeliveryCfg['require_otp'];
        }
        if (array_key_exists('require_otp', $legacyDeliveryCfg) && $legacyDeliveryCfg['require_otp'] !== null) {
            return (bool) $legacyDeliveryCfg['require_otp'];
        }
        if (array_key_exists('require_otp', $legacyCodCfg) && $legacyCodCfg['require_otp'] !== null) {
            return (bool) $legacyCodCfg['require_otp'];
        }

        return true;
    }

    /**
     * @param  object|array<string, mixed>  $order
     */
    private static function orderExplicitlyDisablesOtp(object|array $order): bool
    {
        if (is_array($order)) {
            if (! array_key_exists('otp_required', $order) || $order['otp_required'] === null) {
                return false;
            }
            $val = $order['otp_required'];
        } else {
            if (! property_exists($order, 'otp_required') || $order->otp_required === null) {
                return false;
            }
            $val = $order->otp_required;
        }

        return $val === false || $val === 0 || $val === '0';
    }
}
