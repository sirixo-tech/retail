<?php

namespace Tests\Feature;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class PortalsStaffQrAndProductAiTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeSlug;

    private string $itemId;

    private function bootTenant(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $catTable = DB::getDriverName() === 'pgsql' ? 'catalog.categories' : 'catalog_categories';
        $taxTable = DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes';

        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Organic Basmati Rice 5kg',
            'gtin' => '8901725111014',
            'category_id' => DB::table($catTable)->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table($taxTable)->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 65000,
            'description' => 'Long-grain aged basmati rice.',
        ])->assertCreated();
        $masterId = (string) $created->json('data.id');
        $this->postJson("/api/v1/platform/catalog/products/{$masterId}/publish")->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kiran Merchant',
            'email' => 'owner@apexretail.test',
            'password' => 'first-pass-1',
            'business_name' => 'Apex Retail Mart',
            'slug' => 'apexretail',
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $store = Store::query()->withoutGlobalScopes()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;
        $this->storeSlug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@apexretail.test',
            'password' => 'first-pass-1',
            'slug' => 'apexretail',
        ])->assertOk();

        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $masterId, 'opening_qty' => 20]],
        ])->assertOk();
        $this->itemId = (string) DB::table('store_items')->where('store_id', $this->storeId)->value('id');
    }

    public function test_1_staff_portal_and_external_driver_registration_routes_return_404(): void
    {
        $this->bootTenant();

        // Legacy Staff Portal endpoints all return 404
        $this->postJson('/api/v1/staff-portal/login', ['email' => 'x@test.com', 'password' => '1990-01-01'])->assertStatus(404);
        $this->getJson('/api/v1/staff-portal/dashboard')->assertStatus(404);
        $this->postJson('/api/v1/staff-portal/attendance/in')->assertStatus(404);
        $this->postJson('/api/v1/staff-portal/leave-requests')->assertStatus(404);

        // External Driver Self-Registration & Pending Approval endpoints all return 404
        $this->getJson('/api/v1/public/driver-app/registration-config')->assertStatus(404);
        $this->postJson('/api/v1/public/driver-app/register', [
            'name' => 'Rogue Rider',
            'email' => 'rogue@test.com',
            'phone' => '9876543210',
            'password' => 'Password123!',
            'vehicle_type' => 'Bike',
        ])->assertStatus(404);
        $this->getJson('/api/v1/delivery/drivers/pending')->assertStatus(404);
        $this->postJson('/api/v1/delivery/drivers/'.Str::uuid7().'/approve', ['decision' => 'approved'])->assertStatus(404);

        // Delivery settings must not expose removed external driver self-registration keys
        $delSettings = $this->getJson('/api/v1/delivery/settings')->assertOk();
        $this->assertArrayNotHasKey('allow_driver_self_registration', $delSettings->json('data'));
        $this->assertArrayNotHasKey('require_driver_approval', $delSettings->json('data'));
    }

    public function test_2_strictly_two_portal_login_methods_enforced_across_customer_franchise_and_driver(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->bootTenant();

        // 1. Public portal auth-config resolves by store_slug, store_id, and tenant_id with strictly {email_password, mobile_otp}
        foreach ([
            "/api/v1/public/portals/auth-config?store_slug={$this->storeSlug}",
            "/api/v1/public/portals/auth-config?store_id={$this->storeId}",
            "/api/v1/public/portals/auth-config?tenant_id={$this->tenantId}",
        ] as $url) {
            $cfg = $this->getJson($url)->assertOk()->json('data.portal_auth');
            $this->assertSame(['customer', 'franchise', 'driver'], array_keys($cfg));
            foreach (['customer', 'franchise', 'driver'] as $p) {
                $this->assertSame(['email_password' => true, 'mobile_otp' => true], $cfg[$p]);
            }
        }

        // Legacy alias phone_email_otp maps cleanly to mobile_otp
        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => [
                'customer' => ['email_password' => true, 'phone_email_otp' => false],
            ],
        ])->assertOk()
            ->assertJsonPath('data.portal_auth.customer', ['email_password' => true, 'mobile_otp' => false]);

        // Re-enable both for setup
        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => [
                'customer' => ['email_password' => true, 'mobile_otp' => true],
                'franchise' => ['email_password' => true, 'mobile_otp' => true],
                'driver' => ['email_password' => true, 'mobile_otp' => true],
            ],
        ])->assertOk();

        // 2. Customer: create with email + portal_password via Console API
        $custRes = $this->postJson('/api/v1/customers', [
            'name' => 'Priya Customer',
            'phone' => '9876501234',
            'email' => 'priya.customer@apexretail.test',
            'portal_password' => 'CustPass123!',
        ])->assertCreated();
        $custId = (string) $custRes->json('data.id');
        $this->assertArrayNotHasKey('portal_password_hash', $custRes->json('data'));

        // Email rejected on Mobile OTP endpoint (strictly mobile phone only)
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'customer',
            'identifier' => 'priya.customer@apexretail.test',
        ])->assertStatus(422);

        // Staff portal rejected on public OTP endpoint
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'staff',
            'identifier' => '9876501234',
        ])->assertStatus(422);

        // Customer Email+Password login -> token works on /customer-portal/dashboard
        $custPassLogin = $this->postJson('/api/v1/customer-portal/login', [
            'email' => 'priya.customer@apexretail.test',
            'password' => 'CustPass123!',
            'store_slug' => $this->storeSlug,
        ])->assertOk();
        $custPassToken = (string) $custPassLogin->json('data.token');
        $this->withHeaders(['X-Customer-Portal-Token' => $custPassToken])
            ->getJson('/api/v1/customer-portal/dashboard')
            ->assertOk()
            ->assertJsonPath('data.customer.id', $custId);

        // Customer can update portal_password via /customer-portal/profile
        $this->withHeaders(['X-Customer-Portal-Token' => $custPassToken])
            ->putJson('/api/v1/customer-portal/profile', [
                'name' => 'Priya Customer',
                'email' => 'priya.customer@apexretail.test',
                'portal_password' => 'NewCustPass456!',
            ])->assertOk();
        $this->postJson('/api/v1/customer-portal/login', [
            'email' => 'priya.customer@apexretail.test',
            'password' => 'NewCustPass456!',
        ])->assertOk();

        // Customer Mobile OTP via unified /public/portals/otp/request + verify -> token works on /customer-portal/dashboard!
        $custOtpReq = $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'customer',
            'identifier' => '9876501234',
            'store_slug' => $this->storeSlug,
        ])->assertOk();
        $custOtpVerify = $this->postJson('/api/v1/public/portals/otp/verify', [
            'portal' => 'customer',
            'identifier' => '9876501234',
            'otp' => (string) $custOtpReq->json('data.dev_otp'),
            'store_slug' => $this->storeSlug,
        ])->assertOk();
        $custOtpToken = (string) $custOtpVerify->json('data.token');
        $this->withHeaders(['X-Customer-Portal-Token' => $custOtpToken])
            ->getJson('/api/v1/customer-portal/dashboard')
            ->assertOk()
            ->assertJsonPath('data.customer.id', $custId);

        // Disable customer email_password -> 403; disable customer mobile_otp -> 403 on BOTH endpoints
        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => ['customer' => ['email_password' => false, 'mobile_otp' => false]],
        ])->assertOk();
        $this->postJson('/api/v1/customer-portal/login', [
            'email' => 'priya.customer@apexretail.test',
            'password' => 'NewCustPass456!',
            'store_slug' => $this->storeSlug,
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');
        $this->postJson('/api/v1/customer-portal/request-otp', ['phone' => '9876501234'])
            ->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'customer',
            'identifier' => '9876501234',
            'store_slug' => $this->storeSlug,
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        // 3. Franchise: enroll, test email_password + mobile_otp enforcement + dashboard access
        $this->postJson('/api/v1/franchises/enroll', [
            'name' => 'Apex Franchise Indiranagar',
            'city' => 'Bangalore',
            'owner_name' => 'Rohan Franchisee',
            'owner_email' => 'rohan.fr@apexretail.test',
            'owner_password' => 'FranchisePass123!',
            'owner_phone' => '+919876502222',
        ])->assertCreated();

        $this->postJson('/api/v1/franchise-portal/login', [
            'email' => 'rohan.fr@apexretail.test',
            'password' => 'FranchisePass123!',
        ])->assertOk();

        $frOtpReq = $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'franchise',
            'identifier' => '9876502222',
        ])->assertOk();
        $frOtpVerify = $this->postJson('/api/v1/public/portals/otp/verify', [
            'portal' => 'franchise',
            'identifier' => '9876502222',
            'otp' => (string) $frOtpReq->json('data.dev_otp'),
        ])->assertOk();
        $this->withHeaders(['X-Franchise-Token' => (string) $frOtpVerify->json('data.token')])
            ->getJson('/api/v1/franchise-portal/dashboard')
            ->assertOk();

        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => ['franchise' => ['email_password' => false, 'mobile_otp' => false]],
        ])->assertOk();
        $this->postJson('/api/v1/franchise-portal/login', [
            'email' => 'rohan.fr@apexretail.test',
            'password' => 'FranchisePass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'franchise',
            'identifier' => '9876502222',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');

        // 4. Driver: create delivery driver + non-driver cashier, verify enforcement + driver role gate on OTP
        $this->postJson('/api/v1/delivery/drivers', [
            'name' => 'Arjun Rider',
            'email' => 'arjun.rider@apexretail.test',
            'phone' => '9876503333',
            'pin' => '4567',
            'vehicle_type' => 'Scooter',
        ])->assertCreated();

        $this->postJson('/api/v1/staff', [
            'name' => 'Cashier NoDelivery',
            'email' => 'cashier.nodel@apexretail.test',
            'phone' => '9876504444',
            'password' => 'CashierPass123!',
            'role' => 'cashier',
        ])->assertCreated();

        // Non-driver cashier cannot obtain a driver OTP!
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'driver',
            'identifier' => '9876504444',
            'store_slug' => $this->storeSlug,
        ])->assertStatus(403);

        // Authorized driver works with both email_password and mobile_otp
        $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'arjun.rider@apexretail.test',
            'password' => '4567',
        ])->assertOk();

        $drvOtpReq = $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'driver',
            'identifier' => '9876503333',
            'store_slug' => $this->storeSlug,
        ])->assertOk();
        $drvOtpVerify = $this->postJson('/api/v1/public/portals/otp/verify', [
            'portal' => 'driver',
            'identifier' => '9876503333',
            'otp' => (string) $drvOtpReq->json('data.dev_otp'),
            'store_slug' => $this->storeSlug,
        ])->assertOk();
        $this->withHeaders(['X-Driver-Token' => (string) $drvOtpVerify->json('data.token')])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk()
            ->assertJsonPath('data.driver.name', 'Arjun Rider');

        // Disable driver email_password & mobile_otp -> both 403
        $this->putJson('/api/v1/settings/portal-auth', [
            'portal_auth' => ['driver' => ['email_password' => false, 'mobile_otp' => false]],
        ])->assertOk();
        $this->postJson('/api/v1/driver-pwa/auth', [
            'email' => 'arjun.rider@apexretail.test',
            'password' => '4567',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');
        $this->postJson('/api/v1/public/portals/otp/request', [
            'portal' => 'driver',
            'identifier' => '9876503333',
            'store_slug' => $this->storeSlug,
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.method_disabled');
    }

    public function test_3_store_staff_qr_checkin_full_flow_and_qr_rotation_invalidation(): void
    {
        $this->bootTenant();

        // Create shift & HRM employee with real password + phone
        $shiftId = (string) $this->postJson('/api/v1/hrm/shifts', [
            'name' => 'Day Shift',
            'start_time' => '09:00',
            'end_time' => '18:00',
            'grace_minutes' => 15,
        ])->assertCreated()->json('data.id');

        $empRes = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Neha',
            'last_name' => 'Verma',
            'email' => 'neha.verma@apexretail.test',
            'password' => 'NehaSecret99!',
            'date_of_birth' => '1994-05-12',
            'phone' => '9876511122',
            'office_shift_id' => $shiftId,
            'store_id' => $this->storeId,
            'role_name' => 'cashier',
            'base_salary_paise' => 2800000,
        ])->assertCreated();
        $empId = (string) $empRes->json('data.id');

        // Also create a /staff-only user without an HRM record to verify auto-linking on first QR check-in
        $this->postJson('/api/v1/staff', [
            'name' => 'Dev Counter',
            'email' => 'dev.counter@apexretail.test',
            'phone' => '9876511133',
            'password' => 'DevCounter99!',
            'role' => 'cashier',
        ])->assertCreated();

        // Console admin retrieves Store Staff QR
        $qrRes = $this->getJson("/api/v1/stores/{$this->storeId}/staff-qr")->assertOk();
        $qrToken = (string) $qrRes->json('data.staff_qr_token');
        $this->assertSame(32, strlen($qrToken));
        $this->assertTrue((bool) $qrRes->json('data.staff_qr_enabled'));

        // Simulate display-formatted timezone stored on some branches ("Asia/Kolkata (IST +05:30)")
        DB::table('stores')->where('id', $this->storeId)->update(['timezone' => 'Asia/Kolkata (IST +05:30)']);

        // Invalid QR returns 404
        $this->getJson('/api/v1/staff-qr/totally-invalid-token/info')->assertStatus(404);

        // Valid QR info returns store details
        $this->getJson("/api/v1/staff-qr/{$qrToken}/info")
            ->assertOk()
            ->assertJsonPath('data.store_id', $this->storeId);

        // DOB is strictly rejected as password!
        $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'neha.verma@apexretail.test',
            'password' => '1994-05-12',
        ])->assertStatus(401);

        // Staff onboarded via /staff auto-creates HRM record on QR check-in
        $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'dev.counter@apexretail.test',
            'password' => 'DevCounter99!',
        ])->assertOk();
        $this->assertDatabaseHas('hrm_employees', [
            'tenant_id' => $this->tenantId,
            'email' => 'dev.counter@apexretail.test',
        ]);

        // Login with real staff credentials
        $loginRes = $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'neha.verma@apexretail.test',
            'password' => 'NehaSecret99!',
        ])->assertOk();
        $sessionToken = (string) $loginRes->json('data.token');
        $this->assertNotEmpty($sessionToken);

        // Mobile+OTP login also works (email rejected with 422)
        $this->postJson("/api/v1/staff-qr/{$qrToken}/otp/request", [
            'phone' => 'neha.verma@apexretail.test',
        ])->assertStatus(422);

        $otpReq = $this->postJson("/api/v1/staff-qr/{$qrToken}/otp/request", [
            'phone' => '9876511122',
        ])->assertOk();
        $otpVerify = $this->postJson("/api/v1/staff-qr/{$qrToken}/otp/verify", [
            'phone' => '9876511122',
            'otp' => (string) $otpReq->json('data.dev_otp'),
        ])->assertOk();
        $this->assertNotEmpty($otpVerify->json('data.token'));

        // Hub returns complete structure
        $hub = $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->getJson("/api/v1/staff-qr/{$qrToken}/hub")
            ->assertOk()
            ->assertJsonStructure([
                'data' => [
                    'store' => ['id', 'name', 'code'],
                    'staff' => ['user_id', 'employee_id', 'name', 'employee_code', 'email'],
                    'shift' => ['id', 'name', 'start_time', 'end_time'],
                    'attendance' => ['is_clocked_in', 'open_punch', 'today_punches', 'recent_logs', 'month_summary'],
                    'leaves' => ['leave_types', 'requests'],
                    'payrolls',
                    'contracts',
                ],
            ]);
        $leaveTypeId = (string) $hub->json('data.leaves.leave_types.0.id');

        // Clock In (source = store_qr, store_id)
        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in", [
                'latitude' => 12.9716,
                'longitude' => 77.5946,
                'notes' => 'Front counter arrival',
            ])->assertCreated()
            ->assertJsonPath('data.source', 'store_qr')
            ->assertJsonPath('data.store_id', $this->storeId);

        // Duplicate Clock In blocked with 422
        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in")
            ->assertStatus(422);

        // Clock Out returns updated punch & worked_minutes (using owner Manager PIN override if within shift lock window)
        $this->postJson('/api/v1/staff/pin', ['pin' => '4321'])->assertOk();
        $outRes = $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out", [
                'manager_pin' => '4321',
                'override_reason' => 'Approved early dismissal',
            ])
            ->assertOk();
        $this->assertNotNull($outRes->json('data.punched_out_at'));
        $this->assertIsInt($outRes->json('data.worked_minutes'));

        // HRM attendance filters work (source=store_qr, search=Neha, date in store IST timezone)
        $today = now('Asia/Kolkata')->toDateString();
        $attRows = $this->getJson("/api/v1/hrm/attendance?source=store_qr&search=Neha&from_date={$today}&to_date={$today}")
            ->assertOk()
            ->json('data');
        $this->assertCount(1, $attRows);
        $this->assertSame('store_qr', $attRows[0]['source']);

        // Leave request created & visible in HRM, and another one cancelled
        $leave1 = $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/leave-requests", [
                'leave_type_id' => $leaveTypeId,
                'start_date' => now()->addDays(2)->toDateString(),
                'end_date' => now()->addDays(3)->toDateString(),
                'reason' => 'Personal travel',
            ])->assertCreated();
        $leave1Id = (string) $leave1->json('data.id');
        $this->assertEquals(2.0, (float) $leave1->json('data.total_days'));

        $hrmLeaves = $this->getJson('/api/v1/hrm/leave-requests')->assertOk()->json('data');
        $this->assertTrue(collect($hrmLeaves)->contains('id', $leave1Id));

        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/leave-requests/{$leave1Id}/cancel")
            ->assertOk()
            ->assertJsonPath('data.cancelled', true);

        // Generate payroll and view payslip via QR hub
        $payMonth = now()->format('Y-m');
        $this->postJson('/api/v1/hrm/payrolls/generate', [
            'pay_month' => $payMonth,
            'employee_id' => $empId,
        ])->assertCreated();
        $payrollId = (string) $this->getJson("/api/v1/hrm/payrolls?pay_month={$payMonth}")->assertOk()->json('data.0.id');

        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->getJson("/api/v1/staff-qr/{$qrToken}/payrolls/{$payrollId}")
            ->assertOk()
            ->assertJsonPath('data.id', $payrollId);

        // Disabling Store QR blocks info & hub with 403
        $this->putJson("/api/v1/stores/{$this->storeId}/staff-qr", ['staff_qr_enabled' => false])->assertOk();
        $this->getJson("/api/v1/staff-qr/{$qrToken}/info")->assertStatus(403);
        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->getJson("/api/v1/staff-qr/{$qrToken}/hub")
            ->assertStatus(403);

        // Re-enable & Rotate QR -> old QR returns 404 AND old session token fails on NEW QR with 401!
        $this->putJson("/api/v1/stores/{$this->storeId}/staff-qr", ['staff_qr_enabled' => true])->assertOk();
        $rotated = $this->postJson("/api/v1/stores/{$this->storeId}/staff-qr/rotate")->assertOk();
        $newQrToken = (string) $rotated->json('data.staff_qr_token');
        $this->assertNotSame($qrToken, $newQrToken);
        $this->assertNotNull($rotated->json('data.staff_qr_rotated_at'));

        $this->getJson("/api/v1/staff-qr/{$qrToken}/info")->assertStatus(404);
        $this->withHeaders(['X-Staff-Qr-Token' => $sessionToken])
            ->getJson("/api/v1/staff-qr/{$newQrToken}/hub")
            ->assertStatus(401);
    }

    public function test_4_hrm_onboarding_requires_explicit_password_syncs_phone_and_enforces_staff_quota(): void
    {
        $this->bootTenant();

        // Decision #16: Omitting password & role_name creates a Pending Role employee (0 model_has_roles, no DOB password!)
        $pendingEmp = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'NoPass',
            'last_name' => 'Staff',
            'email' => 'nopass@apexretail.test',
            'date_of_birth' => '1992-01-01',
        ])->assertCreated();
        $pendingUserId = (string) $pendingEmp->json('data.user_id');
        $this->assertNull($pendingEmp->json('data.role_name'));
        $this->assertFalse((bool) $pendingEmp->json('data.role_assigned'));
        $this->assertSame(0, DB::table('model_has_roles')->where('tenant_id', $this->tenantId)->where('model_id', $pendingUserId)->count());
        $this->assertNotNull(DB::table('users')->where('id', $pendingUserId)->value('email_verified_at'));
        $this->assertTrue((bool) DB::table('users')->where('id', $pendingUserId)->value('must_change_password'));

        // Creating with explicit password & 10-digit phone syncs E.164 to users.phone_e164 and leaves portal_password_hash null
        $emp = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Maya',
            'last_name' => 'Rao',
            'email' => 'maya.rao@apexretail.test',
            'password' => 'MayaStrong123!',
            'phone' => '9876522233',
            'role_name' => 'cashier',
        ])->assertCreated();

        $empId = (string) $emp->json('data.id');
        $userId = (string) $emp->json('data.user_id');
        $this->assertSame('+919876522233', DB::table('users')->where('id', $userId)->value('phone_e164'));
        $this->assertNull(DB::table('hrm_employees')->where('id', $empId)->value('portal_password_hash'));

        // reset-portal-password requires explicit password >= 8 chars (never resets to DOB)
        $this->postJson("/api/v1/hrm/employees/{$empId}/reset-portal-password", [])->assertStatus(422);
        $this->postJson("/api/v1/hrm/employees/{$empId}/reset-portal-password", [
            'password' => 'MayaUpdated456!',
        ])->assertOk()->assertJsonPath('data.password_updated', true);

        // Updating employee phone syncs users.phone_e164
        $this->putJson("/api/v1/hrm/employees/{$empId}", [
            'first_name' => 'Maya',
            'last_name' => 'Rao',
            'email' => 'maya.rao@apexretail.test',
            'phone' => '9876522299',
        ])->assertOk();
        $this->assertSame('+919876522299', DB::table('users')->where('id', $userId)->value('phone_e164'));

        // Enforce limit.staff quota on HRM onboarding
        $currentCount = DB::table('staff_profiles')->where('tenant_id', $this->tenantId)->count();
        $staffFeatureId = (string) DB::table('features')->where('key', 'limit.staff')->value('id');
        DB::table('tenant_feature_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'feature_id' => $staffFeatureId,
            'value' => $currentCount,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'OverLimit',
            'email' => 'overlimit@apexretail.test',
            'password' => 'OverLimit123!',
            'role_name' => 'cashier',
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'entitlement.limit_exceeded');
    }

    public function test_5_non_returnable_catalog_flags_duplication_and_order_return_rejection(): void
    {
        $this->bootTenant();

        // Enable online returns on store settings so return policy checks evaluate item-level non-returnable rules
        $storeModel = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $settings = is_array($storeModel->settings) ? $storeModel->settings : [];
        $settings['online_store']['returns'] = [
            'enabled' => true,
            'returnWindowDays' => 7,
            'allowedRequestTypes' => ['return_refund', 'refund_only'],
            'allowedRefundMethods' => ['original_gateway', 'store_wallet'],
            'requirePhotoEvidence' => false,
            'requireCustomerNote' => false,
        ];
        $storeModel->settings = $settings;
        $storeModel->save();

        // 1. Create product marked is_returnable = false with return_window_days = 10 -> return_window_days cleared to null
        $prodRes = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Perishable Fresh Milk 1L',
            'sku' => 'MILK-1L-NONRET',
            'selling_price_paise' => 7000,
            'mrp_paise' => 7000,
            'is_returnable' => false,
            'return_window_days' => 10,
            'online_visible' => true,
            'opening_qty' => 25,
        ])->assertCreated();
        $nonRetId = (string) $prodRes->json('data.id');
        $this->assertFalse((bool) $prodRes->json('data.is_returnable'));
        $this->assertNull($prodRes->json('data.return_window_days'));

        // 2. Duplicate non-returnable product -> cloned item preserves is_returnable = false & null return_window_days
        $dupRes = $this->postJson("/api/v1/catalog/own/products/{$nonRetId}/duplicate")->assertCreated();
        $dupId = (string) $dupRes->json('data.id');
        $this->assertFalse((bool) $dupRes->json('data.is_returnable'));
        $this->assertNull($dupRes->json('data.return_window_days'));
        $this->assertFalse((bool) DB::table('store_items')->where('id', $dupId)->value('is_returnable'));

        // 3. Update returnable item to have window 5 days, then flip to is_returnable = false -> clears return_window_days!
        $this->putJson("/api/v1/catalog/own/products/{$this->itemId}", [
            'is_returnable' => true,
            'return_window_days' => 5,
        ])->assertOk()
            ->assertJsonPath('data.is_returnable', true)
            ->assertJsonPath('data.return_window_days', 5);

        $this->putJson("/api/v1/catalog/own/products/{$dupId}", [
            'is_returnable' => true,
            'return_window_days' => 14,
        ])->assertOk()
            ->assertJsonPath('data.return_window_days', 14);

        $this->putJson("/api/v1/catalog/own/products/{$dupId}", [
            'is_returnable' => false,
        ])->assertOk()
            ->assertJsonPath('data.is_returnable', false)
            ->assertJsonPath('data.return_window_days', null);
        $this->assertNull(DB::table('store_items')->where('id', $dupId)->value('return_window_days'));

        // 4. Checkout an order containing BOTH returnable item and non-returnable item, mark delivered
        $checkout = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Ananya Buyer',
            'customer_phone' => '9876533344',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => 'MG Road, Bangalore',
            'lines' => [
                ['store_item_id' => $this->itemId, 'qty' => 1],
                ['store_item_id' => $nonRetId, 'qty' => 2],
            ],
        ])->assertCreated();
        $orderId = (string) $checkout->json('data.id');
        $orderNumber = (string) $checkout->json('data.number');

        DB::table('orders')->where('id', $orderId)->update([
            'status' => 'delivered',
            'delivered_at' => now(),
            'updated_at' => now(),
        ]);

        $nonRetLineId = (string) DB::table('order_lines')
            ->where('order_id', $orderId)
            ->where('store_item_id', $nonRetId)
            ->value('id');
        $retLineId = (string) DB::table('order_lines')
            ->where('order_id', $orderId)
            ->where('store_item_id', $this->itemId)
            ->value('id');

        // 5. Public return request for non-returnable item fails with 422 return.invalid (by store_item_id AND order_line_id)
        $nonRetByItem = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderNumber}/returns", [
            'phone' => '9876533344',
            'reason_code' => 'damaged',
            'customer_notes' => 'Carton damaged',
            'lines' => [['store_item_id' => $nonRetId, 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'return.invalid');
        $this->assertStringContainsString('non-returnable', (string) $nonRetByItem->json('error.message'));

        $nonRetByLine = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderNumber}/returns", [
            'phone' => '9876533344',
            'reason_code' => 'damaged',
            'customer_notes' => 'Carton damaged',
            'lines' => [['order_line_id' => $nonRetLineId, 'qty' => 1]],
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'return.invalid');
        $this->assertStringContainsString('non-returnable', (string) $nonRetByLine->json('error.message'));

        // 6. Return request for returnable item succeeds, and enriched index/show include within_return_window & return_window_days
        $retCreated = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderNumber}/returns", [
            'phone' => '9876533344',
            'reason_code' => 'damaged',
            'customer_notes' => 'Bag torn in transit',
            'lines' => [['order_line_id' => $retLineId, 'qty' => 1]],
        ])->assertCreated();
        $returnId = (string) $retCreated->json('data.return.id');

        $listRes = $this->getJson('/api/v1/order-returns')->assertOk();
        $this->assertTrue((bool) $listRes->json('data.returns.0.within_return_window'));
        $this->assertSame(5, (int) $listRes->json('data.returns.0.return_window_days'));

        $showRes = $this->getJson("/api/v1/order-returns/{$returnId}")->assertOk();
        $this->assertTrue((bool) $showRes->json('data.return.within_return_window'));
        $this->assertSame(5, (int) $showRes->json('data.return.return_window_days'));
    }

    public function test_6_ai_product_description_generation_metering_and_real_image_provider_fixes(): void
    {
        $this->bootTenant();

        // Configure Gemini in Super Admin AI Config Store
        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'test-gemini-key-123456',
            'gemini_model' => 'gemini-3.8-flash',
            'openai_api_key' => 'test-openai-key-123456',
            'openai_model' => 'gpt-4o-mini',
            'image_model' => 'gpt-image-1',
            'credits_per_store' => 50,
        ]);

        // Verify AiConfigStore::resolveImageProvider() matches image_model to OpenAI even when active_provider is gemini!
        $resolvedOpenAi = AiConfigStore::resolveImageProvider();
        $this->assertNotNull($resolvedOpenAi);
        $this->assertSame('openai', $resolvedOpenAi['provider']);
        $this->assertSame('gpt-image-1', $resolvedOpenAi['model']);

        // 1. Fake Gemini response for product description generation (1 credit)
        $creditsBefore = AiUsageMeter::creditsRemaining($this->tenantId);
        Http::fake([
            'generativelanguage.googleapis.com/*' => Http::response([
                'candidates' => [[
                    'content' => ['parts' => [['text' => "Crafted from 100% combed cotton, this breathable crew-neck tee delivers all-day comfort and a clean retail silhouette.\n• Soft pre-shrunk 180 GSM jersey fabric\n• Double-stitched seams for lasting durability"]]],
                ]],
                'usageMetadata' => [
                    'promptTokenCount' => 85,
                    'candidatesTokenCount' => 42,
                    'totalTokenCount' => 127,
                ],
            ], 200),
        ]);

        $descRes = $this->postJson('/api/v1/ai/generate-product-description', [
            'name' => 'Classic Cotton Crew T-Shirt',
            'category' => 'Apparel',
            'subcategory' => 'T-Shirts',
            'brand' => 'Apex Basics',
            'unit' => 'Piece',
            'selling_price' => 599,
            'mrp' => 799,
            'hsn_code' => '6109',
            'variants' => ['Medium / Navy', 'Large / Black'],
            'tone' => 'professional',
        ])->assertOk();

        $this->assertStringContainsString('combed cotton', (string) $descRes->json('data.description'));
        $this->assertSame(1, (int) $descRes->json('data.credits_charged'));
        $this->assertSame($creditsBefore - 1, (int) $descRes->json('data.credits_left'));
        $this->assertSame('gemini', $descRes->json('data.provider'));
        $this->assertSame('gemini-3.8-flash', $descRes->json('data.model'));

        $this->assertDatabaseHas('ai_usage_logs', [
            'tenant_id' => $this->tenantId,
            'feature' => 'product_description',
            'provider' => 'gemini',
            'credits_charged' => 1,
            'status' => 'ok',
        ]);

        // 2. Verify generateProductImage uses real OpenAI gpt-image-1 WITHOUT response_format (NO SVG stub!)
        Storage::fake('public');
        $pngBytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', true);
        Http::fake([
            'api.openai.com/v1/images/generations' => Http::response([
                'data' => [['b64_json' => base64_encode((string) $pngBytes)]],
            ], 200),
        ]);

        $imgRes = $this->postJson('/api/v1/ai/generate-product-image', [
            'name' => 'Classic Cotton Crew T-Shirt',
            'category' => 'Apparel',
            'style_id' => 'clean_catalog',
        ])->assertOk();

        $this->assertStringNotContainsString('data:image/svg+xml', (string) $imgRes->json('data.image_url'));
        $this->assertSame('openai', $imgRes->json('data.provider'));
        $this->assertSame('gpt-image-1', $imgRes->json('data.model'));
        $this->assertSame(5, (int) $imgRes->json('data.credits_charged'));

        Http::assertSent(function ($request) {
            if ($request->url() !== 'https://api.openai.com/v1/images/generations') {
                return false;
            }
            $body = $request->data();

            return ($body['model'] ?? null) === 'gpt-image-1' && ! array_key_exists('response_format', $body);
        });

        // 3. Exhaust tenant monthly credits -> generate-product-description fails with 402 (never returns fake copy!)
        $remaining = AiUsageMeter::creditsRemaining($this->tenantId);
        if ($remaining > 0) {
            AiUsageMeter::record([
                'tenant_id' => $this->tenantId,
                'feature' => 'test_drain',
                'provider' => 'gemini',
                'credits_charged' => $remaining,
                'status' => 'ok',
            ]);
        }
        $this->postJson('/api/v1/ai/generate-product-description', [
            'name' => 'Exhausted Quota Item',
        ])->assertStatus(402)
            ->assertJsonPath('error.code', 'ai.credits_exhausted');

        // 4. Disable AI globally -> generate-product-description fails with 503
        AiConfigStore::update(['ai_enabled' => false]);
        $this->postJson('/api/v1/ai/generate-product-description', [
            'name' => 'Disabled AI Item',
        ])->assertStatus(503)
            ->assertJsonPath('error.code', 'ai.disabled');
    }
}
