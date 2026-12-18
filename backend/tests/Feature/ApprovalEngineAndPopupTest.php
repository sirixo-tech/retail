<?php

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class ApprovalEngineAndPopupTest extends TestCase
{
    use RefreshDatabase;

    private function setupTenant(): array
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kavya Owner',
            'email' => 'owner@approvals.store',
            'password' => 'first-pass-1',
            'business_name' => 'Approvals Mart',
            'slug' => 'approvals',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenant->json('data.id');
        $store = Store::query()->where('tenant_id', $tenantId)->firstOrFail();

        $warehouseId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $warehouseId,
            'tenant_id' => $tenantId,
            'name' => 'Central Warehouse',
            'code' => 'WH-01',
            'public_slug' => 'wh-01',
            'location_role' => 'warehouse',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@approvals.store',
            'password' => 'first-pass-1',
            'slug' => 'approvals',
        ])->assertOk();
        $this->changeRequiredPassword();

        $item = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $warehouseId,
            'sku' => 'APP-SKU-1',
            'name_override' => 'Sunflower Oil 5L',
            'selling_price_paise' => 75000,
            'cost_paise' => 60000,
            'track_stock' => true,
        ]);

        $supId = (string) $this->postJson('/api/v1/suppliers', [
            'name' => 'SunOil Distributors',
            'email' => 'rfq@sunoil.in',
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/suppliers/{$supId}/products", [
            'store_item_id' => $item->id,
            'purchase_price_paise' => 60000,
            'is_preferred' => true,
        ])->assertCreated();

        return [$tenantId, $store->id, $warehouseId, $item->id, $supId];
    }

    public function test_manager_only_approvals_popup_summary_and_auto_rfq_on_pr_approval(): void
    {
        [$tenantId, $retailStoreId, $warehouseId, $itemId, $supId] = $this->setupTenant();

        // Enable auto RFQ mode & approvals popup
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'direct_store_purchasing' => false,
            'approvals' => ['enabled' => true, 'popup_enabled' => true],
            'procurement' => ['rfq_send_mode' => 'auto'],
        ])->assertOk();

        // 1. Direct retail store PR is blocked when direct_store_purchasing = false
        $this->postJson('/api/v1/procurement/requisitions', [
            'store_id' => $retailStoreId,
            'lines' => [['store_item_id' => $itemId, 'qty' => 5, 'estimated_unit_cost_paise' => 60000]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'purchase.warehouse_required');

        // 2. Warehouse PR creates a pending approval task
        $prRes = $this->postJson('/api/v1/procurement/requisitions', [
            'store_id' => $warehouseId,
            'requester_scope' => 'warehouse',
            'lines' => [['store_item_id' => $itemId, 'qty' => 5, 'estimated_unit_cost_paise' => 60000]],
        ])->assertCreated();

        $prId = (string) $prRes->json('data.id');
        $approvalId = (string) $prRes->json('data.approval_id');
        $this->assertSame('submitted', $prRes->json('data.status'));
        $this->assertNotEmpty($approvalId);

        // 3. Owner sees pending task in center-of-screen popup summary
        $summary = $this->getJson('/api/v1/approvals/pending-summary')->assertOk();
        $this->assertTrue((bool) $summary->json('data.popup_enabled'));
        $this->assertSame(1, (int) $summary->json('data.pending_count'));
        $this->assertSame($approvalId, $summary->json('data.items.0.id'));

        // 4. Create a cashier and confirm cashier gets 403 on all approval endpoints
        $this->postJson('/api/v1/staff', [
            'name' => 'Cashier Bob',
            'email' => 'bob@approvals.store',
            'password' => 'cashier-pass-1',
            'role' => 'cashier',
        ])->assertCreated();

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'bob@approvals.store',
            'password' => 'cashier-pass-1',
            'slug' => 'approvals',
        ])->assertOk();
        $this->changeRequiredPassword('cashier-pass-1', 'cashier-pass-2');

        $this->getJson('/api/v1/approvals')->assertStatus(403)->assertJsonPath('error.code', 'approval.manager_only');
        $this->getJson('/api/v1/approvals/pending-summary')->assertStatus(403)->assertJsonPath('error.code', 'approval.manager_only');
        $this->postJson("/api/v1/approvals/{$approvalId}/decide", ['decision' => 'approved'])->assertStatus(403);

        // 5. Log back in as Owner -> approve PR -> PR unblocks AND auto-RFQ is created & sent to mapped supplier
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@approvals.store',
            'password' => 'second-pass-1',
            'slug' => 'approvals',
        ])->assertOk();

        $decided = $this->postJson("/api/v1/approvals/{$approvalId}/decide", [
            'decision' => 'approved',
            'decision_note' => 'Approved for central warehouse restock',
        ])->assertOk();

        $this->assertSame('approved', $decided->json('data.status'));
        $this->assertNotEmpty($decided->json('data.auto_rfq.id'));
        $this->assertSame('sent', $decided->json('data.auto_rfq.status'));
        $this->assertSame('approved', DB::table('purchase_requisitions')->where('id', $prId)->value('status'));
        $this->assertSame(1, DB::table('purchase_rfq_suppliers')->where('rfq_id', $decided->json('data.auto_rfq.id'))->where('supplier_id', $supId)->count());

        // 6. Toggle approvals OFF -> next PR is auto-approved immediately without creating a pending task
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'approvals' => ['enabled' => false, 'popup_enabled' => false],
        ])->assertOk();

        $pr2 = $this->postJson('/api/v1/procurement/requisitions', [
            'store_id' => $warehouseId,
            'lines' => [['store_item_id' => $itemId, 'qty' => 3, 'estimated_unit_cost_paise' => 60000]],
        ])->assertCreated();
        $this->assertSame('approved', $pr2->json('data.status'));
        $this->assertNull($pr2->json('data.approval_id'));
        $this->assertNotEmpty($pr2->json('data.auto_rfq.id'));
    }
}
