<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantScope;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class AuditRemediationTest extends TestCase
{
    use RefreshDatabase;

    public function test_order_numbers_are_sequential_for_the_store_day(): void
    {
        $tenant = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'Numbered Stores',
            'slug' => 'numbered',
            'email' => 'numbered@test.com',
            'status' => 'active',
            'timezone' => 'Asia/Kolkata',
        ]);
        $store = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Numbered',
            'code' => 'NUM',
            'public_slug' => 'numbered-store',
            'status' => 'active',
            'is_default' => true,
            'timezone' => 'Asia/Kolkata',
        ]);

        $generator = app(OrderNumberGenerator::class);
        $first = DB::transaction(fn () => $generator->next($store));
        $second = DB::transaction(fn () => $generator->next($store));
        $date = now('Asia/Kolkata')->format('Ymd');

        $this->assertSame("ORD-{$date}-00001", $first);
        $this->assertSame("ORD-{$date}-00002", $second);
    }

    public function test_unknown_store_url_does_not_open_another_store(): void
    {
        $tenant = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'Exact Store',
            'slug' => 'exact-tenant',
            'email' => 'exact@test.com',
            'status' => 'active',
        ]);
        Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Exact Mart',
            'code' => 'EX',
            'public_slug' => 's-mart',
            'status' => 'active',
            'is_default' => true,
            'settings' => ['online_store' => ['basics' => ['storeUrlPath' => 's-mart']]],
        ]);

        $this->assertNotNull(Store::resolvePublic('s-mart'));
        $this->assertNull(Store::resolvePublic('s-mar'));
        $this->assertNull(Store::resolvePublic('exact-tenant'));
    }

    public function test_order_list_does_not_include_another_tenant(): void
    {
        $this->seed();
        $tenantA = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'Alpha Orders',
            'slug' => 'alpha-orders',
            'email' => 'alpha-orders@test.com',
            'status' => 'active',
        ]);
        $tenantB = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'Beta Orders',
            'slug' => 'beta-orders',
            'email' => 'beta-orders@test.com',
            'status' => 'active',
        ]);
        $storeA = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantA->id,
            'name' => 'Alpha',
            'code' => 'AA',
            'public_slug' => 'alpha-orders-store',
            'status' => 'active',
            'is_default' => true,
        ]);
        $storeB = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantB->id,
            'name' => 'Beta',
            'code' => 'BB',
            'public_slug' => 'beta-orders-store',
            'status' => 'active',
            'is_default' => true,
        ]);
        $user = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Alpha Cashier',
            'email' => 'alpha-orders-staff@test.com',
            'password' => 'password123',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        StaffProfile::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'user_id' => $user->id,
            'tenant_id' => $tenantA->id,
            'display_name' => 'Alpha Cashier',
            'status' => 'active',
        ]);
        $cashierRoleId = DB::table('roles')->where('tenant_id', $tenantA->id)->where('name', 'cashier')->value('id');
        if (! $cashierRoleId) {
            $cashierRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $cashierRoleId,
                'tenant_id' => $tenantA->id,
                'name' => 'cashier',
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $cashierRoleId,
            'model_type' => User::class,
            'model_id' => $user->id,
            'tenant_id' => $tenantA->id,
            'store_id' => $storeA->id,
        ]);
        $this->insertOrder($tenantA->id, $storeA->id, 'ORD-A-ONLY');
        $this->insertOrder($tenantB->id, $storeB->id, 'ORD-B-SECRET');

        $response = $this->actingAs($user)
            ->withSession(['tenant_id' => $tenantA->id])
            ->getJson('/api/v1/orders');

        $response->assertOk();
        $numbers = collect($response->json('data'))->pluck('number')->all();
        $this->assertContains('ORD-A-ONLY', $numbers);
        $this->assertNotContains('ORD-B-SECRET', $numbers);
    }

    public function test_public_test_capture_is_refused_outside_local_and_testing(): void
    {
        $this->app->detectEnvironment(fn () => 'production');

        $this->postJson('/api/v1/public/payments/'.Str::uuid7().'/capture', [
            'token' => 'not-a-real-token',
        ])->assertForbidden();
    }

    private function insertOrder(string $tenantId, string $storeId, string $number): void
    {
        DB::table('orders')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'number' => $number,
            'status' => 'placed',
            'fulfillment' => 'delivery',
            'customer_name' => 'Customer',
            'customer_phone' => '9999999999',
            'subtotal_paise' => 100,
            'total_paise' => 100,
            'payment_status' => 'unpaid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
