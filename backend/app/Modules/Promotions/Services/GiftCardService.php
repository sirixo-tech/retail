<?php

declare(strict_types=1);

namespace App\Modules\Promotions\Services;

use App\Support\ActivityLogger;
use App\Support\IsoTime;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Multi-Branch Gift Cards / Store Credit Vouchers Service.
 * All balance mutations use atomic DB transactions + `lockForUpdate()`.
 */
class GiftCardService
{
    private const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    /**
     * Issue a new gift card with unique `SXGC-XXXX-XXXX-XXXX` code and immutable `issue` ledger row.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public function issue(string $tenantId, array $data, ?string $actorId = null): array
    {
        $amountPaise = (int) ($data['initial_amount_paise'] ?? 0);
        if ($amountPaise <= 0) {
            throw new RuntimeException('Gift card initial amount must be greater than zero.');
        }

        return DB::transaction(function () use ($tenantId, $data, $amountPaise, $actorId): array {
            $code = ! empty($data['code'])
                ? strtoupper(trim((string) $data['code']))
                : $this->generateUniqueCode($tenantId);

            if (DB::table('gift_cards')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
                throw new RuntimeException("Gift card code '{$code}' already exists.");
            }

            $pin = isset($data['pin']) && trim((string) $data['pin']) !== '' ? trim((string) $data['pin']) : null;
            $expiresAt = $this->normalizeExpiresAt($data['expires_at'] ?? null);
            $id = (string) Str::uuid7();
            $now = now();

            DB::table('gift_cards')->insert([
                'id' => $id,
                'tenant_id' => $tenantId,
                'code' => $code,
                'pin_hash' => $pin !== null ? Hash::make($pin) : null,
                'initial_amount_paise' => $amountPaise,
                'balance_paise' => $amountPaise,
                'recipient_name' => isset($data['recipient_name']) ? trim((string) $data['recipient_name']) : null,
                'recipient_phone' => isset($data['recipient_phone']) ? trim((string) $data['recipient_phone']) : null,
                'recipient_email' => isset($data['recipient_email']) ? trim((string) $data['recipient_email']) : null,
                'customer_id' => $data['customer_id'] ?? null,
                'issued_store_id' => $data['issued_store_id'] ?? null,
                'status' => 'active',
                'expires_at' => $expiresAt,
                'issued_by' => $actorId,
                'notes' => isset($data['notes']) ? trim((string) $data['notes']) : null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('gift_card_transactions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'gift_card_id' => $id,
                'type' => 'issue',
                'amount_paise' => $amountPaise,
                'balance_after_paise' => $amountPaise,
                'store_id' => $data['issued_store_id'] ?? null,
                'actor_user_id' => $actorId,
                'note' => isset($data['notes']) ? mb_substr(trim((string) $data['notes']), 0, 255) : 'Gift card issued',
                'created_at' => $now,
            ]);

            $card = DB::table('gift_cards')->where('id', $id)->first();

            return $this->presentCard($card);
        });
    }

    /**
     * Atomically top up an active/depleted gift card.
     *
     * @return array<string, mixed>
     */
    public function topup(string $tenantId, string $cardId, int $amountPaise, ?string $actorId = null, ?string $storeId = null, ?string $note = null): array
    {
        if ($amountPaise <= 0) {
            throw new RuntimeException('Top-up amount must be greater than zero.');
        }

        return DB::transaction(function () use ($tenantId, $cardId, $amountPaise, $actorId, $storeId, $note): array {
            $card = DB::table('gift_cards')
                ->where('tenant_id', $tenantId)
                ->where('id', $cardId)
                ->lockForUpdate()
                ->first();
            if (! $card) {
                throw new RuntimeException('gift_card.not_found');
            }
            if ($card->status === 'cancelled') {
                throw new RuntimeException('gift_card.cancelled');
            }
            if ($this->isExpired($card->expires_at)) {
                if ($card->status === 'active') {
                    DB::table('gift_cards')->where('id', $card->id)->update(['status' => 'expired', 'updated_at' => now()]);
                }
                throw new RuntimeException('gift_card.expired');
            }

            $nextBalance = (int) $card->balance_paise + $amountPaise;
            $now = now();

            DB::table('gift_cards')->where('id', $card->id)->update([
                'balance_paise' => $nextBalance,
                'status' => 'active',
                'updated_at' => $now,
            ]);

            DB::table('gift_card_transactions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'gift_card_id' => $card->id,
                'type' => 'topup',
                'amount_paise' => $amountPaise,
                'balance_after_paise' => $nextBalance,
                'store_id' => $storeId,
                'actor_user_id' => $actorId,
                'note' => $note ? mb_substr(trim($note), 0, 255) : 'Gift card top-up',
                'created_at' => $now,
            ]);

            return $this->presentCard(DB::table('gift_cards')->where('id', $card->id)->first());
        });
    }

    /**
     * Atomically cancel a gift card.
     *
     * @return array<string, mixed>
     */
    public function cancel(string $tenantId, string $cardId, ?string $actorId = null, ?string $note = null): array
    {
        return DB::transaction(function () use ($tenantId, $cardId, $actorId, $note): array {
            $card = DB::table('gift_cards')
                ->where('tenant_id', $tenantId)
                ->where('id', $cardId)
                ->lockForUpdate()
                ->first();
            if (! $card) {
                throw new RuntimeException('gift_card.not_found');
            }

            $prevBalance = (int) $card->balance_paise;
            $now = now();

            DB::table('gift_cards')->where('id', $card->id)->update([
                'status' => 'cancelled',
                'balance_paise' => 0,
                'updated_at' => $now,
            ]);

            DB::table('gift_card_transactions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'gift_card_id' => $card->id,
                'type' => 'void',
                'amount_paise' => $prevBalance,
                'balance_after_paise' => 0,
                'actor_user_id' => $actorId,
                'note' => $note ? mb_substr(trim($note), 0, 255) : 'Gift card cancelled',
                'created_at' => $now,
            ]);

            return $this->presentCard(DB::table('gift_cards')->where('id', $card->id)->first());
        });
    }

    /**
     * Read-only lookup of a gift card by code (+ optional PIN verification).
     *
     * @return array<string, mixed>
     */
    public function lookup(string $tenantId, string $code, ?string $pin = null): array
    {
        if (! Schema::hasTable('gift_cards')) {
            return ['valid' => false, 'error' => 'Gift cards are not configured.'];
        }

        $cleanCode = strtoupper(trim($code));
        if ($cleanCode === '') {
            return ['valid' => false, 'error' => 'Enter a gift card code.'];
        }

        $card = DB::table('gift_cards')
            ->where('tenant_id', $tenantId)
            ->where('code', $cleanCode)
            ->first();

        if (! $card) {
            return ['valid' => false, 'not_found' => true, 'error' => 'Gift card code not found.'];
        }

        $status = (string) $card->status;
        if ($this->isExpired($card->expires_at)) {
            $status = 'expired';
            if ($card->status === 'active') {
                DB::table('gift_cards')->where('id', $card->id)->update(['status' => 'expired', 'updated_at' => now()]);
            }
            $card->status = 'expired';
        }

        if ($status === 'cancelled') {
            return ['valid' => false, 'error' => 'This gift card has been cancelled.', 'card' => $this->presentCard($card)];
        }
        if ($status === 'expired') {
            return ['valid' => false, 'error' => 'This gift card has expired.', 'card' => $this->presentCard($card)];
        }
        if ((int) $card->balance_paise <= 0 || $status === 'depleted') {
            return ['valid' => false, 'error' => 'This gift card has zero remaining balance.', 'card' => $this->presentCard($card)];
        }

        $requiresPin = ! empty($card->pin_hash);
        if ($requiresPin && $pin !== null && $pin !== '') {
            if (! Hash::check($pin, (string) $card->pin_hash)) {
                return ['valid' => false, 'error' => 'Invalid gift card PIN.', 'requires_pin' => true];
            }
        } elseif ($requiresPin && ($pin === null || $pin === '')) {
            return ['valid' => false, 'error' => 'PIN is required for this gift card.', 'requires_pin' => true];
        }

        return [
            'valid' => true,
            'card' => $this->presentCard($card),
        ];
    }

    /**
     * Atomically lock and debit balance from a gift card inside an order or POS sale transaction.
     *
     * @param  array<string, mixed>  $context
     * @return array{gift_card_id: string, code: string, redeemed_paise: int, balance_after_paise: int}
     */
    public function redeem(
        string $tenantId,
        string $code,
        int $amountPaise,
        array $context = [],
        ?string $pin = null,
        bool $allowPartial = false,
    ): array {
        if ($amountPaise <= 0) {
            throw new RuntimeException('gift_card.invalid_amount');
        }

        $result = DB::transaction(function () use ($tenantId, $code, $amountPaise, $context, $pin, $allowPartial): array {
            $cleanCode = strtoupper(trim($code));
            $card = DB::table('gift_cards')
                ->where('tenant_id', $tenantId)
                ->where('code', $cleanCode)
                ->lockForUpdate()
                ->first();

            if (! $card) {
                throw new RuntimeException('gift_card.not_found');
            }
            if ($card->status === 'cancelled') {
                throw new RuntimeException('gift_card.cancelled');
            }
            if ($this->isExpired($card->expires_at)) {
                DB::table('gift_cards')->where('id', $card->id)->update(['status' => 'expired', 'updated_at' => now()]);
                throw new RuntimeException('gift_card.expired');
            }
            if (! empty($card->pin_hash)) {
                if ($pin === null || $pin === '' || ! Hash::check($pin, (string) $card->pin_hash)) {
                    throw new RuntimeException('gift_card.invalid_pin');
                }
            }

            $available = (int) $card->balance_paise;
            if ($available <= 0) {
                throw new RuntimeException('gift_card.insufficient_balance');
            }

            $debit = $allowPartial ? min($available, $amountPaise) : $amountPaise;
            if (! $allowPartial && $available < $amountPaise) {
                throw new RuntimeException('gift_card.insufficient_balance');
            }

            $nextBalance = $available - $debit;
            $nextStatus = $nextBalance <= 0 ? 'depleted' : 'active';
            $now = now();

            DB::table('gift_cards')->where('id', $card->id)->update([
                'balance_paise' => $nextBalance,
                'status' => $nextStatus,
                'updated_at' => $now,
            ]);

            DB::table('gift_card_transactions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'gift_card_id' => $card->id,
                'type' => 'redeem',
                'amount_paise' => $debit,
                'balance_after_paise' => $nextBalance,
                'sale_id' => $context['sale_id'] ?? null,
                'order_id' => $context['order_id'] ?? null,
                'store_id' => $context['store_id'] ?? null,
                'actor_user_id' => $context['actor_user_id'] ?? null,
                'note' => isset($context['note']) ? mb_substr((string) $context['note'], 0, 255) : 'Gift card redeemed',
                'created_at' => $now,
            ]);

            return [
                'gift_card_id' => (string) $card->id,
                'code' => (string) $card->code,
                'redeemed_paise' => $debit,
                'balance_after_paise' => $nextBalance,
            ];
        });

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: isset($context['actor_user_id']) ? (string) $context['actor_user_id'] : null,
            module: 'promotions',
            action: 'gift_card.redeemed',
            entityType: 'gift_card',
            entityId: $result['gift_card_id'],
            entityLabel: $result['code'],
            before: ['balance_paise' => $result['balance_after_paise'] + $result['redeemed_paise']],
            after: [
                'balance_paise' => $result['balance_after_paise'],
                'redeemed_paise' => $result['redeemed_paise'],
                'status' => $result['balance_after_paise'] <= 0 ? 'depleted' : 'active',
            ],
            metadata: array_filter([
                'sale_id' => $context['sale_id'] ?? null,
                'order_id' => $context['order_id'] ?? null,
            ], static fn ($v): bool => $v !== null && $v !== ''),
            storeId: isset($context['store_id']) ? (string) $context['store_id'] : null,
        );

        return $result;
    }

    /**
     * Atomically restore redeemed gift card balance when a POS sale is voided or an online order is cancelled.
     * Idempotent: checks existing `refund_restore` ledger entries so repeated calls never double-credit.
     */
    public function restoreForSaleOrOrder(
        string $tenantId,
        ?string $saleId = null,
        ?string $orderId = null,
        ?string $actorId = null,
        ?string $note = null,
    ): int {
        if (! Schema::hasTable('gift_cards') || ! Schema::hasTable('gift_card_transactions')) {
            return 0;
        }
        if ($saleId === null && $orderId === null) {
            return 0;
        }

        return DB::transaction(function () use ($tenantId, $saleId, $orderId, $actorId, $note): int {
            $txQuery = DB::table('gift_card_transactions')
                ->where('tenant_id', $tenantId)
                ->where('type', 'redeem');

            if ($saleId !== null && $orderId !== null) {
                $txQuery->where(function ($q) use ($saleId, $orderId): void {
                    $q->where('sale_id', $saleId)->orWhere('order_id', $orderId);
                });
            } elseif ($saleId !== null) {
                $txQuery->where('sale_id', $saleId);
            } else {
                $txQuery->where('order_id', $orderId);
            }

            $redeems = $txQuery->get();
            if ($redeems->isEmpty()) {
                return 0;
            }

            $totalRestored = 0;
            $now = now();

            foreach ($redeems as $red) {
                $alreadyRestoredPaise = $this->sumRestoredForCard($tenantId, (string) $red->gift_card_id, $saleId, $orderId);
                $redeemedForCard = $this->sumRedeemedForCard($tenantId, (string) $red->gift_card_id, $saleId, $orderId);
                $restoreAmt = max(0, $redeemedForCard - $alreadyRestoredPaise);
                if ($restoreAmt <= 0) {
                    continue;
                }

                $card = DB::table('gift_cards')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $red->gift_card_id)
                    ->lockForUpdate()
                    ->first();
                if (! $card) {
                    continue;
                }

                $nextBalance = (int) $card->balance_paise + $restoreAmt;
                $nextStatus = $card->status === 'depleted' ? 'active' : (string) $card->status;

                DB::table('gift_cards')->where('id', $card->id)->update([
                    'balance_paise' => $nextBalance,
                    'status' => $nextStatus,
                    'updated_at' => $now,
                ]);

                DB::table('gift_card_transactions')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'gift_card_id' => $card->id,
                    'type' => 'refund_restore',
                    'amount_paise' => $restoreAmt,
                    'balance_after_paise' => $nextBalance,
                    'sale_id' => $saleId ?? ($red->sale_id ? (string) $red->sale_id : null),
                    'order_id' => $orderId ?? ($red->order_id ? (string) $red->order_id : null),
                    'store_id' => $red->store_id,
                    'actor_user_id' => $actorId,
                    'note' => $note ? mb_substr(trim($note), 0, 255) : 'Gift card balance restored on cancel/void',
                    'created_at' => $now,
                ]);

                $totalRestored += $restoreAmt;
            }

            return $totalRestored;
        });
    }

    /**
     * Inspect how much gift card balance was redeemed on a sale/order and how much remains restorable.
     *
     * @return array{redeemed_paise: int, restored_paise: int, remaining_paise: int}
     */
    public function remainingRestorableForSaleOrOrder(
        string $tenantId,
        ?string $saleId = null,
        ?string $orderId = null,
    ): array {
        if (! Schema::hasTable('gift_cards') || ! Schema::hasTable('gift_card_transactions')) {
            return ['redeemed_paise' => 0, 'restored_paise' => 0, 'remaining_paise' => 0];
        }
        if ($saleId === null && $orderId === null) {
            return ['redeemed_paise' => 0, 'restored_paise' => 0, 'remaining_paise' => 0];
        }

        $scope = static function ($q) use ($saleId, $orderId): void {
            if ($saleId !== null && $orderId !== null) {
                $q->where('sale_id', $saleId)->orWhere('order_id', $orderId);
            } elseif ($saleId !== null) {
                $q->where('sale_id', $saleId);
            } else {
                $q->where('order_id', $orderId);
            }
        };

        $redeemed = (int) DB::table('gift_card_transactions')
            ->where('tenant_id', $tenantId)
            ->where('type', 'redeem')
            ->where($scope)
            ->sum('amount_paise');

        if ($redeemed <= 0) {
            return ['redeemed_paise' => 0, 'restored_paise' => 0, 'remaining_paise' => 0];
        }

        $restored = (int) DB::table('gift_card_transactions')
            ->where('tenant_id', $tenantId)
            ->where('type', 'refund_restore')
            ->where($scope)
            ->sum('amount_paise');

        return [
            'redeemed_paise' => $redeemed,
            'restored_paise' => $restored,
            'remaining_paise' => max(0, $redeemed - $restored),
        ];
    }

    /**
     * Atomically restore a partial (or full) gift card amount for a sale/order return.
     * Capped strictly at remaining un-restored redeemed balance across all gift cards used on the document.
     */
    public function restorePartialForSaleOrOrder(
        string $tenantId,
        ?string $saleId,
        ?string $orderId,
        int $amountPaise,
        ?string $actorId = null,
        ?string $note = null,
        ?string $idempotencyRef = null,
    ): int {
        if ($amountPaise <= 0 || ! Schema::hasTable('gift_cards') || ! Schema::hasTable('gift_card_transactions')) {
            return 0;
        }
        if ($saleId === null && $orderId === null) {
            return 0;
        }

        return DB::transaction(function () use ($tenantId, $saleId, $orderId, $amountPaise, $actorId, $note, $idempotencyRef): int {
            $scope = static function ($q) use ($saleId, $orderId): void {
                if ($saleId !== null && $orderId !== null) {
                    $q->where('sale_id', $saleId)->orWhere('order_id', $orderId);
                } elseif ($saleId !== null) {
                    $q->where('sale_id', $saleId);
                } else {
                    $q->where('order_id', $orderId);
                }
            };

            $refTag = ($idempotencyRef !== null && trim($idempotencyRef) !== '')
                ? '['.trim($idempotencyRef).']'
                : null;
            if ($refTag !== null) {
                $existingForRef = (int) DB::table('gift_card_transactions')
                    ->where('tenant_id', $tenantId)
                    ->where('type', 'refund_restore')
                    ->where($scope)
                    ->where('note', 'like', '%'.$refTag.'%')
                    ->sum('amount_paise');
                if ($existingForRef > 0) {
                    return $existingForRef;
                }
            }

            $redeems = DB::table('gift_card_transactions')
                ->where('tenant_id', $tenantId)
                ->where('type', 'redeem')
                ->where($scope)
                ->orderBy('created_at')
                ->get();

            if ($redeems->isEmpty()) {
                return 0;
            }

            $remainingToRestore = $amountPaise;
            $totalRestored = 0;
            $now = now();
            $seenCardIds = [];

            foreach ($redeems as $red) {
                if ($remainingToRestore <= 0) {
                    break;
                }
                $cardId = (string) $red->gift_card_id;
                if (isset($seenCardIds[$cardId])) {
                    continue;
                }
                $seenCardIds[$cardId] = true;

                $redeemedForCard = $this->sumRedeemedForCard($tenantId, $cardId, $saleId, $orderId);
                $alreadyRestored = $this->sumRestoredForCard($tenantId, $cardId, $saleId, $orderId);
                $cardRemaining = max(0, $redeemedForCard - $alreadyRestored);
                if ($cardRemaining <= 0) {
                    continue;
                }

                $card = DB::table('gift_cards')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $cardId)
                    ->lockForUpdate()
                    ->first();
                if (! $card) {
                    continue;
                }

                $restoreAmt = min($remainingToRestore, $cardRemaining);
                $nextBalance = (int) $card->balance_paise + $restoreAmt;
                $nextStatus = $card->status === 'depleted' ? 'active' : (string) $card->status;

                DB::table('gift_cards')->where('id', $card->id)->update([
                    'balance_paise' => $nextBalance,
                    'status' => $nextStatus,
                    'updated_at' => $now,
                ]);

                $baseNote = $note ? trim($note) : 'Gift card balance restored on return';
                if ($refTag !== null && ! str_contains($baseNote, $refTag)) {
                    $baseNote = trim($baseNote.' '.$refTag);
                }

                DB::table('gift_card_transactions')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'gift_card_id' => $card->id,
                    'type' => 'refund_restore',
                    'amount_paise' => $restoreAmt,
                    'balance_after_paise' => $nextBalance,
                    'sale_id' => $saleId ?? ($red->sale_id ? (string) $red->sale_id : null),
                    'order_id' => $orderId ?? ($red->order_id ? (string) $red->order_id : null),
                    'store_id' => $red->store_id,
                    'actor_user_id' => $actorId,
                    'note' => mb_substr($baseNote, 0, 255),
                    'created_at' => $now,
                ]);

                $remainingToRestore -= $restoreAmt;
                $totalRestored += $restoreAmt;
            }

            return $totalRestored;
        });
    }

    private function sumRedeemedForCard(string $tenantId, string $cardId, ?string $saleId, ?string $orderId): int
    {
        return (int) DB::table('gift_card_transactions')
            ->where('tenant_id', $tenantId)
            ->where('gift_card_id', $cardId)
            ->where('type', 'redeem')
            ->where(function ($q) use ($saleId, $orderId): void {
                if ($saleId !== null && $orderId !== null) {
                    $q->where('sale_id', $saleId)->orWhere('order_id', $orderId);
                } elseif ($saleId !== null) {
                    $q->where('sale_id', $saleId);
                } else {
                    $q->where('order_id', $orderId);
                }
            })
            ->sum('amount_paise');
    }

    private function sumRestoredForCard(string $tenantId, string $cardId, ?string $saleId, ?string $orderId): int
    {
        return (int) DB::table('gift_card_transactions')
            ->where('tenant_id', $tenantId)
            ->where('gift_card_id', $cardId)
            ->where('type', 'refund_restore')
            ->where(function ($q) use ($saleId, $orderId): void {
                if ($saleId !== null && $orderId !== null) {
                    $q->where('sale_id', $saleId)->orWhere('order_id', $orderId);
                } elseif ($saleId !== null) {
                    $q->where('sale_id', $saleId);
                } else {
                    $q->where('order_id', $orderId);
                }
            })
            ->sum('amount_paise');
    }

    private function normalizeExpiresAt(mixed $raw): ?Carbon
    {
        if ($raw === null) {
            return null;
        }
        $str = trim((string) $raw);
        if ($str === '') {
            return null;
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $str)) {
            return Carbon::parse($str)->endOfDay();
        }

        return Carbon::parse($str);
    }

    private function isExpired(mixed $rawExpiresAt): bool
    {
        if ($rawExpiresAt === null) {
            return false;
        }
        $str = trim((string) $rawExpiresAt);
        if ($str === '') {
            return false;
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $str)) {
            return Carbon::parse($str)->endOfDay()->isPast();
        }

        return Carbon::parse($str)->isPast();
    }

    /**
     * @return array<string, mixed>
     */
    public function presentCard(object $card): array
    {
        $rawStatus = (string) $card->status;
        $effectiveStatus = ($rawStatus === 'active' && $this->isExpired($card->expires_at))
            ? 'expired'
            : $rawStatus;

        return [
            'id' => (string) $card->id,
            'code' => (string) $card->code,
            'requires_pin' => ! empty($card->pin_hash),
            'initial_amount_paise' => (int) $card->initial_amount_paise,
            'balance_paise' => (int) $card->balance_paise,
            'recipient_name' => $card->recipient_name,
            'recipient_phone' => $card->recipient_phone,
            'recipient_email' => $card->recipient_email,
            'customer_id' => $card->customer_id ? (string) $card->customer_id : null,
            'issued_store_id' => $card->issued_store_id ? (string) $card->issued_store_id : null,
            'status' => $rawStatus,
            'effective_status' => $effectiveStatus,
            'expires_at' => IsoTime::toIso($card->expires_at),
            'notes' => $card->notes,
            'created_at' => IsoTime::toIso($card->created_at),
        ];
    }

    private function generateUniqueCode(string $tenantId): string
    {
        $len = strlen(self::ALPHABET);
        for ($attempt = 0; $attempt < 25; $attempt++) {
            $groups = [];
            for ($g = 0; $g < 3; $g++) {
                $part = '';
                for ($c = 0; $c < 4; $c++) {
                    $part .= self::ALPHABET[random_int(0, $len - 1)];
                }
                $groups[] = $part;
            }
            $code = 'SXGC-'.implode('-', $groups);
            if (! DB::table('gift_cards')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
                return $code;
            }
        }

        return 'SXGC-'.strtoupper(Str::random(4)).'-'.strtoupper(Str::random(4)).'-'.strtoupper(Str::random(4));
    }
}
