<?php

namespace App\Modules\Customers\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class KhataLedger
{
    /**
     * Resolve effective credit limit in paise (customer override first, else tenant setting).
     */
    public static function effectiveLimitPaise(object $customer, ?array $storeSettings = null): ?int
    {
        if (isset($customer->credit_limit_paise) && $customer->credit_limit_paise !== null && $customer->credit_limit_paise !== '') {
            $limitPaise = (int) $customer->credit_limit_paise;

            return $limitPaise === 0 ? 0 : ($limitPaise > 0 ? $limitPaise : 0);
        }

        $tenantLimit = $storeSettings['tenant']['defaultKhataLimitRupees'] ?? null;
        if ($tenantLimit !== null && $tenantLimit !== '' && is_numeric($tenantLimit)) {
            $paise = (int) round(((float) $tenantLimit) * 100);
            if ($paise > 0) {
                return $paise;
            }
        }

        return null;
    }

    /**
     * Atomically apply a Khata ledger entry ('charge' increments due, 'collect' reduces due).
     *
     * @param  array<string, mixed>  $meta
     * @return array{id: string, khata_balance_paise: int, entry: array<string, mixed>}
     */
    public static function post(
        string $tenantId,
        string $customerId,
        string $direction,
        int $amountPaise,
        array $meta = [],
    ): array {
        if ($amountPaise <= 0) {
            throw new RuntimeException('Amount must be greater than zero.');
        }

        return DB::transaction(function () use ($tenantId, $customerId, $direction, $amountPaise, $meta): array {
            $customer = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if (! $customer) {
                throw new RuntimeException('khata.customer');
            }

            $current = (int) ($customer->khata_balance_paise ?? 0);
            $next = $direction === 'charge' ? $current + $amountPaise : $current - $amountPaise;

            if ($direction === 'collect' && $next < 0) {
                if (! empty($meta['cap_to_balance'])) {
                    $amountPaise = $current;
                    $next = 0;
                } else {
                    throw new RuntimeException('khata.exceeds_due');
                }
            }

            if ($direction === 'charge' && empty($meta['skip_limit'])) {
                $limit = self::effectiveLimitPaise($customer, is_array($meta['store_settings'] ?? null) ? $meta['store_settings'] : null);
                if ($limit !== null && $next > $limit) {
                    throw new RuntimeException('khata.limit_exceeded');
                }
            }

            $entryId = (string) Str::uuid7();
            $now = now();

            DB::table('customers')->where('id', $customerId)->update([
                'khata_balance_paise' => $next,
                'updated_at' => $now,
            ]);

            $row = [
                'id' => $entryId,
                'tenant_id' => $tenantId,
                'customer_id' => $customerId,
                'direction' => $direction,
                'amount_paise' => $amountPaise,
                'note' => isset($meta['note']) && $meta['note'] !== '' ? (string) $meta['note'] : null,
                'sale_id' => $meta['sale_id'] ?? null,
                'created_at' => $now,
            ];

            if (Schema::hasColumn('khata_entries', 'store_id')) {
                $row['store_id'] = $meta['store_id'] ?? null;
                $row['shift_id'] = $meta['shift_id'] ?? null;
                $row['payment_method'] = $meta['payment_method'] ?? ($direction === 'charge' ? 'khata' : 'cash');
                $row['reference'] = isset($meta['reference']) && $meta['reference'] !== '' ? (string) $meta['reference'] : null;
                $row['source'] = (string) ($meta['source'] ?? 'console');
                $row['balance_after_paise'] = $next;
                $row['recorded_by'] = $meta['recorded_by'] ?? null;
            }

            if ($amountPaise > 0) {
                DB::table('khata_entries')->insert($row);
            }

            return [
                'id' => $entryId,
                'khata_balance_paise' => $next,
                'entry' => $row,
            ];
        });
    }

    /**
     * Reverse proportional or full Khata balance when a Khata-tendered sale is voided, returned, or cancelled.
     */
    public static function reverseSaleKhata(object $sale, ?int $maxReversalPaise = null, string $note = 'Khata reversal'): int
    {
        if (empty($sale->customer_id)) {
            return 0;
        }

        $khataPaidPaise = (int) DB::table('sale_payments')
            ->where('sale_id', $sale->id)
            ->where('method', 'khata')
            ->sum('amount_paise');

        if ($khataPaidPaise <= 0) {
            return 0;
        }

        $alreadyReversed = (int) DB::table('khata_entries')
            ->where('tenant_id', $sale->tenant_id)
            ->where('customer_id', $sale->customer_id)
            ->where('sale_id', $sale->id)
            ->where('direction', 'collect')
            ->sum('amount_paise');

        $remainingCharge = max(0, $khataPaidPaise - $alreadyReversed);
        if ($remainingCharge <= 0) {
            return 0;
        }

        $reversal = $maxReversalPaise !== null ? min($remainingCharge, max(0, $maxReversalPaise)) : $remainingCharge;
        if ($reversal <= 0) {
            return 0;
        }

        $res = self::post((string) $sale->tenant_id, (string) $sale->customer_id, 'collect', $reversal, [
            'sale_id' => $sale->id,
            'store_id' => $sale->store_id ?? null,
            'shift_id' => $sale->shift_id ?? null,
            'payment_method' => 'adjustment',
            'source' => 'return_reversal',
            'note' => $note,
            'recorded_by' => auth()->id() ? (string) auth()->id() : null,
            'cap_to_balance' => true,
        ]);

        return (int) ($res['entry']['amount_paise'] ?? 0);
    }
}
