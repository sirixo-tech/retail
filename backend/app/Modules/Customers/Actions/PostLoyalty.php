<?php

namespace App\Modules\Customers\Actions;

use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Plans\Support\Entitlement;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class PostLoyalty
{
    public function __construct(
        private Entitlement $entitlements,
        private LoyaltyProgramService $loyaltyService,
    ) {}

    /**
     * @return array<string, mixed>
     */
    public function program(object $store): array
    {
        return $this->loyaltyService->programForStore($store);
    }

    /**
     * @param  array<string, mixed>  $program
     */
    public function allowsChannel(array $program, string $channel): bool
    {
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
     * @param  array<string, mixed>  $program
     */
    public function earn(
        string $tenantId,
        ?string $customerId,
        string $saleId,
        int $totalPaise,
        array $program = [],
        string $channel = 'pos',
        bool $billHasDiscount = false
    ): int {
        if ($customerId === null || ! $this->entitlements->allows($tenantId, 'module.loyalty') || ! $this->allowsChannel($program, $channel)) {
            return 0;
        }
        if ($billHasDiscount && ! empty($program['excludeDiscountedItems'])) {
            return 0;
        }
        $configured = array_key_exists('earnRupeesPerPoint', $program) || array_key_exists('earn_rupees_per_point', $program);
        $minOrder = $configured ? max(0, (int) ($program['minOrderToEarnRupees'] ?? 0)) * 100 : 0;
        if ($totalPaise < $minOrder) {
            return 0;
        }
        $rupeesPerPoint = max(1, (int) ($program['earnRupeesPerPoint'] ?? $program['earn_rupees_per_point'] ?? 1));
        $basePoints = intdiv(max(0, $totalPaise), $rupeesPerPoint * 100);
        if ($basePoints === 0) {
            return 0;
        }

        // DB-53: Lock customer row before checking duplicate earn and updating loyalty_points.
        $customer = DB::table('customers')
            ->where('id', $customerId)
            ->where('tenant_id', $tenantId)
            ->lockForUpdate()
            ->first();
        if (! $customer) {
            return 0;
        }

        $already = DB::table('loyalty_entries')->where('sale_id', $saleId)->where('direction', 'earn')->exists();
        if ($already) {
            return 0;
        }

        // VIP tier multipliers are disabled: always use flat 1.0x earn rate.
        $points = max(1, $basePoints);
        $expiryMonths = max(0, (int) ($program['expiryMonths'] ?? 0));

        $this->write($tenantId, $customerId, $saleId, 'earn', $points, $channel, $expiryMonths);
        $bonus = $this->loyaltyService->creditFirstOrderBonus($tenantId, $customerId, $saleId, $program, $channel);

        return $points + $bonus;
    }

    /**
     * @param  array<string, mixed>  $program
     */
    public function redeem(string $tenantId, string $customerId, string $saleId, int $points, int $billPaise, array $program = [], string $channel = 'pos'): int
    {
        if ($points <= 0) {
            return 0;
        }
        if (! $this->entitlements->allows($tenantId, 'module.loyalty') || ! $this->allowsChannel($program, $channel)) {
            throw new RuntimeException('entitlement.module_disabled');
        }
        $minPoints = max(1, (int) ($program['minRedeemPoints'] ?? $program['min_redeem_points'] ?? 1));
        if ($points < $minPoints) {
            throw new RuntimeException('loyalty.short');
        }
        $customer = DB::table('customers')->where('id', $customerId)->where('tenant_id', $tenantId)->lockForUpdate()->first();
        if (! $customer) {
            throw new RuntimeException('resource.not_found');
        }
        if ($points > (int) $customer->loyalty_points) {
            throw new RuntimeException('loyalty.short');
        }
        $calc = $this->loyaltyService->calculateRedemption($points, (int) $customer->loyalty_points, $billPaise, $program);
        if ($calc['discount_paise'] <= 0 || $calc['points'] <= 0) {
            throw new RuntimeException('loyalty.too_large');
        }
        $this->write($tenantId, $customerId, $saleId, 'redeem', $calc['points'], $channel, 0);

        return $calc['discount_paise'];
    }

    public function reverseSale(string $saleId): void
    {
        $entries = DB::table('loyalty_entries')->where('sale_id', $saleId)->whereIn('direction', ['earn', 'bonus', 'redeem'])->get();
        if ($entries->isEmpty()) {
            return;
        }
        $customer = DB::table('customers')->where('id', $entries->first()->customer_id)->lockForUpdate()->first();
        if (! $customer) {
            return;
        }
        if (DB::table('loyalty_entries')->where('sale_id', $saleId)->where('direction', 'void')->exists()) {
            return;
        }

        $delta = 0;
        foreach ($entries as $entry) {
            $delta += in_array($entry->direction, ['earn', 'bonus'], true) ? -1 * (int) $entry->points : (int) $entry->points;
        }

        $current = (int) $customer->loyalty_points;
        // FLOW-19: Clamp balance at 0 instead of throwing loyalty.short so voids/cancellations
        // are NEVER blocked even if the customer already spent some earned points.
        $rawNext = $current + $delta;
        $clamped = $rawNext < 0;
        $next = max(0, $rawNext);
        $appliedDelta = $next - $current;

        DB::table('customers')->where('id', $customer->id)->update([
            'loyalty_points' => $next,
            'updated_at' => now(),
        ]);

        $note = $clamped
            ? 'Reversed on sale void (clamped to 0; customer had spent earned points)'
            : 'Reversed on sale void';

        DB::table('loyalty_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $customer->tenant_id,
            'customer_id' => $customer->id,
            'sale_id' => $saleId,
            'direction' => 'void',
            'points' => abs($appliedDelta),
            'note' => $note,
            'channel' => 'pos',
            'created_at' => now(),
        ]);
    }

    /**
     * Reverse proportional earned loyalty points on a sale return (clamped at 0 so returns are never blocked).
     */
    public function reverseProportional(string $saleId, int $refundPaise, int $saleTotalPaise, ?string $note = null): int
    {
        if ($refundPaise <= 0 || $saleTotalPaise <= 0) {
            return 0;
        }

        $earnEntries = DB::table('loyalty_entries')
            ->where('sale_id', $saleId)
            ->whereIn('direction', ['earn', 'bonus'])
            ->get();

        if ($earnEntries->isEmpty()) {
            return 0;
        }

        $customer = DB::table('customers')
            ->where('id', $earnEntries->first()->customer_id)
            ->lockForUpdate()
            ->first();
        if (! $customer) {
            return 0;
        }

        $totalEarned = (int) $earnEntries->sum('points');
        if ($totalEarned <= 0) {
            return 0;
        }

        $alreadyReversed = (int) DB::table('loyalty_entries')
            ->where('sale_id', $saleId)
            ->where('direction', 'void')
            ->sum('points');

        $remainingReversible = max(0, $totalEarned - $alreadyReversed);
        if ($remainingReversible <= 0) {
            return 0;
        }

        $proportional = (int) round($totalEarned * min(1.0, $refundPaise / $saleTotalPaise));
        $targetDeduct = min($remainingReversible, max(0, $proportional));
        if ($targetDeduct <= 0) {
            return 0;
        }

        $current = max(0, (int) $customer->loyalty_points);
        $actualDeduct = min($current, $targetDeduct);
        $clamped = $actualDeduct < $targetDeduct;

        if ($actualDeduct > 0) {
            DB::table('customers')->where('id', $customer->id)->update([
                'loyalty_points' => $current - $actualDeduct,
                'updated_at' => now(),
            ]);
        }

        DB::table('loyalty_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $customer->tenant_id,
            'customer_id' => $customer->id,
            'sale_id' => $saleId,
            'direction' => 'void',
            'points' => $actualDeduct,
            'note' => ($note ?: 'Reversed on sale return').($clamped ? ' (clamped to current balance)' : ''),
            'channel' => 'pos',
            'created_at' => now(),
        ]);

        return $actualDeduct;
    }

    public static function tier(int $earned, ?array $program = null): string
    {
        return 'member';
    }

    private function write(string $tenantId, string $customerId, ?string $saleId, string $direction, int $points, string $channel = 'pos', int $expiryMonths = 0): void
    {
        $customer = DB::table('customers')->where('id', $customerId)->lockForUpdate()->first();
        $balance = (int) ($customer->loyalty_points ?? 0);
        $next = $direction === 'earn' ? $balance + $points : $balance - $points;
        $updates = [
            'loyalty_points' => $next,
            'updated_at' => now(),
        ];
        if ($direction === 'earn' && Schema::hasColumn('customers', 'loyalty_enrolled_at') && empty($customer->loyalty_enrolled_at)) {
            $updates['loyalty_enrolled_at'] = now();
        }
        DB::table('customers')->where('id', $customerId)->update($updates);
        DB::table('loyalty_entries')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'customer_id' => $customerId,
            'sale_id' => $saleId,
            'direction' => $direction,
            'points' => $points,
            'channel' => $channel,
            'expires_at' => ($direction === 'earn' && $expiryMonths > 0) ? now()->addMonths($expiryMonths) : null,
            'created_at' => now(),
        ]);
    }
}
