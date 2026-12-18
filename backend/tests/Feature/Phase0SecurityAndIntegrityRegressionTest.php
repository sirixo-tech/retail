<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PlatformPermissionCatalog;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\BatchManagementService;
use App\Support\SafeHttpClient;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase0SecurityAndIntegrityRegressionTest extends TestCase
{
    use RefreshDatabase;

    public function test_platform_rbac_blocks_view_only_staff_on_sensitive_mutations_and_rejects_http_migrate(): void
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'Alpha Retail',
            'slug' => 'alpha-retail',
            'email' => 'owner@alpha.test',
            'status' => 'active',
        ]);

        // Create explicit View-Only platform role
        $viewOnlyRoleId = (string) Str::uuid7();
        DB::table('platform_roles')->insert([
            'id' => $viewOnlyRoleId,
            'name' => 'View Only Auditor',
            'slug' => 'view-only-auditor',
            'description' => 'Read-only platform role',
            'permissions' => json_encode(['tenants.view', 'organizations.view', 'orders.view', 'plans.view', 'billing.view', 'settings.view', 'logs.view']),
            'is_system' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $viewOnlyUser = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'platform_role_id' => $viewOnlyRoleId,
            'name' => 'Read Only Staff',
            'email' => 'readonly@selfx.test',
            'password' => Hash::make('Password123!'),
            'status' => 'active',
            'must_change_password' => false,
        ]);

        $this->actingAs($viewOnlyUser);

        // Allowed read endpoints succeed
        $this->getJson('/api/v1/platform/tenants')->assertOk();
        $this->getJson('/api/v1/platform/settings')->assertOk();

        // All sensitive / mutating platform endpoints MUST return 403 for view-only staff
        $this->postJson("/api/v1/platform/tenants/{$tenant->id}/impersonate")->assertStatus(403);
        $this->deleteJson("/api/v1/platform/tenants/{$tenant->id}")->assertStatus(403);
        $this->postJson("/api/v1/platform/tenants/{$tenant->id}/admin-action", ['action' => 'clear_cache'])->assertStatus(403);
        $this->getJson('/api/v1/platform/backups')->assertStatus(403);
        $this->postJson('/api/v1/platform/backups/restore', ['filename' => 'dummy.sql'])->assertStatus(403);
        $this->postJson('/api/v1/platform/queue/flush')->assertStatus(403);
        $this->putJson('/api/v1/platform/settings', ['support_email' => 'hack@evil.test'])->assertStatus(403);
        $this->putJson('/api/v1/platform/plans/starter', ['name' => 'Hacked'])->assertStatus(403);
        $this->postJson('/api/v1/platform/catalog/products', ['name' => 'Test'])->assertStatus(403);
        $this->postJson('/api/v1/platform/invoices/00000000-0000-0000-0000-000000000001/refund')->assertStatus(403);

        // Full platform admin CAN execute safe admin actions, but HTTP 'migrate' is permanently blocked (422)
        $adminRoleId = (string) Str::uuid7();
        DB::table('platform_roles')->insert([
            'id' => $adminRoleId,
            'name' => 'Full Admin',
            'slug' => 'full-admin-test',
            'description' => 'All platform permissions',
            'permissions' => json_encode(PlatformPermissionCatalog::allKeys()),
            'is_system' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $adminUser = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'platform_role_id' => $adminRoleId,
            'name' => 'Root Platform Admin',
            'email' => 'rootadmin@selfx.test',
            'password' => Hash::make('Password123!'),
            'status' => 'active',
            'must_change_password' => false,
        ]);

        $this->actingAs($adminUser);
        $this->postJson("/api/v1/platform/tenants/{$tenant->id}/admin-action", ['action' => 'migrate'])
            ->assertStatus(422);
        $this->postJson("/api/v1/platform/tenants/{$tenant->id}/admin-action", ['action' => 'clear_cache'])
            ->assertOk();
    }

    public function test_ssrf_guard_blocks_imds_loopback_private_and_internal_hosts(): void
    {
        $blocked = [
            'http://169.254.169.254/latest/meta-data/',
            'http://127.0.0.1:8000/api/v1/health',
            'http://[::1]:8000/',
            'http://[::ffff:169.254.169.254]/latest/meta-data/',
            'http://10.0.0.5/internal',
            'http://172.16.0.10/admin',
            'http://192.168.1.1/router',
            'http://100.64.0.1/cgnat',
            'http://localhost/secret',
            'http://sub.localhost/secret',
            'http://metadata.google.internal/computeMetadata/v1/',
            'http://redis:6379/',
            'http://postgres:5432/',
            'file:///etc/passwd',
            'gopher://127.0.0.1:6379/_INFO',
            'https://user:pass@example.com/hook',
        ];

        foreach ($blocked as $url) {
            $this->assertFalse(SafeHttpClient::isSafeUrl($url), "Expected SSRF guard to block: {$url}");
        }

        $this->assertTrue(SafeHttpClient::isSafeUrl('https://hooks.example.test/orders'));
    }

    public function test_ssrf_rejected_on_webhook_integration_endpoints(): void
    {
        $this->seed(DatabaseSeeder::class);

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $t = $this->postJson('/api/v1/platform/tenants', [
            'business_name' => 'SSRF Retail',
            'slug' => 'ssrf-retail',
            'kind' => 'single_store',
            'owner_name' => 'Owner',
            'email' => 'owner@ssrf.test',
            'password' => 'Password123!',
            'plan_code' => 'enterprise',
        ])->assertCreated();
        $tenantId = (string) $t->json('data.id');
        $storeId = (string) DB::table('stores')->where('tenant_id', $tenantId)->value('id');

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@ssrf.test',
            'password' => 'Password123!',
            'slug' => 'ssrf-retail',
        ])->assertOk();
        $this->changeRequiredPassword('Password123!');

        $this->withSession(['tenant_id' => $tenantId, 'store_id' => $storeId])
            ->putJson('/api/v1/integrations/webhooks', [
                'fields' => ['url' => 'http://169.254.169.254/latest/meta-data/'],
            ])
            ->assertStatus(422);

        $this->withSession(['tenant_id' => $tenantId, 'store_id' => $storeId])
            ->putJson('/api/v1/integrations/webhooks', [
                'fields' => ['url' => 'http://127.0.0.1:8000/internal'],
            ])
            ->assertStatus(422);

        $this->withSession(['tenant_id' => $tenantId, 'store_id' => $storeId])
            ->postJson('/api/v1/webhooks', [
                'url' => 'http://169.254.169.254/latest/meta-data/',
            ])
            ->assertStatus(422);
    }

    public function test_post_stock_set_exact_qty_writes_reconcilable_ledger_entries(): void
    {
        $tenant = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'Ledger Retail',
            'slug' => 'ledger-retail',
            'email' => 'ledger@retail.test',
            'status' => 'active',
        ]);
        $store = Store::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Main Store',
            'code' => 'MAIN1',
            'public_slug' => 'ledger-main',
            'is_default' => true,
            'status' => 'active',
        ]);
        $item = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'sku' => 'LEDGER-01',
            'name_override' => 'Ledger Sugar 1kg',
            'selling_price_paise' => 5500,
            'cost_paise' => 4200,
            'track_stock' => true,
        ]);

        $postStock = app(PostStock::class);
        $d1 = $postStock->setExactQty($item, 25.0, 'adjustment', 4200, 'integration_sync', 'shopify');
        $d2 = $postStock->setExactQty($item, 18.0, 'adjustment', 4200, 'integration_sync', 'shopify');
        $d3 = $postStock->setExactQty($item, 18.0, 'adjustment', 4200, 'integration_sync', 'shopify');

        $this->assertEqualsWithDelta(25.0, $d1, 0.0001);
        $this->assertEqualsWithDelta(-7.0, $d2, 0.0001);
        $this->assertEqualsWithDelta(0.0, $d3, 0.0001);

        $balance = (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');
        $ledgerSum = (float) DB::table('stock_ledger_entries')->where('store_item_id', $item->id)->sum('qty_delta');

        $this->assertEqualsWithDelta(18.0, $balance, 0.0001);
        $this->assertEqualsWithDelta($balance, $ledgerSum, 0.0001);
        $this->assertSame(2, DB::table('stock_ledger_entries')->where('store_item_id', $item->id)->count());
    }

    public function test_warehouse_to_store_transfer_preserves_batch_and_expiry_for_fefo(): void
    {
        $this->seed(DatabaseSeeder::class);

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $t = $this->postJson('/api/v1/platform/tenants', [
            'business_name' => 'FEFO Retail',
            'slug' => 'fefo-retail',
            'kind' => 'single_store',
            'owner_name' => 'Owner',
            'email' => 'owner@fefo.test',
            'password' => 'Password123!',
            'plan_code' => 'enterprise',
        ])->assertCreated();
        $tenantId = (string) $t->json('data.id');

        $retailStore = Store::query()->where('tenant_id', $tenantId)->firstOrFail();
        $warehouse = Store::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'name' => 'Central Warehouse',
            'code' => 'WH-FEFO',
            'public_slug' => 'fefo-wh',
            'location_role' => 'warehouse',
            'is_default' => false,
            'status' => 'active',
        ]);

        // Configure FEFO pick rule via TenantSettings
        TenantSettings::merge($tenantId, ['pick_rule' => 'FEFO']);

        $whItem = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $warehouse->id,
            'sku' => 'MILK-1L',
            'name_override' => 'Organic Milk 1L',
            'selling_price_paise' => 8000,
            'cost_paise' => 6000,
            'track_stock' => true,
            'enable_batch_tracking' => true,
        ]);

        app(PostStock::class)->post($whItem, 20.0, 'opening', 6000, false);
        app(BatchManagementService::class)->createBatch($whItem, [
            'batch_number' => 'LOT-EXP-EARLY',
            'expiry_date' => '2027-02-15',
            'qty' => 8,
            'cost_paise' => 6000,
        ]);
        app(BatchManagementService::class)->createBatch($whItem, [
            'batch_number' => 'LOT-EXP-LATE',
            'expiry_date' => '2027-08-20',
            'qty' => 12,
            'cost_paise' => 6000,
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@fefo.test',
            'password' => 'Password123!',
            'slug' => 'fefo-retail',
        ])->assertOk();
        $this->changeRequiredPassword('Password123!');

        // Create transfer request of 10 units (should split FEFO: 8 from LOT-EXP-EARLY + 2 from LOT-EXP-LATE)
        $trRes = $this->withSession(['tenant_id' => $tenantId, 'store_id' => $warehouse->id])
            ->postJson("/api/v1/stores/{$warehouse->id}/transfer-requests", [
                'to_store_id' => $retailStore->id,
                'transfer_type' => 'replenishment',
                'lines' => [
                    ['store_item_id' => $whItem->id, 'requested_qty' => 10],
                ],
            ])->assertCreated();

        $transferId = (string) $trRes->json('data.id');
        $lineId = (string) DB::table('stock_transfer_lines')->where('transfer_id', $transferId)->value('id');

        // Approve -> Pick (FEFO) -> Dispatch -> Receive
        $this->withSession(['tenant_id' => $tenantId, 'store_id' => $warehouse->id])
            ->postJson("/api/v1/stores/{$warehouse->id}/transfers/{$transferId}/stage", ['stage' => 'approved'])
            ->assertOk();
        $this->withSession(['tenant_id' => $tenantId, 'store_id' => $warehouse->id])
            ->postJson("/api/v1/stores/{$warehouse->id}/transfers/{$transferId}/stage", ['stage' => 'picking'])
            ->assertOk();
        $this->withSession(['tenant_id' => $tenantId, 'store_id' => $warehouse->id])
            ->postJson("/api/v1/stores/{$warehouse->id}/transfers/{$transferId}/stage", ['stage' => 'in_transit'])
            ->assertOk();

        // Receive at destination retail store
        $this->withSession(['tenant_id' => $tenantId, 'store_id' => $retailStore->id])
            ->postJson("/api/v1/stores/{$retailStore->id}/transfers/{$transferId}/receive", [
                'client_uuid' => (string) Str::uuid7(),
                'lines' => [
                    ['line_id' => $lineId, 'received_qty' => 10],
                ],
            ])->assertOk();

        $destItem = StoreItem::query()->where('store_id', $retailStore->id)->where('sku', 'MILK-1L')->firstOrFail();
        $destBatches = DB::table('stock_batches')
            ->where('store_item_id', $destItem->id)
            ->orderBy('expiry_date')
            ->get();

        $this->assertCount(2, $destBatches);
        $this->assertSame('LOT-EXP-EARLY', $destBatches[0]->batch_number);
        $this->assertSame('2027-02-15', $destBatches[0]->expiry_date);
        $this->assertEqualsWithDelta(8.0, (float) $destBatches[0]->qty_remaining, 0.001);
        $this->assertSame('LOT-EXP-LATE', $destBatches[1]->batch_number);
        $this->assertSame('2027-08-20', $destBatches[1]->expiry_date);
        $this->assertEqualsWithDelta(2.0, (float) $destBatches[1]->qty_remaining, 0.001);
    }
}
