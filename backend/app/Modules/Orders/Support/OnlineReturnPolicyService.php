<?php

declare(strict_types=1);

namespace App\Modules\Orders\Support;

use App\Support\TenantSettings;
use Illuminate\Support\Carbon;

class OnlineReturnPolicyService
{
    /** @var list<string> */
    public const VALID_REQUEST_TYPES = ['return_refund', 'refund_only', 'replacement'];

    /** @var list<string> */
    public const VALID_REFUND_METHODS = [
        'original_gateway',
        'store_wallet',
        'upi',
        'cash',
        'bank_transfer',
    ];

    /**
     * @return array<string, mixed>
     */
    public function defaults(): array
    {
        return [
            'enabled' => false,
            'returnWindowDays' => 7,
            'allowedRequestTypes' => ['return_refund', 'refund_only'],
            'allowedRefundMethods' => ['original_gateway', 'store_wallet'],
            'eligibleOrderStatuses' => ['delivered', 'picked_up', 'completed'],
            'requirePhotoEvidence' => false,
            'requireCustomerNote' => true,
            'autoRestockOnApprove' => true,
            'reasons' => [
                'Damaged or defective item',
                'Wrong item delivered',
                'Expired or spoiled product',
                'Missing items in order',
                'Quality not as expected',
                'Size or variant mismatch',
            ],
            'policyNotice' => 'Items can be returned within the return window after delivery once approved by the store.',
            'nonReturnableNote' => 'Items marked non-returnable cannot be returned once delivered.',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function forStore(?object $store): array
    {
        $defaults = $this->defaults();
        if (! $store) {
            return $defaults;
        }

        $settings = $store->settings ?? [];
        if (is_string($settings)) {
            $settings = json_decode($settings, true) ?: [];
        }
        $raw = is_array($settings['online_store']['returns'] ?? null)
            ? $settings['online_store']['returns']
            : [];

        $tenantReturnWindow = null;
        $tenantId = isset($store->tenant_id) ? trim((string) $store->tenant_id) : '';
        if ($tenantId !== '') {
            $tenantSettings = TenantSettings::forTenant($tenantId);
            if (isset($tenantSettings['return_window']) && is_numeric($tenantSettings['return_window']) && (int) $tenantSettings['return_window'] > 0) {
                $tenantReturnWindow = max(1, min(90, (int) $tenantSettings['return_window']));
            }
        }

        if ($raw === []) {
            if ($tenantReturnWindow !== null) {
                $defaults['enabled'] = true;
                $defaults['returnWindowDays'] = $tenantReturnWindow;
                $defaults['requireCustomerNote'] = false;
            }

            return $defaults;
        }

        $defaultWindow = $tenantReturnWindow ?? (int) $defaults['returnWindowDays'];
        $windowDays = (int) ($raw['returnWindowDays'] ?? $defaultWindow);
        $windowDays = max(1, min(90, $windowDays));

        $requestTypes = $this->cleanEnumList(
            $raw['allowedRequestTypes'] ?? null,
            self::VALID_REQUEST_TYPES,
            $defaults['allowedRequestTypes']
        );

        $refundMethods = $this->cleanEnumList(
            $raw['allowedRefundMethods'] ?? null,
            self::VALID_REFUND_METHODS,
            $defaults['allowedRefundMethods']
        );

        $eligibleStatuses = $this->cleanStringList(
            $raw['eligibleOrderStatuses'] ?? null,
            $defaults['eligibleOrderStatuses'],
            true
        );

        $reasons = $this->cleanStringList(
            $raw['reasons'] ?? null,
            $defaults['reasons'],
            false
        );

        $policyNotice = trim((string) ($raw['policyNotice'] ?? ''));
        $nonReturnableNote = trim((string) ($raw['nonReturnableNote'] ?? ''));

        return [
            'enabled' => (bool) ($raw['enabled'] ?? false),
            'returnWindowDays' => $windowDays,
            'allowedRequestTypes' => $requestTypes,
            'allowedRefundMethods' => $refundMethods,
            'eligibleOrderStatuses' => $eligibleStatuses,
            'requirePhotoEvidence' => (bool) ($raw['requirePhotoEvidence'] ?? false),
            'requireCustomerNote' => array_key_exists('requireCustomerNote', $raw)
                ? (bool) $raw['requireCustomerNote']
                : (bool) $defaults['requireCustomerNote'],
            'autoRestockOnApprove' => array_key_exists('autoRestockOnApprove', $raw)
                ? (bool) $raw['autoRestockOnApprove']
                : (bool) $defaults['autoRestockOnApprove'],
            'reasons' => $reasons,
            'policyNotice' => $policyNotice !== '' ? $policyNotice : (string) $defaults['policyNotice'],
            'nonReturnableNote' => $nonReturnableNote !== '' ? $nonReturnableNote : (string) $defaults['nonReturnableNote'],
        ];
    }

    /**
     * Evaluate whether an online order is currently eligible for a return request under the store's policy.
     *
     * @param  array<string, mixed>  $policy
     * @param  list<array<string, mixed>>|null  $lines
     * @return array{eligible: bool, reason: ?string, expires_at: ?string, days_remaining: int}
     */
    public function eligibilityForOrder(object $order, array $policy, ?array $lines = null): array
    {
        if (empty($policy['enabled'])) {
            return [
                'eligible' => false,
                'reason' => 'Online returns and refunds are currently disabled by this store.',
                'expires_at' => null,
                'days_remaining' => 0,
            ];
        }

        $status = strtolower((string) ($order->status ?? ''));
        $eligibleStatuses = array_map(
            static fn ($s): string => strtolower(trim((string) $s)),
            (array) ($policy['eligibleOrderStatuses'] ?? ['delivered', 'completed'])
        );

        if (! in_array($status, $eligibleStatuses, true)) {
            return [
                'eligible' => false,
                'reason' => 'Order must be delivered before requesting a return.',
                'expires_at' => null,
                'days_remaining' => 0,
            ];
        }

        $storeWindow = max(1, min(90, (int) ($policy['returnWindowDays'] ?? 7)));
        $effectiveWindow = $storeWindow;

        if (is_array($lines) && $lines !== []) {
            $returnableWindows = [];
            foreach ($lines as $line) {
                $isReturnable = array_key_exists('is_returnable', $line) ? (bool) $line['is_returnable'] : true;
                if (! $isReturnable) {
                    continue;
                }
                $lineWindow = isset($line['return_window_days']) && $line['return_window_days'] !== null
                    ? max(1, min(90, (int) $line['return_window_days']))
                    : $storeWindow;
                $returnableWindows[] = $lineWindow;
            }

            if ($returnableWindows === []) {
                return [
                    'eligible' => false,
                    'reason' => (string) ($policy['nonReturnableNote'] ?? 'Items marked non-returnable cannot be returned once delivered.'),
                    'expires_at' => null,
                    'days_remaining' => 0,
                ];
            }

            $effectiveWindow = max($returnableWindows);
        }

        $deliveredRef = $order->delivered_at ?? $order->updated_at ?? $order->created_at ?? null;
        $baseTs = $deliveredRef ? Carbon::parse((string) $deliveredRef) : now();
        $expiresAt = $baseTs->copy()->addDays($effectiveWindow);

        if ($expiresAt->isPast()) {
            return [
                'eligible' => false,
                'reason' => "Return window of {$effectiveWindow} day(s) has expired for this order.",
                'expires_at' => $expiresAt->toIso8601String(),
                'days_remaining' => 0,
            ];
        }

        $secondsLeft = max(0, now()->diffInSeconds($expiresAt, false));
        $daysRemaining = max(1, (int) ceil($secondsLeft / 86400));

        return [
            'eligible' => true,
            'reason' => null,
            'expires_at' => $expiresAt->toIso8601String(),
            'days_remaining' => $daysRemaining,
        ];
    }

    /**
     * @param  list<string>  $allowed
     * @param  list<string>  $fallback
     * @return list<string>
     */
    private function cleanEnumList(mixed $raw, array $allowed, array $fallback): array
    {
        if (! is_array($raw)) {
            return $fallback;
        }
        $clean = [];
        foreach ($raw as $val) {
            if (! is_string($val)) {
                continue;
            }
            $norm = strtolower(trim($val));
            if ($norm === 'store_credit_khata') {
                $norm = 'store_wallet';
            }
            if ($norm !== '' && in_array($norm, $allowed, true) && ! in_array($norm, $clean, true)) {
                $clean[] = $norm;
            }
        }

        return $clean !== [] ? $clean : $fallback;
    }

    /**
     * @param  list<string>  $fallback
     * @return list<string>
     */
    private function cleanStringList(mixed $raw, array $fallback, bool $lowercase): array
    {
        if (! is_array($raw)) {
            return $fallback;
        }
        $clean = [];
        foreach ($raw as $val) {
            if (! is_string($val)) {
                continue;
            }
            $norm = trim($val);
            if ($lowercase) {
                $norm = strtolower($norm);
            }
            if ($norm !== '' && ! in_array($norm, $clean, true)) {
                $clean[] = $norm;
            }
        }

        return $clean !== [] ? $clean : $fallback;
    }
}
