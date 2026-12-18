<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        $now = now();

        // 1. Normalize legacy 'yearly' cycle rows to 'annual' in-place (preserving UUIDs for existing subscriptions).
        $yearlyPrices = DB::table('plan_prices')->where('cycle', 'yearly')->get();
        foreach ($yearlyPrices as $yp) {
            $hasAnnual = DB::table('plan_prices')
                ->where('plan_id', $yp->plan_id)
                ->where('cycle', 'annual')
                ->exists();
            if (! $hasAnnual) {
                DB::table('plan_prices')->where('id', $yp->id)->update([
                    'cycle' => 'annual',
                    'updated_at' => $now,
                ]);
            }
        }

        // Load feature lookup table (key -> id)
        $featuresByKey = DB::table('features')->pluck('id', 'key')->all();

        $allBooleanKeys = array_values(array_filter(
            array_keys($featuresByKey),
            static fn (string $k): bool => ! str_starts_with($k, 'limit.')
        ));

        $singleStoreBusinessFeatures = [];
        foreach ($allBooleanKeys as $k) {
            $singleStoreBusinessFeatures[$k] = $k === 'module.multi_store' ? 0 : 1;
        }

        $orgStarterFeatures = [
            'module.pos' => 1,
            'module.offline_pos' => 1,
            'module.kiosk' => 1,
            'module.kitchen' => 1,
            'module.inventory' => 1,
            'module.price_lists' => 1,
            'module.multi_store' => 1,
            'module.storefront' => 1,
            'module.delivery' => 1,
            'module.customers' => 1,
            'module.loyalty' => 1,
            'module.khata' => 1,
            'module.reports_advanced' => 1,
            'module.whatsapp' => 1,
            'apps.desktop' => 1,
            'apps.android' => 1,
            'apps.ios' => 1,
        ];

        $orgEnterpriseFeatures = [];
        foreach ($allBooleanKeys as $k) {
            $orgEnterpriseFeatures[$k] = 1;
        }

        $specs = [
            'starter' => [
                'name' => 'Starter',
                'target_kind' => 'single_store',
                'sort' => 1,
                'description' => 'Essential POS & online storefront for single-counter stores',
                'default_monthly' => 0,
                'default_annual' => 0,
                'default_trial' => 14,
                'values' => [
                    'module.pos' => 1,
                    'module.inventory' => 1,
                    'module.storefront' => 1,
                    'module.customers' => 1,
                    'module.multi_store' => 0,
                    'limit.stores' => 1,
                    'limit.staff' => 2,
                    'limit.products' => 100,
                    'limit.orders_per_month' => 300,
                    'limit.storage_mb' => 500,
                    'limit.sms_per_month' => 50,
                    'limit.ai_credits_per_month' => 0,
                    'limit.counters' => 2,
                ],
                'preserve_existing_features' => true,
            ],
            'professional' => [
                'name' => 'Professional',
                'target_kind' => 'single_store',
                'sort' => 2,
                'description' => 'Growing retail suite with delivery, loyalty, kiosk & advanced reports',
                'default_monthly' => 149900,
                'default_annual' => 1499000,
                'default_trial' => 14,
                'values' => [
                    'module.pos' => 1,
                    'module.inventory' => 1,
                    'module.storefront' => 1,
                    'module.customers' => 1,
                    'module.delivery' => 1,
                    'module.loyalty' => 1,
                    'module.khata' => 1,
                    'module.reports_advanced' => 1,
                    'module.price_lists' => 1,
                    'module.offline_pos' => 1,
                    'module.kiosk' => 1,
                    'module.kitchen' => 1,
                    'module.multi_store' => 0,
                    'limit.stores' => 1,
                    'limit.staff' => 10,
                    'limit.products' => 5000,
                    'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 5000,
                    'limit.sms_per_month' => 1000,
                    'limit.ai_credits_per_month' => 0,
                    'limit.counters' => 3,
                ],
                'preserve_existing_features' => true,
            ],
            'business' => [
                'name' => 'Business',
                'target_kind' => 'single_store',
                'sort' => 3,
                'description' => 'High-volume single store with AI tools, webhooks, REST API & companion apps',
                'default_monthly' => 299900,
                'default_annual' => 2999000,
                'default_trial' => 14,
                'values' => array_merge($singleStoreBusinessFeatures, [
                    'limit.stores' => 1,
                    'limit.staff' => 25,
                    'limit.products' => -1,
                    'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 25000,
                    'limit.sms_per_month' => 5000,
                    'limit.ai_credits_per_month' => 2500,
                    'limit.counters' => 10,
                ]),
                'preserve_existing_features' => true,
            ],
            'org-starter' => [
                'name' => 'Organization Starter',
                'target_kind' => 'organization',
                'sort' => 4,
                'description' => 'Multi-store directory, venue locations & centralized billing for up to 10 outlets',
                'default_monthly' => 349900,
                'default_annual' => 3499000,
                'default_trial' => 14,
                'values' => array_merge($orgStarterFeatures, [
                    'limit.stores' => 10,
                    'limit.staff' => 50,
                    'limit.products' => -1,
                    'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 25000,
                    'limit.sms_per_month' => 5000,
                    'limit.ai_credits_per_month' => 1000,
                    'limit.counters' => 20,
                ]),
                'preserve_existing_features' => true,
            ],
            'enterprise' => [
                'name' => 'Organization Enterprise',
                'target_kind' => 'organization',
                'sort' => 5,
                'description' => 'Unlimited-scale organization hub with AI suite, API access & 25+ member stores',
                'default_monthly' => 499900,
                'default_annual' => 4999000,
                'default_trial' => 14,
                'values' => array_merge($orgEnterpriseFeatures, [
                    'limit.stores' => 25,
                    'limit.staff' => -1,
                    'limit.products' => -1,
                    'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 50000,
                    'limit.sms_per_month' => 10000,
                    'limit.ai_credits_per_month' => 5000,
                    'limit.counters' => -1,
                ]),
                'preserve_existing_features' => true,
            ],
        ];

        foreach ($specs as $code => $spec) {
            $plan = DB::table('plans')->where('code', $code)->first();

            if (! $plan) {
                $planId = (string) Str::uuid7();
                DB::table('plans')->insert([
                    'id' => $planId,
                    'code' => $code,
                    'name' => $spec['name'],
                    'target_kind' => $spec['target_kind'],
                    'description' => $spec['description'],
                    'status' => 'active',
                    'sort' => $spec['sort'],
                    'is_public' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
                $isNew = true;
            } else {
                $planId = $plan->id;
                $updates = [
                    'target_kind' => $spec['target_kind'],
                    'sort' => $spec['sort'],
                    'status' => 'active',
                    'updated_at' => $now,
                ];
                if (empty($plan->description)) {
                    $updates['description'] = $spec['description'];
                }
                if ($code === 'enterprise' && trim((string) $plan->name) === 'Enterprise') {
                    $updates['name'] = $spec['name'];
                }
                DB::table('plans')->where('id', $planId)->update($updates);
                $isNew = false;
            }

            // Ensure monthly price exists
            $monthlyRow = DB::table('plan_prices')->where('plan_id', $planId)->where('cycle', 'monthly')->first();
            if (! $monthlyRow) {
                DB::table('plan_prices')->insert([
                    'id' => (string) Str::uuid7(),
                    'plan_id' => $planId,
                    'cycle' => 'monthly',
                    'amount_paise' => $spec['default_monthly'],
                    'compare_at_paise' => null,
                    'currency' => 'INR',
                    'trial_days' => $spec['default_trial'],
                    'active' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            } elseif ((int) $monthlyRow->trial_days === 0 && $spec['default_trial'] > 0 && $code !== 'starter') {
                DB::table('plan_prices')->where('id', $monthlyRow->id)->update([
                    'trial_days' => $spec['default_trial'],
                    'active' => true,
                    'updated_at' => $now,
                ]);
            }

            // Ensure annual price exists
            $annualRow = DB::table('plan_prices')->where('plan_id', $planId)->where('cycle', 'annual')->first();
            if (! $annualRow) {
                $baseMonthly = $monthlyRow ? (int) $monthlyRow->amount_paise : $spec['default_monthly'];
                DB::table('plan_prices')->insert([
                    'id' => (string) Str::uuid7(),
                    'plan_id' => $planId,
                    'cycle' => 'annual',
                    'amount_paise' => $isNew ? $spec['default_annual'] : (int) round($baseMonthly * 10),
                    'compare_at_paise' => $baseMonthly * 12,
                    'currency' => 'INR',
                    'trial_days' => $monthlyRow ? (int) $monthlyRow->trial_days : $spec['default_trial'],
                    'active' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }

            // Seed/sync missing features without overwriting custom edits on existing plans
            foreach ($featuresByKey as $key => $featureId) {
                $val = $spec['values'][$key] ?? 0;
                $existingPf = DB::table('plan_features')
                    ->where('plan_id', $planId)
                    ->where('feature_id', $featureId)
                    ->first();

                if (! $existingPf) {
                    DB::table('plan_features')->insert([
                        'id' => (string) Str::uuid7(),
                        'plan_id' => $planId,
                        'feature_id' => $featureId,
                        'value' => $val,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                } elseif (! $spec['preserve_existing_features']) {
                    DB::table('plan_features')->where('id', $existingPf->id)->update([
                        'value' => $val,
                        'updated_at' => $now,
                    ]);
                } elseif ($key === 'module.multi_store') {
                    $expectedMultiStore = $spec['target_kind'] === 'organization' ? 1 : 0;
                    if ((int) $existingPf->value !== $expectedMultiStore) {
                        DB::table('plan_features')->where('id', $existingPf->id)->update([
                            'value' => $expectedMultiStore,
                            'updated_at' => $now,
                        ]);
                    }
                }
            }
        }
    }

    public function down(): void
    {
        // Standard seeded plans are data records; leave intact on rollback.
    }
};
