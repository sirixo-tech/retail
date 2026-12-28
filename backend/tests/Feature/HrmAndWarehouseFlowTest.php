<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use App\Support\CatalogTable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class HrmAndWarehouseFlowTest extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $itemId;

    private string $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Aashirvaad Atta 5kg',
            'gtin' => '8901725111014',
            'category_id' => DB::table(CatalogTable::name('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table(CatalogTable::name('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 28000,
            'description' => 'Whole wheat chakki atta 5kg.',
        ])->assertCreated();
        $masterId = (string) $created->json('data.id');
        $this->postJson("/api/v1/platform/catalog/products/{$masterId}/publish")->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Surya Owner',
            'email' => 'owner@midstar.store',
            'password' => 'first-pass-1',
            'business_name' => 'Midstar Retail Chain',
            'slug' => 'midstar',
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->storeId = (string) Store::query()->value('id');
        $this->tenantId = (string) Store::query()->value('tenant_id');

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@midstar.store',
            'password' => 'first-pass-1',
            'slug' => 'midstar',
        ])->assertOk();

        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $masterId, 'opening_qty' => 25]],
        ])->assertOk();
        $this->itemId = (string) DB::table('store_items')->where('store_id', $this->storeId)->value('id');
    }

    public function test_warehouse_creation_with_clone_catalog_departments_and_checklists(): void
    {
        $whRes = $this->postJson('/api/v1/stores', [
            'name' => 'Madhapur Fulfillment Hub',
            'code' => 'WHMD',
            'location_role' => 'warehouse',
            'accepts_online_orders' => true,
            'city' => 'Hyderabad',
            'clone_catalog' => true,
            'departments' => ['Main Dispatch', 'Cold Storage', 'Fresh Produce'],
        ])->assertCreated();

        $whId = (string) $whRes->json('data.id');
        $this->assertNotEmpty($whId);

        // Verify warehouses do NOT provision POS counters/invoice_series, and create 3 starter departments
        $this->assertSame(0, DB::table('counters')->where('store_id', $whId)->count());
        $this->assertSame(0, DB::table('invoice_series')->where('store_id', $whId)->count());
        $this->assertSame(3, DB::table('warehouse_departments')->where('store_id', $whId)->count());

        // Cloned warehouse catalog item must start with 0 stock per BRD
        $clonedItem = DB::table('store_items')->where('store_id', $whId)->first();
        $this->assertNotNull($clonedItem);
        $bal = DB::table('stock_balances')->where('store_item_id', $clonedItem->id)->first();
        $this->assertEquals(0.0, (float) ($bal->on_hand ?? -1));

        // Checklist & cycle count endpoints
        $this->postJson("/api/v1/stores/{$whId}/warehouse/checklists", [
            'checklist_type' => 'opening',
            'shift_label' => 'Morning Shift',
            'items' => [['label' => 'Scanners active', 'checked' => true]],
            'notes' => 'Dock ready',
        ])->assertCreated();

        $clList = $this->getJson("/api/v1/stores/{$whId}/warehouse/checklists")->assertOk();
        $this->assertCount(1, $clList->json('data'));

        // Tenant settings online order fulfillment routing persistence
        $profRes = $this->patchJson('/api/v1/tenant/operating-profile', [
            'operating_profile' => 'quick_commerce',
            'online_fulfillment_source' => 'warehouses',
            'default_fulfillment_warehouse_id' => $whId,
        ])->assertOk();
        $this->assertSame('warehouses', $profRes->json('data.online_fulfillment_source'));
        $this->assertSame($whId, $profRes->json('data.default_fulfillment_warehouse_id'));
    }

    public function test_supplier_extended_fields_product_mapping_and_public_portal(): void
    {
        $supRes = $this->postJson('/api/v1/suppliers', [
            'name' => 'Deccan Agro Distributors',
            'phone' => '+919900112233',
            'email' => 'orders@deccanagro.test',
            'login_password' => 'DeccanPass123!',
            'supplier_type' => 'distributor',
            'onboarding_status' => 'approved',
            'credit_limit_paise' => 5000000,
            'payment_terms' => 'Net 15',
            'lead_time_days' => 2,
            'moq_note' => 'Min 5 cases',
            'kyc_document_ref' => 'FSSAI-11223344',
        ])->assertCreated();

        $supId = (string) $supRes->json('data.id');
        $portalToken = (string) $supRes->json('data.portal_token');
        $this->assertNotEmpty($portalToken);

        $this->postJson("/api/v1/suppliers/{$supId}/products", [
            'store_item_id' => $this->itemId,
            'supplier_sku' => 'DEC-ATTA-5',
            'purchase_price_paise' => 21000,
            'lead_time_days' => 2,
            'moq' => 10,
            'is_preferred' => true,
        ])->assertCreated();

        $mapped = $this->getJson("/api/v1/suppliers/{$supId}/products")->assertOk();
        $this->assertCount(1, $mapped->json('data'));
        $this->assertSame('DEC-ATTA-5', $mapped->json('data.0.supplier_sku'));

        // Log out of retailer session and log in as the authenticated Supplier Workspace account
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'orders@deccanagro.test',
            'password' => 'DeccanPass123!',
            'slug' => 'midstar',
        ])->assertOk();

        $ws = $this->getJson('/api/v1/supplier-workspace/dashboard')->assertOk();
        $this->assertSame('Deccan Agro Distributors', $ws->json('data.supplier.name'));
    }

    public function test_brd_reports_and_report_settings_persistence(): void
    {
        $this->patchJson('/api/v1/reports/settings', [
            'default_range' => '90d',
            'dead_stock_days' => 120,
            'cost_valuation_method' => 'fifo',
        ])->assertOk()->assertJsonPath('data.dead_stock_days', 120);

        $this->getJson('/api/v1/reports/settings')->assertOk()->assertJsonPath('data.cost_valuation_method', 'fifo');
        $this->getJson('/api/v1/reports/warehouse-ops')->assertOk()->assertJsonStructure(['data' => ['summary', 'condition_buckets', 'transfers_by_stage']]);
        $this->getJson('/api/v1/reports/delivery-performance')->assertOk()->assertJsonStructure(['data' => ['summary', 'by_status', 'by_rider']]);
        $this->getJson('/api/v1/reports/supplier-performance')->assertOk()->assertJsonStructure(['data' => ['summary', 'data']]);
    }

    public function test_hrm_onboarding_syncs_to_staff_and_store_staff_qr_checkin_end_to_end(): void
    {
        $comp = $this->postJson('/api/v1/hrm/companies', [
            'name' => 'Midstar Ventures Pvt Ltd',
            'city' => 'Hyderabad',
        ])->assertCreated()->json('data.id');

        $dept = $this->postJson('/api/v1/hrm/departments', [
            'name' => 'Store Frontline',
            'code' => 'FL',
            'company_id' => $comp,
        ])->assertCreated()->json('data.id');

        $desig = $this->postJson('/api/v1/hrm/designations', [
            'name' => 'Senior Cashier',
            'company_id' => $comp,
            'department_id' => $dept,
        ])->assertCreated()->json('data.id');

        $shift = $this->postJson('/api/v1/hrm/shifts', [
            'name' => 'Morning Shift',
            'company_id' => $comp,
            'start_time' => '09:00',
            'end_time' => '18:00',
            'grace_minutes' => 15,
            'weekly_schedule' => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
        ])->assertCreated()->json('data.id');

        $empRes = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Aarav',
            'last_name' => 'Sharma',
            'email' => 'aarav.sharma@midstar.store',
            'password' => 'AaravPass123!',
            'date_of_birth' => '1996-08-21',
            'phone' => '9876543210',
            'company_id' => $comp,
            'department_id' => $dept,
            'designation_id' => $desig,
            'office_shift_id' => $shift,
            'store_id' => $this->storeId,
            'role_name' => 'cashier',
            'base_salary_paise' => 3000000,
        ])->assertCreated();

        $empId = (string) $empRes->json('data.id');
        $empCode = (string) $empRes->json('data.employee_code');

        // Appears in /api/v1/staff immediately with E.164 phone synced
        $staffList = $this->getJson('/api/v1/staff')->assertOk();
        $staffRow = collect($staffList->json('data'))->firstWhere('email', 'aarav.sharma@midstar.store');
        $this->assertNotNull($staffRow);
        $this->assertSame($empCode, $staffRow['employee_code']);
        $this->assertSame('cashier', $staffRow['role']);
        $this->assertSame('+919876543210', $staffRow['phone']);

        // Legacy /staff-portal is completely removed (404)
        $this->postJson('/api/v1/staff-portal/login', [
            'email' => 'aarav.sharma@midstar.store',
            'password' => '1996-08-21',
        ])->assertStatus(404);

        // Fetch Store Staff QR token from Console Admin API
        $qrMeta = $this->getJson("/api/v1/stores/{$this->storeId}/staff-qr")->assertOk();
        $qrToken = (string) $qrMeta->json('data.staff_qr_token');
        $this->assertNotEmpty($qrToken);

        // DOB is strictly rejected as password on Store Staff QR login
        $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'aarav.sharma@midstar.store',
            'password' => '1996-08-21',
        ])->assertStatus(401);

        // Real staff password authenticates without clobbering Owner session
        $qrLogin = $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'aarav.sharma@midstar.store',
            'password' => 'AaravPass123!',
        ])->assertOk();
        $sessionToken = (string) $qrLogin->json('data.token');
        $this->assertNotEmpty($sessionToken);

        // Staff QR Self-Service Hub, clock in/out, apply leave
        $hub = $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->getJson("/api/v1/staff-qr/{$qrToken}/hub")
            ->assertOk();
        $leaveTypeId = (string) $hub->json('data.leaves.leave_types.0.id');
        $this->assertNotEmpty($leaveTypeId);

        $this->postJson('/api/v1/staff/pin', ['pin' => '4321'])->assertOk();

        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in")
            ->assertCreated()
            ->assertJsonPath('data.source', 'store_qr')
            ->assertJsonPath('data.store_id', $this->storeId);
        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out", [
                'manager_pin' => '4321',
                'override_reason' => 'Approved early shift end',
            ])
            ->assertOk()
            ->assertJsonStructure(['data' => ['id', 'punched_out_at', 'worked_minutes']]);

        $lr = $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/leave-requests", [
                'leave_type_id' => $leaveTypeId,
                'start_date' => now()->toDateString(),
                'end_date' => now()->toDateString(),
                'reason' => 'Family function',
            ])
            ->assertCreated();
        $lrId = (string) $lr->json('data.id');

        // Console Owner session is STILL active and approves leave + generates & pays payroll
        $this->postJson("/api/v1/hrm/leave-requests/{$lrId}/review", [
            'status' => 'approved',
        ])->assertOk()->assertJsonPath('data.status', 'approved');

        $payMonth = now()->format('Y-m');
        $this->postJson('/api/v1/hrm/payrolls/generate', [
            'pay_month' => $payMonth,
            'employee_id' => $empId,
        ])->assertCreated();

        $payrolls = $this->getJson("/api/v1/hrm/payrolls?pay_month={$payMonth}")->assertOk();
        $payrollId = (string) $payrolls->json('data.0.id');
        $this->assertNotEmpty($payrollId);
        $this->assertGreaterThan(0, (int) $payrolls->json('data.0.net_pay_paise'));

        $this->postJson("/api/v1/hrm/payrolls/{$payrollId}/mark-paid", [
            'payment_method' => 'bank_transfer',
            'payment_reference' => 'UTR-HRM-01',
        ])->assertOk()->assertJsonPath('data.status', 'paid');

        // Staff views payslip on Store Staff QR hub
        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->getJson("/api/v1/staff-qr/{$qrToken}/payrolls/{$payrollId}")
            ->assertOk()
            ->assertJsonPath('data.status', 'paid');
    }
}
