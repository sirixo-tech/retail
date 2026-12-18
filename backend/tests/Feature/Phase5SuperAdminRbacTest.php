<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase5SuperAdminRbacTest extends TestCase
{
    use RefreshDatabase;

    public function test_global_organization_routes_are_completely_removed(): void
    {
        $this->getJson('/api/v1/public/global')->assertStatus(404);
        $this->getJson('/api/v1/public/global/compare')->assertStatus(404);
    }

    public function test_platform_roles_crud_and_server_side_enforcement(): void
    {
        $adminRoleId = DB::table('platform_roles')->where('slug', 'platform-admin')->value('id');
        $rootAdmin = User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'name' => 'Root Admin',
            'email' => 'root-rbac@selfx.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
            'platform_role_id' => $adminRoleId,
        ]);

        // Create a custom role with ONLY roles.view (no staff.manage, no roles.manage)
        $roleRes = $this->actingAs($rootAdmin)->postJson('/api/v1/platform/roles', [
            'name' => 'Auditor Custom',
            'description' => 'Read-only roles viewer',
            'permissions' => ['roles.view'],
        ]);
        $roleRes->assertStatus(201);
        $customRoleId = $roleRes->json('data.id');

        // Assign a new platform staff member to that custom role
        $staffRes = $this->actingAs($rootAdmin)->postJson('/api/v1/platform/admins', [
            'name' => 'ReadOnly Auditor',
            'email' => 'auditor@selfx.test',
            'password' => 'AuditorPass123!',
            'platform_role_id' => $customRoleId,
        ]);
        $staffRes->assertStatus(201);

        $auditor = User::query()->where('email', 'auditor@selfx.test')->firstOrFail();

        // Auditor CAN list roles (has roles.view)
        $this->actingAs($auditor)->getJson('/api/v1/platform/roles')->assertStatus(200);

        // Auditor CANNOT create roles (lacks roles.manage) => 403
        $this->actingAs($auditor)->postJson('/api/v1/platform/roles', [
            'name' => 'Unauthorized Role',
            'permissions' => ['tenants.view'],
        ])->assertStatus(403);

        // Auditor CANNOT create platform staff (lacks staff.manage) => 403
        $this->actingAs($auditor)->postJson('/api/v1/platform/admins', [
            'name' => 'Sneaky Admin',
            'email' => 'sneaky@selfx.test',
            'password' => 'SneakyPass123!',
        ])->assertStatus(403);

        // Root admin cannot delete role while staff is still assigned => 422
        $this->actingAs($rootAdmin)->deleteJson("/api/v1/platform/roles/{$customRoleId}")
            ->assertStatus(422);
    }
}
