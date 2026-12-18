<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class PlatformOrdersAndStaffRegressionTest extends TestCase
{
    use RefreshDatabase;

    private function createPlatformAdminWithPermissions(array $permissions, string $email): User
    {
        $roleId = (string) Str::uuid7();
        DB::table('platform_roles')->insert([
            'id' => $roleId,
            'name' => 'Role '.Str::random(5),
            'slug' => 'role-'.Str::lower(Str::random(6)),
            'description' => 'Test role',
            'permissions' => json_encode($permissions),
            'is_system' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return User::query()->create([
            'kind' => 'platform',
            'name' => 'Staff '.Str::random(4),
            'email' => $email,
            'password' => 'Password@123',
            'status' => 'active',
            'platform_role_id' => $roleId,
        ]);
    }

    public function test_platform_staff_and_roles_endpoints_return_data_envelope(): void
    {
        $admin = $this->createPlatformAdminWithPermissions(['*'], 'super@selfx.test');

        $adminsRes = $this->actingAs($admin)->getJson('/api/v1/platform/admins');
        $adminsRes->assertOk()->assertJsonStructure(['data' => [['id', 'name', 'email', 'status', 'role_name']]]);

        $rolesRes = $this->actingAs($admin)->getJson('/api/v1/platform/roles');
        $rolesRes->assertOk()->assertJsonStructure(['data' => ['roles', 'summary']]);
    }

    public function test_platform_orders_enforces_rbac_masks_pii_and_writes_audit_logs(): void
    {
        $tenantId = (string) Str::uuid7();
        $storeId = (string) Str::uuid7();
        $orderId = (string) Str::uuid7();

        DB::table('tenants')->insert([
            'id' => $tenantId,
            'name' => 'Acme Retail',
            'slug' => 'acme-retail',
            'email' => 'acme@selfx.test',
            'kind' => 'store',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stores')->insert([
            'id' => $storeId,
            'tenant_id' => $tenantId,
            'name' => 'Main Branch',
            'code' => 'MAIN',
            'public_slug' => 'acme-main',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'number' => 'ORD-2026-0001',
            'status' => 'placed',
            'fulfillment' => 'delivery',
            'customer_name' => 'Rahul Kumar',
            'customer_phone' => '9876543210',
            'subtotal_paise' => 15000,
            'delivery_fee_paise' => 0,
            'total_paise' => 15000,
            'payment_status' => 'paid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Staff without orders.view is blocked (403)
        $noAccess = $this->createPlatformAdminWithPermissions(['tenants.view'], 'noorders@selfx.test');
        $this->actingAs($noAccess)->getJson('/api/v1/platform/orders')->assertStatus(403);

        // 2. Staff with orders.view sees masked PII and audit log is written
        $viewer = $this->createPlatformAdminWithPermissions(['orders.view'], 'viewer@selfx.test');
        $listRes = $this->actingAs($viewer)->getJson('/api/v1/platform/orders');
        $listRes->assertOk();
        $item = $listRes->json('data.items.0');
        $this->assertSame('ORD-2026-0001', $item['number']);
        $this->assertNotSame('Rahul Kumar', $item['customer_name']);
        $this->assertSame('******3210', $item['customer_phone']);

        // Viewer without orders.reveal_pii cannot reveal PII (403)
        $this->actingAs($viewer)
            ->postJson("/api/v1/platform/orders/order/{$orderId}/reveal-pii")
            ->assertStatus(403);

        // 3. Staff with orders.reveal_pii can unmask PII and it is audited
        $auditor = $this->createPlatformAdminWithPermissions(['orders.view', 'orders.reveal_pii'], 'auditor@selfx.test');
        $revealRes = $this->actingAs($auditor)
            ->postJson("/api/v1/platform/orders/order/{$orderId}/reveal-pii");
        $revealRes->assertOk()
            ->assertJsonPath('data.customer_name', 'Rahul Kumar')
            ->assertJsonPath('data.customer_phone', '9876543210')
            ->assertJsonPath('data.pii_masked', false);

        $this->assertTrue(
            DB::table('audit_logs')->where('action', 'platform.orders.pii_revealed')->where('subject_id', $orderId)->exists()
        );
        $this->assertTrue(
            DB::table('audit_logs')->where('action', 'platform.orders.viewed')->exists()
        );

        // 4. Strictly read-only: DELETE route does not exist
        $this->actingAs($auditor)
            ->deleteJson("/api/v1/platform/orders/order/{$orderId}")
            ->assertStatus(405);
    }
}
