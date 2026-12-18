<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Http\Middleware\RequireEntitlement;
use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Customers\Models\Customer;
use App\Modules\Customers\Models\CustomerAddress;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Orders\Models\Order;
use App\Modules\Pos\Models\Sale;
use App\Modules\Pos\Models\SaleLine;
use App\Modules\Pos\Models\Shift;
use App\Modules\Promotions\Models\Coupon;
use App\Modules\Reporting\Support\ReportingContext;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Tests\TestCase;

/**
 * Batch 1 Track A regression tests covering:
 * R2-C01, R2-C02, R2-C04, R2-H01, R2-H02, R2-H03, R2-H04,
 * R2-H10, R2-H11, R2-H12, R2-H13, R2-H16, R2-H17, R2-H18, R2-M14.
 */
class Batch1AppContractsAndSecurityTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    /**
     * Helper: Provision a tenant with owner ready to log in without forced password change.
     *
     * @return array{tenant_id: string, store_id: string, owner: User, email: string, password: string, slug: string}
     */
    private function createMerchant(
        string $slug,
        string $planCode = 'professional',
        string $kind = 'single_store',
        string $cycle = 'monthly',
    ): array {
        if (! DB::table('features')->where('key', 'module.loyalty')->exists()) {
            $this->seed();
        }
        $email = "owner@{$slug}.test";
        $password = 'StrongPass!123';
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Owner '.ucfirst($slug),
            'email' => $email,
            'password' => $password,
            'business_name' => 'Store '.ucfirst($slug),
            'legal_name' => 'Store '.ucfirst($slug),
            'slug' => $slug,
            'kind' => $kind,
            'plan_code' => $planCode,
            'cycle' => $cycle,
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);
        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();

        return [
            'tenant_id' => (string) $tenant->id,
            'store_id' => (string) $store->id,
            'owner' => $owner->fresh(),
            'email' => $email,
            'password' => $password,
            'slug' => $slug,
        ];
    }

    private function createBranch(string $tenantId, string $name, string $code, string $slug): string
    {
        $id = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $name,
            'code' => $code,
            'public_slug' => $slug,
            'state_code' => 'KA',
            'status' => 'active',
            'is_default' => false,
            'location_role' => 'store',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    /**
     * @param  list<string|null>  $assignedStoreIds
     */
    private function createStaffUser(string $tenantId, string $email, string $password, string $roleName, array $assignedStoreIds): User
    {
        $userId = (string) Str::uuid7();
        $user = new User;
        $user->id = $userId;
        $user->name = 'Staff '.$email;
        $user->email = $email;
        $user->password = Hash::make($password);
        $user->kind = 'staff';
        $user->status = 'active';
        $user->must_change_password = false;
        $user->save();

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $userId,
            'display_name' => 'Staff '.$email,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $roleId = DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->where('name', $roleName)
            ->value('id');
        if (! $roleId) {
            $roleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $roleId,
                'tenant_id' => $tenantId,
                'name' => $roleName,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        foreach ($assignedStoreIds as $sid) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $roleId,
                'model_type' => User::class,
                'model_id' => $userId,
                'tenant_id' => $tenantId,
                'store_id' => $sid,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $user->fresh();
    }

    public function test_r2_c01_pos_and_kiosk_multi_branch_token_does_not_pin_single_store_for_owners_or_multi_branch_staff(): void
    {
        $m = $this->createMerchant('r2c01-multi', 'enterprise', 'organization');
        $branch1 = $m['store_id'];
        $branch2 = $this->createBranch($m['tenant_id'], 'Indiranagar Branch', 'IND2', 'r2c01-branch-2');
        $branch3 = $this->createBranch($m['tenant_id'], 'Koramangala Branch', 'KOR3', 'r2c01-branch-3');

        // Note: PosAppController blocks kind === 'organization', so switch tenant kind to single_store with multi-branches
        DB::table('tenants')->where('id', $m['tenant_id'])->update(['kind' => 'single_store']);

        // 1. Owner logs in via POS token-login -> token must NOT pin store:<branch1> -> can access Branch 2 POS & Kiosk login session
        $ownerLogin = $this->postJson('/api/v1/public/pos/token-login', [
            'email' => $m['email'],
            'password' => $m['password'],
            'device_name' => 'Owner Tablet',
        ])->assertOk();

        $ownerToken = (string) $ownerLogin->json('data.token');
        $ownerPat = PersonalAccessToken::findToken($ownerToken);
        $this->assertNotNull($ownerPat);
        $this->assertFalse(
            collect($ownerPat->abilities)->contains(fn ($a) => is_string($a) && str_starts_with($a, 'store:')),
            'Owner POS login token must NOT pin a single store:<id> ability.'
        );

        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$ownerToken)
            ->getJson("/api/v1/stores/{$branch2}/pos-bootstrap")
            ->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$ownerToken)
            ->postJson("/api/v1/stores/{$branch2}/kiosk-login-session", ['device_name' => 'Branch 2 Kiosk'])
            ->assertOk();
        $this->flushHeaders();

        // 2. Multi-branch staff (Branch 1 + Branch 2, NOT Branch 3) -> NOT pinned to single store, CAN access Branch 2, BLOCKED on Branch 3
        $this->createStaffUser($m['tenant_id'], 'multi@r2c01.test', 'MultiPass!123', 'manager', [$branch1, $branch2]);
        $this->app['auth']->forgetGuards();
        $multiLogin = $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'multi@r2c01.test',
            'password' => 'MultiPass!123',
            'device_name' => 'Area Manager Tablet',
        ])->assertOk();

        $multiToken = (string) $multiLogin->json('data.token');
        $multiPat = PersonalAccessToken::findToken($multiToken);
        $this->assertNotNull($multiPat);
        $this->assertFalse(
            collect($multiPat->abilities)->contains(fn ($a) => is_string($a) && str_starts_with($a, 'store:')),
            'Multi-branch staff POS login token must NOT pin a single store:<id> ability.'
        );

        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$multiToken)
            ->getJson("/api/v1/stores/{$branch2}/pos-bootstrap")
            ->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$multiToken)
            ->getJson("/api/v1/stores/{$branch3}/pos-bootstrap")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');
        $this->flushHeaders();

        // 3. Strictly single-branch staff (Branch 1 ONLY) -> token IS pinned to store:<branch1> and blocked on Branch 2
        $this->createStaffUser($m['tenant_id'], 'single@r2c01.test', 'SinglePass!123', 'cashier', [$branch1]);
        $this->app['auth']->forgetGuards();
        $singleLogin = $this->postJson('/api/v1/public/pos/token-login', [
            'email' => 'single@r2c01.test',
            'password' => 'SinglePass!123',
            'device_name' => 'Counter 1',
        ])->assertOk();

        $singleToken = (string) $singleLogin->json('data.token');
        $singlePat = PersonalAccessToken::findToken($singleToken);
        $this->assertNotNull($singlePat);
        $this->assertContains('store:'.$branch1, $singlePat->abilities);

        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$singleToken)
            ->getJson("/api/v1/stores/{$branch1}/pos-bootstrap")
            ->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$singleToken)
            ->getJson("/api/v1/stores/{$branch2}/pos-bootstrap")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');
    }

    public function test_r2_h02_pos_coupon_validation_uses_actual_schema_columns_and_per_customer_limit(): void
    {
        $m = $this->createMerchant('r2h02-coupons', 'professional');
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $m['store_id']];

        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $m['tenant_id'],
            'name' => 'Priya Customer',
            'phone_e164' => '+919876500111',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Expired coupon (expires_at yesterday) -> 422 coupon.expired
        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $m['tenant_id'],
            'code' => 'EXPIRED50',
            'kind' => 'flat',
            'value' => 50,
            'status' => 'active',
            'expires_at' => now()->subDay()->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($m['owner'])->withSession($session)
            ->postJson("/api/v1/stores/{$m['store_id']}/pos/coupons/validate", [
                'code' => 'EXPIRED50',
                'subtotal_paise' => 50000,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'coupon.expired');

        // 2. Exhausted coupon (max_redemptions = 2, redeemed_count = 2) -> 422 coupon.exhausted
        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $m['tenant_id'],
            'code' => 'MAXED100',
            'kind' => 'flat',
            'value' => 100,
            'status' => 'active',
            'max_redemptions' => 2,
            'redeemed_count' => 2,
            'expires_at' => now()->addDays(10)->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($m['owner'])->withSession($session)
            ->postJson("/api/v1/stores/{$m['store_id']}/pos/coupons/validate", [
                'code' => 'MAXED100',
                'subtotal_paise' => 50000,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'coupon.exhausted');

        // 3. Per-customer limit reached -> 422 coupon.per_customer_limit
        $onceCouponId = (string) Str::uuid7();
        DB::table('coupons')->insert([
            'id' => $onceCouponId,
            'tenant_id' => $m['tenant_id'],
            'code' => 'ONCEONLY',
            'kind' => 'percent',
            'value' => 10,
            'status' => 'active',
            'max_redemptions' => 100,
            'redeemed_count' => 1,
            'per_customer_limit' => 1,
            'expires_at' => now()->addDays(10)->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('coupon_redemptions')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $m['tenant_id'],
            'coupon_id' => $onceCouponId,
            'order_id' => (string) Str::uuid7(),
            'customer_id' => $customerId,
            'customer_phone' => '9876500111',
            'discount_paise' => 5000,
            'status' => 'applied',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($m['owner'])->withSession($session)
            ->postJson("/api/v1/stores/{$m['store_id']}/pos/coupons/validate", [
                'code' => 'ONCEONLY',
                'subtotal_paise' => 50000,
                'customer_id' => $customerId,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'coupon.per_customer_limit');

        // 4. Same coupon for a different customer succeeds -> 200 OK
        $this->actingAs($m['owner'])->withSession($session)
            ->postJson("/api/v1/stores/{$m['store_id']}/pos/coupons/validate", [
                'code' => 'ONCEONLY',
                'subtotal_paise' => 50000,
                'customer_id' => (string) Str::uuid7(),
            ])
            ->assertOk()
            ->assertJsonPath('data.valid', true)
            ->assertJsonPath('data.discount_paise', 5000);
    }

    public function test_r2_c02_kiosk_admin_item_availability_accepts_both_store_item_id_and_item_id(): void
    {
        $m = $this->createMerchant('r2c02-kiosk', 'professional');
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $m['store_id']];

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'sku' => 'KSK-ITEM-1',
            'name_override' => 'Masala Dosa',
            'is_available' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $kioskId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $kioskId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'name' => 'Kiosk #1',
            'code' => 'K1',
            'kind' => 'kiosk',
            'pin_hash' => Hash::make('2580'),
            'pairing_code' => '778899',
            'pairing_expires_at' => now()->addMinutes(10),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $claim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '778899',
            'device_name' => 'Kiosk Tablet',
        ])->assertCreated();
        $kioskToken = (string) $claim->json('data.token');

        // 1. Toggle OFF using `store_item_id`
        $this->app['auth']->forgetGuards();
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'X-Kiosk-Admin-Pin' => '2580',
        ])->postJson('/api/v1/kiosk/admin/item-availability', [
            'store_item_id' => $itemId,
            'is_available' => false,
        ])->assertOk()
            ->assertJsonPath('data.item_id', $itemId)
            ->assertJsonPath('data.store_item_id', $itemId)
            ->assertJsonPath('data.is_available', false);

        $this->assertFalse((bool) DB::table('store_items')->where('id', $itemId)->value('is_available'));

        // 2. Toggle ON using `item_id`
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'X-Kiosk-Admin-Pin' => '2580',
        ])->postJson('/api/v1/kiosk/admin/item-availability', [
            'item_id' => $itemId,
            'is_available' => true,
        ])->assertOk()
            ->assertJsonPath('data.item_id', $itemId)
            ->assertJsonPath('data.is_available', true);

        $this->assertTrue((bool) DB::table('store_items')->where('id', $itemId)->value('is_available'));
    }

    public function test_r2_h10_and_h11_annual_signup_preserves_annual_cycle_and_issue_token_validates_store_id(): void
    {
        $this->seed();

        // R2-H10: Annual signup must NEVER silently downgrade to monthly
        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Annual Craft Store',
            'owner_name' => 'Ananya Annual',
            'email' => 'ananya@annualcraft.test',
            'phone' => '9876512345',
            'password' => 'AnnualPass!123',
            'plan_code' => 'professional',
            'billing_cycle' => 'annual',
        ])->assertCreated();

        $tenantId = (string) $reg->json('data.store_id');
        $sub = DB::table('subscriptions')
            ->join('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id')
            ->where('subscriptions.tenant_id', $tenantId)
            ->first(['plan_prices.cycle', 'subscriptions.current_period_end']);

        $this->assertNotNull($sub);
        $this->assertSame('annual', $sub->cycle, 'Annual signup must persist annual cycle, never downgrade to monthly.');
        $this->assertTrue(Carbon::parse($sub->current_period_end)->gt(now()->addMonths(10)));

        // R2-H11: POST /api/v1/auth/tokens validates store_id tenant ownership & branch AuthZ
        $m1 = $this->createMerchant('r2h11-one', 'professional');
        $m2 = $this->createMerchant('r2h11-two', 'professional');
        $branch2 = $this->createBranch($m1['tenant_id'], 'Branch Two', 'BR2', 'r2h11-one-br2');

        // 1. Cross-tenant store_id rejected with 403
        $this->actingAs($m1['owner'])->withSession([
            'tenant_id' => $m1['tenant_id'],
            'active_store_id' => $m1['store_id'],
        ])->postJson('/api/v1/auth/tokens', [
            'device_name' => 'Bad Cross-Tenant Token',
            'store_id' => $m2['store_id'],
        ])->assertStatus(403)->assertJsonPath('error.code', 'permission.branch_denied');

        // 2. Non-UUID store_id rejected with 422
        $this->actingAs($m1['owner'])->withSession([
            'tenant_id' => $m1['tenant_id'],
            'active_store_id' => $m1['store_id'],
        ])->postJson('/api/v1/auth/tokens', [
            'device_name' => 'Malformed Store Token',
            'store_id' => 'not-a-uuid',
        ])->assertStatus(422);

        // 3. Single-branch staff requesting unauthorized branch 2 rejected with 403
        $branch1Staff = $this->createStaffUser($m1['tenant_id'], 'cashier1@r2h11.test', 'Cashier!123', 'cashier', [$m1['store_id']]);
        $this->actingAs($branch1Staff)->withSession([
            'tenant_id' => $m1['tenant_id'],
            'active_store_id' => $m1['store_id'],
        ])->postJson('/api/v1/auth/tokens', [
            'device_name' => 'Cross Branch Escalation',
            'store_id' => $branch2,
        ])->assertStatus(403)->assertJsonPath('error.code', 'permission.branch_denied');

        // 4. Single-branch staff requesting authorized branch 1 succeeds
        $this->actingAs($branch1Staff)->withSession([
            'tenant_id' => $m1['tenant_id'],
            'active_store_id' => $m1['store_id'],
        ])->postJson('/api/v1/auth/tokens', [
            'device_name' => 'Valid Branch 1 Token',
            'store_id' => $m1['store_id'],
        ])->assertCreated();
    }

    public function test_r2_c04_order_line_barcode_pick_matches_value_normalised_without_sql_500(): void
    {
        $m = $this->createMerchant('r2c04-pick', 'professional');
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $m['store_id']];

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'sku' => 'SKU-COFFEE-250',
            'name_override' => 'Filter Coffee 250g',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Register barcode in store_item_barcodes.value_normalised (GTIN-14 padded)
        DB::table('store_item_barcodes')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'store_item_id' => $itemId,
            'value_normalised' => '08901725111014',
            'type' => 'gtin',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'number' => 'ORD-PICK-1',
            'status' => 'accepted',
            'fulfillment' => 'delivery',
            'customer_name' => 'Vikram',
            'customer_phone' => '9876500222',
            'subtotal_paise' => 15000,
            'delivery_fee_paise' => 0,
            'total_paise' => 15000,
            'payment_status' => 'paid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $lineId = (string) Str::uuid7();
        DB::table('order_lines')->insert([
            'id' => $lineId,
            'tenant_id' => $m['tenant_id'],
            'order_id' => $orderId,
            'store_item_id' => $itemId,
            'name_snapshot' => 'Filter Coffee 250g',
            'qty' => 1,
            'unit_price_paise' => 15000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Wrong barcode -> 422 barcode_mismatch (NOT SQL 500)
        $this->actingAs($m['owner'])->withSession($session)
            ->postJson("/api/v1/orders/{$orderId}/lines/{$lineId}/pick", [
                'result' => 'picked',
                'scanned_barcode' => '9999999999999',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.barcode_mismatch');

        // Matching EAN-13 (normalizes to GTIN-14 08901725111014) -> 200 OK
        $this->actingAs($m['owner'])->withSession($session)
            ->postJson("/api/v1/orders/{$orderId}/lines/{$lineId}/pick", [
                'result' => 'picked',
                'scanned_barcode' => '8901725111014',
            ])
            ->assertOk()
            ->assertJsonPath('data.pick_result', 'picked');
    }

    public function test_r2_h03_staff_qr_geofencing_reads_store_lat_and_lng_columns(): void
    {
        $m = $this->createMerchant('r2h03-geo', 'professional');
        $qrToken = Str::random(32);

        DB::table('stores')->where('id', $m['store_id'])->update([
            'lat' => 12.9716,
            'lng' => 77.5946,
            'staff_qr_token' => $qrToken,
            'staff_qr_enabled' => true,
            'settings' => json_encode([
                'hrm' => [
                    'geofence_enabled' => true,
                    'geofence_radius_meters' => 100,
                ],
            ]),
        ]);

        $login = $this->postJson("/api/v1/staff-qr/{$qrToken}/login", [
            'email' => $m['email'],
            'password' => $m['password'],
        ])->assertOk();
        $staffQrSession = (string) $login->json('data.token');

        // 1. Missing GPS coordinates -> 422 geofence_location_required
        $this->withHeaders(['X-Staff-Qr-Token' => $staffQrSession])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in", [])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'attendance.geofence_location_required');

        // 2. Outside 100m geofence -> 422 outside_geofence
        $this->withHeaders(['X-Staff-Qr-Token' => $staffQrSession])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in", [
                'latitude' => 13.0500,
                'longitude' => 77.6500,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'attendance.outside_geofence');

        // 3. Inside 100m geofence -> 201 Created / 200 OK
        $inside = $this->withHeaders(['X-Staff-Qr-Token' => $staffQrSession])
            ->postJson("/api/v1/staff-qr/{$qrToken}/attendance/in", [
                'latitude' => 12.9717,
                'longitude' => 77.5946,
            ]);
        $this->assertTrue(in_array($inside->getStatusCode(), [200, 201], true), 'Clock-in inside geofence should succeed.');
    }

    public function test_r2_h13_hrm_payroll_february_does_not_overflow_on_31st(): void
    {
        $m = $this->createMerchant('r2h13-payroll', 'professional');
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $m['store_id']];

        DB::table('hrm_employees')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $m['tenant_id'],
            'user_id' => $m['owner']->id,
            'employee_code' => 'EMP-FEB-1',
            'first_name' => 'Asha',
            'last_name' => 'Rao',
            'email' => $m['email'],
            'store_id' => $m['store_id'],
            'base_salary_paise' => 2400000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Freeze clock on March 31, 2026: Carbon::createFromFormat('Y-m', '2026-02') previously overflowed to March!
        Carbon::setTestNow(Carbon::parse('2026-03-31 12:00:00', 'UTC'));

        $res = $this->actingAs($m['owner'])->withSession($session)
            ->postJson('/api/v1/hrm/payrolls/generate', [
                'pay_month' => '2026-02',
            ]);
        $this->assertTrue(in_array($res->getStatusCode(), [200, 201], true));

        $payroll = DB::table('hrm_payrolls')
            ->where('tenant_id', $m['tenant_id'])
            ->where('pay_month', '2026-02')
            ->first();
        $this->assertNotNull($payroll);
        // February 2026 has 28 days and 4 Sundays -> 24 working days (March 2026 has 26 working days)
        $this->assertSame(24, (int) $payroll->working_days, 'Feb 2026 must compute 24 working days even when run on March 31.');
    }

    public function test_r2_h16_in_transit_qty_computes_remaining_qty_when_received_qty_is_zero_or_partial(): void
    {
        $m = $this->createMerchant('r2h16-transit', 'professional');
        $branch2 = $this->createBranch($m['tenant_id'], 'Destination Branch', 'DST2', 'r2h16-dst');
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $m['store_id']];

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'sku' => 'TRANSIT-SKU-1',
            'name_override' => 'Tata Salt 1kg',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $transfer1 = (string) Str::uuid7();
        DB::table('stock_transfers')->insert([
            'id' => $transfer1,
            'tenant_id' => $m['tenant_id'],
            'from_store_id' => $m['store_id'],
            'to_store_id' => $branch2,
            'status' => 'in_transit',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        // received_qty = 0 (NOT NULL default 0) -> remaining = 10
        DB::table('stock_transfer_lines')->insert([
            'id' => (string) Str::uuid7(),
            'transfer_id' => $transfer1,
            'store_item_id' => $itemId,
            'qty' => 10,
            'received_qty' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Partially received line -> qty 10, received_qty 4 -> remaining = 6
        $transfer2 = (string) Str::uuid7();
        DB::table('stock_transfers')->insert([
            'id' => $transfer2,
            'tenant_id' => $m['tenant_id'],
            'from_store_id' => $m['store_id'],
            'to_store_id' => $branch2,
            'status' => 'partially_received',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_transfer_lines')->insert([
            'id' => (string) Str::uuid7(),
            'transfer_id' => $transfer2,
            'store_item_id' => $itemId,
            'qty' => 10,
            'received_qty' => 4,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $res = $this->actingAs($m['owner'])->withSession($session)
            ->getJson("/api/v1/stores/{$m['store_id']}/items")
            ->assertOk();

        $item = collect($res->json('data'))->firstWhere('id', $itemId);
        $this->assertNotNull($item);
        $this->assertEquals(16.0, (float) ($item['in_transit_qty'] ?? 0));
    }

    public function test_r2_h17_ai_report_v2_respects_global_kill_switch(): void
    {
        $m = $this->createMerchant('r2h17-ai', 'business');
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $m['store_id']];

        AiConfigStore::update(['ai_enabled' => false]);
        $this->assertFalse(AiConfigStore::isEnabled());

        $this->actingAs($m['owner'])->withSession($session)
            ->postJson('/api/v1/reports/ai/run', [
                'question' => 'What were my top products today?',
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'ai.disabled');

        AiConfigStore::update(['ai_enabled' => true]);
        $this->assertTrue(AiConfigStore::isEnabled());
    }

    public function test_r2_h01_require_entitlement_fails_closed_and_gates_plan_modules_and_batch1_routes_registered(): void
    {
        // 1. Starter tenant (module.loyalty = 0, module.kiosk = 0) is blocked with 403 entitlement.module_disabled
        $starter = $this->createMerchant('r2h01-starter', 'starter');
        $starterSession = ['tenant_id' => $starter['tenant_id'], 'active_store_id' => $starter['store_id']];

        $this->actingAs($starter['owner'])->withSession($starterSession)
            ->getJson('/api/v1/loyalty/overview')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'entitlement.module_disabled');

        $this->actingAs($starter['owner'])->withSession($starterSession)
            ->getJson("/api/v1/stores/{$starter['store_id']}/kiosk-settings")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'entitlement.module_disabled');

        // 2. Professional tenant (module.loyalty = 1, module.kiosk = 1) succeeds
        $pro = $this->createMerchant('r2h01-pro', 'professional');
        $proSession = ['tenant_id' => $pro['tenant_id'], 'active_store_id' => $pro['store_id']];

        $this->actingAs($pro['owner'])->withSession($proSession)
            ->getJson('/api/v1/loyalty/overview')
            ->assertOk();

        // 3. Disabling module.hrm, module.marketing, module.warehouse via override blocks respective routes
        foreach ([
            ['module.hrm', '/api/v1/hrm/overview'],
            ['module.marketing', '/api/v1/marketing/overview'],
            ['module.warehouse', '/api/v1/warehouses'],
        ] as [$featureKey, $uri]) {
            $featureId = DB::table('features')->where('key', $featureKey)->value('id');
            $this->assertNotNull($featureId, "Feature {$featureKey} must exist.");
            DB::table('tenant_feature_overrides')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $pro['tenant_id'],
                'feature_id' => $featureId,
                'value' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $this->actingAs($pro['owner'])->withSession($proSession)
                ->getJson($uri)
                ->assertStatus(403)
                ->assertJsonPath('error.code', 'entitlement.module_disabled');
        }

        // 4. RequireEntitlement fails CLOSED (403) when tenant context is missing
        session()->flush();
        $this->app['auth']->forgetGuards();
        app(TenantContext::class)->reset();
        $bareReq = Request::create('/api/v1/loyalty/overview', 'GET');
        $mw = app(RequireEntitlement::class);
        $resp = $mw->handle($bareReq, fn () => response()->json(['ok' => true]), 'module.loyalty');
        $this->assertSame(403, $resp->getStatusCode());
        $this->assertStringContainsString('entitlement.tenant_context_missing', (string) $resp->getContent());

        // 5. Config escape hatch disables enforcement cleanly
        config(['deployment.enforce_plan_entitlements' => false]);
        $passResp = $mw->handle($bareReq, fn () => response()->json(['ok' => true]), 'module.loyalty');
        $this->assertSame(200, $passResp->getStatusCode());
        config(['deployment.enforce_plan_entitlements' => true]);

        // 6. Verify 4 new Batch 1 routes are registered in routes/api.php
        $routes = collect(Route::getRoutes()->getRoutes())->map(fn ($r) => $r->methods()[0].' '.$r->uri());
        $this->assertTrue($routes->contains('GET api/v1/public/stores/{slug}/serviceability'));
        $this->assertTrue($routes->contains('POST api/v1/catalog/own/categories/import'));
        $this->assertTrue($routes->contains('GET api/v1/catalog/own/imports/{id}/status'));
        $this->assertTrue($routes->contains('GET api/v1/catalog/own/products/import-template'));
    }

    public function test_r2_h04_reporting_context_enforces_branch_scope_guards_uuid_and_prevents_last_month_overflow(): void
    {
        $m = $this->createMerchant('r2h04-reports', 'professional');
        $branch1 = $m['store_id'];
        $branch2 = $this->createBranch($m['tenant_id'], 'East Branch', 'EAST', 'r2h04-east');

        $branch1Manager = $this->createStaffUser($m['tenant_id'], 'mgr1@r2h04.test', 'MgrPass!123', 'manager', [$branch1]);
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $branch1];

        // 1. Explicit unauthorized branch UUID -> 403 permission.branch_denied
        $this->actingAs($branch1Manager)->withSession($session)
            ->getJson("/api/v1/reports/v2/sales?store_id={$branch2}")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // 2. Explicit unauthorized branch code -> 403 permission.branch_denied
        $this->actingAs($branch1Manager)->withSession($session)
            ->getJson('/api/v1/reports/v2/sales?store_id=EAST')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // 3. store_id=ALL restricts ReportingContext::storeIds strictly to assigned branch1
        $reqAll = Request::create('/api/v1/reports/v2/sales?store_id=ALL', 'GET');
        $reqAll->setUserResolver(fn () => $branch1Manager);
        $reqAll->attributes->set('token_tenant_id', $m['tenant_id']);
        $ctxAll = ReportingContext::fromRequest($reqAll);
        $this->assertSame([$branch1], $ctxAll->storeIds);

        // 4. Non-UUID store_id never crashes with PostgreSQL UUID 500
        $this->actingAs($m['owner'])->withSession($session)
            ->getJson('/api/v1/reports/v2/sales?store_id=NON-EXISTENT-CODE')
            ->assertOk();

        // 5. last_month preset on March 31, 2026 resolves to Feb 1..Feb 28 (NOT March)
        Carbon::setTestNow(Carbon::parse('2026-03-31 12:00:00', 'Asia/Kolkata'));
        $reqLastMonth = Request::create('/api/v1/reports/v2/sales?preset=last_month', 'GET');
        $reqLastMonth->setUserResolver(fn () => $m['owner']);
        $reqLastMonth->attributes->set('token_tenant_id', $m['tenant_id']);
        $ctxLastMonth = ReportingContext::fromRequest($reqLastMonth);
        $meta = $ctxLastMonth->meta();
        $this->assertSame('2026-02-01', $meta['from']);
        $this->assertSame('2026-02-28', $meta['to']);
    }

    public function test_r2_h12_organization_team_assigns_distinct_scoped_roles_not_broad_manager(): void
    {
        $org = $this->createMerchant('r2h12-org', 'enterprise', 'organization');
        $session = ['tenant_id' => $org['tenant_id']];

        // 1. Add directory_editor -> gets `org_directory_editor` with ONLY settings.view & storefront.manage
        $this->actingAs($org['owner'])->withSession($session)
            ->postJson('/api/v1/organization/team', [
                'name' => 'Diya Editor',
                'email' => 'diya@r2h12-org.test',
                'role' => 'directory_editor',
                'password' => 'EditorPass!123',
            ])->assertCreated();

        $editorUser = User::query()->where('email', 'diya@r2h12-org.test')->firstOrFail();
        $resolver = app(PermissionResolver::class);
        $this->assertSame('org_directory_editor', $resolver->roleForUser((string) $editorUser->id, $org['tenant_id']));

        $editorPerms = $resolver->permissionsForUser((string) $editorUser->id, $org['tenant_id']);
        $this->assertContains('storefront.manage', $editorPerms);
        $this->assertContains('settings.view', $editorPerms);
        $this->assertNotContains('pos.sell', $editorPerms);
        $this->assertNotContains('staff.manage', $editorPerms);
        $this->assertNotContains('branches.manage', $editorPerms);
        $this->assertNotContains('settings.billing', $editorPerms);

        // 2. Add finance_admin -> gets `org_finance_admin` with billing/reports, NOT storefront or POS
        $this->actingAs($org['owner'])->withSession($session)
            ->postJson('/api/v1/organization/team', [
                'name' => 'Farhan Finance',
                'email' => 'farhan@r2h12-org.test',
                'role' => 'finance_admin',
                'password' => 'FinancePass!123',
            ])->assertCreated();

        $financeUser = User::query()->where('email', 'farhan@r2h12-org.test')->firstOrFail();
        $this->assertSame('org_finance_admin', $resolver->roleForUser((string) $financeUser->id, $org['tenant_id']));

        $financePerms = $resolver->permissionsForUser((string) $financeUser->id, $org['tenant_id']);
        $this->assertContains('billing.manage', $financePerms);
        $this->assertContains('settings.billing', $financePerms);
        $this->assertContains('reports.view', $financePerms);
        $this->assertNotContains('storefront.manage', $financePerms);
        $this->assertNotContains('pos.sell', $financePerms);
    }

    public function test_r2_h18_and_m14_uploads_use_storage_disk_and_models_have_explicit_fillable(): void
    {
        // R2-H18: Account logo upload stores on Storage disk('public'), never public_path()
        Storage::fake('public');
        $m = $this->createMerchant('r2h18-media', 'professional');
        $session = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $m['store_id']];

        $pngBytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
        $logo = UploadedFile::fake()->createWithContent('logo.png', $pngBytes);

        $uploadRes = $this->actingAs($m['owner'])->withSession($session)
            ->post('/api/v1/auth/logo', ['logo' => $logo], ['Accept' => 'application/json'])
            ->assertOk();

        $logoUrl = (string) $uploadRes->json('data.url');
        $this->assertStringStartsWith('/storage/branding/tenants/', $logoUrl);
        Storage::disk('public')->assertExists("branding/tenants/{$m['tenant_id']}.png");
        $this->assertFileDoesNotExist(public_path("branding/tenants/{$m['tenant_id']}.png"));

        // R2-M14: All 7 models define explicit $fillable instead of $guarded = []
        foreach ([
            Customer::class,
            CustomerAddress::class,
            Order::class,
            Sale::class,
            SaleLine::class,
            Shift::class,
            Coupon::class,
        ] as $modelClass) {
            $instance = new $modelClass;
            $this->assertNotEmpty($instance->getFillable(), "{$modelClass} must define explicit \$fillable.");
            $this->assertNotSame([], $instance->getGuarded(), "{$modelClass} must not use \$guarded = [].");
            $this->assertNotContains('id', $instance->getFillable(), "{$modelClass} must not include primary key id in \$fillable.");
        }
    }
}
