<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class SecurityPinAndPortalsPhase4Test extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $tenantId;

    private string $itemId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Whole Wheat Atta 5kg',
            'gtin' => '8901001000018',
            'category_id' => DB::table(DB::getDriverName() === 'pgsql' ? 'catalog.categories' : 'catalog_categories')->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table(DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes')->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 25000,
            'description' => 'Stone ground whole wheat atta.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$created->json('data.id').'/publish')->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kiran Rao',
            'email' => 'owner@rao.store',
            'password' => 'first-pass-1',
            'business_name' => 'Rao Supermart',
            'slug' => 'rao',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@rao.store',
            'password' => 'first-pass-1',
            'slug' => 'rao',
        ])->assertOk();
        $this->changeRequiredPassword();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $created->json('data.id'), 'opening_qty' => 20]],
        ])->assertOk();

        $this->itemId = (string) DB::table('store_items')->where('store_id', $this->storeId)->value('id');
    }

    public function test_pos_pin_verify_and_shift_requirement_toggle(): void
    {
        // Configure Web POS PIN = 4321 and requireOpenShift = true
        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'pos_settings' => [
                'requireOpenShift' => true,
                'receiptPrintMode' => 'silent_thermal',
                'posSupervisorPin' => '4321',
            ],
        ])->assertOk();

        // Verify PIN endpoint works and rejects wrong PIN
        $this->postJson("/api/v1/stores/{$this->storeId}/pos/verify-pin", ['pin' => '9999'])
            ->assertStatus(401);
        $this->postJson("/api/v1/stores/{$this->storeId}/pos/verify-pin", ['pin' => '4321'])
            ->assertOk()
            ->assertJsonPath('data.verified', true);

        // Without an open shift, sale is blocked when requireOpenShift = true
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid(),
            'cash_tender_paise' => 25000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(409);

        // Turn requireOpenShift = false -> sale succeeds without an open shift!
        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'pos_settings' => ['requireOpenShift' => false],
        ])->assertOk();

        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid(),
            'cash_tender_paise' => 25000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
    }

    public function test_max_discount_hard_cap_and_pin_enforcement_on_discount_and_void(): void
    {
        // Open shift so VoidSale can proceed
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();

        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'pos_settings' => [
                'requireOpenShift' => true,
                'posSupervisorPin' => '5678',
            ],
            'tenant_settings' => [
                'requirePinForVoid' => true,
                'requirePinForDiscount' => true,
                'maxCashierDiscountPercent' => '10',
            ],
        ])->assertOk();

        // 1. Discount within 10% (2000 / 25000 = 8%) WITHOUT PIN -> 401
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid(),
            'cash_tender_paise' => 25000,
            'discount_paise' => 2000,
            'discount_reason' => 'Loyal customer',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertStatus(401);

        // 2. Discount ABOVE 10% (5000 / 25000 = 20%) EVEN WITH VALID PIN -> 422 (PIN cannot override!)
        $this->withHeader('X-Cashier-Pin', '5678')
            ->postJson("/api/v1/stores/{$this->storeId}/sales", [
                'client_uuid' => (string) Str::uuid(),
                'cash_tender_paise' => 25000,
                'discount_paise' => 5000,
                'discount_reason' => 'Too big',
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])->assertStatus(422);

        // 3. Discount within 10% WITH VALID PIN -> 201 Created
        $sale = $this->withHeader('X-Cashier-Pin', '5678')
            ->postJson("/api/v1/stores/{$this->storeId}/sales", [
                'client_uuid' => (string) Str::uuid(),
                'cash_tender_paise' => 25000,
                'discount_paise' => 2000,
                'discount_reason' => 'Approved discount',
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])->assertCreated();

        $saleId = (string) $sale->json('data.id');

        // 4. Void WITHOUT PIN -> 401
        $this->withHeader('X-Cashier-Pin', '')
            ->postJson("/api/v1/sales/{$saleId}/void", ['reason' => 'Mistake'])
            ->assertStatus(401);

        // 5. Void WITH VALID PIN -> 200 OK
        $this->withHeader('X-Cashier-Pin', '5678')
            ->postJson("/api/v1/sales/{$saleId}/void", ['reason' => 'Mistake'])
            ->assertOk();
    }

    public function test_customer_portal_toggle_and_supplier_permissions_and_pending_drivers(): void
    {
        // Create customer with mandatory phone & optional email
        $this->postJson('/api/v1/customers', [
            'name' => 'Meera Iyer',
            'phone' => '9876543210',
        ])->assertCreated();

        // Disable Customer Portal
        $this->putJson('/api/v1/settings/portal-auth', [
            'customer' => ['enabled' => false, 'phone_email_otp' => true, 'email_password' => false],
        ])->assertOk();

        // Customer Portal OTP request is now blocked with 403
        $this->postJson('/api/v1/customer-portal/request-otp', ['phone' => '9876543210'])
            ->assertStatus(403);

        // Supplier permissions CRUD
        $sup = $this->postJson('/api/v1/suppliers', [
            'name' => 'Apex Wholesale',
            'phone' => '9123456789',
        ])->assertCreated();
        $supId = (string) $sup->json('data.id');

        $this->getJson("/api/v1/suppliers/{$supId}/permissions")
            ->assertOk()
            ->assertJsonStructure(['data' => ['catalog', 'permissions']]);

        $this->putJson("/api/v1/suppliers/{$supId}/permissions", [
            'permissions' => ['supplier.dashboard', 'supplier.orders'],
        ])->assertOk()
            ->assertJsonPath('data.permissions', ['supplier.dashboard', 'supplier.orders']);

        // Retired external driver pending-approvals endpoint returns 404
        $this->getJson('/api/v1/delivery/drivers/pending')
            ->assertStatus(404);
    }
}
