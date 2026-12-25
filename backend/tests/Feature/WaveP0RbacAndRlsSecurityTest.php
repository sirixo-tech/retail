<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Models\Customer;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Actions\ProvisionTenant;
use App\Modules\Tenancy\Http\Controllers\FranchiseController;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP0RbacAndRlsSecurityTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
    }

    /**
     * @return array{tenant: Tenant, owner: User, storeA: Store, storeB: Store}
     */
    private function createTwoBranchTenant(string $suffix): array
    {
        $ownerEmail = "owner-{$suffix}-".strtolower(Str::random(5)).'@wavep0.test';
        $tenant = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'organization',
            'name' => "Wave P0 Store {$suffix}",
            'slug' => "wave-p0-{$suffix}-".strtolower(Str::random(5)),
            'email' => $ownerEmail,
            'country' => 'IN',
            'currency' => 'INR',
            'timezone' => 'Asia/Kolkata',
            'status' => 'active',
        ]);

        $enterprisePlan = DB::table('plans')->where('code', 'enterprise')->first();
        if ($enterprisePlan) {
            $planPrice = DB::table('plan_prices')->where('plan_id', $enterprisePlan->id)->first();
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'plan_id' => $enterprisePlan->id,
                'plan_price_id' => $planPrice?->id,
                'status' => 'active',
                'current_period_start' => now()->subDay(),
                'current_period_end' => now()->addMonth(),
                'cancel_at_period_end' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        app(ProvisionTenant::class)->run($tenant, "Owner {$suffix}", $ownerEmail, 'SecretPass123!');

        $owner = User::query()->where('email', $ownerEmail)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $storeA = Store::query()
            ->where('tenant_id', $tenant->id)
            ->orderByDesc('is_default')
            ->firstOrFail();

        $storeB = Store::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Branch Beta',
            'code' => 'BRB-'.strtoupper(Str::random(4)),
            'public_slug' => 'branch-beta-'.strtolower(Str::random(6)),
            'timezone' => 'Asia/Kolkata',
            'status' => 'active',
            'is_default' => false,
            'location_role' => 'store',
        ]);

        return [
            'tenant' => $tenant,
            'owner' => $owner,
            'storeA' => $storeA,
            'storeB' => $storeB,
        ];
    }

    /**
     * @param  list<string>  $storeIds
     */
    private function createTenantStaffWithRole(
        string $tenantId,
        string $roleName,
        array $storeIds = [],
        ?string $email = null,
    ): User {
        $user = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => ucfirst($roleName).' User',
            'email' => $email ?? strtolower($roleName).'-'.strtolower(Str::random(6)).'@wavep0.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
            'must_change_password' => false,
        ]);

        StaffProfile::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $user->id,
            'display_name' => $user->name,
            'status' => 'active',
        ]);

        $role = DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->where('name', $roleName)
            ->first();
        $this->assertNotNull($role, "Role {$roleName} should exist for tenant {$tenantId}");

        if ($storeIds === []) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $role->id,
                'model_type' => User::class,
                'model_id' => $user->id,
                'tenant_id' => $tenantId,
                'store_id' => null,
            ]);
        } else {
            foreach ($storeIds as $sid) {
                DB::table('model_has_roles')->insert([
                    'id' => (string) Str::uuid7(),
                    'role_id' => $role->id,
                    'model_type' => User::class,
                    'model_id' => $user->id,
                    'tenant_id' => $tenantId,
                    'store_id' => $sid,
                ]);
            }
        }

        return $user;
    }

    /**
     * @param  list<string>  $permissions
     */
    private function createCustomTenantRole(string $tenantId, string $name, array $permissions): string
    {
        $roleId = (string) Str::uuid7();
        DB::table('roles')->insert([
            'id' => $roleId,
            'tenant_id' => $tenantId,
            'name' => $name,
            'guard_name' => 'web',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $defaultStore = Store::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->firstOrFail();
        $settings = is_array($defaultStore->settings) ? $defaultStore->settings : [];
        $rolePerms = is_array($settings['role_permissions'] ?? null) ? $settings['role_permissions'] : [];
        $rolePerms[$name] = $permissions;
        $settings['role_permissions'] = $rolePerms;
        $defaultStore->update(['settings' => $settings]);

        return $roleId;
    }

    /*
    |--------------------------------------------------------------------------
    | CRIT-02: Platform RBAC Escalation & Fail-Closed Unassigned Sub-Admin
    |--------------------------------------------------------------------------
    */

    public function test_platform_role_and_admin_privilege_escalation_blocked_and_unassigned_subadmin_fails_closed(): void
    {
        // 1. Seeded root Super Admin (platform_role_id = null bootstrap root) retains access
        $rootAdmin = User::query()->where('kind', 'platform')->firstOrFail();
        $this->actingAs($rootAdmin)
            ->getJson('/api/v1/platform/roles')
            ->assertOk();

        // 2. A second platform sub-admin with platform_role_id = null MUST fail closed (403)
        $unassignedSubAdmin = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'name' => 'Unassigned SubAdmin',
            'email' => 'unassigned-subadmin@wavep0.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
            'platform_role_id' => null,
            'must_change_password' => false,
        ]);

        $this->actingAs($unassignedSubAdmin)
            ->getJson('/api/v1/platform/roles')
            ->assertStatus(403);

        // 3. Create a wildcard Super Admin role and a limited Ops Manager role (no '*' or 'billing.manage')
        $superRoleId = (string) Str::uuid7();
        DB::table('platform_roles')->insert([
            'id' => $superRoleId,
            'name' => 'Root Super Role',
            'slug' => 'root-super-role-'.strtolower(Str::random(4)),
            'permissions' => json_encode(['*']),
            'is_system' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $opsRoleId = (string) Str::uuid7();
        DB::table('platform_roles')->insert([
            'id' => $opsRoleId,
            'name' => 'Limited Ops Manager',
            'slug' => 'limited-ops-'.strtolower(Str::random(4)),
            'permissions' => json_encode(['roles.view', 'roles.manage', 'staff.view', 'staff.manage']),
            'is_system' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $opsAdmin = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'name' => 'Ops SubAdmin',
            'email' => 'ops-subadmin@wavep0.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
            'platform_role_id' => $opsRoleId,
            'must_change_password' => false,
        ]);

        // Cannot create a role granting '*'
        $this->actingAs($opsAdmin)
            ->postJson('/api/v1/platform/roles', [
                'name' => 'Escalated Wildcard',
                'permissions' => ['*'],
            ])
            ->assertStatus(403);

        // Cannot create a role granting permissions they do not hold ('billing.manage')
        $this->actingAs($opsAdmin)
            ->postJson('/api/v1/platform/roles', [
                'name' => 'Escalated Billing',
                'permissions' => ['roles.view', 'billing.manage'],
            ])
            ->assertStatus(403);

        // CAN create a role with a strict subset of their own permissions
        $subsetRes = $this->actingAs($opsAdmin)
            ->postJson('/api/v1/platform/roles', [
                'name' => 'Role Viewer Only',
                'permissions' => ['roles.view'],
            ])
            ->assertStatus(201);
        $subsetRoleId = (string) $subsetRes->json('data.id');

        // Cannot modify their own role
        $this->actingAs($opsAdmin)
            ->putJson("/api/v1/platform/roles/{$opsRoleId}", [
                'name' => 'Self Escalated',
                'permissions' => ['roles.view', 'roles.manage', 'billing.manage'],
            ])
            ->assertStatus(403);

        // Cannot modify or delete a superior role holding '*'
        $this->actingAs($opsAdmin)
            ->putJson("/api/v1/platform/roles/{$superRoleId}", [
                'name' => 'Tampered Super',
                'permissions' => ['roles.view'],
            ])
            ->assertStatus(403);
        $this->actingAs($opsAdmin)
            ->deleteJson("/api/v1/platform/roles/{$superRoleId}")
            ->assertStatus(403);

        // Cannot assign a superior role to a new platform sub-admin
        $this->actingAs($opsAdmin)
            ->postJson('/api/v1/platform/admins', [
                'name' => 'Shadow Super',
                'email' => 'shadow-super@wavep0.test',
                'password' => 'SecretPass123!',
                'platform_role_id' => $superRoleId,
            ])
            ->assertStatus(403);

        // CAN create a platform sub-admin with a subset role
        $juniorRes = $this->actingAs($opsAdmin)
            ->postJson('/api/v1/platform/admins', [
                'name' => 'Junior Viewer',
                'email' => 'junior-viewer@wavep0.test',
                'password' => 'SecretPass123!',
                'platform_role_id' => $subsetRoleId,
            ])
            ->assertStatus(201);
        $juniorId = (string) $juniorRes->json('data.id');

        // Cannot change own platform role
        $this->actingAs($opsAdmin)
            ->putJson("/api/v1/platform/admins/{$opsAdmin->id}", [
                'platform_role_id' => $superRoleId,
            ])
            ->assertStatus(403);

        // Cannot promote junior sub-admin to superior role or nullify platform_role_id
        $this->actingAs($opsAdmin)
            ->putJson("/api/v1/platform/admins/{$juniorId}", [
                'platform_role_id' => $superRoleId,
            ])
            ->assertStatus(403);
        $this->actingAs($opsAdmin)
            ->putJson("/api/v1/platform/admins/{$juniorId}", [
                'platform_role_id' => null,
            ])
            ->assertStatus(403);
    }

    /*
    |--------------------------------------------------------------------------
    | CRIT-02: Tenant Staff & Role Escalation & Branch Restriction Escape
    |--------------------------------------------------------------------------
    */

    public function test_tenant_staff_and_role_privilege_escalation_and_branch_escape_blocked(): void
    {
        ['tenant' => $tenant, 'storeA' => $storeA, 'storeB' => $storeB] = $this->createTwoBranchTenant('staff-rbac');

        // Custom branch-scoped staff manager holding ONLY staff.view, staff.manage, pos.sell (no billing/settings/wildcard)
        $branchMgrRoleId = $this->createCustomTenantRole($tenant->id, 'branch_staff_mgr', [
            'staff.view',
            'staff.manage',
            'pos.sell',
        ]);
        $branchMgr = $this->createTenantStaffWithRole($tenant->id, 'branch_staff_mgr', [$storeA->id], 'bmgr@wavep0.test');
        $branchBStaff = $this->createTenantStaffWithRole($tenant->id, 'cashier', [$storeB->id], 'cashier-b@wavep0.test');

        $sess = ['tenant_id' => $tenant->id, 'active_store_id' => $storeA->id];

        // 1. Cannot create a role with '*' or permissions not held (settings.billing)
        $this->actingAs($branchMgr)->withSession($sess)
            ->postJson('/api/v1/roles', [
                'name' => 'wildcard_rogue',
                'permissions' => ['*'],
            ])
            ->assertStatus(403);

        $this->actingAs($branchMgr)->withSession($sess)
            ->postJson('/api/v1/roles', [
                'name' => 'billing_rogue',
                'permissions' => ['pos.sell', 'settings.billing'],
            ])
            ->assertStatus(403);

        // 2. CAN create a role with a strict subset of own permissions
        $subsetRoleRes = $this->actingAs($branchMgr)->withSession($sess)
            ->postJson('/api/v1/roles', [
                'name' => 'counter_seller',
                'permissions' => ['pos.sell'],
            ])
            ->assertStatus(201);
        $this->assertNotEmpty($subsetRoleRes->json('data.id'));

        // 3. Cannot modify own role
        $this->actingAs($branchMgr)->withSession($sess)
            ->putJson("/api/v1/roles/{$branchMgrRoleId}", [
                'permissions' => ['staff.view', 'staff.manage', 'pos.sell', 'settings.manage'],
            ])
            ->assertStatus(403);

        // 4. Cannot remove own branch restrictions (store_ids: []) or escalate own role
        $this->actingAs($branchMgr)->withSession($sess)
            ->putJson("/api/v1/staff/{$branchMgr->id}", [
                'store_ids' => [],
            ])
            ->assertStatus(403);
        $this->actingAs($branchMgr)->withSession($sess)
            ->putJson("/api/v1/staff/{$branchMgr->id}", [
                'role' => 'manager',
            ])
            ->assertStatus(403);

        // 5. Cannot create staff assigned to Branch B or tenant-wide (store_ids: [])
        $this->actingAs($branchMgr)->withSession($sess)
            ->postJson('/api/v1/staff', [
                'name' => 'Rogue Branch B',
                'email' => 'rogue-b@wavep0.test',
                'password' => 'SecretPass123!',
                'role' => 'counter_seller',
                'store_ids' => [$storeB->id],
            ])
            ->assertStatus(403);

        $this->actingAs($branchMgr)->withSession($sess)
            ->postJson('/api/v1/staff', [
                'name' => 'Rogue All Branches',
                'email' => 'rogue-all@wavep0.test',
                'password' => 'SecretPass123!',
                'role' => 'counter_seller',
                'store_ids' => [],
            ])
            ->assertStatus(403);

        // 6. Cannot create staff with a higher-privileged role (manager holds permissions branchMgr lacks)
        $this->actingAs($branchMgr)->withSession($sess)
            ->postJson('/api/v1/staff', [
                'name' => 'Escalated Manager',
                'email' => 'esc-mgr@wavep0.test',
                'password' => 'SecretPass123!',
                'role' => 'manager',
                'store_ids' => [$storeA->id],
            ])
            ->assertStatus(403);

        // 7. CAN create staff in own Branch A with subset role
        $this->actingAs($branchMgr)->withSession($sess)
            ->postJson('/api/v1/staff', [
                'name' => 'Valid Branch A Seller',
                'email' => 'valid-a@wavep0.test',
                'password' => 'SecretPass123!',
                'role' => 'counter_seller',
                'store_ids' => [$storeA->id],
            ])
            ->assertStatus(201);

        // 8. Cannot update or delete staff belonging to Branch B
        $this->actingAs($branchMgr)->withSession($sess)
            ->putJson("/api/v1/staff/{$branchBStaff->id}", [
                'name' => 'Hijacked Name',
            ])
            ->assertStatus(403);
        $this->actingAs($branchMgr)->withSession($sess)
            ->deleteJson("/api/v1/staff/{$branchBStaff->id}")
            ->assertStatus(403);
    }

    /*
    |--------------------------------------------------------------------------
    | CRIT-02: HRM Case-Insensitive "Owner" Protection & Branch Scoping
    |--------------------------------------------------------------------------
    */

    public function test_hrm_case_insensitive_owner_protection_and_branch_scoping(): void
    {
        ['tenant' => $tenant, 'owner' => $owner, 'storeA' => $storeA, 'storeB' => $storeB] = $this->createTwoBranchTenant('hrm');

        $hrmMgrRoleId = $this->createCustomTenantRole($tenant->id, 'hrm_branch_mgr', [
            'hrm.view',
            'hrm.manage',
            'staff.view',
            'staff.manage',
            'pos.sell',
        ]);
        $this->assertNotEmpty($hrmMgrRoleId);

        $hrmMgr = $this->createTenantStaffWithRole($tenant->id, 'hrm_branch_mgr', [$storeA->id], 'hrm-a@wavep0.test');
        $ownerSess = ['tenant_id' => $tenant->id, 'active_store_id' => $storeA->id];
        $mgrSess = ['tenant_id' => $tenant->id, 'active_store_id' => $storeA->id];

        // Owner creates one employee in Branch A and one in Branch B
        $empARes = $this->actingAs($owner)->withSession($ownerSess)
            ->postJson('/api/v1/hrm/employees', [
                'first_name' => 'Employee',
                'last_name' => 'Alpha',
                'email' => 'emp-alpha@wavep0.test',
                'password' => 'SecretPass123!',
                'store_id' => $storeA->id,
                'role_name' => 'cashier',
            ])
            ->assertStatus(201);
        $empAId = (string) $empARes->json('data.id');

        $empBRes = $this->actingAs($owner)->withSession($ownerSess)
            ->postJson('/api/v1/hrm/employees', [
                'first_name' => 'Employee',
                'last_name' => 'Beta',
                'email' => 'emp-beta@wavep0.test',
                'password' => 'SecretPass123!',
                'store_id' => $storeB->id,
                'role_name' => 'cashier',
            ])
            ->assertStatus(201);
        $empBId = (string) $empBRes->json('data.id');

        // 1. Mixed-case / uppercase "Owner" / "OWNER" / " owner " MUST be rejected for non-owner (403) and owner (422)
        foreach (['Owner', 'OWNER', ' owner '] as $variant) {
            $this->actingAs($hrmMgr)->withSession($mgrSess)
                ->postJson('/api/v1/hrm/employees', [
                    'first_name' => 'Escalated',
                    'last_name' => 'Attempt',
                    'email' => 'esc-owner-'.strtolower(Str::random(5)).'@wavep0.test',
                    'password' => 'SecretPass123!',
                    'store_id' => $storeA->id,
                    'role_name' => $variant,
                ])
                ->assertStatus(403);

            $this->actingAs($hrmMgr)->withSession($mgrSess)
                ->putJson("/api/v1/hrm/employees/{$empAId}", [
                    'first_name' => 'Employee',
                    'last_name' => 'Alpha',
                    'email' => 'emp-alpha@wavep0.test',
                    'store_id' => $storeA->id,
                    'role_name' => $variant,
                ])
                ->assertStatus(403);

            $this->actingAs($owner)->withSession($ownerSess)
                ->postJson('/api/v1/hrm/employees', [
                    'first_name' => 'Owner',
                    'last_name' => 'ViaHRM',
                    'email' => 'owner-via-hrm-'.strtolower(Str::random(5)).'@wavep0.test',
                    'password' => 'SecretPass123!',
                    'store_id' => $storeA->id,
                    'role_name' => $variant,
                ])
                ->assertStatus(422);
        }

        // Verify empA was NEVER granted owner role in model_has_roles
        $empAUserId = (string) DB::table('hrm_employees')->where('id', $empAId)->value('user_id');
        $hasOwnerRole = DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.model_id', $empAUserId)
            ->where('model_has_roles.tenant_id', $tenant->id)
            ->whereRaw('LOWER(roles.name) = ?', ['owner'])
            ->exists();
        $this->assertFalse($hasOwnerRole);

        // 2. Branch-scoped HRM actor sees ONLY Branch A employees and cannot mutate/delete/reset Branch B employees
        $listRes = $this->actingAs($hrmMgr)->withSession($mgrSess)
            ->getJson('/api/v1/hrm/employees')
            ->assertOk();
        $listedIds = collect($listRes->json('data'))->pluck('id')->all();
        $this->assertContains($empAId, $listedIds);
        $this->assertNotContains($empBId, $listedIds);

        $this->actingAs($hrmMgr)->withSession($mgrSess)
            ->putJson("/api/v1/hrm/employees/{$empBId}", ['first_name' => 'Tampered'])
            ->assertStatus(403);
        $this->actingAs($hrmMgr)->withSession($mgrSess)
            ->deleteJson("/api/v1/hrm/employees/{$empBId}")
            ->assertStatus(403);
        $this->actingAs($hrmMgr)->withSession($mgrSess)
            ->postJson("/api/v1/hrm/employees/{$empBId}/reset-portal-password", ['password' => 'NewPass123!'])
            ->assertStatus(403);
    }

    /*
    |--------------------------------------------------------------------------
    | CRIT-08: Fail-Closed 0-Role Staff, RequirePermission store_id/ALL & Reports Scoping
    |--------------------------------------------------------------------------
    */

    public function test_branch_scoped_rbac_fail_closed_zero_role_and_reports_v2_and_ai_scoping(): void
    {
        ['tenant' => $tenant, 'owner' => $owner, 'storeA' => $storeA, 'storeB' => $storeB] = $this->createTwoBranchTenant('reports');

        $branchMgr = $this->createTenantStaffWithRole($tenant->id, 'manager', [$storeA->id], 'mgr-reports-a@wavep0.test');

        // 0-role non-owner staff user
        $zeroRoleStaff = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Zero Role Staff',
            'email' => 'zero-role@wavep0.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
            'must_change_password' => false,
        ]);
        StaffProfile::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'user_id' => $zeroRoleStaff->id,
            'display_name' => 'Zero Role Staff',
            'status' => 'active',
        ]);

        // 1. PermissionResolver::assignedStoreIds() invariants
        $resolver = app(PermissionResolver::class);
        $platformRoot = User::query()->where('kind', 'platform')->firstOrFail();

        $this->assertNull($resolver->assignedStoreIds((string) $owner->id, $tenant->id, false));
        $this->assertNull($resolver->assignedStoreIds((string) $platformRoot->id, $tenant->id, false));
        $this->assertSame([$storeA->id], $resolver->assignedStoreIds((string) $branchMgr->id, $tenant->id, false));
        $this->assertSame([], $resolver->assignedStoreIds((string) $zeroRoleStaff->id, $tenant->id, false));

        $this->assertTrue($resolver->canAccessStore((string) $branchMgr->id, $tenant->id, $storeA->id, false));
        $this->assertFalse($resolver->canAccessStore((string) $branchMgr->id, $tenant->id, $storeB->id, false));
        $this->assertFalse($resolver->canAccessStore((string) $branchMgr->id, $tenant->id, 'ALL', false));
        $this->assertFalse($resolver->canAccessStore((string) $zeroRoleStaff->id, $tenant->id, $storeA->id, false));

        // 2. Seed distinct sales & stock items in Branch A (50000 paise) and Branch B (90000 paise)
        $itemA = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'store_id' => $storeA->id,
            'sku' => 'SKU-BRANCH-A',
            'name' => 'Alpha Tea Pack',
            'price_paise' => 50000,
            'cost_paise' => 30000,
            'is_active' => true,
        ]);
        $itemB = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'store_id' => $storeB->id,
            'sku' => 'SKU-BRANCH-B',
            'name' => 'Beta Coffee Pack',
            'price_paise' => 90000,
            'cost_paise' => 50000,
            'is_active' => true,
        ]);
        DB::table('stock_balances')->insert([
            [
                'id' => (string) Str::uuid7(),
                'store_id' => $storeA->id,
                'store_item_id' => $itemA->id,
                'on_hand' => 25,
                'reserved' => 0,
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'store_id' => $storeB->id,
                'store_item_id' => $itemB->id,
                'on_hand' => 40,
                'reserved' => 0,
                'updated_at' => now(),
            ],
        ]);

        $counterAId = (string) DB::table('counters')->where('store_id', $storeA->id)->value('id');
        if ($counterAId === '') {
            $counterAId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterAId,
                'tenant_id' => $tenant->id,
                'store_id' => $storeA->id,
                'name' => 'Counter A1',
                'code' => 'CNT-A1',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $counterBId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $counterBId,
            'tenant_id' => $tenant->id,
            'store_id' => $storeB->id,
            'name' => 'Counter B1',
            'code' => 'CNT-B1',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $saleAId = (string) Str::uuid7();
        $saleBId = (string) Str::uuid7();
        DB::table('sales')->insert([
            [
                'id' => $saleAId,
                'tenant_id' => $tenant->id,
                'store_id' => $storeA->id,
                'counter_id' => $counterAId,
                'number' => 'INV-A-001',
                'client_uuid' => (string) Str::uuid(),
                'channel' => 'pos',
                'status' => 'completed',
                'gst_pricing_mode' => 'exclusive',
                'subtotal_paise' => 50000,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'igst_paise' => 0,
                'discount_paise' => 0,
                'total_paise' => 50000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $saleBId,
                'tenant_id' => $tenant->id,
                'store_id' => $storeB->id,
                'counter_id' => $counterBId,
                'number' => 'INV-B-001',
                'client_uuid' => (string) Str::uuid(),
                'channel' => 'pos',
                'status' => 'completed',
                'gst_pricing_mode' => 'exclusive',
                'subtotal_paise' => 90000,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'igst_paise' => 0,
                'discount_paise' => 0,
                'total_paise' => 90000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $mgrSess = ['tenant_id' => $tenant->id, 'active_store_id' => $storeA->id];
        $ownerSess = ['tenant_id' => $tenant->id, 'active_store_id' => $storeA->id];

        // 3. RequirePermission rejects explicit store_id=ALL, store_id=BranchB, warehouse_id=BranchB with 403
        $this->actingAs($branchMgr)->withSession($mgrSess)
            ->getJson('/api/v1/reports/v2/sales?store_id=ALL')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        $this->actingAs($branchMgr)->withSession($mgrSess)
            ->getJson("/api/v1/reports/v2/sales?store_id={$storeB->id}")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        $this->actingAs($branchMgr)->withSession($mgrSess)
            ->getJson("/api/v1/reports/v2/sales?warehouse_id={$storeB->id}")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        $this->actingAs($branchMgr)->withSession($mgrSess)
            ->postJson('/api/v1/reports/ai/run', [
                'question' => 'total sales today',
                'store_id' => 'ALL',
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        $this->actingAs($branchMgr)->withSession($mgrSess)
            ->postJson('/api/v1/reports/ai/run', [
                'question' => 'total sales today',
                'store_id' => $storeB->id,
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // 4. Owner CAN still query ?store_id=ALL and sees combined totals (140000 paise)
        $ownerSalesRes = $this->actingAs($owner)->withSession($ownerSess)
            ->getJson('/api/v1/reports/v2/sales?store_id=ALL&period=today')
            ->assertOk();
        $this->assertSame(140000, (int) $ownerSalesRes->json('data.kpis.total_billed_paise'));
        $this->assertSame(2, (int) $ownerSalesRes->json('data.kpis.bills'));

        // 5. Branch-scoped manager omitting store_id gets ONLY Branch A data in ReportsV2Controller
        $mgrSalesRes = $this->actingAs($branchMgr)->withSession($mgrSess)
            ->getJson('/api/v1/reports/v2/sales?period=today')
            ->assertOk();
        $this->assertSame(50000, (int) $mgrSalesRes->json('data.kpis.total_billed_paise'));
        $this->assertSame(1, (int) $mgrSalesRes->json('data.kpis.bills'));
        $invoiceNumbers = collect($mgrSalesRes->json('data.invoices'))->pluck('number')->all();
        $this->assertContains('INV-A-001', $invoiceNumbers);
        $this->assertNotContains('INV-B-001', $invoiceNumbers);

        $mgrStockRes = $this->actingAs($branchMgr)->withSession($mgrSess)
            ->getJson('/api/v1/reports/v2/stock')
            ->assertOk();
        $stockSkus = collect($mgrStockRes->json('data.rows'))->pluck('sku')->all();
        $this->assertContains('SKU-BRANCH-A', $stockSkus);
        $this->assertNotContains('SKU-BRANCH-B', $stockSkus);

        $mgrPnlRes = $this->actingAs($branchMgr)->withSession($mgrSess)
            ->getJson('/api/v1/reports/v2/profit-loss?period=today')
            ->assertOk();
        $this->assertSame(50000, (int) $mgrPnlRes->json('data.summary.net_revenue_paise'));

        // 6. SemanticReportEngine (POST /api/v1/reports/ai/run) omitting store_id scopes strictly to Branch A
        $aiRes = $this->actingAs($branchMgr)->withSession($mgrSess)
            ->postJson('/api/v1/reports/ai/run', [
                'question' => 'total sales today',
            ])
            ->assertOk();
        $aiMetrics = collect($aiRes->json('data.kpis'))->keyBy('key');
        $grossSalesMetric = $aiMetrics->get('net_sales') ?? $aiMetrics->get('gross_sales') ?? $aiMetrics->first();
        $this->assertNotNull($grossSalesMetric);
        $this->assertStringNotContainsString('1,400', (string) ($grossSalesMetric['formatted'] ?? ''));
        $this->assertStringNotContainsString('900', (string) ($grossSalesMetric['formatted'] ?? ''));
    }

    /*
    |--------------------------------------------------------------------------
    | CRIT-08: customers.view Cannot Mutate / Delete / Reset Portal Password
    |--------------------------------------------------------------------------
    */

    public function test_customers_view_cannot_mutate_or_reset_portal_password_while_customers_manage_can(): void
    {
        ['tenant' => $tenant, 'storeA' => $storeA] = $this->createTwoBranchTenant('customers');

        $this->createCustomTenantRole($tenant->id, 'customer_viewer', ['customers.view']);
        $this->createCustomTenantRole($tenant->id, 'customer_manager', ['customers.view', 'customers.manage']);

        $viewer = $this->createTenantStaffWithRole($tenant->id, 'customer_viewer', [], 'cust-view@wavep0.test');
        $manager = $this->createTenantStaffWithRole($tenant->id, 'customer_manager', [], 'cust-mgr@wavep0.test');

        $existingCustomer = Customer::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Existing Shopper',
            'phone_e164' => '+919800001122',
            'email' => 'shopper@wavep0.test',
        ]);

        $sess = ['tenant_id' => $tenant->id, 'active_store_id' => $storeA->id];

        // 1. customers.view ONLY: reads succeed, ALL mutations & portal_password resets fail with 403
        $this->actingAs($viewer)->withSession($sess)
            ->getJson('/api/v1/customers')
            ->assertOk();

        $this->actingAs($viewer)->withSession($sess)
            ->postJson('/api/v1/customers', [
                'name' => 'Unauthorized Create',
                'phone_e164' => '+919800001133',
            ])
            ->assertStatus(403);

        $this->actingAs($viewer)->withSession($sess)
            ->postJson('/api/v1/customers/import', [
                'rows' => [['name' => 'Imported', 'phone_e164' => '+919800001144']],
            ])
            ->assertStatus(403);

        $this->actingAs($viewer)->withSession($sess)
            ->putJson("/api/v1/customers/{$existingCustomer->id}", [
                'name' => 'Hijacked Name',
                'portal_password' => 'HijackedPass123!',
            ])
            ->assertStatus(403);

        $this->actingAs($viewer)->withSession($sess)
            ->deleteJson("/api/v1/customers/{$existingCustomer->id}")
            ->assertStatus(403);

        $this->actingAs($viewer)->withSession($sess)
            ->postJson("/api/v1/customers/{$existingCustomer->id}/addresses", [
                'label' => 'Home',
                'line1' => '123 Main St',
                'city' => 'Bengaluru',
                'pincode' => '560001',
            ])
            ->assertStatus(403);

        $this->actingAs($viewer)->withSession($sess)
            ->postJson("/api/v1/customers/{$existingCustomer->id}/feedback", [
                'rating' => 5,
                'comment' => 'Great!',
            ])
            ->assertStatus(403);

        // 2. customers.manage: POST, PUT (including portal_password), DELETE succeed
        $created = $this->actingAs($manager)->withSession($sess)
            ->postJson('/api/v1/customers', [
                'name' => 'Authorized Customer',
                'phone' => '+919800001155',
            ])
            ->assertStatus(201);
        $newId = (string) $created->json('data.id');

        $this->actingAs($manager)->withSession($sess)
            ->putJson("/api/v1/customers/{$newId}", [
                'name' => 'Authorized Updated',
                'phone' => '+919800001155',
                'portal_password' => 'ResetPass123!',
            ])
            ->assertOk();

        $this->actingAs($manager)->withSession($sess)
            ->deleteJson("/api/v1/customers/{$newId}")
            ->assertOk();
    }

    /*
    |--------------------------------------------------------------------------
    | CRIT-07: Franchise Portal PG16 FORCE RLS Context, Verified Flag & URL Security
    |--------------------------------------------------------------------------
    */

    public function test_franchise_portal_token_resolution_url_allowlist_and_verified_flag_stripping(): void
    {
        ['tenant' => $tenant, 'storeB' => $franchiseStore] = $this->createTwoBranchTenant('franchise');

        // Store an unsafe logo_url in tenant settings to confirm response sanitization
        $tenant->update([
            'settings' => array_merge(is_array($tenant->settings) ? $tenant->settings : [], [
                'logo_url' => 'javascript:alert(1)',
            ]),
        ]);

        // Ensure franchise business module is enabled for tenant
        DB::table('tenant_module_overrides')->updateOrInsert(
            ['tenant_id' => $tenant->id, 'module_key' => 'franchise'],
            ['id' => (string) Str::uuid7(), 'enabled' => true, 'created_at' => now(), 'updated_at' => now()],
        );

        $franchiseUser = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Franchise Partner',
            'email' => 'partner@wavep0.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
            'must_change_password' => false,
        ]);

        $franchiseId = (string) Str::uuid7();
        DB::table('franchises')->insert([
            'id' => $franchiseId,
            'tenant_id' => $tenant->id,
            'store_id' => $franchiseStore->id,
            'franchise_user_id' => $franchiseUser->id,
            'franchise_code' => 'FR-WAVEP0-01',
            'owner_name' => 'Franchise Partner',
            'owner_email' => 'partner@wavep0.test',
            'status' => 'active',
            'billing_cycle' => 'monthly',
            'plan_fee_paise' => 100000,
            'royalty_bps' => 500,
            'proofs' => json_encode([
                [
                    'key' => 'pan',
                    'label' => 'PAN Card',
                    'document_number' => '',
                    'file_data' => null,
                    'verified' => false,
                ],
            ]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $portalToken = FranchiseController::issuePortalTokenFor($franchiseId, (string) $franchiseUser->id, $tenant->id, false);

        // Start with completely clean TenantContext (pre-tenant request, matching PG16 FORCE RLS entry)
        app(TenantContext::class)->clear();

        // 1. Token resolution succeeds cleanly even with null pre-request TenantContext
        //    (verifies withoutTenantScope() lookup + setTenantId() before building tenant payload;
        //     middleware clears TenantContext after request completes to prevent cross-request bleed)
        $dashRes = $this->withHeader('X-Franchise-Token', $portalToken)
            ->getJson('/api/v1/franchise-portal/dashboard')
            ->assertOk();
        $this->assertSame($franchiseId, (string) $dashRes->json('data.franchise.id'));
        $this->assertSame($tenant->id, (string) $dashRes->json('data.parent_brand.id'));
        $this->assertSame($franchiseStore->id, (string) $dashRes->json('data.store.id'));
        $this->assertSame('/selfx-logo.png', $dashRes->json('data.parent_brand.logo_url'));

        // Verify resolvePortalContext() explicitly binds TenantContext::id() to the franchise's tenant_id
        app(TenantContext::class)->clear();
        $directReq = Request::create('/api/v1/franchise-portal/dashboard', 'GET');
        $directReq->headers->set('X-Franchise-Token', $portalToken);
        $controller = app(FranchiseController::class);
        $resolverMethod = new \ReflectionMethod($controller, 'resolvePortalContext');
        $resolvedCtx = $resolverMethod->invoke($controller, $directReq);
        $this->assertIsArray($resolvedCtx);
        $this->assertSame($tenant->id, app(TenantContext::class)->id());
        app(TenantContext::class)->clear();

        // 2. Client-supplied verified: true is stripped/ignored on franchisee profile updates
        $profileRes = $this->withHeader('X-Franchise-Token', $portalToken)
            ->putJson('/api/v1/franchise-portal/profile', [
                'map_url' => 'https://maps.google.com/?q=12.9716,77.5946',
                'proofs' => [
                    [
                        'key' => 'pan',
                        'label' => 'PAN Card',
                        'document_number' => 'ABCDE1234F',
                        'url' => 'https://cdn.example.com/pan.pdf',
                        'verified' => true,
                    ],
                ],
            ])
            ->assertOk();

        $savedProofs = $profileRes->json('data.franchise.proofs');
        $this->assertIsArray($savedProofs);
        $this->assertFalse((bool) ($savedProofs[0]['verified'] ?? true));

        $persistedProofs = json_decode((string) DB::table('franchises')->where('id', $franchiseId)->value('proofs'), true);
        $this->assertFalse((bool) ($persistedProofs[0]['verified'] ?? true));

        // 3. javascript: URLs and dangerous schemes rejected with 422
        $this->withHeader('X-Franchise-Token', $portalToken)
            ->putJson('/api/v1/franchise-portal/profile', [
                'map_url' => 'javascript:alert(1)',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_url');

        $this->withHeader('X-Franchise-Token', $portalToken)
            ->putJson('/api/v1/franchise-portal/profile', [
                'logo_url' => 'javascript:alert(document.cookie)',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_url');

        $this->withHeader('X-Franchise-Token', $portalToken)
            ->putJson('/api/v1/franchise-portal/profile', [
                'proofs' => [
                    [
                        'key' => 'pan',
                        'label' => 'PAN Card',
                        'file_data' => 'javascript:alert(1)',
                    ],
                ],
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_url');

        $this->withHeader('X-Franchise-Token', $portalToken)
            ->putJson('/api/v1/franchise-portal/profile', [
                'proofs' => [
                    [
                        'key' => 'pan',
                        'label' => 'PAN Card',
                        'url' => 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
                    ],
                ],
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_url');
    }

    /*
    |--------------------------------------------------------------------------
    | CRIT-07: Missing RLS Migration & RlsHelper::TENANT_TABLES Synchronization
    |--------------------------------------------------------------------------
    */

    public function test_missing_rls_migration_is_idempotent_on_sqlite_and_rls_helper_covers_all_tenant_tables(): void
    {
        $migrationPath = database_path('migrations/2026_12_25_100001_enable_missing_rls_on_tenant_tables.php');
        $this->assertFileExists($migrationPath);

        $migration = require $migrationPath;
        $this->assertIsObject($migration);

        // Must cleanly no-op on SQLite for both up() and down()
        $migration->up();
        $migration->down();
        $migration->up();

        // Discover every live table with a tenant_id column in the migrated schema
        $allTables = DB::getDriverName() === 'sqlite'
            ? DB::table('sqlite_master')
                ->where('type', 'table')
                ->where('name', 'not like', 'sqlite_%')
                ->pluck('name')
                ->all()
            : [];

        $liveTenantTables = [];
        foreach ($allTables as $table) {
            if (Schema::hasColumn((string) $table, 'tenant_id')) {
                $liveTenantTables[] = (string) $table;
            }
        }

        $expectedInRlsHelper = array_values(array_diff($liveTenantTables, RlsHelper::PRE_AUTH_EXCLUDED_TABLES));
        $missingFromRlsHelper = array_values(array_diff($expectedInRlsHelper, RlsHelper::TENANT_TABLES));
        $staleInRlsHelper = array_values(array_diff(RlsHelper::TENANT_TABLES, $liveTenantTables));

        $this->assertSame(
            [],
            $missingFromRlsHelper,
            'Every active tenant_id table (except PRE_AUTH_EXCLUDED_TABLES) must be in RlsHelper::TENANT_TABLES',
        );
        $this->assertSame(
            [],
            $staleInRlsHelper,
            'RlsHelper::TENANT_TABLES must not contain dropped/non-existent tables',
        );

        foreach (RlsHelper::PRE_AUTH_EXCLUDED_TABLES as $excluded) {
            $this->assertNotContains($excluded, RlsHelper::TENANT_TABLES);
        }
    }
}
