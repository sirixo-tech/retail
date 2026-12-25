<?php

declare(strict_types=1);

namespace App\Modules\Loyalty\Services;

use App\Modules\Plans\Support\Entitlement;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Single source of truth for SelfX Retail Loyalty Program configuration, tier resolution,
 * earning multipliers, bonuses (welcome & first-order), redemption caps, point expiry,
 * manual adjustments, and reporting across POS, Online Store, Console /loyalty, and Reports.
 */
class LoyaltyProgramService
{
    public function __construct(private Entitlement $entitlements) {}

    /**
     * Safe retail defaults for unconfigured tenants (CRIT-23):
     * Disabled until explicitly enabled by the merchant; 1 pt per ₹100 @ ₹1/pt = 1% reward.
     *
     * @return array<string, mixed>
     */
    public function defaultProgram(): array
    {
        return [
            'enabled' => false,
            'posEnabled' => false,
            'onlineEnabled' => false,
            'programName' => 'Store Rewards',
            'earnRupeesPerPoint' => 100,
            'minOrderToEarnRupees' => 0,
            'redeemPaisePerPoint' => 100,
            'minRedeemPoints' => 10,
            'maxRedeemPercent' => 25,
            'maxRedeemRupeesCap' => 0,
            'excludeDiscountedItems' => false,
            'welcomeBonusPoints' => 0,
            'firstOrderBonusPoints' => 0,
            'expiryMonths' => 0,
            'tiersEnabled' => false,
            'tiers' => [],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function programForStore(?object $store): array
    {
        $defaults = $this->defaultProgram();
        if (! $store) {
            return $defaults;
        }
        $settings = $store->settings ?? [];
        if (is_string($settings)) {
            $settings = json_decode($settings, true) ?: [];
        }
        $raw = is_array($settings['online_store']['loyalty'] ?? null)
            ? $settings['online_store']['loyalty']
            : [];

        if ($raw === []) {
            return $defaults;
        }

        $merged = array_merge($defaults, $raw);
        $enabled = (bool) ($raw['enabled'] ?? false);
        $merged['enabled'] = $enabled;
        $merged['posEnabled'] = array_key_exists('posEnabled', $raw) ? (bool) $raw['posEnabled'] : $enabled;
        $merged['onlineEnabled'] = array_key_exists('onlineEnabled', $raw) ? (bool) $raw['onlineEnabled'] : $enabled;
        $merged['earnRupeesPerPoint'] = max(1, (int) ($raw['earnRupeesPerPoint'] ?? $raw['earn_rupees_per_point'] ?? $defaults['earnRupeesPerPoint']));
        $merged['minOrderToEarnRupees'] = max(0, (int) ($raw['minOrderToEarnRupees'] ?? $defaults['minOrderToEarnRupees']));
        $merged['redeemPaisePerPoint'] = max(1, (int) ($raw['redeemPaisePerPoint'] ?? $raw['redeem_paise_per_point'] ?? $defaults['redeemPaisePerPoint']));
        $merged['minRedeemPoints'] = max(1, (int) ($raw['minRedeemPoints'] ?? $raw['min_redeem_points'] ?? $defaults['minRedeemPoints']));
        $merged['maxRedeemPercent'] = min(100, max(1, (int) ($raw['maxRedeemPercent'] ?? $raw['max_redeem_percent'] ?? $defaults['maxRedeemPercent'])));
        $merged['maxRedeemRupeesCap'] = max(0, (int) ($raw['maxRedeemRupeesCap'] ?? $defaults['maxRedeemRupeesCap']));
        $merged['excludeDiscountedItems'] = (bool) ($raw['excludeDiscountedItems'] ?? false);
        $merged['welcomeBonusPoints'] = max(0, (int) ($raw['welcomeBonusPoints'] ?? 0));
        $merged['firstOrderBonusPoints'] = max(0, (int) ($raw['firstOrderBonusPoints'] ?? 0));
        $merged['expiryMonths'] = max(0, (int) ($raw['expiryMonths'] ?? 0));

        // VIP tier ladder & earning multipliers are permanently disabled for clean flat Shop -> Earn -> Redeem loyalty.
        $merged['tiersEnabled'] = false;
        $merged['tiers'] = [];

        return $merged;
    }

    public function programForTenant(string $tenantId, ?string $storeId = null): array
    {
        $query = DB::table('stores')->where('tenant_id', $tenantId)->whereNull('deleted_at');
        if ($storeId) {
            $store = (clone $query)->where('id', $storeId)->first();
            if ($store) {
                return $this->programForStore($store);
            }
        }
        $defaultStore = $query->orderByDesc('is_default')->orderBy('created_at')->first();

        return $this->programForStore($defaultStore);
    }

    public function isEntitled(string $tenantId): bool
    {
        return $this->entitlements->allows($tenantId, 'module.loyalty');
    }

    /**
     * Resolve effective loyalty configuration for the Online Storefront,
     * honoring both plan entitlement and store enabled/onlineEnabled flags.
     *
     * @return array<string, mixed>
     */
    public function effectiveOnlineProgram(?object $store): array
    {
        $program = $this->programForStore($store);
        if (! $store || empty($store->tenant_id)) {
            return array_merge($program, [
                'enabled' => false,
                'onlineEnabled' => false,
            ]);
        }

        if (
            ! $this->isEntitled((string) $store->tenant_id)
            || empty($program['enabled'])
            || empty($program['onlineEnabled'])
        ) {
            return array_merge($program, [
                'enabled' => false,
                'onlineEnabled' => false,
            ]);
        }

        return $program;
    }

    /**
     * Complete opt-in loyalty profile for a storefront customer (or unauthenticated guest).
     *
     * @return array<string, mixed>
     */
    public function customerLoyaltyProfile(string $tenantId, ?object $customer, object $store, int $historyLimit = 25): array
    {
        $program = $this->effectiveOnlineProgram($store);
        $enabled = ! empty($program['enabled']) && ! empty($program['onlineEnabled']);
        $paisePerPoint = max(1, (int) ($program['redeemPaisePerPoint'] ?? 100));

        $enrolledAtRaw = ($customer && isset($customer->loyalty_enrolled_at))
            ? $customer->loyalty_enrolled_at
            : null;
        $enrolled = $customer !== null && $enrolledAtRaw !== null && $enrolledAtRaw !== '';
        $enrolledAt = $enrolled ? Carbon::parse((string) $enrolledAtRaw)->toIso8601String() : null;

        $points = $customer ? max(0, (int) ($customer->loyalty_points ?? 0)) : 0;
        $cashValuePaise = $points * $paisePerPoint;
        $lifetimeEarned = $customer
            ? max($points, $this->lifetimeEarnedForCustomer($tenantId, (string) $customer->id))
            : 0;

        $tier = null;
        $nextTier = null;

        $history = [];
        if ($customer !== null && $historyLimit > 0 && Schema::hasTable('loyalty_entries')) {
            $cols = ['id', 'direction', 'points', 'sale_id', 'created_at'];
            if (Schema::hasColumn('loyalty_entries', 'note')) {
                $cols[] = 'note';
            }
            if (Schema::hasColumn('loyalty_entries', 'channel')) {
                $cols[] = 'channel';
            }
            if (Schema::hasColumn('loyalty_entries', 'expires_at')) {
                $cols[] = 'expires_at';
            }

            $history = DB::table('loyalty_entries')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', (string) $customer->id)
                ->orderByDesc('created_at')
                ->limit(max(1, min(100, $historyLimit)))
                ->get($cols)
                ->map(static fn (object $row): array => [
                    'id' => (string) $row->id,
                    'direction' => (string) $row->direction,
                    'points' => (int) $row->points,
                    'note' => property_exists($row, 'note') && $row->note !== null ? (string) $row->note : null,
                    'channel' => property_exists($row, 'channel') && $row->channel !== null ? (string) $row->channel : null,
                    'sale_id' => $row->sale_id !== null ? (string) $row->sale_id : null,
                    'expires_at' => property_exists($row, 'expires_at') ? $row->expires_at : null,
                    'created_at' => $row->created_at,
                ])
                ->values()
                ->all();
        }

        return [
            'enabled' => $enabled,
            'enrolled' => $enrolled,
            'enrolled_at' => $enrolledAt,
            'points' => $points,
            'cash_value_paise' => $cashValuePaise,
            'lifetime_earned' => $lifetimeEarned,
            'tiers_enabled' => false,
            'tiers' => [],
            'tier' => $tier,
            'next_tier' => $nextTier,
            'program' => $program,
            'history' => $history,
            'earn_rupees_per_point' => (int) ($program['earnRupeesPerPoint'] ?? 1),
            'redeem_paise_per_point' => $paisePerPoint,
            'min_redeem_points' => (int) ($program['minRedeemPoints'] ?? 1),
            'max_redeem_percent' => (int) ($program['maxRedeemPercent'] ?? 100),
        ];
    }

    /**
     * Explicitly opt-in enroll a customer into the store loyalty program and award welcome bonus idempotently.
     *
     * @return array<string, mixed>
     */
    public function enrollCustomer(string $tenantId, string $customerId, object $store, string $channel = 'online'): array
    {
        $program = $channel === 'online'
            ? $this->effectiveOnlineProgram($store)
            : $this->programForStore($store);

        $bonusAwarded = 0;
        $alreadyEnrolled = false;

        DB::transaction(function () use ($tenantId, $customerId, $program, $channel, &$bonusAwarded, &$alreadyEnrolled): void {
            $customer = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->lockForUpdate()
                ->first();

            if (! $customer) {
                throw new \RuntimeException('resource.not_found');
            }

            $alreadyEnrolled = ! empty($customer->loyalty_enrolled_at);
            if (! $alreadyEnrolled && Schema::hasColumn('customers', 'loyalty_enrolled_at')) {
                DB::table('customers')
                    ->where('id', $customerId)
                    ->update([
                        'loyalty_enrolled_at' => now(),
                        'updated_at' => now(),
                    ]);
            }

            if (max(0, (int) ($program['welcomeBonusPoints'] ?? 0)) > 0) {
                $bonusAwarded = $this->creditWelcomeBonus($tenantId, $customerId, $program, $channel);
            }
        });

        $fresh = DB::table('customers')
            ->where('id', $customerId)
            ->where('tenant_id', $tenantId)
            ->first();

        $profile = $this->customerLoyaltyProfile($tenantId, $fresh, $store);

        return array_merge($profile, [
            'welcome_bonus_awarded' => $bonusAwarded,
            'already_enrolled' => $alreadyEnrolled,
        ]);
    }

    /**
     * @param  array<string, mixed>  $program
     */
    public function allowsChannel(string $tenantId, array $program, string $channel): bool
    {
        if (! $this->isEntitled($tenantId)) {
            return false;
        }
        if (array_key_exists('enabled', $program) && $program['enabled'] === false) {
            return false;
        }
        $flag = $channel === 'online' ? 'onlineEnabled' : 'posEnabled';
        if (array_key_exists($flag, $program) && $program[$flag] === false) {
            return false;
        }

        return true;
    }

    /**
     * Flat member tier fallback (VIP tier ladders & earning multipliers are disabled).
     *
     * @param  array<string, mixed>|null  $program
     * @return array{key: string, name: string, minLifetimePoints: int, multiplier: float}
     */
    public function resolveTier(int $lifetimeEarned, ?array $program = null): array
    {
        return [
            'key' => 'member',
            'name' => 'Member',
            'minLifetimePoints' => 0,
            'multiplier' => 1.0,
        ];
    }

    public function lifetimeEarnedForCustomer(string $tenantId, string $customerId): int
    {
        return (int) DB::table('loyalty_entries')
            ->leftJoin('sales', 'sales.id', '=', 'loyalty_entries.sale_id')
            ->where('loyalty_entries.tenant_id', $tenantId)
            ->where('loyalty_entries.customer_id', $customerId)
            ->whereIn('loyalty_entries.direction', ['earn', 'bonus'])
            ->where(function ($q): void {
                $q->whereNull('sales.id')->orWhere('sales.status', '!=', 'voided');
            })
            ->sum('loyalty_entries.points');
    }

    /**
     * Compute maximum redeemable points and rupee discount paise consistently across POS, Cart Quote & PlaceOrder.
     *
     * @param  array<string, mixed>  $program
     * @return array{points: int, discount_paise: int, max_points: int, paise_per_point: int, min_points: int}
     */
    public function calculateRedemption(int $requestedPoints, int $availableBalance, int $billPaise, array $program): array
    {
        $paisePerPoint = max(1, (int) ($program['redeemPaisePerPoint'] ?? 100));
        $minPoints = max(1, (int) ($program['minRedeemPoints'] ?? 1));
        $maxPercent = min(100, max(1, (int) ($program['maxRedeemPercent'] ?? 100)));
        $maxRupeesCap = max(0, (int) ($program['maxRedeemRupeesCap'] ?? 0));

        $percentCapPaise = (int) floor($billPaise * ($maxPercent / 100));
        $rupeeCapPaise = $maxRupeesCap > 0 ? $maxRupeesCap * 100 : $billPaise;
        $maxDiscountPaise = max(0, min($percentCapPaise, $rupeeCapPaise, $billPaise));
        $maxPointsByBill = intdiv($maxDiscountPaise, $paisePerPoint);
        $maxPoints = max(0, min($availableBalance, $maxPointsByBill));

        $capped = min(max(0, $requestedPoints), $maxPoints);
        if ($capped < $minPoints) {
            return [
                'points' => 0,
                'discount_paise' => 0,
                'max_points' => $maxPoints,
                'paise_per_point' => $paisePerPoint,
                'min_points' => $minPoints,
            ];
        }

        return [
            'points' => $capped,
            'discount_paise' => $capped * $paisePerPoint,
            'max_points' => $maxPoints,
            'paise_per_point' => $paisePerPoint,
            'min_points' => $minPoints,
        ];
    }

    /**
     * Credit welcome bonus once for an enrolled customer when configured.
     */
    public function creditWelcomeBonus(string $tenantId, string $customerId, ?array $program = null, string $channel = 'system'): int
    {
        $program ??= $this->programForTenant($tenantId);
        if (! $this->isEntitled($tenantId) || ($program['enabled'] ?? true) === false) {
            return 0;
        }
        $bonus = max(0, (int) ($program['welcomeBonusPoints'] ?? 0));
        if ($bonus <= 0) {
            return 0;
        }

        return DB::transaction(function () use ($tenantId, $customerId, $bonus, $channel, $program): int {
            $customer = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->lockForUpdate()
                ->first();
            if (! $customer) {
                return 0;
            }

            $already = DB::table('loyalty_entries')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customerId)
                ->where('direction', 'bonus')
                ->where('note', 'Welcome signup bonus')
                ->exists();
            if ($already) {
                return 0;
            }

            $this->creditPoints($tenantId, $customerId, $bonus, 'bonus', null, 'Welcome signup bonus', null, $channel, $program);

            return $bonus;
        });
    }

    /**
     * Credit first-order bonus once on a customer's very first order/sale when configured.
     */
    public function creditFirstOrderBonus(string $tenantId, string $customerId, string $referenceId, array $program, string $channel): int
    {
        if (! $this->allowsChannel($tenantId, $program, $channel)) {
            return 0;
        }
        $bonus = max(0, (int) ($program['firstOrderBonusPoints'] ?? 0));
        if ($bonus <= 0) {
            return 0;
        }

        return DB::transaction(function () use ($tenantId, $customerId, $referenceId, $bonus, $channel, $program): int {
            // DB-53: Lock customer row before checking first-order eligibility and crediting points.
            $customer = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->lockForUpdate()
                ->first();
            if (! $customer) {
                return 0;
            }

            $already = DB::table('loyalty_entries')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customerId)
                ->where('direction', 'bonus')
                ->where('note', 'First order bonus')
                ->exists();
            if ($already) {
                return 0;
            }

            $priorEarns = DB::table('loyalty_entries')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customerId)
                ->where('direction', 'earn')
                ->where('sale_id', '!=', $referenceId)
                ->exists();
            if ($priorEarns) {
                return 0;
            }

            $this->creditPoints($tenantId, $customerId, $bonus, 'bonus', $referenceId, 'First order bonus', null, $channel, $program);

            return $bonus;
        });
    }

    /**
     * Manual or system point credit/debit with row locking and audit entry.
     */
    public function creditPoints(
        string $tenantId,
        string $customerId,
        int $points,
        string $direction,
        ?string $saleId,
        ?string $note,
        ?string $actorUserId,
        string $channel,
        ?array $program = null
    ): int {
        if ($points <= 0) {
            return 0;
        }
        $isCredit = in_array($direction, ['earn', 'bonus', 'refund', 'adjust_credit'], true);
        $storedDir = $direction === 'adjust_credit' || $direction === 'adjust_debit' ? 'adjust' : $direction;
        $expiryMonths = $isCredit ? max(0, (int) (($program ?? [])['expiryMonths'] ?? 0)) : 0;

        return DB::transaction(function () use ($tenantId, $customerId, $points, $isCredit, $storedDir, $saleId, $note, $actorUserId, $channel, $expiryMonths) {
            $customer = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->lockForUpdate()
                ->first();
            if (! $customer) {
                throw new \RuntimeException('resource.not_found');
            }

            $balance = (int) ($customer->loyalty_points ?? 0);
            $next = $isCredit ? $balance + $points : $balance - $points;
            if ($next < 0) {
                throw new \RuntimeException('loyalty.short');
            }

            $customerUpdates = [
                'loyalty_points' => $next,
                'updated_at' => now(),
            ];
            if ($isCredit && Schema::hasColumn('customers', 'loyalty_enrolled_at') && empty($customer->loyalty_enrolled_at)) {
                $customerUpdates['loyalty_enrolled_at'] = now();
            }
            DB::table('customers')->where('id', $customerId)->update($customerUpdates);

            DB::table('loyalty_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'customer_id' => $customerId,
                'sale_id' => $saleId,
                'direction' => $storedDir,
                'points' => $isCredit ? $points : ($storedDir === 'adjust' ? -$points : $points),
                'note' => $note,
                'actor_user_id' => $actorUserId,
                'channel' => $channel,
                'expires_at' => $expiryMonths > 0 ? now()->addMonths($expiryMonths) : null,
                'created_at' => now(),
            ]);

            return $next;
        });
    }

    /**
     * Expire overdue earned/bonus points safely via scheduled daily command (never drops below 0).
     */
    public function expireOverduePoints(): int
    {
        return app(TenantContext::class)->withoutTenantScope(function () {
            $expiredTotal = 0;

            $candidates = DB::table('loyalty_entries as le')
                ->join('customers as c', 'c.id', '=', 'le.customer_id')
                ->whereNull('c.deleted_at')
                ->whereIn('le.direction', ['earn', 'bonus', 'adjust', 'refund'])
                ->whereNotNull('le.expires_at')
                ->where('le.expires_at', '<=', now())
                ->where('le.points', '>', 0)
                ->selectRaw('le.tenant_id, le.customer_id')
                ->groupBy('le.tenant_id', 'le.customer_id')
                ->get();

            foreach ($candidates as $row) {
                DB::transaction(function () use ($row, &$expiredTotal): void {
                    $customer = DB::table('customers')
                        ->where('id', $row->customer_id)
                        ->where('tenant_id', $row->tenant_id)
                        ->whereNull('deleted_at')
                        ->lockForUpdate()
                        ->first();
                    if (! $customer || (int) $customer->loyalty_points <= 0) {
                        return;
                    }

                    $overduePts = (int) DB::table('loyalty_entries')
                        ->where('tenant_id', $row->tenant_id)
                        ->where('customer_id', $row->customer_id)
                        ->whereIn('direction', ['earn', 'bonus', 'adjust', 'refund'])
                        ->whereNotNull('expires_at')
                        ->where('expires_at', '<=', now())
                        ->where('points', '>', 0)
                        ->sum('points');

                    $alreadyExpired = (int) DB::table('loyalty_entries')
                        ->where('tenant_id', $row->tenant_id)
                        ->where('customer_id', $row->customer_id)
                        ->where('direction', 'expire')
                        ->sum('points');

                    $redeemed = (int) DB::table('loyalty_entries')
                        ->where('tenant_id', $row->tenant_id)
                        ->where('customer_id', $row->customer_id)
                        ->whereIn('direction', ['redeem', 'void_earn'])
                        ->sum('points');

                    $adjustDebits = (int) abs((int) DB::table('loyalty_entries')
                        ->where('tenant_id', $row->tenant_id)
                        ->where('customer_id', $row->customer_id)
                        ->where('direction', 'adjust')
                        ->where('points', '<', 0)
                        ->sum('points'));

                    $toExpire = max(0, $overduePts - $redeemed - $adjustDebits - $alreadyExpired);
                    if ($toExpire <= 0) {
                        return;
                    }

                    $deduct = min((int) $customer->loyalty_points, $toExpire);
                    if ($deduct <= 0) {
                        return;
                    }
                    DB::table('customers')->where('id', $customer->id)->update([
                        'loyalty_points' => (int) $customer->loyalty_points - $deduct,
                        'updated_at' => now(),
                    ]);
                    DB::table('loyalty_entries')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $row->tenant_id,
                        'customer_id' => $customer->id,
                        'sale_id' => null,
                        'direction' => 'expire',
                        'points' => $deduct,
                        'note' => 'Automatic point expiry',
                        'actor_user_id' => null,
                        'channel' => 'system',
                        'created_at' => now(),
                    ]);
                    $expiredTotal += $deduct;
                });
            }

            return $expiredTotal;
        });
    }
}
