<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Actions\CancelOrderOrSale;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Services\OrderDeliveryPolicy;
use App\Modules\Pos\Http\Controllers\DeliveryDeskController;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Tests\TestCase;

class Wave1COrderDeliveryAndPosPinTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant: Tenant, store: Store, owner: User, item: StoreItem, driver_user: User, driver_staff_id: string, driver_token: string}
     */
    private function seedWorkspace(string $slug = 'wave1c-mart'): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Wave1C Retail',
            'legal_name' => 'Wave1C Retail Pvt Ltd',
            'owner_name' => 'Wave1C Owner',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'business',
        ], null);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $store->update([
            'gstin' => '29AAACW1234F1Z5',
            'state_code' => '29',
            'city' => 'Bengaluru',
            'pincode' => '560034',
            'lat' => 12.9352,
            'lng' => 77.6245,
            'accepts_online_orders' => true,
            'delivery_radius_km' => 25,
            'serviceable_pincodes' => ['560034', '560038'],
        ]);

        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        TenantSettings::merge((string) $tenant->id, [
            'ecommerce_enabled' => true,
            'direct_store_purchasing' => true,
        ]);

        $item = app(TenantContext::class)->actingAsTenant((string) $tenant->id, function () use ($tenant, $store): StoreItem {
            $priceListId = DB::table('price_lists')->where('tenant_id', $tenant->id)->where('is_default', true)->value('id');
            if (! $priceListId) {
                $priceListId = (string) Str::uuid7();
                DB::table('price_lists')->insert([
                    'id' => $priceListId,
                    'tenant_id' => $tenant->id,
                    'name' => 'Default',
                    'is_default' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            $itemId = (string) Str::uuid7();
            DB::table('store_items')->insert([
                'id' => $itemId,
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'sku' => 'W1C-001',
                'name_override' => 'Filter Coffee 500g',
                'online_visible' => true,
                'is_available' => true,
                'track_stock' => true,
                'status' => 'active',
                'cost_paise' => 18000,
                'gst_bps' => 500,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $itemId,
                'price_list_id' => $priceListId,
                'mrp_paise' => 30000,
                'selling_price_paise' => 25000,
                'min_qty' => 1,
                'starts_at' => now()->subDay(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $model = StoreItem::withoutGlobalScopes()->findOrFail($itemId);
            app(PostStock::class)->post($model, 50.0, 'opening_stock', 18000, true, 'seed', $itemId);

            return $model;
        });

        [$driverUser, $driverStaffId] = app(TenantContext::class)->actingAsTenant((string) $tenant->id, function () use ($tenant, $slug): array {
            $driverUser = User::create([
                'id' => (string) Str::uuid7(),
                'kind' => 'staff',
                'name' => 'Kiran Rider',
                'email' => "kiran@{$slug}.test",
                'phone_e164' => '+919876543299',
                'password' => Hash::make('DriverPass123!'),
                'status' => 'active',
                'must_change_password' => false,
            ]);
            $driverStaff = StaffProfile::withoutGlobalScopes()->create([
                'tenant_id' => $tenant->id,
                'user_id' => $driverUser->id,
                'display_name' => 'Kiran Rider',
                'status' => 'active',
            ]);
            $roleId = DB::table('roles')->where('tenant_id', $tenant->id)->where('name', 'delivery')->value('id');
            if (! $roleId) {
                $roleId = (string) Str::uuid7();
                DB::table('roles')->insert([
                    'id' => $roleId,
                    'tenant_id' => $tenant->id,
                    'name' => 'delivery',
                    'guard_name' => 'web',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $roleId,
                'model_type' => User::class,
                'model_id' => $driverUser->id,
                'tenant_id' => $tenant->id,
                'store_id' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('delivery_partner_settings')->insert([
                'user_id' => $driverUser->id,
                'tenant_id' => $tenant->id,
                'share_phone' => true,
                'notify_new_order' => true,
                'notify_chat' => true,
                'vehicle' => 'Motorcycle',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return [$driverUser, (string) $driverStaff->id];
        });

        $driverToken = app(DeliveryDeskController::class)->issueTokenForDriver(
            (string) $tenant->id,
            $driverStaffId,
            (string) $driverUser->id,
        );

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner,
            'item' => $item,
            'driver_user' => $driverUser,
            'driver_staff_id' => $driverStaffId,
            'driver_token' => $driverToken,
        ];
    }

    private function actAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])->withSession([
            'tenant_id' => (string) $ws['tenant']->id,
            'active_store_id' => (string) $ws['store']->id,
        ]);
    }

    public function test_delivery_failed_canonical_fsm_reassignment_pre_assign_packing_and_cancel_sync(): void
    {
        $ws = $this->seedWorkspace('fsm-sync');
        $store = $ws['store'];
        $tenantId = (string) $ws['tenant']->id;

        // Place COD order -> otp_required stamped true by default via OrderDeliveryPolicy
        $placed = app(TenantContext::class)->actingAsTenant($tenantId, fn () => app(PlaceOrder::class)->place(
            $store,
            'Ananya Rao',
            '9876543210',
            'delivery',
            [['store_item_id' => (string) $ws['item']->id, 'qty' => 2]],
            '560034',
            'cod',
            null,
            ['address' => '12 HSR Layout, Bengaluru'],
        ));
        $orderId = (string) $placed['id'];
        $this->assertStringEndsWith('Z', (string) $placed['created_at']);
        $this->assertTrue((bool) DB::table('orders')->where('id', $orderId)->value('otp_required'));

        // Move placed -> accepted -> packing
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'accepted'])->assertOk();
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'packing'])->assertOk();

        // Pre-assigning driver while 'packing' MUST NOT overwrite orders.status to 'partner_assigned'!
        $this->actAsOwner($ws)->postJson("/api/v1/delivery/orders/{$orderId}/assign", [
            'staff_id' => $ws['driver_staff_id'],
        ])
            ->assertOk()
            ->assertJsonPath('data.status', 'packing')
            ->assertJsonPath('data.delivery_status', 'assigned');

        // Driver feed exposes packing_ready = false while still packing
        $feedPacking = $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $activeCard = collect($feedPacking->json('data.active_orders'))->firstWhere('id', $orderId);
        $this->assertNotNull($activeCard);
        $this->assertFalse((bool) $activeCard['packing_ready']);

        // Store completes packing -> ready (packing_status = 'ready'), keeping pre-assigned driver!
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'ready'])
            ->assertOk()
            ->assertJsonPath('data.status', 'ready')
            ->assertJsonPath('data.packing_status', 'ready');

        // Assign on ready advances status -> partner_assigned, then out_for_delivery -> delivery_failed
        $this->actAsOwner($ws)->postJson("/api/v1/delivery/orders/{$orderId}/assign", [
            'staff_id' => $ws['driver_staff_id'],
        ])
            ->assertOk()
            ->assertJsonPath('data.status', 'partner_assigned');

        $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", ['status' => 'out_for_delivery'])
            ->assertOk()
            ->assertJsonPath('data.status', 'out_for_delivery');

        // Driver marks failed -> canonical orders.status = 'delivery_failed' + deliveries.proof_note stored!
        $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->postJson("/api/v1/driver-pwa/orders/{$orderId}/status", [
                'status' => 'failed',
                'note' => 'Gate locked, customer phone switched off',
            ])
            ->assertOk()
            ->assertJsonPath('data.status', 'delivery_failed')
            ->assertJsonPath('data.delivery_status', 'failed');

        $this->assertSame('delivery_failed', DB::table('orders')->where('id', $orderId)->value('status'));
        $this->assertSame('failed', DB::table('deliveries')->where('order_id', $orderId)->value('status'));
        $this->assertSame('Gate locked, customer phone switched off', DB::table('deliveries')->where('order_id', $orderId)->value('proof_note'));

        // Delivery Desk summary excludes delivery_failed from active and counts it accurately under failed
        $desk = $this->actAsOwner($ws)->getJson('/api/v1/delivery/orders')->assertOk();
        $this->assertSame(0, (int) $desk->json('data.counts.active'));
        $this->assertSame(1, (int) $desk->json('data.counts.failed'));
        $deskActive = $this->actAsOwner($ws)->getJson('/api/v1/delivery/orders?status=active')->assertOk();
        $this->assertCount(0, $deskActive->json('data.orders'));
        $deskFailed = $this->actAsOwner($ws)->getJson('/api/v1/delivery/orders?status=failed')->assertOk();
        $this->assertCount(1, $deskFailed->json('data.orders'));

        // Recovery: delivery_failed -> ready clears stale delivery_staff_* and resets delivery_status = 'unassigned'
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", [
            'to' => 'ready',
            'reason' => 'Re-dispatching in afternoon slot',
        ])
            ->assertOk()
            ->assertJsonPath('data.status', 'ready')
            ->assertJsonPath('data.delivery_status', 'unassigned');

        $requeued = DB::table('orders')->where('id', $orderId)->first();
        $this->assertNull($requeued->delivery_staff_id);
        $this->assertNull($requeued->delivery_staff_name);
        $this->assertNull($requeued->delivery_staff_phone);
        $this->assertSame('unassigned', DB::table('deliveries')->where('order_id', $orderId)->value('status'));

        // Cancelling order syncs orders.delivery_status = 'cancelled' & deliveries.status = 'cancelled' + writes AuditLog
        app(TenantContext::class)->actingAsTenant($tenantId, fn () => app(CancelOrderOrSale::class)->handle(
            $tenantId,
            $orderId,
            (string) $ws['owner']->id,
            ['reason' => 'Customer cancelled after failed attempt', 'refund' => false],
        ));

        $cancelled = DB::table('orders')->where('id', $orderId)->first();
        $this->assertSame('cancelled', $cancelled->status);
        $this->assertSame('cancelled', $cancelled->delivery_status);
        $this->assertSame('cancelled', DB::table('deliveries')->where('order_id', $orderId)->value('status'));
        $this->assertTrue(DB::table('audit_logs')->where('tenant_id', $tenantId)->where('action', 'order.cancelled')->where('subject_id', $orderId)->exists());
    }

    public function test_order_delivery_policy_ssot_require_otp_false_honored_across_transition_and_driver_pwa(): void
    {
        $ws = $this->seedWorkspace('otp-ssot');
        $store = $ws['store'];
        $tenantId = (string) $ws['tenant']->id;

        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['delivery'] = ['requireOtp' => false];
        $store->settings = $settings;
        $store->save();

        $this->assertFalse(OrderDeliveryPolicy::storeRequiresDeliveryOtp($store->fresh()));

        $placed = app(TenantContext::class)->actingAsTenant($tenantId, fn () => app(PlaceOrder::class)->place(
            $store->fresh(),
            'Vikram Sen',
            '9876500001',
            'delivery',
            [['store_item_id' => (string) $ws['item']->id, 'qty' => 1]],
            '560034',
            'cod',
            null,
            ['address' => '55 Indiranagar'],
        ));
        $orderId = (string) $placed['id'];
        $this->assertFalse((bool) DB::table('orders')->where('id', $orderId)->value('otp_required'));

        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'accepted'])->assertOk();
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'packing'])->assertOk();
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'ready'])->assertOk();
        $this->actAsOwner($ws)->postJson("/api/v1/delivery/orders/{$orderId}/assign", ['staff_id' => $ws['driver_staff_id']])->assertOk();
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'out_for_delivery'])->assertOk();

        // Driver feed reports otp_required = false
        $feed = $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $card = collect($feed->json('data.active_orders'))->firstWhere('id', $orderId);
        $this->assertNotNull($card);
        $this->assertFalse((bool) $card['otp_required']);

        // Console /orders/{id}/transitions to 'delivered' succeeds WITHOUT OTP when requireOtp = false!
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'delivered'])
            ->assertOk()
            ->assertJsonPath('data.status', 'delivered')
            ->assertJsonPath('data.payment_status', 'captured');
    }

    public function test_driver_feed_hardware_gps_ledger_cod_filter_fleet_sync_and_full_driver_deactivation(): void
    {
        $ws = $this->seedWorkspace('drv-fleet');
        $tenantId = (string) $ws['tenant']->id;
        $store = $ws['store'];

        // Attach active hardware GPS device to driver's vehicle
        $vehicleId = app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $store, $ws): string {
            $v = FleetVehicle::query()->create([
                'tenant_id' => $tenantId,
                'home_store_id' => $store->id,
                'code' => 'HW-GPS-01',
                'name' => 'Smart Cargo EV',
                'vehicle_type' => 'cargo_van',
                'assigned_driver_id' => $ws['driver_staff_id'],
                'telemetry_priority' => 'hardware_primary',
                'last_hardware_gps_at' => now()->subSeconds(15),
                'status' => 'idle',
            ]);
            FleetGpsDevice::query()->create([
                'tenant_id' => $tenantId,
                'vehicle_id' => $v->id,
                'imei' => '862894049998887',
                'provider' => 'traccar',
                'status' => 'online',
                'last_seen_at' => now()->subSeconds(15),
            ]);

            return (string) $v->id;
        });

        $feed = $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->getJson('/api/v1/driver-pwa/feed')
            ->assertOk();
        $feed->assertJsonPath('data.driver.gps_source', 'hardware_gps')
            ->assertJsonPath('data.driver.hardware_device_active', true);
        $this->assertStringEndsWith('Z', (string) $feed->json('data.driver.hardware_last_ping_at'));

        // Seed ready COD order & create Fleet trip with start_now = true -> order syncs to out_for_delivery!
        $placed = app(TenantContext::class)->actingAsTenant($tenantId, fn () => app(PlaceOrder::class)->place(
            $store,
            'Fleet Customer',
            '9876500002',
            'delivery',
            [['store_item_id' => (string) $ws['item']->id, 'qty' => 1]],
            '560034',
            'cod',
            null,
            ['address' => '77 Koramangala'],
        ));
        $orderId = (string) $placed['id'];
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'accepted'])->assertOk();
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'packing'])->assertOk();
        $this->actAsOwner($ws)->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'ready'])->assertOk();

        $tripRes = $this->actAsOwner($ws)->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicleId,
            'origin_store_id' => (string) $store->id,
            'order_ids' => [$orderId],
            'include_hub_pickup' => false,
            'start_now' => true,
        ])->assertCreated();

        $tripId = (string) $tripRes->json('data.id');
        $stopId = (string) $tripRes->json('data.stops.0.id');
        $this->assertSame('out_for_delivery', DB::table('orders')->where('id', $orderId)->value('status'));

        // Driver PWA trips exposes deliver_by_time (ISO) and otp_required on stop
        $tripsRes = $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->getJson('/api/v1/driver-pwa/trips')
            ->assertOk();
        $stopDto = $tripsRes->json('data.active_trips.0.stops.0');
        $this->assertNotEmpty($stopDto['deliver_by_time']);
        $this->assertStringEndsWith('Z', (string) $stopDto['deliver_by_time']);
        $this->assertTrue((bool) $stopDto['otp_required']);

        // Completing customer_order fleet stop syncs order to delivered + posts COD ledger!
        $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->postJson("/api/v1/driver-pwa/trips/{$tripId}/stops/{$stopId}/status", ['status' => 'completed'])
            ->assertOk();
        $this->assertSame('delivered', DB::table('orders')->where('id', $orderId)->value('status'));

        // Remit partial COD and verify ?type=cod & ?type=cod_collected return BOTH cod_collected and cod_remitted
        $this->actAsOwner($ws)->postJson("/api/v1/delivery/drivers/{$ws['driver_staff_id']}/cod-remit", [
            'amount_paise' => 10000,
            'note' => 'Partial remit',
        ])->assertCreated();

        $codFilter = $this->withHeader('X-Driver-Token', $ws['driver_token'])
            ->getJson('/api/v1/driver-pwa/ledger?type=cod_collected')
            ->assertOk();
        $typesReturned = collect($codFilter->json('data.entries'))->pluck('entry_type')->unique()->sort()->values()->all();
        $this->assertSame(['cod_collected', 'cod_remitted'], $typesReturned);

        // deleteDriver deactivates staff_profiles, users, hrm_employees (if present) and revokes tokens + sessions
        $pat = $ws['driver_user']->createToken('driver-pat', ['*']);
        $this->assertDatabaseHas('personal_access_tokens', ['id' => $pat->accessToken->id]);
        if (Schema::hasTable('hrm_employees')) {
            app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $ws): void {
                DB::table('hrm_employees')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'user_id' => $ws['driver_user']->id,
                    'employee_code' => 'EMP-DRV-1',
                    'first_name' => 'Kiran',
                    'email' => $ws['driver_user']->email,
                    'date_of_birth' => '1995-05-05',
                    'portal_password_hash' => Hash::make('secret'),
                    'status' => 'active',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            });
        }

        $this->actAsOwner($ws)->deleteJson("/api/v1/delivery/drivers/{$ws['driver_staff_id']}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        $this->assertSame('inactive', DB::table('staff_profiles')->where('id', $ws['driver_staff_id'])->value('status'));
        $this->assertSame('inactive', DB::table('users')->where('id', $ws['driver_user']->id)->value('status'));
        $this->assertDatabaseMissing('personal_access_tokens', ['id' => $pat->accessToken->id]);
        if (Schema::hasTable('hrm_employees')) {
            $this->assertSame('terminated', DB::table('hrm_employees')->where('user_id', $ws['driver_user']->id)->value('status'));
        }
    }

    public function test_pos_pin_quick_switch_preserves_owner_and_manager_scopes_while_restricting_cashier(): void
    {
        $ws = $this->seedWorkspace('pin-scope');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;

        // Assign 4-digit PIN to Owner and create a Cashier with 4-digit PIN
        $cashierUser = app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $storeId, $ws): User {
            DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $ws['owner']->id)
                ->update(['pin_hash' => Hash::make('1357')]);

            $cashier = User::create([
                'id' => (string) Str::uuid7(),
                'kind' => 'staff',
                'name' => 'Neha Cashier',
                'email' => 'neha.cashier@pin-scope.test',
                'password' => Hash::make('CashierPass123!'),
                'status' => 'active',
                'must_change_password' => false,
            ]);
            StaffProfile::withoutGlobalScopes()->create([
                'tenant_id' => $tenantId,
                'user_id' => $cashier->id,
                'display_name' => 'Neha Cashier',
                'status' => 'active',
                'pin_hash' => Hash::make('2468'),
                'default_store_id' => $storeId,
            ]);
            $cashierRoleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', 'cashier')->value('id');
            if (! $cashierRoleId) {
                $cashierRoleId = (string) Str::uuid7();
                DB::table('roles')->insert([
                    'id' => $cashierRoleId,
                    'tenant_id' => $tenantId,
                    'name' => 'cashier',
                    'guard_name' => 'web',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $cashierRoleId,
                'model_type' => User::class,
                'model_id' => $cashier->id,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $cashier;
        });

        // Owner PIN quick-switch grants wildcard '*' so Reports V2 & Inventory APIs remain accessible!
        $ownerPinRes = $this->actAsOwner($ws)->postJson('/api/v1/pos/staff-pin-login', [
            'pin' => '1357',
            'store_id' => $storeId,
        ])->assertOk();
        $ownerPinToken = (string) $ownerPinRes->json('data.token');
        $ownerPat = PersonalAccessToken::findToken($ownerPinToken);
        $this->assertNotNull($ownerPat);
        $this->assertTrue($ownerPat->can('*'));
        $this->assertStringEndsWith('Z', (string) $ownerPinRes->json('data.expires_at'));

        // Owner PIN token can call Inventory / Reports endpoints without 403 permission.token_scope_denied
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$ownerPinToken)
            ->getJson("/api/v1/stores/{$storeId}/items")
            ->assertOk();

        // Cashier PIN quick-switch stays strictly scoped to Cashier permissions (NOT wildcard '*')
        $cashierPinRes = $this->actAsOwner($ws)->postJson('/api/v1/pos/staff-pin-login', [
            'pin' => '2468',
            'store_id' => $storeId,
        ])->assertOk();
        $cashierPinToken = (string) $cashierPinRes->json('data.token');
        $cashierPat = PersonalAccessToken::findToken($cashierPinToken);
        $this->assertNotNull($cashierPat);
        $this->assertSame((string) $cashierUser->id, (string) $cashierPat->tokenable_id);
        $this->assertFalse($cashierPat->can('*'));
        $this->assertContains('device:pos_terminal', $cashierPat->abilities);
        $this->assertContains('store:'.$storeId, $cashierPat->abilities);
    }

    public function test_order_returns_refunded_filter_aligns_with_summary_and_iso_timestamps(): void
    {
        $ws = $this->seedWorkspace('rma-sync');
        $tenantId = (string) $ws['tenant']->id;
        $store = $ws['store'];

        $orderId = (string) Str::uuid7();
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $store, $orderId): void {
            DB::table('orders')->insert([
                'id' => $orderId,
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'number' => 'ORD-RMA-001',
                'status' => 'delivered',
                'fulfillment' => 'delivery',
                'customer_name' => 'RMA Buyer',
                'customer_phone' => '9876543211',
                'subtotal_paise' => 25000,
                'delivery_fee_paise' => 0,
                'total_paise' => 25000,
                'payment_status' => 'captured',
                'payment_method' => 'cod',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            DB::table('order_returns')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'order_id' => $orderId,
                'rma_number' => 'RMA-00001',
                'requester_name' => 'RMA Buyer',
                'requester_phone' => '9876543211',
                'status' => 'closed',
                'reason_code' => 'damaged',
                'refund_method' => 'manual_cash',
                'refund_status' => 'refunded',
                'refund_amount_paise' => 25000,
                'refunded_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $res = $this->actAsOwner($ws)->getJson('/api/v1/order-returns?status=refunded')->assertOk();
        $this->assertSame(1, (int) $res->json('data.summary.refunded'));
        $this->assertSame(1, (int) $res->json('data.summary.closed'));
        $this->assertCount(1, $res->json('data.returns'));
        $this->assertStringEndsWith('Z', (string) $res->json('data.returns.0.created_at'));
        $this->assertStringEndsWith('Z', (string) $res->json('data.returns.0.refunded_at'));
    }
}
