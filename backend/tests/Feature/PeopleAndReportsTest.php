<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class PeopleAndReportsTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
    }

    private function setupTenantWithStore(): array
    {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Ramesh Owner',
            'email' => 'ramesh@mart.test',
            'password' => 'first-pass-1',
            'business_name' => 'Ramesh Supermart',
            'slug' => 'rameshmart',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = $tenantRes->json('data.id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'ramesh@mart.test',
            'password' => 'first-pass-1',
            'slug' => 'rameshmart',
        ])->assertOk();

        $this->changeRequiredPassword();

        $store = Store::query()->where('tenant_id', $tenantId)->first();

        return [$tenantId, $store];
    }

    public function test_customers_omnichannel_crud_and_khata_opening_balance(): void
    {
        [$tenantId, $store] = $this->setupTenantWithStore();

        $createRes = $this->postJson('/api/v1/customers', [
            'name' => 'Anita Desai',
            'phone' => '9876543210',
            'email' => 'anita@example.com',
            'gstin' => '29ABCDE1234F1Z5',
            'opening_khata_paise' => 150000,
        ])->assertCreated();

        $customerId = $createRes->json('data.id');
        $this->assertEquals(150000, $createRes->json('data.khata_balance_paise'));
        $this->assertEquals('anita@example.com', $createRes->json('data.email'));

        // Update customer
        $this->putJson("/api/v1/customers/{$customerId}", [
            'name' => 'Anita Desai Updated',
            'phone' => '9876543210',
            'email' => 'anita.new@example.com',
            'gstin' => '29ABCDE1234F1Z5',
        ])->assertOk();

        // List customers and verify enriched fields
        $listRes = $this->getJson('/api/v1/customers')->assertOk();
        $first = collect($listRes->json('data'))->firstWhere('id', $customerId);
        $this->assertNotNull($first);
        $this->assertEquals('Anita Desai Updated', $first['name']);
        $this->assertEquals(150000, $first['khata_balance_paise']);
        $this->assertArrayHasKey('loyalty_points', $first);
        $this->assertArrayHasKey('channels', $first);

        // Deleting a customer with outstanding Khata balance must be blocked with 409 (DB-42)
        $this->deleteJson("/api/v1/customers/{$customerId}")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.in_use');

        // Settle outstanding Khata balance, then deletion succeeds
        $this->postJson("/api/v1/customers/{$customerId}/khata", [
            'direction' => 'collect',
            'amount_paise' => 150000,
            'payment_method' => 'cash',
            'note' => 'Final settlement before account closure',
        ])->assertOk();
        $this->deleteJson("/api/v1/customers/{$customerId}")->assertOk();
    }

    public function test_suppliers_crud_csv_import_and_supplier_portal(): void
    {
        [$tenantId, $store] = $this->setupTenantWithStore();

        // Create supplier with authenticated Supplier Workspace login
        $supRes = $this->postJson('/api/v1/suppliers', [
            'name' => 'Global Supplies Co',
            'phone' => '9123456780',
            'email' => 'sales@globalsupplies.test',
            'login_password' => 'GlobalSup123!',
            'gstin' => '29XYZDE9876F1Z2',
            'address' => 'Peenya Industrial Area, Bengaluru',
        ])->assertCreated();

        $supplierId = $supRes->json('data.id');

        // Import suppliers via CSV
        $csv = "name,phone,email,gstin,address\nFreshMart Distributors,9988776655,orders@freshmart.test,29AAA111,Yeshwanthpur\nTechWorld Wholesale,9911223344,b2b@techworld.test,29BBB222,Electronic City";
        $importRes = $this->postJson('/api/v1/suppliers/import', [
            'csv' => $csv,
        ])->assertOk();

        $this->assertEquals(2, $importRes->json('data.created'));

        // Insert a Purchase Order for Global Supplies Co
        $poId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $tenantId,
            'supplier_id' => $supplierId,
            'store_id' => $store->id,
            'number' => 'PO-2026-0001',
            'status' => 'ordered',
            'lifecycle_stage' => 'order_confirmed',
            'total_paise' => 1786950,
            'paid_paise' => 1500000,
            'due_paise' => 286950,
            'payment_status' => 'partial',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Switch to authenticated Supplier Workspace session
        $tenantSlug = (string) DB::table('tenants')->where('id', $tenantId)->value('slug');
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'sales@globalsupplies.test',
            'password' => 'GlobalSup123!',
            'slug' => $tenantSlug,
        ])->assertOk();

        // Access Supplier Workspace Dashboard
        $wsRes = $this->getJson('/api/v1/supplier-workspace/dashboard')->assertOk();
        $this->assertEquals('Global Supplies Co', $wsRes->json('data.supplier.name'));

        // Advance PO stage to delivery_date_set (dispatched) via Supplier Workspace
        $this->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", [
            'stage' => 'dispatched',
            'supplier_delivery_date' => now()->addDays(2)->toDateString(),
            'notes' => 'Dispatched via KA-01-truck',
        ])->assertOk();

        $updatedPo = DB::table('purchase_orders')->where('id', $poId)->first();
        $this->assertEquals('delivery_date_set', $updatedPo->lifecycle_stage);
    }

    public function test_new_tenant_reports_endpoints_return_structured_analytics(): void
    {
        [$tenantId, $store] = $this->setupTenantWithStore();

        // Create supplier + PO
        $supId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supId,
            'tenant_id' => $tenantId,
            'name' => 'Apex Wholesale',
            'phone' => '9887766554',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('purchase_orders')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'supplier_id' => $supId,
            'store_id' => $store->id,
            'number' => 'PO-101',
            'status' => 'received',
            'total_paise' => 500000,
            'paid_paise' => 400000,
            'due_paise' => 100000,
            'payment_status' => 'partial',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Suppliers Report
        $supRep = $this->getJson('/api/v1/reports/suppliers')->assertOk();
        $this->assertEquals(1, $supRep->json('data.summary.suppliers_count'));
        $this->assertEquals(1, $supRep->json('data.summary.purchases_count'));
        $this->assertEquals(500000, $supRep->json('data.summary.total_amount_paise'));
        $this->assertEquals(100000, $supRep->json('data.summary.total_due_paise'));

        // 2. Inactive Customers Report
        $this->getJson('/api/v1/reports/inactive-customers?days=30')
            ->assertOk()
            ->assertJsonStructure(['data' => ['summary', 'data']]);

        // 3. Best Customers Report
        $this->getJson('/api/v1/reports/best-customers')
            ->assertOk()
            ->assertJsonStructure(['data' => ['summary', 'data']]);

        // 4. Customer Loyalty Points Report
        $this->getJson('/api/v1/reports/loyalty-points')
            ->assertOk()
            ->assertJsonStructure(['data' => ['summary', 'data']]);

        // 5. Top Selling Products Report
        $this->getJson('/api/v1/reports/top-products')
            ->assertOk()
            ->assertJsonStructure(['data' => ['summary', 'data']]);
    }

    public function test_driver_pwa_credentials_auth_feed_and_order_fulfillment(): void
    {
        [$tenantId, $store] = $this->setupTenantWithStore();

        // 1. Store manager creates a delivery person credential for the Driver PWA
        $createRes = $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Raju Rider',
            'email' => 'raju.rider@people.test',
            'phone' => '+919988776655',
            'pin' => '4589',
            'vehicle' => 'EV Scooter',
        ])->assertCreated();

        $driverStaffId = $createRes->json('data.id');
        $this->assertNotEmpty($driverStaffId);

        // 2. Customer places an online delivery order that is packed & ready for dispatch (status = 'ready', unassigned)
        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'number' => 'ORD-20261109-4411',
            'status' => 'ready',
            'fulfillment' => 'delivery',
            'delivery_status' => 'unassigned',
            'customer_name' => 'Ananya Verma',
            'customer_phone' => '+919876501234',
            'subtotal_paise' => 80000,
            'delivery_fee_paise' => 4500,
            'total_paise' => 84500,
            'payment_method' => 'cod',
            'payment_status' => 'pending',
            'address_snapshot' => json_encode([
                'address' => '18, 4th Cross, Koramangala',
                'city' => 'Bangalore',
                'pincode' => '560034',
                'landmark' => 'Near Sony Signal',
            ]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 3. Delivery person logs into Driver PWA using staff email & password
        $authRes = $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'raju.rider@people.test',
            'password' => '4589',
        ])->assertOk();

        $driverToken = $authRes->json('data.driver_token');
        $this->assertNotEmpty($driverToken);
        $this->assertEquals('Raju Rider', $authRes->json('data.name'));

        // 4. Driver PWA fetches real-time feed and sees the newly placed online order in incoming_offers
        $feedRes = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();

        $this->assertTrue($feedRes->json('data.authenticated'));
        $this->assertEquals('Raju Rider', $feedRes->json('data.driver.name'));
        $offers = collect($feedRes->json('data.incoming_offers'));
        $this->assertTrue($offers->contains(fn ($o) => $o['id'] === $orderId));

        // 5. Driver accepts the incoming ready order offer -> partner_assigned / assigned, then starts route
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/accept")
            ->assertOk()
            ->assertJsonPath('data.status', 'partner_assigned')
            ->assertJsonPath('data.delivery_status', 'assigned');

        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'out_for_delivery',
            ])->assertOk();

        // 6. Driver marks arrived, then completes delivery with customer OTP
        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'arrived',
            ])->assertOk();

        $feedAfterArrive = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $activeOrder = collect($feedAfterArrive->json('data.active_orders'))->firstWhere('id', $orderId);
        $this->assertNotNull($activeOrder);
        // Driver feed must NOT leak customer OTP; verify delivery succeeds using the customer's HMAC-verified OTP
        $this->assertArrayNotHasKey('verification_otp', $activeOrder);
        $this->assertTrue((bool) ($activeOrder['otp_required'] ?? false));
        $sourceDigits = preg_replace('/\D+/', '', 'ORD-20261109-4411'.$orderId);
        $otp = substr((string) $sourceDigits, -4);
        DB::table('deliveries')->where('order_id', $orderId)->update([
            'otp_hash' => hash_hmac('sha256', $otp, (string) config('app.key')),
        ]);

        $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'delivered',
                'otp' => $otp,
            ])->assertOk()
            ->assertJsonPath('data.delivery_status', 'delivered');

        // 7. Verify order is marked delivered + COD paid and driver statistics updated
        $finalFeed = $this->withHeaders(['X-Driver-Token' => $driverToken])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $this->assertGreaterThanOrEqual(1, $finalFeed->json('data.statistics.total_deliveries'));
        $this->assertEquals(84500, $finalFeed->json('data.statistics.delivered_order_value_paise'));
        $this->assertEquals(4500, $finalFeed->json('data.statistics.delivery_fees_paise'));
    }
}
