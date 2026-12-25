<?php

declare(strict_types=1);

namespace App\Modules\Orders\Services;

use App\Support\AuditLog;
use App\Support\SafeHttpClient;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Pluggable Outsourced 3PL Delivery Adapter (Shadowfax / Porter / Borzo / Delhivery).
 * Handles outbound REST dispatch, signed webhook status/POD ingestion, and retryable error logging.
 */
final class ThirdPartyDeliveryService
{
    public const SUPPORTED_PROVIDERS = ['shadowfax', 'porter', 'borzo', 'delhivery'];

    public function dispatchOrder(object $order, string $provider, array $providerConfig): array
    {
        $providerKey = strtolower(trim($provider));
        if (! in_array($providerKey, self::SUPPORTED_PROVIDERS, true)) {
            return ['ok' => false, 'error' => "Unsupported 3PL provider '{$provider}'."];
        }

        $endpoint = trim((string) ($providerConfig['api_url'] ?? ''));
        $apiKey = trim((string) ($providerConfig['api_key'] ?? ''));
        if ($endpoint === '' || $apiKey === '') {
            return ['ok' => false, 'error' => "3PL provider '{$providerKey}' API URL or API key is not configured."];
        }

        $rawAddress = $order->address_json ?? $order->address_snapshot ?? [];
        $address = is_string($rawAddress) ? (json_decode($rawAddress, true) ?: []) : (array) $rawAddress;
        $giftCardDiscountPaise = max(0, (int) ($order->gift_card_discount_paise ?? 0));
        $codDuePaise = max(0, ((int) ($order->total_paise ?? 0)) - $giftCardDiscountPaise);
        $payload = [
            'client_order_id' => (string) ($order->number ?: $order->id),
            'provider' => $providerKey,
            'drop_name' => (string) ($order->customer_name ?? 'Customer'),
            'drop_phone' => (string) ($order->customer_phone ?? ''),
            'drop_address' => (string) ($address['line1'] ?? $address['address'] ?? ''),
            'drop_pincode' => (string) ($address['pincode'] ?? ''),
            'cod_amount_inr' => $order->payment_method === 'cod' ? round($codDuePaise / 100, 2) : 0,
            'idempotency_key' => (string) Str::uuid7(),
        ];

        try {
            $resp = SafeHttpClient::client($endpoint, 12)
                ->retry(2, 300)
                ->withHeaders([
                    'Authorization' => 'Bearer '.$apiKey,
                    'X-Idempotency-Key' => $payload['idempotency_key'],
                    'Accept' => 'application/json',
                ])
                ->post($endpoint, $payload);

            if (! $resp->successful()) {
                Log::warning('[3PL Dispatch Failed]', ['provider' => $providerKey, 'order_id' => $order->id, 'status' => $resp->status()]);

                return ['ok' => false, 'status' => $resp->status(), 'error' => '3PL partner rejected dispatch request.'];
            }

            $body = $resp->json() ?? [];
            $trackingId = (string) ($body['tracking_id'] ?? $body['awb'] ?? $body['order_id'] ?? $payload['idempotency_key']);

            // F-49: Canonical orders.status='partner_assigned' & delivery_status='assigned'
            DB::table('orders')->where('id', $order->id)->update([
                'status' => 'partner_assigned',
                'delivery_status' => 'assigned',
                'delivery_staff_name' => strtoupper($providerKey).' · '.$trackingId,
                'updated_at' => now(),
            ]);

            AuditLog::write((string) $order->tenant_id, null, 'delivery.3pl_dispatched', (string) $order->id, [
                'provider' => $providerKey,
                'tracking_id' => $trackingId,
            ]);

            return ['ok' => true, 'provider' => $providerKey, 'tracking_id' => $trackingId];
        } catch (\Throwable $e) {
            Log::error('[3PL Dispatch Exception]', ['provider' => $providerKey, 'order_id' => $order->id, 'message' => $e->getMessage()]);

            return ['ok' => false, 'error' => $e->getMessage()];
        }
    }

    public function verifyWebhookSignature(string $rawBody, string $signature, string $secret): bool
    {
        if ($secret === '' || $signature === '') {
            return false;
        }
        $expected = hash_hmac('sha256', $rawBody, $secret);

        return hash_equals($expected, trim($signature));
    }
}
