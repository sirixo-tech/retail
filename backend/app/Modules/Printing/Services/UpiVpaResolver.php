<?php

namespace App\Modules\Printing\Services;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Throwable;

/**
 * Resolves the merchant UPI VPA for a store across:
 *   1. Decrypted active `payment_gateways.credentials_ciphertext` (`upi_vpa` / `vpa`) — authoritative payment-admin SSOT
 *   2. `stores.settings.printer.upiVpa` (fallback in /printer-setup only when no active payment gateway VPA is configured)
 *   3. `stores.settings.gateway_configs.{upi_qr,phonepe,paytm}.upi_vpa`
 *   4. `stores.settings.online_store.payments.{upiQr,phonepe}.upi_vpa`
 */
class UpiVpaResolver
{
    public function resolve(Store $brandStore): string
    {
        $settings = is_array($brandStore->settings) ? $brandStore->settings : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];

        // 1. Active payment_gateways.credentials_ciphertext (store-scoped first, then tenant-wide fallback)
        // B-HIGH-62: Authoritative payment gateway VPA takes strict precedence so lower-privilege `settings.printer`
        // cannot hijack customer UPI QR payments.
        if (Schema::hasTable('payment_gateways')) {
            $vpaFromGateway = $this->resolveFromPaymentGateways((string) $brandStore->id, (string) $brandStore->tenant_id);
            if ($vpaFromGateway !== '') {
                return $vpaFromGateway;
            }
        }

        // 2. Explicit fallback in printer setup when no active payment gateway VPA is configured
        $direct = trim((string) ($printerCfg['upiVpa'] ?? $printerCfg['upi_vpa'] ?? ''));
        if ($direct !== '') {
            return $direct;
        }

        // 3. Legacy / mirrored gateway_configs in stores.settings
        $gatewayConfigs = is_array($settings['gateway_configs'] ?? null) ? $settings['gateway_configs'] : [];
        foreach (['upi_qr', 'phonepe', 'paytm', 'razorpay', 'bharatpe'] as $provider) {
            $cfg = is_array($gatewayConfigs[$provider] ?? null) ? $gatewayConfigs[$provider] : [];
            $candidate = trim((string) ($cfg['upi_vpa'] ?? $cfg['vpa'] ?? ''));
            if ($candidate !== '') {
                return $candidate;
            }
        }

        // 4. Online store payment settings fallback
        $onlinePayments = is_array($settings['online_store']['payments'] ?? null)
            ? $settings['online_store']['payments']
            : [];
        foreach (['upiQr', 'upi_qr', 'phonepe', 'paytm'] as $key) {
            $cfg = is_array($onlinePayments[$key] ?? null) ? $onlinePayments[$key] : [];
            $candidate = trim((string) ($cfg['upi_vpa'] ?? $cfg['vpa'] ?? ''));
            if ($candidate !== '') {
                return $candidate;
            }
        }

        return '';
    }

    private function resolveFromPaymentGateways(string $storeId, string $tenantId): string
    {
        $priorityOrder = ['upi_qr', 'phonepe', 'paytm', 'bharatpe', 'razorpay', 'cashfree'];

        $rows = DB::table('payment_gateways')
            ->where('store_id', $storeId)
            ->where('status', 'active')
            ->whereNotNull('credentials_ciphertext')
            ->get(['provider', 'credentials_ciphertext', 'is_default']);

        if ($rows->isEmpty() && $tenantId !== '') {
            $rows = DB::table('payment_gateways')
                ->where('tenant_id', $tenantId)
                ->where('status', 'active')
                ->whereNotNull('credentials_ciphertext')
                ->get(['provider', 'credentials_ciphertext', 'is_default']);
        }

        if ($rows->isEmpty()) {
            return '';
        }

        $sorted = $rows->sortBy(function ($row) use ($priorityOrder): int {
            $idx = array_search(strtolower((string) ($row->provider ?? '')), $priorityOrder, true);
            $rank = $idx === false ? 100 : (int) $idx;

            return ! empty($row->is_default) ? $rank : ($rank + 50);
        });

        foreach ($sorted as $row) {
            $cipher = (string) ($row->credentials_ciphertext ?? '');
            if ($cipher === '') {
                continue;
            }
            try {
                $decoded = json_decode(Crypt::decryptString($cipher), true);
            } catch (Throwable) {
                continue;
            }
            if (! is_array($decoded)) {
                continue;
            }
            $candidates = [
                $decoded['upi_vpa'] ?? null,
                $decoded['vpa'] ?? null,
                $decoded['config']['upi_vpa'] ?? null,
                $decoded['config']['vpa'] ?? null,
            ];
            foreach ($candidates as $candidate) {
                $trimmed = trim((string) ($candidate ?? ''));
                if ($trimmed !== '') {
                    return $trimmed;
                }
            }
        }

        return '';
    }
}
