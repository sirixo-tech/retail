<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

final class SupplierWorkspaceAndProcurementPivotTest extends TestCase
{
    use RefreshDatabase;

    public function test_supplier_onboarding_provisions_staff_login_and_completes_po_quotation_status_board_flow(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Retail Owner',
            'email' => 'owner@pivotmart.store',
            'password' => 'first-pass-1',
            'business_name' => 'Pivot Mart Retail',
            'slug' => 'pivotmart',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenant->json('data.id');
        $warehouse = Store::query()->where('tenant_id', $tenantId)->firstOrFail();
        $warehouseId = (string) $warehouse->id;
        DB::table('stores')->where('id', $warehouseId)->update(['location_role' => 'warehouse']);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@pivotmart.store',
            'password' => 'first-pass-1',
            'slug' => 'pivotmart',
        ])->assertOk();
        $this->changeRequiredPassword();

        $item = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $warehouseId,
            'sku' => 'SKU-RICE-25KG',
            'name_override' => 'Sona Masoori Rice 25kg',
            'cost_paise' => 100000,
            'track_stock' => true,
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $warehouseId,
            'store_item_id' => $item->id,
            'on_hand' => 0,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Onboard supplier with selectable payment methods + platform staff login
        $supEmail = 'supplier@agro.in';
        $supRes = $this->postJson('/api/v1/suppliers', [
            'name' => 'Sahyadri Agro Mills',
            'phone' => '9845012345',
            'email' => $supEmail,
            'payment_methods' => ['bank_transfer', 'upi'],
            'bank_account_holder' => 'Sahyadri Agro Mills Pvt Ltd',
            'bank_account_number' => '50200012345678',
            'bank_ifsc' => 'HDFC0000123',
            'upi_id' => 'sahyadri@hdfc',
            'login_email' => $supEmail,
            'login_password' => 'SupplierPass123!',
        ]);
        $supRes->assertStatus(201);
        $supplierId = (string) $supRes->json('data.id');
        $supplierUserId = (string) $supRes->json('data.user_id');
        $this->assertNotEmpty($supplierUserId);
        $this->assertTrue((bool) $supRes->json('data.has_login'));
        $this->assertEquals(['bank_transfer', 'upi'], $supRes->json('data.payment_methods'));

        // Verify supplier role was created and assigned
        $supplierRole = DB::table('roles')->where('tenant_id', $tenantId)->where('name', 'supplier')->first();
        $this->assertNotNull($supplierRole);
        $this->assertTrue(
            DB::table('model_has_roles')->where('role_id', $supplierRole->id)->where('model_id', $supplierUserId)->exists()
        );

        // 2. Verify /settings/portal-auth has ONLY email_password and mobile_otp for supplier (no invite_token)
        $authRes = $this->getJson('/api/v1/settings/portal-auth')->assertOk();
        $this->assertArrayNotHasKey('invite_token', $authRes->json('data.portal_auth.supplier'));
        $this->assertTrue((bool) $authRes->json('data.portal_auth.supplier.email_password'));
        $this->assertTrue((bool) $authRes->json('data.portal_auth.supplier.mobile_otp'));

        // 3. Retailer creates a Purchase Order requesting a quotation (must NOT add stock yet!)
        $poRes = $this->postJson('/api/v1/purchases', [
            'store_id' => $warehouseId,
            'supplier_id' => $supplierId,
            'status' => 'quotation_requested',
            'order_reference' => 'REF-2026-001',
            'lines' => [
                [
                    'store_item_id' => $item->id,
                    'qty' => 20,
                    'cost_paise' => 100000,
                ],
            ],
        ]);
        $poRes->assertStatus(201);
        $poId = (string) ($poRes->json('data.id') ?? $poRes->json('data.purchase_order.id'));
        $this->assertNotEmpty($poId);

        // Stock must STILL be 0 because PO is only raised, not GRN verified!
        $this->assertEquals(
            0.0,
            (float) DB::table('stock_balances')->where('store_id', $warehouseId)->where('store_item_id', $item->id)->value('on_hand')
        );

        // Disable supplier email_password -> verify 403 block on login, then re-enable
        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => [
                'supplier' => ['email_password' => false, 'phone_email_otp' => true],
            ],
        ])->assertOk();

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $supEmail,
            'password' => 'SupplierPass123!',
            'slug' => 'pivotmart',
        ])->assertStatus(403);

        // Re-enable as owner
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@pivotmart.store',
            'password' => 'second-pass-1',
            'slug' => 'pivotmart',
        ])->assertOk();
        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => [
                'supplier' => ['email_password' => true, 'phone_email_otp' => true],
            ],
        ])->assertOk();
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // 4. Supplier logs in directly on platform -> Dashboard -> Orders -> Submit Quotation
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $supEmail,
            'password' => 'SupplierPass123!',
            'slug' => 'pivotmart',
        ])->assertOk();

        $this->getJson('/api/v1/auth/staff/me')
            ->assertOk()
            ->assertJsonPath('data.is_supplier', true)
            ->assertJsonPath('data.supplier_id', $supplierId);

        $this->getJson('/api/v1/supplier-workspace/dashboard')
            ->assertOk()
            ->assertJsonPath('data.is_locked_supplier', true)
            ->assertJsonPath('data.kpis.total_orders', 1);

        $quoteRes = $this->postJson('/api/v1/supplier-workspace/quotations', [
            'purchase_order_id' => $poId,
            'status' => 'sent',
            'expected_delivery_date' => now()->addDays(2)->toDateString(),
            'lines' => [
                [
                    'store_item_id' => $item->id,
                    'item_name' => 'Sona Masoori Rice 25kg',
                    'qty' => 20,
                    'unit_cost_paise' => 95000,
                    'discount_paise' => 0,
                    'tax_bps' => 500,
                ],
            ],
        ]);
        $quoteRes->assertStatus(201);
        $quoteId = (string) $quoteRes->json('data.id');
        $this->assertSame('submitted', DB::table('purchase_orders')->where('id', $poId)->value('quotation_status'));

        // 5. Retailer accepts quotation -> PO approved & accepted
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@pivotmart.store',
            'password' => 'second-pass-1',
            'slug' => 'pivotmart',
        ])->assertOk();

        $this->postJson("/api/v1/supplier-workspace/quotations/{$quoteId}/accept")
            ->assertOk()
            ->assertJsonPath('data.quotation.status', 'accepted')
            ->assertJsonPath('data.purchase_order.supplier_stage', 'accepted');

        // 6. Supplier moves PO across Status Board: dispatched -> delivered
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $supEmail,
            'password' => 'SupplierPass123!',
            'slug' => 'pivotmart',
        ])->assertOk();

        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'dispatched',
            'tracking_number' => 'TRK-8899',
        ])->assertOk()->assertJsonPath('data.supplier_stage', 'dispatched');

        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'delivered',
        ])->assertOk()->assertJsonPath('data.supplier_stage', 'delivered');

        // 7. Retailer verifies GRN -> Warehouse stock updates to 20!
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@pivotmart.store',
            'password' => 'second-pass-1',
            'slug' => 'pivotmart',
        ])->assertOk();

        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [
                [
                    'store_item_id' => $item->id,
                    'received_qty' => 20,
                ],
            ],
        ])->assertStatus(201);

        $this->assertEquals(
            20.0,
            (float) DB::table('stock_balances')->where('store_id', $warehouseId)->where('store_item_id', $item->id)->value('on_hand')
        );
    }
}
