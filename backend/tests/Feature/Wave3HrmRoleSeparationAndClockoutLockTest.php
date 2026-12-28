<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Hrm\Http\Controllers\HrmController;
use App\Modules\Hrm\Services\AttendancePolicyService;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Tenancy\Models\Store;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class Wave3HrmRoleSeparationAndClockoutLockTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeBId;

    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Priya Owner',
            'email' => 'owner@wave3hrm.test',
            'password' => 'OwnerPass123!',
            'business_name' => 'Wave3 Retail Group',
            'slug' => 'wave3hrm',
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $store = Store::query()->withoutGlobalScopes()->orderByDesc('is_default')->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $storeB = Store::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'name' => 'Branch South',
            'code' => 'BRS2',
            'public_slug' => 'wave3-branch-south',
            'timezone' => 'Asia/Kolkata',
            'status' => 'active',
            'is_default' => false,
            'location_role' => 'store',
        ]);
        $this->storeBId = (string) $storeB->id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@wave3hrm.test',
            'password' => 'OwnerPass123!',
            'slug' => 'wave3hrm',
        ])->assertOk();
        $this->changeRequiredPassword('OwnerPass123!', 'OwnerPass456!');
        $this->owner = User::query()->where('email', 'owner@wave3hrm.test')->firstOrFail();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_decision_16_role_free_hrm_hiring_fail_closed_rbac_staff_assignment_and_termination_lifecycle(): void
    {
        // 1. Typo role_name must be rejected with 422 and NEVER auto-insert into roles table
        $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'BadRole',
            'email' => 'badrole@wave3hrm.test',
            'role_name' => 'casher_typo',
        ])->assertStatus(422);
        $this->assertFalse(
            DB::table('roles')->where('tenant_id', $this->tenantId)->where('name', 'casher_typo')->exists()
        );

        // 2. Role-free & password-free hiring succeeds -> 0 model_has_roles rows, role_name = null, email_verified_at set
        $hireRes = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Meera',
            'last_name' => 'Nair',
            'email' => 'meera.nair@wave3hrm.test',
            'phone' => '9876543210',
            'store_id' => $this->storeId,
            'base_salary_paise' => 2500000,
        ])->assertCreated();

        $empId = (string) $hireRes->json('data.id');
        $userId = (string) $hireRes->json('data.user_id');
        $this->assertNull($hireRes->json('data.role_name'));
        $this->assertFalse((bool) $hireRes->json('data.role_assigned'));
        $this->assertSame(0, DB::table('model_has_roles')->where('tenant_id', $this->tenantId)->where('model_id', $userId)->count());
        $this->assertNotNull(DB::table('users')->where('id', $userId)->value('email_verified_at'));
        $this->assertTrue((bool) DB::table('users')->where('id', $userId)->value('must_change_password'));

        // 3. Fail-closed RBAC: PermissionResolver MUST return null role & [] permissions (NEVER default to cashier!)
        $resolver = app(PermissionResolver::class);
        $this->assertNull($resolver->roleForUser($userId, $this->tenantId));
        $this->assertSame([], $resolver->permissionsForUser($userId, $this->tenantId, $this->storeId));
        $this->assertFalse($resolver->hasAny($userId, $this->tenantId, ['pos.sell', 'catalog.view'], $this->storeId));

        // 4. /staff lists Pending Role employee cleanly with role = null, role_assigned = false, status_badge = pending_role
        $pendingList = $this->getJson('/api/v1/staff?status=pending_role')->assertOk()->json('data');
        $meeraRow = collect($pendingList)->firstWhere('id', $userId);
        $this->assertNotNull($meeraRow);
        $this->assertNull($meeraRow['role']);
        $this->assertFalse($meeraRow['role_assigned']);
        $this->assertSame('pending_role', $meeraRow['status_badge']);

        // 5. Updating HRM profile without role_name does NOT corrupt role to cashier
        $this->putJson("/api/v1/hrm/employees/{$empId}", [
            'first_name' => 'Meera',
            'last_name' => 'K. Nair',
            'email' => 'meera.nair@wave3hrm.test',
            'store_id' => $this->storeId,
        ])->assertOk()->assertJsonPath('data.role_name', null);
        $this->assertSame(0, DB::table('model_has_roles')->where('tenant_id', $this->tenantId)->where('model_id', $userId)->count());

        // 6. Even after setting password, Console login MUST fail with 403 auth.pending_role_assignment
        $this->postJson("/api/v1/hrm/employees/{$empId}/reset-portal-password", [
            'password' => 'MeeraPass123!',
        ])->assertOk();

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'meera.nair@wave3hrm.test',
            'password' => 'MeeraPass123!',
            'slug' => 'wave3hrm',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.pending_role_assignment');

        // 7. Admin logs back in and assigns role + branch + PIN via /staff/{id}
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@wave3hrm.test',
            'password' => 'OwnerPass456!',
            'slug' => 'wave3hrm',
        ])->assertOk();

        $this->putJson("/api/v1/staff/{$userId}", [
            'role' => 'cashier',
            'store_ids' => [$this->storeId],
            'pin' => '2580',
        ])->assertOk()
            ->assertJsonPath('data.role', 'cashier')
            ->assertJsonPath('data.role_assigned', true);

        $this->assertSame('cashier', DB::table('hrm_employees')->where('id', $empId)->value('role_name'));

        // 8. Suspending in /staff syncs hrm_employees.status = 'suspended' (NEVER 'terminated'!) and blocks login
        $this->putJson("/api/v1/staff/{$userId}", ['status' => 'suspended'])->assertOk();
        $this->assertSame('suspended', DB::table('hrm_employees')->where('id', $empId)->value('status'));

        // Even if users.status is somehow active while staff_profiles.status is suspended, LoginUser MUST block with 403
        DB::table('users')->where('id', $userId)->update(['status' => 'active']);
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'meera.nair@wave3hrm.test',
            'password' => 'MeeraPass123!',
            'slug' => 'wave3hrm',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.disabled');

        // 9. Reactivate -> Console login now succeeds with cashier role!
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@wave3hrm.test',
            'password' => 'OwnerPass456!',
            'slug' => 'wave3hrm',
        ])->assertOk();
        $this->putJson("/api/v1/staff/{$userId}", ['status' => 'active'])->assertOk();
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'meera.nair@wave3hrm.test',
            'password' => 'MeeraPass123!',
            'slug' => 'wave3hrm',
        ])->assertOk()->assertJsonPath('data.role', 'cashier');

        // 10. Terminate via HRM destroyEmployee -> closes open punch, cancels pending leave, terminates active contract, sets user inactive, allows re-hire!
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@wave3hrm.test',
            'password' => 'OwnerPass456!',
            'slug' => 'wave3hrm',
        ])->assertOk();

        $ltId = (string) $this->getJson('/api/v1/hrm/leave-types')->assertOk()->json('data.0.id');
        $lrId = (string) $this->postJson('/api/v1/hrm/leave-requests', [
            'employee_id' => $empId,
            'leave_type_id' => $ltId,
            'start_date' => '2026-12-29',
            'end_date' => '2026-12-29',
        ])->assertCreated()->json('data.id');
        $ctrId = (string) $this->postJson('/api/v1/hrm/contracts', [
            'employee_id' => $empId,
            'title' => 'Full Time Contract',
            'contract_type' => 'permanent',
            'start_date' => '2026-01-01',
            'compensation_paise' => 2500000,
        ])->assertCreated()->json('data.id');
        $openPunchId = (string) Str::uuid7();
        DB::table('attendance_punches')->insert([
            'id' => $openPunchId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'user_id' => $userId,
            'employee_id' => $empId,
            'work_date' => '2026-12-28',
            'status' => 'present',
            'source' => 'console',
            'punched_in_at' => now()->subHours(2),
            'punched_out_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->deleteJson("/api/v1/hrm/employees/{$empId}")->assertOk()->assertJsonPath('data.terminated', true);

        $this->assertNotNull(DB::table('attendance_punches')->where('id', $openPunchId)->value('punched_out_at'));
        $this->assertSame('cancelled', DB::table('hrm_leave_requests')->where('id', $lrId)->value('status'));
        $this->assertSame('terminated', DB::table('hrm_contracts')->where('id', $ctrId)->value('status'));
        $this->assertSame('inactive', DB::table('users')->where('id', $userId)->value('status'));
        $this->assertTrue(DB::table('audit_logs')->where('tenant_id', $this->tenantId)->where('action', 'hrm.employee_terminated')->exists());

        // Re-hiring the same email reactivates cleanly!
        $rehire = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Meera',
            'last_name' => 'Rehired',
            'email' => 'meera.nair@wave3hrm.test',
            'store_id' => $this->storeId,
        ])->assertCreated();
        $this->assertSame($empId, $rehire->json('data.id'));
        $this->assertSame('active', $rehire->json('data.status'));
        $this->assertSame('active', DB::table('users')->where('id', $userId)->value('status'));
    }

    public function test_decision_17_qr_clockout_lock_manager_pin_override_cooldown_night_shift_and_auto_checkout(): void
    {
        // Configure Owner PIN 9876
        $this->postJson('/api/v1/staff/pin', ['pin' => '9876'])->assertOk();

        // Create Day Shift (09:00-18:00, 15m early grace) and Night Shift (22:00-06:00, 15m early grace)
        $dayShiftId = (string) $this->postJson('/api/v1/hrm/shifts', [
            'name' => 'Day Shift',
            'start_time' => '09:00',
            'end_time' => '18:00',
            'grace_minutes' => 15,
            'early_clockout_grace_minutes' => 15,
            'lock_clockout_until_shift_end' => true,
        ])->assertCreated()->json('data.id');

        $nightShiftId = (string) $this->postJson('/api/v1/hrm/shifts', [
            'name' => 'Night Shift',
            'start_time' => '22:00',
            'end_time' => '06:00',
            'grace_minutes' => 15,
            'early_clockout_grace_minutes' => 15,
            'lock_clockout_until_shift_end' => true,
        ])->assertCreated()->json('data.id');

        // Hire Day Shift cashier & Night Shift cashier
        $dayEmp = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Rohan',
            'last_name' => 'Day',
            'email' => 'rohan.day@wave3hrm.test',
            'password' => 'RohanPass123!',
            'phone' => '9876501111',
            'office_shift_id' => $dayShiftId,
            'store_id' => $this->storeId,
            'role_name' => 'cashier',
        ])->assertCreated();
        $dayUserId = (string) $dayEmp->json('data.user_id');
        $dayEmpId = (string) $dayEmp->json('data.id');

        // Set a cashier PIN (1111) to verify non-manager self-approval is BLOCKED
        DB::table('staff_profiles')->where('tenant_id', $this->tenantId)->where('user_id', $dayUserId)->update([
            'pin_hash' => Hash::make('1111'),
        ]);

        $nightEmp = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Vikram',
            'last_name' => 'Night',
            'email' => 'vikram.night@wave3hrm.test',
            'password' => 'VikramPass123!',
            'office_shift_id' => $nightShiftId,
            'store_id' => $this->storeId,
            'role_name' => 'cashier',
        ])->assertCreated();

        $qrToken = (string) $this->getJson("/api/v1/stores/{$this->storeId}/staff-qr")->assertOk()->json('data.staff_qr_token');

        // 1. Freeze time at 09:05 IST on 2026-12-28 (03:35 UTC)
        Carbon::setTestNow(Carbon::parse('2026-12-28 09:05:00', 'Asia/Kolkata')->utc());

        $dayToken = (string) $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'rohan.day@wave3hrm.test',
            'password' => 'RohanPass123!',
        ])->assertOk()->json('data.token');

        $inRes = $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in")
            ->assertCreated();
        $this->assertTrue((bool) $inRes->json('data.clockout_lock.locked'));
        $this->assertSame('05:45 PM IST', $inRes->json('data.clockout_lock.locked_until_local'));
        $this->assertStringEndsWith('Z', (string) $inRes->json('data.punched_in_at'));

        // Hub returns clockout_lock
        $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->getJson("/api/v1/staff-qr/{$qrToken}/hub")
            ->assertOk()
            ->assertJsonPath('data.attendance.clockout_lock.locked', true)
            ->assertJsonPath('data.attendance.clockout_lock.locked_until_local', '05:45 PM IST');

        // 2. At 11:05 IST (2h worked, < 17:45 IST lock), self clock-out MUST fail with 422 attendance.clockout_locked
        Carbon::setTestNow(Carbon::parse('2026-12-28 11:05:00', 'Asia/Kolkata')->utc());

        $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'attendance.clockout_locked');

        // Missing override_reason -> 422
        $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out", [
                'manager_pin' => '9876',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'attendance.override_reason_required');

        // Cashier self-approval PIN -> 403 invalid_manager_pin
        $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out", [
                'manager_pin' => '1111',
                'override_reason' => 'Self attempt',
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'attendance.invalid_manager_pin');

        // Valid Owner PIN + reason -> 200 OK, half_day downgrade (< 240m), audited!
        $outRes = $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out", [
                'manager_pin' => '9876',
                'override_reason' => 'Medical emergency',
            ])
            ->assertOk()
            ->assertJsonPath('data.status', 'half_day')
            ->assertJsonPath('data.worked_minutes', 120)
            ->assertJsonPath('data.early_checkout_override', true)
            ->assertJsonPath('data.early_checkout_approved_by', (string) $this->owner->id)
            ->assertJsonPath('data.early_checkout_reason', 'Medical emergency');

        $this->assertTrue(
            DB::table('audit_logs')
                ->where('tenant_id', $this->tenantId)
                ->where('action', 'attendance.early_checkout_override')
                ->where('subject_id', $outRes->json('data.id'))
                ->exists()
        );

        // 3. Double-scan cooldown: clocking in 10 seconds later returns 429 attendance.cooldown_active
        Carbon::setTestNow(Carbon::parse('2026-12-28 11:05:10', 'Asia/Kolkata')->utc());
        $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in")
            ->assertStatus(429)
            ->assertJsonPath('error.code', 'attendance.cooldown_active');

        // 4. Disabling portal_enabled blocks login, OTP, and active QR session with 403 auth.portal_disabled
        DB::table('hrm_employees')->where('id', $dayEmpId)->update(['portal_enabled' => false]);
        $this->withHeaders(['X-Staff-Qr-Token' => $dayToken])
            ->getJson("/api/v1/staff-qr/{$qrToken}/hub")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.portal_disabled');
        $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'rohan.day@wave3hrm.test',
            'password' => 'RohanPass123!',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.portal_disabled');
        $this->postJson("/api/v1/staff-qr/{$qrToken}/otp/request", [
            'phone' => '9876501111',
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.portal_disabled');

        // 5. Overnight Night Shift (22:00-06:00): locked until 05:45 AM IST next morning, unlocks cleanly at 05:50 AM IST
        Carbon::setTestNow(Carbon::parse('2026-12-28 22:05:00', 'Asia/Kolkata')->utc());
        $nightToken = (string) $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => 'vikram.night@wave3hrm.test',
            'password' => 'VikramPass123!',
        ])->assertOk()->json('data.token');

        $nightIn = $this->withHeaders(['X-Staff-Qr-Token' => $nightToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in")
            ->assertCreated();
        $this->assertTrue((bool) $nightIn->json('data.clockout_lock.locked'));
        $this->assertSame('05:45 AM IST', $nightIn->json('data.clockout_lock.locked_until_local'));
        $this->assertSame(480, (int) $nightIn->json('data.clockout_lock.expected_shift_minutes'));

        // At 02:00 AM IST next day -> still locked!
        Carbon::setTestNow(Carbon::parse('2026-12-29 02:00:00', 'Asia/Kolkata')->utc());
        $this->withHeaders(['X-Staff-Qr-Token' => $nightToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'attendance.clockout_locked');

        // At 06:05 AM IST next day (480m worked = full 8h night shift) -> unlocked with 0 overtime!
        Carbon::setTestNow(Carbon::parse('2026-12-29 06:05:00', 'Asia/Kolkata')->utc());
        $this->withHeaders(['X-Staff-Qr-Token' => $nightToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/out")
            ->assertOk()
            ->assertJsonPath('data.worked_minutes', 480)
            ->assertJsonPath('data.overtime_minutes', 0)
            ->assertJsonPath('data.status', 'present');

        // 6. AutoCheckoutStalePunches command closes stale punches (> shift end + 4h) with 0 phantom overtime
        Carbon::setTestNow(Carbon::parse('2026-12-29 22:00:00', 'Asia/Kolkata')->utc());
        $stalePunchId = (string) $this->withHeaders(['X-Staff-Qr-Token' => $nightToken])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in")
            ->assertCreated()
            ->json('data.id');

        // At 09:00 AM IST (only 3h after 06:00 end < 4h buffer) -> still open
        Carbon::setTestNow(Carbon::parse('2026-12-30 09:00:00', 'Asia/Kolkata')->utc());
        Artisan::call('hrm:auto-checkout-stale-punches');
        $this->assertNull(DB::table('attendance_punches')->where('id', $stalePunchId)->value('punched_out_at'));

        // At 10:30 AM IST (> 4h after 06:00 end) -> auto-closed at 06:00 AM IST with 0 overtime!
        Carbon::setTestNow(Carbon::parse('2026-12-30 10:30:00', 'Asia/Kolkata')->utc());
        Artisan::call('hrm:auto-checkout-stale-punches');
        $closed = DB::table('attendance_punches')->where('id', $stalePunchId)->first();
        $this->assertNotNull($closed->punched_out_at);
        $this->assertTrue((bool) $closed->auto_checked_out);
        $this->assertSame(480, (int) $closed->worked_minutes);
        $this->assertSame(0, (int) $closed->overtime_minutes);
        $this->assertStringContainsString('Auto-closed (missed clock-out)', (string) $closed->notes);
    }

    public function test_ist_attendance_payroll_half_day_schedule_and_reports_v2_night_shift_and_pagination(): void
    {
        // Create 5-day week Night Shift (Mon-Fri 22:00-06:00)
        $shiftId = (string) $this->postJson('/api/v1/hrm/shifts', [
            'name' => '5-Day Night Shift',
            'start_time' => '22:00',
            'end_time' => '06:00',
            'grace_minutes' => 15,
            'weekly_schedule' => ['mon', 'tue', 'wed', 'thu', 'fri'],
        ])->assertCreated()->json('data.id');

        $emp1 = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Anil',
            'last_name' => 'Active',
            'email' => 'anil.active@wave3hrm.test',
            'office_shift_id' => $shiftId,
            'store_id' => $this->storeId,
            'base_salary_paise' => 2000000,
        ])->assertCreated();
        $emp1Id = (string) $emp1->json('data.id');
        $emp1UserId = (string) $emp1->json('data.user_id');

        $emp2 = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Sunil',
            'last_name' => 'Active2',
            'email' => 'sunil.active@wave3hrm.test',
            'office_shift_id' => $shiftId,
            'store_id' => $this->storeId,
            'base_salary_paise' => 2000000,
        ])->assertCreated();

        $empTerm = $this->postJson('/api/v1/hrm/employees', [
            'first_name' => 'Former',
            'last_name' => 'Terminated',
            'email' => 'former.term@wave3hrm.test',
            'store_id' => $this->storeId,
        ])->assertCreated();
        $this->deleteJson('/api/v1/hrm/employees/'.$empTerm->json('data.id'))->assertOk();

        // 1. Admin storeAttendance parses IST wall clock (09:00 IST = 03:30 UTC), populates store_id, rejects out < in
        $this->postJson('/api/v1/hrm/attendance', [
            'employee_id' => $emp1Id,
            'work_date' => '2026-11-02',
            'status' => 'present',
            'punched_in_time' => '18:00',
            'punched_out_time' => '09:00',
        ])->assertStatus(422);

        $att1 = $this->postJson('/api/v1/hrm/attendance', [
            'employee_id' => $emp1Id,
            'work_date' => '2026-11-02',
            'status' => 'present',
            'punched_in_time' => '09:00',
            'punched_out_time' => '18:00',
        ])->assertCreated();
        $this->assertSame($this->storeId, $att1->json('data.store_id'));
        $this->assertSame('2026-11-02T03:30:00Z', $att1->json('data.punched_in_at'));
        $this->assertSame('2026-11-02T12:30:00Z', $att1->json('data.punched_out_at'));

        // Add a half-day punch (3 hours), an unclosed punch (excluded), and a 0-min punch (excluded)
        $this->postJson('/api/v1/hrm/attendance', [
            'employee_id' => $emp1Id,
            'work_date' => '2026-11-03',
            'status' => 'half_day',
            'punched_in_time' => '09:00',
            'punched_out_time' => '12:00',
        ])->assertCreated();
        $this->postJson('/api/v1/hrm/attendance', [
            'employee_id' => $emp1Id,
            'work_date' => '2026-11-04',
            'status' => 'present',
            'punched_in_time' => '09:00',
            'punched_out_time' => '09:00', // 0-min -> excluded!
        ])->assertCreated();
        $this->postJson('/api/v1/hrm/attendance', [
            'employee_id' => $emp1Id,
            'work_date' => '2026-11-05',
            'status' => 'present',
            'punched_in_time' => '09:00', // unclosed -> excluded!
        ])->assertCreated();

        // 2. Payroll preserves 1.5 present_days (NOT truncated!) and 21 Mon-Fri working days in Nov 2026
        $this->postJson('/api/v1/hrm/payrolls/generate', [
            'pay_month' => '2026-11',
            'employee_id' => $emp1Id,
        ])->assertCreated();
        $payroll = $this->getJson('/api/v1/hrm/payrolls?pay_month=2026-11')->assertOk()->json('data.0');
        $this->assertEquals(1.5, (float) $payroll['present_days']);
        $this->assertSame(21, (int) $payroll['working_days']);

        // 3. Review leave request guard: cannot re-review already approved request (409)
        $ltId = (string) $this->getJson('/api/v1/hrm/leave-types')->assertOk()->json('data.0.id');
        $lrId = (string) $this->postJson('/api/v1/hrm/leave-requests', [
            'employee_id' => $emp1Id,
            'leave_type_id' => $ltId,
            'start_date' => '2026-11-10',
            'end_date' => '2026-11-10',
        ])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/hrm/leave-requests/{$lrId}/review", ['status' => 'approved'])->assertOk();
        $this->postJson("/api/v1/hrm/leave-requests/{$lrId}/review", ['status' => 'rejected'])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.locked');

        // 4. ReportsV2Controller::attendance: Night shift 8h punch has 0 overtime (no Carbon 3 negative bug!), excludes terminated, supports pagination
        DB::table('attendance_punches')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'user_id' => $emp1UserId,
            'employee_id' => $emp1Id,
            'office_shift_id' => $shiftId,
            'work_date' => '2026-12-20',
            'status' => 'present',
            'source' => 'store_qr',
            'punched_in_at' => Carbon::parse('2026-12-20 22:00:00', 'Asia/Kolkata')->utc(),
            'punched_out_at' => Carbon::parse('2026-12-21 06:00:00', 'Asia/Kolkata')->utc(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Unpaginated request (Web Console backward compatible): returns both active employees, excludes terminated, NO pagination key
        $repFull = $this->getJson('/api/v1/reports/v2/attendance?from=2026-12-20&to=2026-12-21')->assertOk();
        $this->assertArrayNotHasKey('pagination', $repFull->json('data'));
        $repRows = $repFull->json('data.rows');
        $this->assertCount(2, $repRows);
        $anilRep = collect($repRows)->firstWhere('employee_id', $emp1Id);
        $this->assertNotNull($anilRep);
        $this->assertSame(480, (int) $anilRep['worked_minutes']);
        $this->assertSame(0, (int) $anilRep['overtime_minutes']);

        // Paginated request (?page=1&per_page=1): returns 1 row + pagination metadata while KPIs keep full employee count
        $repPag = $this->getJson('/api/v1/reports/v2/attendance?from=2026-12-20&to=2026-12-21&page=1&per_page=1')->assertOk();
        $this->assertCount(1, $repPag->json('data.rows'));
        $this->assertSame(2, (int) $repPag->json('data.kpis.employees_count'));
        $this->assertSame(1, (int) $repPag->json('data.pagination.page'));
        $this->assertSame(1, (int) $repPag->json('data.pagination.per_page'));
        $this->assertSame(2, (int) $repPag->json('data.pagination.total'));
        $this->assertSame(2, (int) $repPag->json('data.pagination.last_page'));
        $this->assertTrue((bool) $repPag->json('data.pagination.has_more'));

        // 5. Guard deletion of referenced shift -> 409 conflict.in_use
        $this->deleteJson("/api/v1/hrm/shifts/{$shiftId}")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.in_use');

        // 6. Verify new HrmController methods (attendanceSettings, updateAttendanceSettings, destroyAttendance, updateLeaveType, destroyLeaveType)
        /** @var HrmController $ctrl */
        $ctrl = app(HrmController::class);
        $reqGet = Request::create('/api/v1/hrm/attendance-settings', 'GET');
        $reqGet->setUserResolver(fn () => $this->owner);
        $reqGet->attributes->set('token_tenant_id', $this->tenantId);
        $getRes = $ctrl->attendanceSettings($reqGet);
        $this->assertSame(200, $getRes->getStatusCode());
        $this->assertTrue((bool) $getRes->getData(true)['data']['enforce_shift_clockout_lock']);
        $this->assertSame(240, (int) $getRes->getData(true)['data']['default_min_shift_minutes']);

        $reqPut = Request::create('/api/v1/hrm/attendance-settings', 'PUT', [
            'enforce_shift_clockout_lock' => true,
            'default_min_shift_minutes' => 180,
            'early_clockout_grace_minutes' => 20,
            'double_scan_cooldown_seconds' => 45,
            'auto_checkout_after_shift_hours' => 3,
        ]);
        $reqPut->setUserResolver(fn () => $this->owner);
        $reqPut->attributes->set('token_tenant_id', $this->tenantId);
        $putRes = $ctrl->updateAttendanceSettings($reqPut);
        $this->assertSame(200, $putRes->getStatusCode());
        $this->assertSame(180, (int) $putRes->getData(true)['data']['default_min_shift_minutes']);
        $this->assertSame(20, (int) $putRes->getData(true)['data']['early_clockout_grace_minutes']);
        $this->assertSame(45, (int) $putRes->getData(true)['data']['double_scan_cooldown_seconds']);
        $this->assertSame(3, (int) $putRes->getData(true)['data']['auto_checkout_after_shift_hours']);

        // Verify AttendancePolicyService reads persisted settings back cleanly
        $freshStore = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $loaded = app(AttendancePolicyService::class)->getStoreAttendanceSettings($freshStore);
        $this->assertSame(180, $loaded['default_min_shift_minutes']);
        $this->assertSame(20, $loaded['early_clockout_grace_minutes']);

        // Verify destroyAttendance, updateLeaveType, destroyLeaveType
        $reqDelAtt = Request::create('/api/v1/hrm/attendance/'.$att1->json('data.id'), 'DELETE');
        $reqDelAtt->setUserResolver(fn () => $this->owner);
        $reqDelAtt->attributes->set('token_tenant_id', $this->tenantId);
        $this->assertSame(200, $ctrl->destroyAttendance($reqDelAtt, (string) $att1->json('data.id'))->getStatusCode());

        $reqUpdLt = Request::create("/api/v1/hrm/leave-types/{$ltId}", 'PUT', [
            'name' => 'Annual Paid Leave',
            'code' => 'APL',
            'days_per_year' => 18,
            'is_paid' => true,
        ]);
        $reqUpdLt->setUserResolver(fn () => $this->owner);
        $reqUpdLt->attributes->set('token_tenant_id', $this->tenantId);
        $updLtRes = $ctrl->updateLeaveType($reqUpdLt, $ltId);
        $this->assertSame(200, $updLtRes->getStatusCode());
        $this->assertSame(18, (int) $updLtRes->getData(true)['data']['days_per_year']);

        // Referenced leave type returns 409; unused leave type deletes cleanly
        $reqDelUsedLt = Request::create("/api/v1/hrm/leave-types/{$ltId}", 'DELETE');
        $reqDelUsedLt->setUserResolver(fn () => $this->owner);
        $reqDelUsedLt->attributes->set('token_tenant_id', $this->tenantId);
        $this->assertSame(409, $ctrl->destroyLeaveType($reqDelUsedLt, $ltId)->getStatusCode());

        $unusedLtId = (string) $this->postJson('/api/v1/hrm/leave-types', [
            'name' => 'Bereavement Leave',
            'code' => 'BL',
            'days_per_year' => 5,
            'is_paid' => true,
        ])->assertCreated()->json('data.id');
        $reqDelUnusedLt = Request::create("/api/v1/hrm/leave-types/{$unusedLtId}", 'DELETE');
        $reqDelUnusedLt->setUserResolver(fn () => $this->owner);
        $reqDelUnusedLt->attributes->set('token_tenant_id', $this->tenantId);
        $this->assertSame(200, $ctrl->destroyLeaveType($reqDelUnusedLt, $unusedLtId)->getStatusCode());
    }
}
