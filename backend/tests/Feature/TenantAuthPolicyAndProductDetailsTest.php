<?php

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class TenantAuthPolicyAndProductDetailsTest extends TestCase
{
    use RefreshDatabase;

    public function test_product_details_api_and_tenant_login_policy_enforcement(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Priya Owner',
            'email' => 'owner@policymart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Policy Mart',
            'slug' => 'policymart',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenant->json('data.id');
        $store = Store::query()->where('tenant_id', $tenantId)->firstOrFail();

        $whId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $whId,
            'tenant_id' => $tenantId,
            'name' => 'Default Warehouse',
            'code' => 'DWH-1',
            'public_slug' => 'dwh-1',
            'location_role' => 'warehouse',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@policymart.store',
            'password' => 'first-pass-1',
            'slug' => 'policymart',
        ])->assertOk();
        $this->changeRequiredPassword();

        // 1. Create product in both warehouse & store -> GET /api/v1/catalog/own/products/{id} returns full 360° view
        $whItem = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $whId,
            'sku' => 'PR-STRAW-250',
            'name_override' => 'Strawberries 250g',
            'cost_paise' => 16000,
            'gst_bps' => 500,
            'reorder_point' => 10,
            'track_stock' => true,
        ]);
        $stItem = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'sku' => 'PR-STRAW-250',
            'name_override' => 'Strawberries 250g',
            'cost_paise' => 16000,
            'gst_bps' => 500,
            'reorder_point' => 10,
            'track_stock' => true,
        ]);
        DB::table('stock_balances')->insert([
            ['id' => (string) Str::uuid7(), 'store_id' => $whId, 'store_item_id' => $whItem->id, 'on_hand' => 197, 'reserved' => 0, 'created_at' => now(), 'updated_at' => now()],
            ['id' => (string) Str::uuid7(), 'store_id' => $store->id, 'store_item_id' => $stItem->id, 'on_hand' => 50, 'reserved' => 0, 'created_at' => now(), 'updated_at' => now()],
        ]);

        $detail = $this->getJson("/api/v1/catalog/own/products/{$whItem->id}")->assertOk();
        $this->assertSame('Strawberries 250g', $detail->json('data.product.name'));
        $this->assertSame('PR-STRAW-250', $detail->json('data.product.sku'));
        $this->assertEqualsWithDelta(247.0, (float) $detail->json('data.total_stock'), 0.001);
        $this->assertCount(2, $detail->json('data.warehouse_stock'));

        // 2. Test SMTP endpoint rejects when unconfigured (422), then succeeds once tenant email integration is configured
        $this->postJson('/api/v1/tenant/email/test', [
            'to' => 'buyer@policymart.store',
        ])->assertStatus(422);

        $this->putJson('/api/v1/integrations/email', [
            'fields' => [
                'host' => 'smtp.policymart.store',
                'port' => 587,
                'encryption' => 'tls',
                'from_email' => 'buyer@policymart.store',
                'from_name' => 'Policy Mart',
            ],
        ])->assertOk();

        $this->postJson('/api/v1/tenant/email/test', [
            'to' => 'buyer@policymart.store',
        ])->assertOk()->assertJsonPath('data.sent', true);

        // 3. Configure Tenant Login Policy (max 3 failed attempts + disable email/password test)
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'auth_policy' => [
                'staff_email_password' => true,
                'max_failed_login_attempts' => 3,
                'lockout_minutes' => 15,
                'session_timeout_minutes' => 60,
            ],
        ])->assertOk()->assertJsonPath('data.auth_policy.max_failed_login_attempts', 3);

        // Lockout after 3 failed login attempts
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        for ($i = 0; $i < 3; $i++) {
            $this->postJson('/api/v1/auth/staff/login', [
                'email' => 'owner@policymart.store',
                'password' => 'wrong-pass',
                'slug' => 'policymart',
            ])->assertStatus(401);
        }
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@policymart.store',
            'password' => 'second-pass-1',
            'slug' => 'policymart',
        ])->assertStatus(429)->assertJsonPath('error.code', 'auth.locked');
    }
}
