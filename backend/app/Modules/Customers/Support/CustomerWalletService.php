<?php

declare(strict_types=1);

namespace App\Modules\Customers\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class CustomerWalletService
{
    public function balancePaise(string $tenantId, string $customerId): int
    {
        if (! Schema::hasTable('customer_wallets')) {
            return 0;
        }

        return (int) (DB::table('customer_wallets')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId)
            ->value('balance_paise') ?? 0);
    }

    /**
     * Atomically credit a customer's store wallet and record an immutable wallet transaction.
     *
     * @param  array<string, mixed>  $meta
     * @return array{wallet: object, transaction: object, balance_paise: int}
     */
    public function credit(string $tenantId, string $customerId, int $amountPaise, array $meta = []): array
    {
        if ($amountPaise <= 0) {
            throw new RuntimeException('Wallet credit amount must be greater than zero.');
        }

        return DB::transaction(function () use ($tenantId, $customerId, $amountPaise, $meta): array {
            $wallet = $this->lockOrCreateWallet($tenantId, $customerId);
            $nextBalance = (int) $wallet->balance_paise + $amountPaise;
            $now = now();

            DB::table('customer_wallets')
                ->where('id', $wallet->id)
                ->update([
                    'balance_paise' => $nextBalance,
                    'updated_at' => $now,
                ]);

            $txId = (string) Str::uuid7();
            DB::table('wallet_transactions')->insert([
                'id' => $txId,
                'tenant_id' => $tenantId,
                'store_id' => $meta['store_id'] ?? null,
                'wallet_id' => $wallet->id,
                'customer_id' => $customerId,
                'order_id' => $meta['order_id'] ?? null,
                'order_return_id' => $meta['order_return_id'] ?? null,
                'direction' => 'credit',
                'amount_paise' => $amountPaise,
                'balance_after_paise' => $nextBalance,
                'source' => substr((string) ($meta['source'] ?? 'order_return'), 0, 32),
                'reference' => isset($meta['reference']) && trim((string) $meta['reference']) !== ''
                    ? mb_substr(trim((string) $meta['reference']), 0, 120)
                    : null,
                'note' => isset($meta['note']) && trim((string) $meta['note']) !== ''
                    ? mb_substr(trim((string) $meta['note']), 0, 255)
                    : null,
                'actor_user_id' => $meta['actor_user_id'] ?? null,
                'created_at' => $now,
            ]);

            return [
                'wallet' => DB::table('customer_wallets')->where('id', $wallet->id)->first(),
                'transaction' => DB::table('wallet_transactions')->where('id', $txId)->first(),
                'balance_paise' => $nextBalance,
            ];
        });
    }

    /**
     * Atomically debit a customer's store wallet after validating sufficient balance.
     *
     * @param  array<string, mixed>  $meta
     * @return array{wallet: object, transaction: object, balance_paise: int}
     */
    public function debit(string $tenantId, string $customerId, int $amountPaise, array $meta = []): array
    {
        if ($amountPaise <= 0) {
            throw new RuntimeException('Wallet debit amount must be greater than zero.');
        }

        return DB::transaction(function () use ($tenantId, $customerId, $amountPaise, $meta): array {
            $wallet = DB::table('customer_wallets')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customerId)
                ->lockForUpdate()
                ->first();

            $currentBalance = $wallet ? (int) $wallet->balance_paise : 0;
            if (! $wallet || $currentBalance < $amountPaise) {
                throw new RuntimeException('wallet.insufficient_balance');
            }

            $nextBalance = $currentBalance - $amountPaise;
            $now = now();

            DB::table('customer_wallets')
                ->where('id', $wallet->id)
                ->update([
                    'balance_paise' => $nextBalance,
                    'updated_at' => $now,
                ]);

            $txId = (string) Str::uuid7();
            DB::table('wallet_transactions')->insert([
                'id' => $txId,
                'tenant_id' => $tenantId,
                'store_id' => $meta['store_id'] ?? null,
                'wallet_id' => $wallet->id,
                'customer_id' => $customerId,
                'order_id' => $meta['order_id'] ?? null,
                'order_return_id' => $meta['order_return_id'] ?? null,
                'direction' => 'debit',
                'amount_paise' => $amountPaise,
                'balance_after_paise' => $nextBalance,
                'source' => substr((string) ($meta['source'] ?? 'order_checkout'), 0, 32),
                'reference' => isset($meta['reference']) && trim((string) $meta['reference']) !== ''
                    ? mb_substr(trim((string) $meta['reference']), 0, 120)
                    : null,
                'note' => isset($meta['note']) && trim((string) $meta['note']) !== ''
                    ? mb_substr(trim((string) $meta['note']), 0, 255)
                    : null,
                'actor_user_id' => $meta['actor_user_id'] ?? null,
                'created_at' => $now,
            ]);

            return [
                'wallet' => DB::table('customer_wallets')->where('id', $wallet->id)->first(),
                'transaction' => DB::table('wallet_transactions')->where('id', $txId)->first(),
                'balance_paise' => $nextBalance,
            ];
        });
    }

    /**
     * @return list<array<string, mixed>>
     */
    public function history(string $tenantId, string $customerId, int $limit = 30): array
    {
        if (! Schema::hasTable('wallet_transactions')) {
            return [];
        }

        $limit = max(1, min(100, $limit));

        return DB::table('wallet_transactions')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId)
            ->orderByDesc('created_at')
            ->limit($limit)
            ->get([
                'id',
                'wallet_id',
                'store_id',
                'order_id',
                'order_return_id',
                'direction',
                'amount_paise',
                'balance_after_paise',
                'source',
                'reference',
                'note',
                'created_at',
            ])
            ->map(static fn (object $row): array => [
                'id' => (string) $row->id,
                'wallet_id' => (string) $row->wallet_id,
                'store_id' => $row->store_id ? (string) $row->store_id : null,
                'order_id' => $row->order_id ? (string) $row->order_id : null,
                'order_return_id' => $row->order_return_id ? (string) $row->order_return_id : null,
                'direction' => (string) $row->direction,
                'amount_paise' => (int) $row->amount_paise,
                'balance_after_paise' => (int) $row->balance_after_paise,
                'source' => (string) $row->source,
                'reference' => $row->reference !== null ? (string) $row->reference : null,
                'note' => $row->note !== null ? (string) $row->note : null,
                'created_at' => $row->created_at,
            ])
            ->values()
            ->all();
    }

    private function lockOrCreateWallet(string $tenantId, string $customerId): object
    {
        $wallet = DB::table('customer_wallets')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId)
            ->lockForUpdate()
            ->first();

        if ($wallet) {
            return $wallet;
        }

        $now = now();
        $id = (string) Str::uuid7();
        DB::table('customer_wallets')->insertOrIgnore([
            'id' => $id,
            'tenant_id' => $tenantId,
            'customer_id' => $customerId,
            'balance_paise' => 0,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $wallet = DB::table('customer_wallets')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId)
            ->lockForUpdate()
            ->first();

        if (! $wallet) {
            throw new RuntimeException('Unable to initialize customer store wallet.');
        }

        return $wallet;
    }
}
