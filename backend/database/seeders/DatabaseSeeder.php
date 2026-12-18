<?php

namespace Database\Seeders;

use App\Modules\Identity\Models\User;
use App\Modules\Plans\Models\Feature;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\PlanFeature;
use App\Modules\Plans\Models\PlanPrice;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $reservedSlugs = array_values(array_unique([
            'www', 'admin', 'superadmin', 'console', 'api', 'app', 'shop', 'store', 'org',
            'mail', 'smtp', 'static', 'cdn', 'assets', 'media', 'images', 'status',
            'docs', 'help', 'support', 'billing', 'pay', 'auth', 'login', 'welcome',
            'kiosk', 'pos', 'supplier', 'franchise', 'catalog', 'platform', 'selfx',
            'root', 'null', 'test', 'demo', 'staging', 'localhost',
            'track', 'account', 'cart', 'p', 'driver-app', 'customer-portal',
            'franchise-portal', 'staff-checkin', 'impersonate', 'reset-password',
        ]));

        foreach ($reservedSlugs as $slug) {
            DB::table('reserved_slugs')->insertOrIgnore(['slug' => $slug]);
        }

        $definitions = [
            ['module.pos', 'Point of sale', 'boolean', true],
            ['module.inventory', 'Inventory', 'boolean', true],
            ['module.storefront', 'Online store', 'boolean', true],
            ['module.delivery', 'Delivery', 'boolean', true],
            ['module.customers', 'Customers', 'boolean', false],
            ['module.loyalty', 'Loyalty', 'boolean', true],
            ['module.khata', 'Customer credit', 'boolean', true],
            ['module.reports_advanced', 'Advanced reports', 'boolean', true],
            ['module.price_lists', 'Extra price lists', 'boolean', true],
            ['module.ai_reports', 'AI reports', 'boolean', true],
            ['module.ai_product_create', 'AI product entry', 'boolean', false],
            ['module.ai_assistant', 'Shopping assistant', 'boolean', false],
            ['module.accounting_export', 'Accounting export', 'boolean', false],
            ['module.webhooks', 'Webhooks', 'boolean', false],
            ['module.api_keys', 'API keys', 'boolean', false],
            ['module.custom_domain', 'Custom domain', 'boolean', false],
            ['module.multi_store', 'Multiple stores', 'boolean', true],
            ['module.offline_pos', 'Offline billing', 'boolean', true],
            ['module.kiosk', 'Self-ordering kiosk', 'boolean', true],
            ['module.whatsapp', 'WhatsApp', 'boolean', true],
            ['apps.android', 'Android app', 'boolean', false],
            ['apps.ios', 'iOS app', 'boolean', false],
            ['apps.windows', 'Windows app', 'boolean', false],
            ['apps.desktop', 'Desktop app', 'boolean', false],
            ['limit.stores', 'Stores', 'integer', true],
            ['limit.staff', 'Staff', 'integer', true],
            ['limit.products', 'Products', 'integer', true],
            ['limit.orders_per_month', 'Orders / month', 'integer', true],
            ['limit.storage_mb', 'Storage (MB)', 'integer', false],
            ['limit.sms_per_month', 'SMS / month', 'integer', true],
            ['limit.ai_credits_per_month', 'AI credits / month', 'integer', false],
            ['limit.counters', 'Counters', 'integer', false],
        ];

        $features = [];
        foreach ($definitions as [$key, $name, $type, $public]) {
            $features[$key] = Feature::query()->firstOrCreate(
                ['key' => $key],
                ['name' => $name, 'value_type' => $type, 'show_on_pricing' => $public],
            );
        }

        $plans = [
            'starter' => [
                'name' => 'Starter',
                'target_kind' => 'single_store',
                'description' => 'Essential POS & online storefront for single-counter stores',
                'sort' => 1,
                'monthly' => 0,
                'annual' => 0,
                'trial' => 14,
                'values' => [
                    'module.pos' => 1, 'module.inventory' => 1, 'module.storefront' => 1, 'module.customers' => 1,
                    'limit.stores' => 1, 'limit.staff' => 2, 'limit.products' => 100, 'limit.orders_per_month' => 300,
                    'limit.storage_mb' => 500, 'limit.sms_per_month' => 50, 'limit.ai_credits_per_month' => 0, 'limit.counters' => 2,
                ],
            ],
            'professional' => [
                'name' => 'Professional',
                'target_kind' => 'single_store',
                'description' => 'Growing retail suite with delivery, loyalty, kiosk & advanced reports',
                'sort' => 2,
                'monthly' => 149900,
                'annual' => 1499000,
                'trial' => 14,
                'values' => [
                    'module.pos' => 1, 'module.inventory' => 1, 'module.storefront' => 1, 'module.customers' => 1,
                    'module.delivery' => 1, 'module.loyalty' => 1, 'module.khata' => 1, 'module.reports_advanced' => 1,
                    'module.price_lists' => 1, 'module.offline_pos' => 1, 'module.kiosk' => 1,
                    'limit.stores' => 1, 'limit.staff' => 10, 'limit.products' => 5000, 'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 5000, 'limit.sms_per_month' => 1000, 'limit.ai_credits_per_month' => 0, 'limit.counters' => 3,
                ],
            ],
            'business' => [
                'name' => 'Business',
                'target_kind' => 'single_store',
                'description' => 'High-volume single store with AI tools, webhooks, REST API & companion apps',
                'sort' => 3,
                'monthly' => 299900,
                'annual' => 2999000,
                'trial' => 14,
                'values' => [
                    'module.pos' => 1, 'module.inventory' => 1, 'module.storefront' => 1, 'module.customers' => 1,
                    'module.delivery' => 1, 'module.loyalty' => 1, 'module.khata' => 1, 'module.reports_advanced' => 1,
                    'module.price_lists' => 1, 'module.offline_pos' => 1, 'module.kiosk' => 1,
                    'module.whatsapp' => 1, 'module.custom_domain' => 1, 'module.api_keys' => 1, 'module.webhooks' => 1,
                    'module.accounting_export' => 1, 'module.ai_reports' => 1, 'module.ai_product_create' => 1, 'module.ai_assistant' => 1,
                    'apps.android' => 1, 'apps.ios' => 1, 'apps.windows' => 1, 'apps.desktop' => 1,
                    'limit.stores' => 1, 'limit.staff' => 25, 'limit.products' => -1, 'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 25000, 'limit.sms_per_month' => 5000, 'limit.ai_credits_per_month' => 2500, 'limit.counters' => 10,
                ],
            ],
            'org-starter' => [
                'name' => 'Organization Starter',
                'target_kind' => 'organization',
                'description' => 'Multi-store directory, venue locations & centralized billing for up to 10 outlets',
                'sort' => 4,
                'monthly' => 349900,
                'annual' => 3499000,
                'trial' => 14,
                'values' => [
                    'module.pos' => 1, 'module.inventory' => 1, 'module.storefront' => 1, 'module.customers' => 1,
                    'module.delivery' => 1, 'module.loyalty' => 1, 'module.khata' => 1, 'module.reports_advanced' => 1,
                    'module.price_lists' => 1, 'module.offline_pos' => 1, 'module.multi_store' => 1,
                    'module.kiosk' => 1, 'module.whatsapp' => 1,
                    'apps.android' => 1, 'apps.ios' => 1, 'apps.desktop' => 1,
                    'limit.stores' => 10, 'limit.staff' => 50, 'limit.products' => -1, 'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 25000, 'limit.sms_per_month' => 5000, 'limit.ai_credits_per_month' => 1000, 'limit.counters' => 20,
                ],
            ],
            'enterprise' => [
                'name' => 'Organization Enterprise',
                'target_kind' => 'organization',
                'description' => 'Unlimited-scale organization hub with AI suite, API access & 25+ member stores',
                'sort' => 5,
                'monthly' => 499900,
                'annual' => 4999000,
                'trial' => 14,
                'values' => [
                    'module.pos' => 1, 'module.inventory' => 1, 'module.storefront' => 1, 'module.customers' => 1,
                    'module.delivery' => 1, 'module.loyalty' => 1, 'module.khata' => 1, 'module.reports_advanced' => 1,
                    'module.price_lists' => 1, 'module.offline_pos' => 1, 'module.multi_store' => 1,
                    'module.kiosk' => 1, 'module.whatsapp' => 1, 'module.custom_domain' => 1,
                    'module.api_keys' => 1, 'module.webhooks' => 1, 'module.accounting_export' => 1,
                    'module.ai_reports' => 1, 'module.ai_product_create' => 1, 'module.ai_assistant' => 1,
                    'apps.android' => 1, 'apps.ios' => 1, 'apps.windows' => 1, 'apps.desktop' => 1,
                    'limit.stores' => 25, 'limit.staff' => -1, 'limit.products' => -1, 'limit.orders_per_month' => -1,
                    'limit.storage_mb' => 50000, 'limit.sms_per_month' => 10000, 'limit.ai_credits_per_month' => 5000, 'limit.counters' => -1,
                ],
            ],
        ];

        foreach ($plans as $code => $spec) {
            $plan = Plan::query()->where('code', $code)->first();
            if (! $plan) {
                $plan = Plan::query()->create([
                    'code' => $code,
                    'name' => $spec['name'],
                    'target_kind' => $spec['target_kind'],
                    'description' => $spec['description'],
                    'status' => 'active',
                    'sort' => $spec['sort'],
                    'is_public' => true,
                ]);
            }

            PlanPrice::query()->firstOrCreate(
                ['plan_id' => $plan->id, 'cycle' => 'monthly'],
                [
                    'amount_paise' => $spec['monthly'],
                    'compare_at_paise' => null,
                    'currency' => 'INR',
                    'trial_days' => $spec['trial'],
                    'active' => true,
                ],
            );
            PlanPrice::query()->firstOrCreate(
                ['plan_id' => $plan->id, 'cycle' => 'annual'],
                [
                    'amount_paise' => $spec['annual'],
                    'compare_at_paise' => $spec['monthly'] * 12,
                    'currency' => 'INR',
                    'trial_days' => $spec['trial'],
                    'active' => true,
                ],
            );

            foreach ($features as $key => $feature) {
                PlanFeature::query()->firstOrCreate(
                    ['plan_id' => $plan->id, 'feature_id' => $feature->id],
                    ['value' => $spec['values'][$key] ?? 0],
                );
            }
        }

        if (! app()->isProduction()) {
            if (! User::query()->where('email', 'admin@selfx.test')->exists()) {
                User::query()->create([
                    'kind' => 'platform',
                    'name' => 'Super Admin',
                    'email' => 'admin@selfx.test',
                    'password' => 'password',
                    'must_change_password' => false,
                    'status' => 'active',
                ]);
            }
        } else {
            $adminEmail = trim((string) env('PLATFORM_ADMIN_EMAIL', ''));
            $adminPassword = (string) env('PLATFORM_ADMIN_PASSWORD', '');
            if ($adminEmail !== '' && $adminPassword !== '' && ! User::query()->where('email', $adminEmail)->exists()) {
                User::query()->create([
                    'kind' => 'platform',
                    'name' => 'Platform Admin',
                    'email' => $adminEmail,
                    'password' => $adminPassword,
                    'must_change_password' => true,
                    'status' => 'active',
                ]);
            }
        }

        $this->call(CatalogSeeder::class);
    }
}
