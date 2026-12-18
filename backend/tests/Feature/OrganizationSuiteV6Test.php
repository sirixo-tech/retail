<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class OrganizationSuiteV6Test extends TestCase
{
    use RefreshDatabase;

    private function seedOrgAndAdmin(): array
    {
        $this->seed(DatabaseSeeder::class);

        $admin = User::query()->where('kind', 'platform')->first();
        if (! $admin) {
            $admin = User::create([
                'id' => (string) Str::uuid7(),
                'name' => 'Super Admin',
                'email' => 'superadmin@selfx.test',
                'password' => Hash::make('Password@123'),
                'kind' => 'platform',
                'status' => 'active',
                'must_change_password' => false,
            ]);
        }

        // Ensure an organization plan exists
        $orgPlan = DB::table('plans')->where('target_kind', 'organization')->where('status', 'active')->first();
        if (! $orgPlan) {
            $orgPlanId = (string) Str::uuid7();
            DB::table('plans')->insert([
                'id' => $orgPlanId,
                'code' => 'org_enterprise',
                'name' => 'Organization Enterprise',
                'target_kind' => 'organization',
                'status' => 'active',
                'sort_order' => 10,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $orgPriceId = (string) Str::uuid7();
            DB::table('plan_prices')->insert([
                'id' => $orgPriceId,
                'plan_id' => $orgPlanId,
                'cycle' => 'monthly',
                'amount_paise' => 2500000,
                'currency' => 'INR',
                'active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            foreach (['limit.stores' => 10, 'module.multi_store' => 1, 'module.custom_domain' => 1] as $fkey => $val) {
                $fid = DB::table('features')->where('key', $fkey)->value('id');
                if (! $fid) {
                    $fid = (string) Str::uuid7();
                    DB::table('features')->insert([
                        'id' => $fid,
                        'key' => $fkey,
                        'name' => $fkey,
                        'kind' => str_starts_with($fkey, 'limit.') ? 'limit' : 'boolean',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
                DB::table('plan_features')->updateOrInsert(
                    ['plan_id' => $orgPlanId, 'feature_id' => $fid],
                    ['value' => (string) $val, 'created_at' => now(), 'updated_at' => now()]
                );
            }
            $orgPlan = DB::table('plans')->where('id', $orgPlanId)->first();
        } else {
            // Ensure org plan allows custom domain for test coverage
            $cdFid = DB::table('features')->where('key', 'module.custom_domain')->value('id');
            if ($cdFid) {
                DB::table('plan_features')->updateOrInsert(
                    ['plan_id' => $orgPlan->id, 'feature_id' => $cdFid],
                    ['value' => '1', 'created_at' => now(), 'updated_at' => now()]
                );
            }
        }
        $orgPrice = DB::table('plan_prices')->where('plan_id', $orgPlan->id)->first();

        $org = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'organization',
            'name' => 'Orion Retail Mall',
            'legal_name' => 'Orion Retail Mall Pvt Ltd',
            'slug' => 'orion-mall',
            'email' => 'owner@orionmall.test',
            'status' => 'active',
            'provision_status' => 'completed',
            'billing_mode' => 'organization_pays',
            'timezone' => 'Asia/Kolkata',
            'currency' => 'INR',
            'settings' => [
                'org_type' => 'Shopping Mall',
                'storefront' => [
                    'enabled' => true,
                    'address' => 'Brigade Gateway, Bengaluru',
                ],
            ],
        ]);

        // Phantom org MAIN store (must NEVER leak to public directory!)
        Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $org->id,
            'name' => 'MAIN',
            'code' => 'MAIN',
            'public_slug' => 'orion-mall',
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => true,
            'timezone' => 'Asia/Kolkata',
        ]);

        DB::table('subscriptions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $org->id,
            'plan_id' => $orgPlan->id,
            'plan_price_id' => $orgPrice->id,
            'status' => 'active',
            'current_period_start' => now()->subDays(5),
            'current_period_end' => now()->addDays(25),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orgOwner = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Orion Owner',
            'email' => 'owner@orionmall.test',
            'password' => Hash::make('Password@123'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        StaffProfile::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $org->id,
            'user_id' => $orgOwner->id,
            'display_name' => 'Organization Owner',
            'status' => 'active',
        ]);

        $ownerRoleId = DB::table('roles')->where('name', 'owner')->value('id');
        if ($ownerRoleId) {
            DB::table('model_has_roles')->insert([
                'role_id' => $ownerRoleId,
                'model_type' => User::class,
                'model_id' => $orgOwner->id,
                'tenant_id' => $org->id,
            ]);
        }

        return [$admin, $org, $orgOwner];
    }

    public function test_locations_tree_member_provisioning_p0_fixes_and_public_directory(): void
    {
        [$admin, $org, $orgOwner] = $this->seedOrgAndAdmin();

        $session = ['tenant_id' => $org->id];

        // 1. Hierarchical locations CRUD + cycle prevention + reorder
        $bldgRes = $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/locations', [
                'name' => 'East Wing Plaza',
                'type' => 'building',
            ]);
        $bldgRes->assertStatus(201);
        $bldgId = $bldgRes->json('data.created_id');
        $this->assertNotEmpty($bldgId);

        $floorRes = $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/locations', [
                'name' => 'Ground Floor',
                'type' => 'floor',
                'parent_id' => $bldgId,
            ]);
        $floorRes->assertStatus(201);
        $floorId = $floorRes->json('data.created_id');

        // Re-parenting a parent under its own child must be rejected with 422
        $cycleRes = $this->actingAs($orgOwner)->withSession($session)
            ->putJson("/api/v1/organization/locations/{$bldgId}", [
                'parent_id' => $floorId,
            ]);
        $cycleRes->assertStatus(422);

        // 2. P0-1 & P0-4 FIX: Provision a member store from Organization Console (must return 201, NOT 500!)
        $createMember = $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/members', [
                'business_name' => 'FreshMart Organics',
                'store_category' => 'Grocery & Organic',
                'owner_name' => 'Asha Rao',
                'email' => 'asha@freshmart.test',
                'password' => 'Password@123',
                'location_id' => $floorId,
                'unit_number' => 'UNIT-G12',
            ]);
        $createMember->assertStatus(201);
        $memberId = $createMember->json('data.id');
        $this->assertNotEmpty($memberId);

        // Add a warehouse to the member store (must NEVER leak into Public Directory!)
        Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $memberId,
            'name' => 'Backroom Warehouse',
            'code' => 'WH01',
            'public_slug' => 'freshmart-wh',
            'location_role' => 'warehouse',
            'status' => 'active',
            'is_default' => false,
            'timezone' => 'Asia/Kolkata',
        ]);

        // 3. P0-2 & P0-3 FIX: Member detail loads branches & catalog cleanly (no `products` table 500 crash!)
        $detailRes = $this->actingAs($orgOwner)->withSession($session)
            ->getJson("/api/v1/organization/members/{$memberId}");
        $detailRes->assertOk();
        $this->assertGreaterThanOrEqual(1, $detailRes->json('data.member.branches_count'));
        $this->assertSame('Grocery & Organic', $detailRes->json('data.member.store_category'));

        // 4. Q4 FIX: Member store under organization_pays defaults `limit.stores` to 1, while parent org retains 10
        $entitlement = app(Entitlement::class);
        $this->assertSame(10, $entitlement->value($org->id, 'limit.stores'));
        $this->assertSame(1, $entitlement->value($memberId, 'limit.stores'));

        // 5. Promo Banner creation
        $bannerRes = $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/banners', [
                'title' => 'Weekend Super Savings',
                'subtitle' => 'Flat 15% off across Ground Floor stores',
                'image_url' => '/branding/demo-banner.png',
                'cta_label' => 'Shop FreshMart',
                'target_tenant_id' => $memberId,
                'is_active' => true,
            ]);
        $bannerRes->assertStatus(201);

        // 6. Public Organization Storefront Directory: excludes phantom org MAIN store & member warehouse!
        $hubRes = $this->getJson('/api/v1/public/organizations/orion-mall');
        $hubRes->assertOk();
        $stores = $hubRes->json('data.member_stores');
        $this->assertCount(1, $stores);
        $this->assertSame('FreshMart Organics', $stores[0]['name']);
        $this->assertStringContainsString('East Wing Plaza', $stores[0]['placement_label']);
        $this->assertStringContainsString('UNIT-G12', $stores[0]['placement_label']);
        $this->assertCount(1, $hubRes->json('data.banners'));
        $this->assertSame(1, $hubRes->json('data.locations.0.stores_count'));
        $this->assertNotEmpty($hubRes->json('data.organization.directions_url'));

        // Suspended organization must return 404 publicly
        Tenant::query()->where('id', $org->id)->update(['status' => 'suspended']);
        $this->getJson('/api/v1/public/organizations/orion-mall')->assertStatus(404);
    }

    public function test_domains_access_method_kiosk_pairing_team_reports_and_admin_tools(): void
    {
        [$admin, $org, $orgOwner] = $this->seedOrgAndAdmin();
        $session = ['tenant_id' => $org->id];

        // 1. Domains: Subfolder -> Subdomain switching + reserved check + host resolution
        $reservedRes = $this->actingAs($orgOwner)->withSession($session)
            ->putJson('/api/v1/tenant/domains', [
                'access_method' => 'subdomain',
                'subdomain' => 'admin',
            ]);
        $reservedRes->assertStatus(422);

        $subRes = $this->actingAs($orgOwner)->withSession($session)
            ->putJson('/api/v1/tenant/domains', [
                'access_method' => 'subdomain',
                'subdomain' => 'orion',
            ]);
        $subRes->assertOk();
        $this->assertSame('subdomain', $subRes->json('data.access_method'));
        $this->assertSame('https://orion.retail.sirixo.com/', $subRes->json('data.active_storefront_url'));

        // Public brand endpoint resolves active subdomain with tenant_kind = organization
        $brandRes = $this->getJson('/api/v1/public/brand?host=orion.retail.sirixo.com');
        $brandRes->assertOk();
        $this->assertSame('organization', $brandRes->json('data.tenant_kind'));
        $this->assertSame('orion-mall', $brandRes->json('data.tenant_slug'));
        $this->assertSame('subdomain', $brandRes->json('data.access_method'));

        // Switching back to subfolder deactivates the subdomain host immediately
        $this->actingAs($orgOwner)->withSession($session)
            ->putJson('/api/v1/tenant/domains', [
                'access_method' => 'subfolder',
                'subdomain' => 'orion',
            ])->assertOk();
        $inactiveBrand = $this->getJson('/api/v1/public/brand?host=orion.retail.sirixo.com');
        $this->assertNull($inactiveBrand->json('data.tenant_id'));

        // 2. Q1 Option B + Item 6: Reversed Hub Kiosk Pairing (Device requests code -> Admin enters code -> One-time poll -> Runtime APIs -> Unpair)
        $kioskRes = $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/kiosks', [
                'name' => 'Main Atrium Kiosk',
                'pin' => '1234',
            ]);
        $kioskRes->assertStatus(201);
        $kioskId = $kioskRes->json('data.created_id');

        // Kiosk device requests 6-digit pairing code to show on screen
        $reqCode = $this->postJson('/api/v1/public/org-kiosk-pairings', [
            'device_name' => 'Lobby Android Tablet 1',
            'app_version' => '2.0.0',
        ]);
        $reqCode->assertStatus(201);
        $code = (string) $reqCode->json('data.code');
        $pollToken = (string) $reqCode->json('data.poll_token');
        $this->assertSame(6, strlen($code));

        // Before admin claims, poll returns pending
        $this->postJson("/api/v1/public/org-kiosk-pairings/{$code}/poll", [
            'poll_token' => $pollToken,
        ])->assertOk()->assertJsonPath('data.status', 'pending');

        // Org Admin enters the 6-digit code displayed on the kiosk screen
        $pairRes = $this->actingAs($orgOwner)->withSession($session)
            ->postJson("/api/v1/organization/kiosks/{$kioskId}/pair", [
                'code' => $code,
            ]);
        $pairRes->assertOk();
        $this->assertSame(1, $pairRes->json('data.stats.paired'));

        // Kiosk device polls once and receives one-time device token
        $pollPaired = $this->postJson("/api/v1/public/org-kiosk-pairings/{$code}/poll", [
            'poll_token' => $pollToken,
        ]);
        $pollPaired->assertOk();
        $this->assertSame('paired', $pollPaired->json('data.status'));
        $this->assertSame('orion-mall', $pollPaired->json('data.organization_slug'));
        $deviceToken = (string) $pollPaired->json('data.token');
        $this->assertStringStartsWith('orgksk_', $deviceToken);

        // Second poll with same poll_token must be rejected (burned on first delivery)
        $this->postJson("/api/v1/public/org-kiosk-pairings/{$code}/poll", [
            'poll_token' => $pollToken,
        ])->assertStatus(401);

        // Authenticated runtime endpoints work with Bearer token
        $this->withHeader('Authorization', "Bearer {$deviceToken}")
            ->getJson('/api/v1/org-kiosk/bootstrap')
            ->assertOk()
            ->assertJsonPath('data.organization.slug', 'orion-mall');
        $this->withHeader('Authorization', "Bearer {$deviceToken}")
            ->getJson('/api/v1/org-kiosk/stores')
            ->assertOk();
        $this->withHeader('Authorization', "Bearer {$deviceToken}")
            ->postJson('/api/v1/org-kiosk/heartbeat')
            ->assertOk()
            ->assertJsonPath('data.ok', true);
        $this->withHeader('Authorization', "Bearer {$deviceToken}")
            ->postJson('/api/v1/org-kiosk/verify-pin', ['pin' => '9999'])
            ->assertStatus(422);
        $this->withHeader('Authorization', "Bearer {$deviceToken}")
            ->postJson('/api/v1/org-kiosk/verify-pin', ['pin' => '1234'])
            ->assertOk()
            ->assertJsonPath('data.verified', true);

        // Unpair immediately revokes device token
        $this->actingAs($orgOwner)->withSession($session)
            ->postJson("/api/v1/organization/kiosks/{$kioskId}/unpair")
            ->assertOk()
            ->assertJsonPath('data.stats.paired', 0);
        $this->withHeader('Authorization', "Bearer {$deviceToken}")
            ->getJson('/api/v1/org-kiosk/bootstrap')
            ->assertStatus(401);

        $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/kiosks/slides', [
                'media_url' => '/branding/slide-1.jpg',
                'media_type' => 'image',
                'duration_seconds' => 10,
            ])->assertStatus(201);

        // 3. Organization HQ Team CRUD
        $teamAdd = $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/team', [
                'name' => 'Vikram Nair',
                'email' => 'vikram@orionmall.test',
                'role' => 'operations_manager',
                'password' => 'Password@123',
            ]);
        $teamAdd->assertStatus(201);
        $this->assertSame(2, $teamAdd->json('data.stats.hq_members'));

        // 4. Cross-Store Organization Reports (all 6 sections!)
        $memberCreate = $this->actingAs($orgOwner)->withSession($session)
            ->postJson('/api/v1/organization/members', [
                'business_name' => 'TechZone Retail',
                'owner_name' => 'Rohan Shah',
                'email' => 'rohan@techzone.test',
                'password' => 'Password@123',
            ])->assertStatus(201);
        $memberId = $memberCreate->json('data.id');
        $memberStore = Store::withoutGlobalScope(TenantScope::class)->where('tenant_id', $memberId)->first();

        // Seed a completed sale on member store to verify cross-store report aggregation
        $shiftId = (string) Str::uuid7();
        $counterId = (string) Str::uuid7();
        app(TenantContext::class)->withoutTenantScope(function () use ($memberId, $memberStore, $shiftId, $counterId) {
            DB::table('sales')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $memberId,
                'store_id' => $memberStore->id,
                'counter_id' => $counterId,
                'shift_id' => $shiftId,
                'number' => 'INV-0001',
                'client_uuid' => (string) Str::uuid7(),
                'status' => 'completed',
                'gst_pricing_mode' => 'inclusive',
                'subtotal_paise' => 100000,
                'cgst_paise' => 9000,
                'sgst_paise' => 9000,
                'total_paise' => 118000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        foreach (['overview', 'stores', 'locations', 'channels', 'catalog', 'tax-billing'] as $sec) {
            $rep = $this->actingAs($orgOwner)->withSession($session)
                ->getJson("/api/v1/organization/reports/{$sec}");
            $rep->assertOk();
            if ($sec === 'overview') {
                $this->assertSame(118000, $rep->json('data.kpis.gross_revenue_paise'));
                $this->assertSame(1, $rep->json('data.kpis.total_orders'));
            }
            if ($sec === 'tax-billing') {
                $this->assertSame(18000, $rep->json('data.totals.cgst_paise') + $rep->json('data.totals.sgst_paise'));
            }
        }

        // 5. Super Admin Owner Login Reset, Billing Tools & Unlink Governance Cleanup
        $this->actingAs($admin)
            ->postJson("/api/v1/platform/tenants/{$org->id}/owner-credentials", [
                'name' => 'Orion Managing Director',
            ])->assertOk();

        $lifeRes = $this->actingAs($admin)
            ->postJson("/api/v1/platform/tenants/{$org->id}/billing-action", [
                'action' => 'lifetime_free',
            ]);
        $lifeRes->assertOk();
        $this->assertTrue((bool) $lifeRes->json('data.subscription.lifetime_free'));

        // Restrict member permissions, then unlink via Super Admin -> ceiling must become null!
        $this->actingAs($orgOwner)->withSession($session)
            ->putJson("/api/v1/organization/members/{$memberId}", [
                'allow_all_permissions' => false,
                'allowed_permissions' => ['pos.sell'],
            ])->assertOk();
        $this->assertNotNull(app(PermissionResolver::class)->tenantAllowedCeiling($memberId));

        $this->actingAs($admin)
            ->postJson("/api/v1/platform/tenants/{$org->id}/unlink-tenant/{$memberId}")
            ->assertOk();
        $this->assertNull(app(PermissionResolver::class)->tenantAllowedCeiling($memberId));
    }
}
