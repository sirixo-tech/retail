<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Http\Middleware\RequireBusinessFeature;
use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\BusinessFeatures;
use App\Support\BusinessModules;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class V17BusinessFeaturesGovernanceTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{admin: User, tenantA: Tenant, storeA: Store, ownerA: User, tenantB: Tenant, storeB: Store, ownerB: User}
     */
    private function seedPlatformAndTwoTenants(): array
    {
        $this->seed(DatabaseSeeder::class);

        $admin = User::query()->where('kind', 'platform')->firstOrFail();

        $tenantA = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Alpha Retail Co',
            'legal_name' => 'Alpha Retail Co',
            'owner_name' => 'Alpha Owner',
            'slug' => 'alpha-retail',
            'email' => 'owner@alpha-retail.test',
            'password' => 'SecretPass123!',
            'plan_code' => 'business',
        ], null);

        $tenantB = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Beta Retail Co',
            'legal_name' => 'Beta Retail Co',
            'owner_name' => 'Beta Owner',
            'slug' => 'beta-retail',
            'email' => 'owner@beta-retail.test',
            'password' => 'SecretPass123!',
            'plan_code' => 'business',
        ], null);

        $storeA = Store::withoutTenancy()->where('tenant_id', $tenantA->id)->firstOrFail();
        $storeB = Store::withoutTenancy()->where('tenant_id', $tenantB->id)->firstOrFail();

        $ownerA = User::query()->where('email', 'owner@alpha-retail.test')->firstOrFail();
        $ownerA->update(['must_change_password' => false]);

        $ownerB = User::query()->where('email', 'owner@beta-retail.test')->firstOrFail();
        $ownerB->update(['must_change_password' => false]);

        BusinessModules::forgetCache();
        BusinessModules::forgetCache((string) $tenantA->id);
        BusinessModules::forgetCache((string) $tenantB->id);
        BusinessFeatures::forgetCache();
        BusinessFeatures::forgetCache((string) $tenantA->id);
        BusinessFeatures::forgetCache((string) $tenantB->id);

        return [
            'admin' => $admin,
            'tenantA' => $tenantA,
            'storeA' => $storeA,
            'ownerA' => $ownerA,
            'tenantB' => $tenantB,
            'storeB' => $storeB,
            'ownerB' => $ownerB,
        ];
    }

    public function test_canonical_feature_catalog_and_rls_registration(): void
    {
        $catalog = BusinessFeatures::catalog();
        $keys = BusinessFeatures::keys();
        $moduleKeys = BusinessModules::keys();

        $this->assertGreaterThanOrEqual(61, count($catalog));
        $this->assertSame(count($catalog), count(array_unique($keys)));

        $requiredKeys = [
            'orders.store_display', 'orders.returns', 'orders.split_fulfillment',
            'pos.terminals', 'pos.offline_sales', 'pos.barcode_weighing', 'pos.allow_overselling',
            'online_store.delivery_slots', 'online_store.delivery_map', 'online_store.driver_app',
            'online_store.collections', 'online_store.banners', 'online_store.coupons',
            'online_store.promotions', 'online_store.gift_cards', 'online_store.reviews',
            'online_store.faqs', 'online_store.subscribers', 'online_store.voice_assistant',
            'products.shared_catalog', 'products.price_lists', 'products.size_guides',
            'products.time_slots', 'products.popular_items', 'products.barcode_labels',
            'products.bulk_import', 'products.combos', 'products.ai_upload', 'products.ai_bulk',
            'inventory.warehouses', 'inventory.transfers', 'inventory.cycle_counts',
            'inventory.bins', 'inventory.expiry', 'inventory.damages',
            'inventory.purchase_orders', 'inventory.suppliers', 'inventory.opening_stock',
            'customers.portal', 'customers.deletion_requests',
            'loyalty.program',
            'marketing.campaigns', 'marketing.push', 'marketing.segments', 'marketing.templates',
            'franchise.portal',
            'team.branches', 'team.roles',
            'hrm.attendance', 'hrm.leaves', 'hrm.payroll', 'hrm.contracts', 'hrm.staff_qr', 'hrm.self_attendance',
            'devices.printers', 'devices.kiosks', 'devices.qr_builder', 'devices.apps', 'devices.hardware_store',
            'fleet.telematics',
            'reports.ai', 'reports.profit_loss', 'reports.cash_flow', 'reports.gst_export',
            'settings.custom_domain', 'settings.masked_calling', 'settings.localization',
        ];

        foreach ($requiredKeys as $expectedKey) {
            $this->assertContains($expectedKey, $keys, "Missing feature key {$expectedKey}");
        }

        $byKey = [];
        foreach ($catalog as $item) {
            $byKey[$item['key']] = $item;
            $this->assertContains($item['module'], $moduleKeys, "Unknown parent module {$item['module']} on {$item['key']}");
            $this->assertTrue((bool) $item['default_enabled'], "Feature {$item['key']} must default to true");
            $this->assertNotEmpty(trim((string) $item['description']));
        }

        $this->assertNotEmpty($byKey['pos.allow_overselling']['caution'] ?? null);
        $this->assertNotEmpty($byKey['products.combos']['caution'] ?? null);

        // PG16 FORCE RLS registration for new override table while preserving plan entitlement table
        $this->assertContains('tenant_business_feature_overrides', RlsHelper::TENANT_TABLES);
        $this->assertContains('tenant_feature_overrides', RlsHelper::TENANT_TABLES);
    }

    public function test_global_features_persistence_cache_invalidation_and_clear_overrides(): void
    {
        $env = $this->seedPlatformAndTwoTenants();
        $tenantAId = (string) $env['tenantA']->id;
        $tenantBId = (string) $env['tenantB']->id;

        // Warm caches first to prove updates invalidate caches immediately
        $this->assertTrue(BusinessFeatures::isEnabledForTenant($tenantAId, 'products.size_guides'));
        $this->assertTrue(BusinessFeatures::isEnabledForTenant($tenantBId, 'products.size_guides'));

        $this->actingAs($env['admin']);

        $indexRes = $this->getJson('/api/v1/platform/features')->assertOk();
        $this->assertTrue($indexRes->json('data.global_states')['products.size_guides']);
        $this->assertNotEmpty($indexRes->json('data.catalog'));
        $this->assertNotEmpty($indexRes->json('data.modules'));

        // Give Tenant A an explicit Force ON override for products.size_guides
        $overrideRes = $this->putJson("/api/v1/platform/tenants/{$tenantAId}/business-features", [
            'overrides' => [
                'products.size_guides' => 'enabled',
            ],
        ])->assertOk();
        $this->assertTrue($overrideRes->json('data.effective_map')['products.size_guides']);

        // Turn products.size_guides OFF globally without clearing overrides
        $globalOffRes = $this->putJson('/api/v1/platform/features/global', [
            'features' => [
                'products.size_guides' => false,
                'online_store.gift_cards' => false,
            ],
            'clear_overrides' => false,
        ])->assertOk();
        $this->assertFalse($globalOffRes->json('data.global_states')['products.size_guides']);
        $this->assertFalse($globalOffRes->json('data.global_states')['online_store.gift_cards']);
        $this->assertSame(1, $globalOffRes->json('data.override_counts')['products.size_guides']['enabled']);

        // Verify DB persistence and cache invalidation
        $this->assertSame(
            0,
            (int) DB::table('platform_feature_states')->where('feature_key', 'products.size_guides')->value('global_enabled')
        );
        $this->assertTrue(BusinessFeatures::isEnabledForTenant($tenantAId, 'products.size_guides'));
        $this->assertFalse(BusinessFeatures::isEnabledForTenant($tenantBId, 'products.size_guides'));
        $this->assertFalse(BusinessFeatures::isEnabledForTenant($tenantAId, 'online_store.gift_cards'));

        // Now save with clear_overrides = true -> Tenant A's override is removed and cache invalidated
        $clearRes = $this->putJson('/api/v1/platform/features/global', [
            'features' => [
                'products.size_guides' => false,
            ],
            'clear_overrides' => true,
        ])->assertOk();
        $this->assertSame(0, $clearRes->json('data.override_counts')['products.size_guides']['total']);

        $this->assertFalse(BusinessFeatures::isEnabledForTenant($tenantAId, 'products.size_guides'));
        $this->assertSame(
            0,
            DB::table('tenant_business_feature_overrides')
                ->where('tenant_id', $tenantAId)
                ->where('feature_key', 'products.size_guides')
                ->count()
        );
    }

    public function test_per_tenant_feature_overrides_enabled_disabled_and_inherit(): void
    {
        $env = $this->seedPlatformAndTwoTenants();
        $tenantAId = (string) $env['tenantA']->id;
        $tenantBId = (string) $env['tenantB']->id;

        $this->actingAs($env['admin']);

        // Force OFF products.price_lists for Tenant A only
        $resOff = $this->putJson("/api/v1/platform/tenants/{$tenantAId}/business-features", [
            'overrides' => [
                'products.price_lists' => 'disabled',
            ],
        ])->assertOk();

        $this->assertFalse($resOff->json('data.effective_map')['products.price_lists']);
        $this->assertFalse(BusinessFeatures::isEnabledForTenant($tenantAId, 'products.price_lists'));
        $this->assertTrue(BusinessFeatures::isEnabledForTenant($tenantBId, 'products.price_lists'));

        $featureRow = collect($resOff->json('data.features'))->firstWhere('key', 'products.price_lists');
        $this->assertSame('disabled', $featureRow['override']);
        $this->assertSame('tenant_override', $featureRow['source']);
        $this->assertFalse((bool) $featureRow['effective_enabled']);

        // Force ON products.price_lists for Tenant A while global is OFF
        $this->putJson('/api/v1/platform/features/global', [
            'features' => ['products.price_lists' => false],
        ])->assertOk();

        $resOn = $this->putJson("/api/v1/platform/tenants/{$tenantAId}/business-features", [
            'overrides' => [
                'products.price_lists' => 'enabled',
            ],
        ])->assertOk();

        $this->assertTrue($resOn->json('data.effective_map')['products.price_lists']);
        $this->assertTrue(BusinessFeatures::isEnabledForTenant($tenantAId, 'products.price_lists'));
        $this->assertFalse(BusinessFeatures::isEnabledForTenant($tenantBId, 'products.price_lists'));

        // Reset back to inherit -> now inherits global OFF
        $resInherit = $this->putJson("/api/v1/platform/tenants/{$tenantAId}/business-features", [
            'overrides' => [
                'products.price_lists' => 'inherit',
            ],
        ])->assertOk();

        $this->assertFalse($resInherit->json('data.effective_map')['products.price_lists']);
        $featureRowAfter = collect($resInherit->json('data.features'))->firstWhere('key', 'products.price_lists');
        $this->assertSame('inherit', $featureRowAfter['override']);
        $this->assertSame('global_default', $featureRowAfter['source']);
    }

    public function test_parent_module_off_cascades_child_features_to_false(): void
    {
        $env = $this->seedPlatformAndTwoTenants();
        $tenantAId = (string) $env['tenantA']->id;

        $this->actingAs($env['admin']);

        // Explicitly Force ON online_store.gift_cards for Tenant A
        $this->putJson("/api/v1/platform/tenants/{$tenantAId}/business-features", [
            'overrides' => [
                'online_store.gift_cards' => 'enabled',
            ],
        ])->assertOk();
        $this->assertTrue(BusinessFeatures::isEnabledForTenant($tenantAId, 'online_store.gift_cards'));

        // Disable parent module `online_store` for Tenant A
        $this->putJson("/api/v1/platform/tenants/{$tenantAId}/modules", [
            'overrides' => [
                'online_store' => 'disabled',
            ],
        ])->assertOk();

        // Parent OFF cascades every child feature to false even if feature override is ON
        $effective = BusinessFeatures::effectiveForTenant($tenantAId);
        $this->assertFalse($effective['online_store.gift_cards']);
        $this->assertFalse($effective['online_store.coupons']);
        $this->assertFalse($effective['online_store.delivery_slots']);
        $this->assertFalse(BusinessFeatures::isEnabledForTenant($tenantAId, 'online_store.gift_cards'));

        // Tenant features endpoint reports parent_module_disabled clearly
        $tenantFeatRes = $this->getJson("/api/v1/platform/tenants/{$tenantAId}/business-features")->assertOk();
        $giftCardRow = collect($tenantFeatRes->json('data.features'))->firstWhere('key', 'online_store.gift_cards');
        $this->assertFalse((bool) $giftCardRow['parent_module_enabled']);
        $this->assertFalse((bool) $giftCardRow['effective_enabled']);
        $this->assertSame('parent_module_disabled', $giftCardRow['source']);

        // Unrelated module's features remain unaffected
        $this->assertTrue($effective['products.size_guides']);

        // Re-enabling parent module restores child feature immediately
        $this->putJson("/api/v1/platform/tenants/{$tenantAId}/modules", [
            'overrides' => [
                'online_store' => 'inherit',
            ],
        ])->assertOk();
        $this->assertTrue(BusinessFeatures::isEnabledForTenant($tenantAId, 'online_store.gift_cards'));
    }

    public function test_feature_middleware_returns_403_feature_disabled_when_off_and_200_when_on(): void
    {
        $env = $this->seedPlatformAndTwoTenants();
        $tenantAId = (string) $env['tenantA']->id;

        // 1. Default ON -> real API routes succeed with 200
        $this->actingAs($env['ownerA'])->withSession([
            'tenant_id' => $tenantAId,
            'active_store_id' => (string) $env['storeA']->id,
        ]);

        $this->getJson('/api/v1/catalog/own/size-guides')->assertOk();
        $this->getJson('/api/v1/price-lists')->assertOk();
        $this->getJson('/api/v1/gift-cards')->assertOk();

        // 2. Super Admin turns products.size_guides OFF globally
        $this->actingAs($env['admin']);
        $this->putJson('/api/v1/platform/features/global', [
            'features' => [
                'products.size_guides' => false,
                'products.price_lists' => false,
            ],
        ])->assertOk();

        // 3. Tenant staff hitting disabled feature endpoints receives 403 feature.disabled
        $this->actingAs($env['ownerA'])->withSession([
            'tenant_id' => $tenantAId,
            'active_store_id' => (string) $env['storeA']->id,
        ]);

        $this->getJson('/api/v1/catalog/own/size-guides')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'feature.disabled');

        $this->getJson('/api/v1/price-lists')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'feature.disabled');

        // Enabled feature still succeeds
        $this->getJson('/api/v1/gift-cards')->assertOk();

        // 4. Direct middleware verification via TenantContext
        app(TenantContext::class)->setTenantId($tenantAId);
        $req = Request::create('/api/v1/catalog/own/size-guides', 'GET');
        $mwBlocked = (new RequireBusinessFeature)->handle($req, fn () => response()->json(['ok' => true]), 'products.size_guides');
        $this->assertSame(403, $mwBlocked->getStatusCode());
        $this->assertStringContainsString('feature.disabled', (string) $mwBlocked->getContent());

        // 5. Super Admin Force ON override for Tenant A restores 200
        $this->actingAs($env['admin']);
        $this->putJson("/api/v1/platform/tenants/{$tenantAId}/business-features", [
            'overrides' => [
                'products.size_guides' => 'enabled',
            ],
        ])->assertOk();

        $this->actingAs($env['ownerA'])->withSession([
            'tenant_id' => $tenantAId,
            'active_store_id' => (string) $env['storeA']->id,
        ]);

        $this->getJson('/api/v1/catalog/own/size-guides')->assertOk();
    }

    public function test_auth_staff_me_returns_effective_business_features_and_sidebar_layout(): void
    {
        $env = $this->seedPlatformAndTwoTenants();
        $tenantAId = (string) $env['tenantA']->id;

        // Disable one feature globally and one parent module per-tenant
        $this->actingAs($env['admin']);
        $this->putJson('/api/v1/platform/features/global', [
            'features' => [
                'online_store.coupons' => false,
            ],
        ])->assertOk();

        $this->putJson("/api/v1/platform/tenants/{$tenantAId}/modules", [
            'overrides' => [
                'hrm' => 'disabled',
            ],
        ])->assertOk();

        // Authenticate as Tenant A owner and inspect /auth/staff/me
        $this->actingAs($env['ownerA'])->withSession([
            'tenant_id' => $tenantAId,
            'active_store_id' => (string) $env['storeA']->id,
        ]);

        // Also update tenant navigation layout via registered Track 2 route
        $this->putJson('/api/v1/tenant/navigation-layout', [
            'show_headings' => false,
            'groups' => [
                ['id' => 'main', 'label' => 'Daily Ops', 'items' => ['/', '/orders', '/pos-terminals']],
                ['id' => 'other', 'label' => 'Everything Else', 'items' => ['/settings']],
            ],
            'hidden_items' => ['/support'],
        ])->assertOk();

        $me = $this->getJson('/api/v1/auth/staff/me')->assertOk();

        $features = $me->json('data.business_features');
        $this->assertIsArray($features);
        $this->assertFalse($features['online_store.coupons']);
        $this->assertTrue($features['online_store.gift_cards']);
        // Parent module `hrm` disabled -> child HRM features cascaded to false
        $this->assertFalse($features['hrm.payroll']);
        $this->assertFalse($features['hrm.attendance']);
        $this->assertTrue($features['products.size_guides']);

        // Sidebar layout hydrated cleanly at both top-level and tenant.sidebar_layout
        $this->assertFalse((bool) $me->json('data.sidebar_layout.show_headings'));
        $this->assertSame('Daily Ops', $me->json('data.sidebar_layout.groups.0.label'));
        $this->assertFalse((bool) $me->json('data.tenant.sidebar_layout.show_headings'));
        $this->assertContains('/support', $me->json('data.sidebar_layout.hidden_items'));
    }
}
