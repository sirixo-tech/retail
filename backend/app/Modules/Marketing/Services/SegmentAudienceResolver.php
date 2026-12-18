<?php

declare(strict_types=1);

namespace App\Modules\Marketing\Services;

use App\Modules\Loyalty\Services\LoyaltyProgramService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Single source of truth for evaluating Marketing Segments (BOTH estimated_count AND dispatch audience)
 * plus auto-seeding default segments, templates, and lifecycle automations for any tenant.
 */
class SegmentAudienceResolver
{
    public function ensureDefaults(string $tenantId): void
    {
        if (DB::table('marketing_segments')->where('tenant_id', $tenantId)->count() === 0) {
            $now = now();
            $defaults = [
                [
                    'name' => 'All Store Customers',
                    'description' => 'Every active customer from POS billing and Online Store orders.',
                    'rules' => ['criteria' => 'all_customers'],
                ],
                [
                    'name' => 'Online Store Buyers',
                    'description' => 'Shoppers who have placed at least one online delivery order.',
                    'rules' => ['criteria' => 'online_buyers'],
                ],
                [
                    'name' => 'VIP & High Spenders',
                    'description' => 'Customers with lifetime spend of ₹2,000+ or Gold/Platinum loyalty status.',
                    'rules' => ['criteria' => 'vip', 'min_spend_paise' => 200000],
                ],
                [
                    'name' => 'Inactive Customers (30+ Days)',
                    'description' => 'Previous buyers whose last purchase was over 30 days ago.',
                    'rules' => ['criteria' => 'inactive', 'inactive_days' => 30],
                ],
                [
                    'name' => 'Frequent Shoppers (3+ Orders)',
                    'description' => 'Repeat customers with 3 or more completed POS or online orders.',
                    'rules' => ['criteria' => 'frequent', 'min_orders' => 3],
                ],
            ];

            foreach ($defaults as $seg) {
                DB::table('marketing_segments')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'name' => $seg['name'],
                    'description' => $seg['description'],
                    'rules' => json_encode($seg['rules']),
                    'estimated_count' => 0,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        }

        if (DB::table('marketing_automations')->where('tenant_id', $tenantId)->count() === 0) {
            $now = now();
            $automations = [
                [
                    'trigger_key' => 'welcome_new_customer',
                    'name' => 'Welcome New Customer',
                    'channel' => 'whatsapp',
                    'delay_hours' => 0,
                    'inactivity_days' => 0,
                    'subject' => 'Welcome to {{store_name}}!',
                    'message_body' => 'Hi {{customer_name}}, welcome to {{store_name}}! Explore fresh arrivals and everyday essentials at {{store_url}}.',
                ],
                [
                    'trigger_key' => 'winback_30d',
                    'name' => '30-Day Win-Back Reminder',
                    'channel' => 'whatsapp',
                    'delay_hours' => 0,
                    'inactivity_days' => 30,
                    'subject' => 'We miss you at {{store_name}}!',
                    'message_body' => 'Hi {{customer_name}}, it has been a while since your last visit to {{store_name}}. Use code {{coupon_code}} on your next order at {{store_url}}!',
                ],
                [
                    'trigger_key' => 'post_purchase_thank_you',
                    'name' => 'Post-Purchase Thank You',
                    'channel' => 'whatsapp',
                    'delay_hours' => 2,
                    'inactivity_days' => 0,
                    'subject' => 'Thank you for shopping with {{store_name}}',
                    'message_body' => 'Thank you {{customer_name}} for shopping at {{store_name}}! You now have {{points_balance}} reward points. Shop again anytime at {{store_url}}.',
                ],
            ];

            foreach ($automations as $auto) {
                DB::table('marketing_automations')->insertOrIgnore([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'trigger_key' => $auto['trigger_key'],
                    'name' => $auto['name'],
                    'channel' => $auto['channel'],
                    'is_enabled' => false,
                    'delay_hours' => $auto['delay_hours'],
                    'inactivity_days' => $auto['inactivity_days'],
                    'coupon_id' => null,
                    'coupon_code' => null,
                    'subject' => $auto['subject'],
                    'message_body' => $auto['message_body'],
                    'sent_count' => 0,
                    'last_run_at' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        }
    }

    /**
     * Resolve exact audience rows for a segment name, segment ID, or explicit rule array.
     *
     * @param  array<string, mixed>|null  $explicitRules
     * @return list<array{customer_id: ?string, name: string, contact: string, phone: ?string, email: ?string, loyalty_points: int}>
     */
    public function resolveAudience(
        string $tenantId,
        string $segmentRef,
        string $channel = 'any',
        ?array $explicitRules = null
    ): array {
        $rules = $explicitRules;
        if ($rules === null) {
            $segRow = DB::table('marketing_segments')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($segmentRef): void {
                    if (Str::isUuid($segmentRef)) {
                        $q->where('id', $segmentRef)->orWhere('name', $segmentRef);
                    } else {
                        $q->where('name', $segmentRef);
                    }
                })
                ->first();
            if ($segRow && $segRow->rules) {
                $decoded = json_decode((string) $segRow->rules, true);
                if (is_array($decoded) && $decoded !== []) {
                    $rules = $decoded;
                }
            }
        }

        $criteria = $this->normalizeCriteria($segmentRef, $rules ?? []);

        // Aggregate real order + POS sale stats per customer_id & normalized 10-digit phone
        $orderAgg = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['cancelled', 'rejected'])
            ->selectRaw('customer_phone, COUNT(*) as order_count, COALESCE(SUM(total_paise), 0) as total_paise, MAX(created_at) as last_order_at, MAX(customer_name) as customer_name')
            ->groupBy('customer_phone')
            ->get();

        $onlineByPhone = [];
        foreach ($orderAgg as $row) {
            $p = $this->normPhone((string) ($row->customer_phone ?? ''));
            if ($p === '') {
                continue;
            }
            if (! isset($onlineByPhone[$p])) {
                $onlineByPhone[$p] = [
                    'orders' => 0,
                    'spend_paise' => 0,
                    'last_at' => null,
                    'name' => (string) ($row->customer_name ?: 'Customer'),
                    'raw_phone' => (string) $row->customer_phone,
                ];
            }
            $onlineByPhone[$p]['orders'] += (int) $row->order_count;
            $onlineByPhone[$p]['spend_paise'] += (int) $row->total_paise;
            $last = (string) ($row->last_order_at ?? '');
            if ($last !== '' && ($onlineByPhone[$p]['last_at'] === null || $last > $onlineByPhone[$p]['last_at'])) {
                $onlineByPhone[$p]['last_at'] = $last;
            }
        }

        $posAgg = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'voided')
            ->whereNotNull('customer_id')
            ->selectRaw('customer_id, COUNT(*) as sale_count, COALESCE(SUM(total_paise), 0) as total_paise, MAX(created_at) as last_sale_at')
            ->groupBy('customer_id')
            ->get()
            ->keyBy('customer_id');

        $manualMemberIds = null;
        if ($criteria['type'] === 'manual_segment' && ! empty($criteria['manual_segment_id'])) {
            $manualMemberIds = DB::table('customer_segment_members')
                ->where('segment_id', $criteria['manual_segment_id'])
                ->pluck('customer_id')
                ->map(fn ($id) => (string) $id)
                ->flip()
                ->all();
        }

        $customers = DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get([
                'id',
                'name',
                'phone_e164',
                'email',
                'loyalty_points',
                'khata_balance_paise',
                'created_at',
                'updated_at',
            ]);

        $loyaltyService = app(LoyaltyProgramService::class);
        $defaultStore = DB::table('stores')->where('tenant_id', $tenantId)->whereNull('deleted_at')->orderByDesc('is_default')->first();
        $loyaltyProgram = $defaultStore ? $loyaltyService->programForStore($defaultStore) : $loyaltyService->defaultProgram();

        $lifetimeEarnedByCustomer = DB::table('loyalty_entries')
            ->where('tenant_id', $tenantId)
            ->whereIn('direction', ['earn', 'bonus'])
            ->selectRaw('customer_id, COALESCE(SUM(points), 0) as earned')
            ->groupBy('customer_id')
            ->pluck('earned', 'customer_id');

        $seenKeys = [];
        $matched = [];
        $seenPhones = [];

        foreach ($customers as $c) {
            $p10 = $this->normPhone((string) ($c->phone_e164 ?? ''));
            if ($p10 !== '') {
                $seenPhones[$p10] = true;
            }
            $online = $p10 !== '' ? ($onlineByPhone[$p10] ?? null) : null;
            $pos = $posAgg->get($c->id);

            $onlineOrders = (int) ($online['orders'] ?? 0);
            $posOrders = (int) ($pos->sale_count ?? 0);
            $totalOrders = $onlineOrders + $posOrders;
            $totalSpendPaise = (int) ($online['spend_paise'] ?? 0) + (int) ($pos->total_paise ?? 0);

            $lastActivity = null;
            if (! empty($online['last_at'])) {
                $lastActivity = $online['last_at'];
            }
            if (! empty($pos?->last_sale_at) && ($lastActivity === null || $pos->last_sale_at > $lastActivity)) {
                $lastActivity = (string) $pos->last_sale_at;
            }

            $lifetimePts = max((int) $c->loyalty_points, (int) ($lifetimeEarnedByCustomer[$c->id] ?? 0));
            $tier = $loyaltyService->resolveTier($lifetimePts, $loyaltyProgram)['key'];

            $passes = $this->matchesCriteria($criteria, [
                'customer_id' => (string) $c->id,
                'online_orders' => $onlineOrders,
                'total_orders' => $totalOrders,
                'total_spend_paise' => $totalSpendPaise,
                'last_activity_at' => $lastActivity,
                'created_at' => (string) $c->created_at,
                'khata_balance_paise' => (int) ($c->khata_balance_paise ?? 0),
                'loyalty_points' => (int) ($c->loyalty_points ?? 0),
                'tier' => $tier,
                'manual_member_ids' => $manualMemberIds,
            ]);

            if (! $passes) {
                continue;
            }

            $contact = $this->pickContact($channel, $c->phone_e164, $c->email);
            if ($contact === null) {
                continue;
            }

            $dedupeKey = strtolower($contact);
            if (isset($seenKeys[$dedupeKey])) {
                continue;
            }
            $seenKeys[$dedupeKey] = true;

            $matched[] = [
                'customer_id' => (string) $c->id,
                'name' => trim((string) ($c->name ?: 'Customer')),
                'contact' => $contact,
                'phone' => $c->phone_e164 ? (string) $c->phone_e164 : null,
                'email' => $c->email ? (string) $c->email : null,
                'loyalty_points' => (int) ($c->loyalty_points ?? 0),
            ];
        }

        // Include guest online-order shoppers who are not yet in customers table (for phone-based or 'any' channel)
        if ($channel !== 'email') {
            foreach ($onlineByPhone as $p10 => $online) {
                if (isset($seenPhones[$p10])) {
                    continue;
                }
                $passes = $this->matchesCriteria($criteria, [
                    'customer_id' => null,
                    'online_orders' => $online['orders'],
                    'total_orders' => $online['orders'],
                    'total_spend_paise' => $online['spend_paise'],
                    'last_activity_at' => $online['last_at'],
                    'created_at' => (string) ($online['last_at'] ?? now()->toDateTimeString()),
                    'khata_balance_paise' => 0,
                    'loyalty_points' => 0,
                    'tier' => 'bronze',
                    'manual_member_ids' => $manualMemberIds,
                ]);
                if (! $passes) {
                    continue;
                }
                $contact = $online['raw_phone'];
                $dedupeKey = strtolower($contact);
                if (isset($seenKeys[$dedupeKey])) {
                    continue;
                }
                $seenKeys[$dedupeKey] = true;

                $matched[] = [
                    'customer_id' => null,
                    'name' => trim($online['name']) ?: 'Customer',
                    'contact' => $contact,
                    'phone' => $contact,
                    'email' => null,
                    'loyalty_points' => 0,
                ];
            }
        }

        return $matched;
    }

    /**
     * @param  array<string, mixed>  $rules
     * @return array<string, mixed>
     */
    public function normalizeCriteria(string $segmentName, array $rules): array
    {
        $rawType = strtolower(trim((string) ($rules['criteria'] ?? $rules['type'] ?? '')));
        $segLower = strtolower(trim($segmentName));

        if ($rawType === '' && $segLower !== '') {
            if (str_contains($segLower, 'inactive') || str_contains($segLower, 'dormant') || str_contains($segLower, 'winback')) {
                $rawType = 'inactive';
            } elseif (str_contains($segLower, 'vip') || str_contains($segLower, 'high spend') || str_contains($segLower, 'loyal')) {
                $rawType = 'vip';
            } elseif (str_contains($segLower, 'frequent') || str_contains($segLower, 'repeat')) {
                $rawType = 'frequent';
            } elseif (str_contains($segLower, 'online')) {
                $rawType = 'online_buyers';
            } elseif (str_contains($segLower, 'khata') || str_contains($segLower, 'credit')) {
                $rawType = 'khata';
            } elseif (str_contains($segLower, 'new')) {
                $rawType = 'new_customers';
            } else {
                $rawType = 'all_customers';
            }
        }

        // Map UI criteria aliases cleanly
        $mapped = match ($rawType) {
            'all', 'all_customers', '' => 'all_customers',
            'online', 'online_buyers', 'online_only' => 'online_buyers',
            'vip', 'high_spend', 'high_value', 'spenders' => 'vip',
            'inactive', 'dormant', 'winback', 'inactive_30d', 'at_risk' => 'inactive',
            'frequent', 'repeat', 'repeat_buyers', 'frequent_3plus' => 'frequent',
            'new', 'new_customers', 'recent' => 'new_customers',
            'khata', 'credit', 'credit_balance' => 'khata',
            'loyalty_tier', 'tier' => 'loyalty_tier',
            'manual_segment' => 'manual_segment',
            default => $rawType,
        };

        $minSpendPaise = isset($rules['min_spend_paise'])
            ? (int) $rules['min_spend_paise']
            : (isset($rules['min_spend_rupees']) ? (int) $rules['min_spend_rupees'] * 100 : 200000);

        return [
            'type' => $mapped,
            'min_spend_paise' => max(0, $minSpendPaise),
            'min_orders' => max(1, (int) ($rules['min_orders'] ?? 3)),
            'inactive_days' => max(1, (int) ($rules['inactive_days'] ?? $rules['days'] ?? 30)),
            'new_days' => max(1, (int) ($rules['new_days'] ?? $rules['days'] ?? 30)),
            'min_loyalty_points' => max(0, (int) ($rules['min_loyalty_points'] ?? 250)),
            'tier' => strtolower(trim((string) ($rules['tier'] ?? 'gold'))),
            'manual_segment_id' => isset($rules['manual_segment_id']) ? (string) $rules['manual_segment_id'] : null,
        ];
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @param  array<string, mixed>  $metrics
     */
    private function matchesCriteria(array $criteria, array $metrics): bool
    {
        return match ($criteria['type']) {
            'all_customers' => true,
            'online_buyers' => $metrics['online_orders'] > 0,
            'vip' => $metrics['total_spend_paise'] >= $criteria['min_spend_paise']
                || ($criteria['min_loyalty_points'] > 0 && $metrics['loyalty_points'] >= $criteria['min_loyalty_points']),
            'frequent' => $metrics['total_orders'] >= $criteria['min_orders'],
            'inactive' => $metrics['last_activity_at'] !== null
                && $metrics['last_activity_at'] <= now()->subDays($criteria['inactive_days'])->toDateTimeString(),
            'new_customers' => $metrics['created_at'] >= now()->subDays($criteria['new_days'])->toDateTimeString(),
            'khata' => $metrics['khata_balance_paise'] > 0,
            'loyalty_tier' => $metrics['tier'] === $criteria['tier'],
            'manual_segment' => $metrics['customer_id'] !== null
                && is_array($metrics['manual_member_ids'])
                && isset($metrics['manual_member_ids'][$metrics['customer_id']]),
            default => true,
        };
    }

    private function pickContact(string $channel, ?string $phone, ?string $email): ?string
    {
        $cleanEmail = trim((string) ($email ?? ''));
        $cleanPhone = trim((string) ($phone ?? ''));

        if ($channel === 'email') {
            return filter_var($cleanEmail, FILTER_VALIDATE_EMAIL) ? $cleanEmail : null;
        }
        if ($channel === 'sms' || $channel === 'whatsapp') {
            return strlen($this->normPhone($cleanPhone)) >= 10 ? $cleanPhone : null;
        }

        // 'any' (for segment counts)
        if (strlen($this->normPhone($cleanPhone)) >= 10) {
            return $cleanPhone;
        }

        return filter_var($cleanEmail, FILTER_VALIDATE_EMAIL) ? $cleanEmail : null;
    }

    private function normPhone(string $raw): string
    {
        $digits = preg_replace('/\D+/', '', $raw) ?? '';
        if (strlen($digits) >= 10) {
            return substr($digits, -10);
        }

        return $digits;
    }
}
