<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Fleet\Models\FleetTelemetryLog;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetTripStop;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Fleet\Services\FleetGoogleMapsService;
use App\Modules\Identity\Models\User;
use App\Modules\Pos\Http\Controllers\DeliveryDeskController;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class FleetManagementTest extends TestCase
{
    use RefreshDatabase;

    /**
     * Create a complete isolated tenant workspace with owner, 2 stores (with coordinates), and 2 active delivery drivers.
     *
     * @return array{
     *     tenant: Tenant,
     *     owner: User,
     *     hub: Store,
     *     branch: Store,
     *     driverA: array{staff_id: string, user_id: string, name: string, phone: string},
     *     driverB: array{staff_id: string, user_id: string, name: string, phone: string}
     * }
     */
    private function createWorkspace(string $slugPrefix = 'fleet-mart'): array
    {
        $suffix = strtolower(Str::random(5));
        $slug = "{$slugPrefix}-{$suffix}";
        $now = now();

        $tenant = Tenant::query()->create([
            'slug' => $slug,
            'name' => ucfirst($slugPrefix).' Store '.strtoupper($suffix),
            'kind' => 'single_store',
            'status' => 'active',
            'email' => "owner-{$suffix}@{$slug}.test",
        ]);

        $owner = User::query()->create([
            'kind' => 'staff',
            'name' => 'Workspace Owner '.strtoupper($suffix),
            'email' => "owner-{$suffix}@{$slug}.test",
            'phone_e164' => '+9198000'.random_int(10000, 99999),
            'password' => Hash::make('OwnerPass#123'),
            'must_change_password' => false,
            'status' => 'active',
        ]);

        return app(TenantContext::class)->actingAsTenant((string) $tenant->id, function () use ($tenant, $owner, $slug, $suffix, $now): array {
            $ownerRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $ownerRoleId,
                'tenant_id' => $tenant->id,
                'name' => 'owner',
                'guard_name' => 'web',
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            $deliveryRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $deliveryRoleId,
                'tenant_id' => $tenant->id,
                'name' => 'delivery',
                'guard_name' => 'web',
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('staff_profiles')->insert([
                'id' => (string) Str::uuid7(),
                'user_id' => $owner->id,
                'tenant_id' => $tenant->id,
                'display_name' => $owner->name,
                'status' => 'active',
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $ownerRoleId,
                'model_id' => $owner->id,
                'model_type' => User::class,
                'tenant_id' => $tenant->id,
                'store_id' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            $hub = Store::query()->create([
                'tenant_id' => $tenant->id,
                'name' => 'Koramangala Central Hub',
                'code' => 'HUB-'.strtoupper($suffix),
                'public_slug' => "{$slug}-hub",
                'address_line' => '80 Feet Road, Koramangala',
                'city' => 'Bengaluru',
                'state_code' => 'KA',
                'pincode' => '560034',
                'lat' => 12.9352,
                'lng' => 77.6245,
                'timezone' => 'Asia/Kolkata',
                'status' => 'active',
                'is_default' => true,
            ]);

            $branch = Store::query()->create([
                'tenant_id' => $tenant->id,
                'name' => 'Indiranagar Express Branch',
                'code' => 'BR2-'.strtoupper($suffix),
                'public_slug' => "{$slug}-br2",
                'address_line' => '100 Feet Road, Indiranagar',
                'city' => 'Bengaluru',
                'state_code' => 'KA',
                'pincode' => '560038',
                'lat' => 12.9784,
                'lng' => 77.6408,
                'timezone' => 'Asia/Kolkata',
                'status' => 'active',
                'is_default' => false,
            ]);

            $makeDriver = function (string $name, string $tag) use ($tenant, $slug, $deliveryRoleId, $now): array {
                $phone = '+9198'.random_int(10000000, 99999999);
                $user = User::query()->create([
                    'kind' => 'staff',
                    'name' => $name,
                    'email' => "driver-{$tag}-".strtolower(Str::random(4))."@{$slug}.test",
                    'phone_e164' => $phone,
                    'password' => Hash::make('DriverPass#123'),
                    'must_change_password' => false,
                    'status' => 'active',
                ]);

                $staffId = (string) Str::uuid7();
                DB::table('staff_profiles')->insert([
                    'id' => $staffId,
                    'user_id' => $user->id,
                    'tenant_id' => $tenant->id,
                    'display_name' => $name,
                    'status' => 'active',
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);

                DB::table('model_has_roles')->insert([
                    'id' => (string) Str::uuid7(),
                    'role_id' => $deliveryRoleId,
                    'model_id' => $user->id,
                    'model_type' => User::class,
                    'tenant_id' => $tenant->id,
                    'store_id' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);

                DB::table('delivery_partner_settings')->insert([
                    'user_id' => $user->id,
                    'tenant_id' => $tenant->id,
                    'share_phone' => true,
                    'notify_new_order' => true,
                    'notify_chat' => true,
                    'vehicle' => 'Box Truck',
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);

                return [
                    'staff_id' => $staffId,
                    'user_id' => (string) $user->id,
                    'name' => $name,
                    'phone' => $phone,
                ];
            };

            return [
                'tenant' => $tenant,
                'owner' => $owner,
                'hub' => $hub,
                'branch' => $branch,
                'driverA' => $makeDriver('Ravi Kumar', 'a'),
                'driverB' => $makeDriver('Meera Nair', 'b'),
            ];
        });
    }

    /**
     * @param  array<string, mixed>  $ws
     */
    private function actingAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])
            ->withSession([
                'tenant_id' => (string) $ws['tenant']->id,
                'active_store_id' => (string) $ws['hub']->id,
            ]);
    }

    private function seedOrder(Tenant $tenant, Store $store, string $number, float $lat, float $lng, string $status = 'ready'): string
    {
        $orderId = (string) Str::uuid7();
        $now = now();

        app(TenantContext::class)->actingAsTenant((string) $tenant->id, function () use ($orderId, $tenant, $store, $number, $lat, $lng, $status, $now): void {
            DB::table('orders')->insert([
                'id' => $orderId,
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'number' => $number,
                'status' => $status,
                'fulfillment' => 'delivery',
                'customer_name' => 'Aarav Sharma',
                'customer_phone' => '+919900112233',
                'address_snapshot' => json_encode([
                    'address' => '14th Main, HSR Layout',
                    'city' => 'Bengaluru',
                    'pincode' => '560102',
                    'latitude' => $lat,
                    'longitude' => $lng,
                ]),
                'subtotal_paise' => 145000,
                'delivery_fee_paise' => 5000,
                'total_paise' => 150000,
                'payment_status' => 'captured',
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('order_lines')->insert([
                'id' => (string) Str::uuid7(),
                'order_id' => $orderId,
                'store_item_id' => (string) Str::uuid7(),
                'name_snapshot' => 'Organic Rice 5kg',
                'qty' => 4,
                'unit_price_paise' => 36250,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        });

        return $orderId;
    }

    private function seedTransfer(Tenant $tenant, Store $fromStore, Store $toStore, string $transferNumber, string $status = 'dispatched'): string
    {
        $transferId = (string) Str::uuid7();
        $now = now();

        app(TenantContext::class)->actingAsTenant((string) $tenant->id, function () use ($transferId, $tenant, $fromStore, $toStore, $transferNumber, $status, $now): void {
            DB::table('stock_transfers')->insert([
                'id' => $transferId,
                'tenant_id' => $tenant->id,
                'from_store_id' => $fromStore->id,
                'to_store_id' => $toStore->id,
                'transfer_number' => $transferNumber,
                'status' => $status,
                'dispatched_at' => $now,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('stock_transfer_lines')->insert([
                'id' => (string) Str::uuid7(),
                'transfer_id' => $transferId,
                'store_item_id' => (string) Str::uuid7(),
                'qty' => 25,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        });

        return $transferId;
    }

    public function test_vehicle_crud_duplicate_code_validation_home_store_coord_seeding_and_soft_delete(): void
    {
        $ws = $this->createWorkspace('veh');

        // 1. Create vehicle without explicit last_lat/last_lng -> seeded from home_store coords
        $createRes = $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'ka-01-284',
            'name' => 'Tata Ace Gold #1',
            'vehicle_type' => 'mini_truck',
            'color_hex' => '#D97706',
            'max_load_kg' => 750,
            'fuel_type' => 'diesel',
            'fuel_level_pct' => 92,
            'home_store_id' => (string) $ws['hub']->id,
            'assigned_driver_id' => $ws['driverA']['staff_id'],
            'registration_number' => 'KA01AB0284',
            'insurance_expires_on' => '2027-06-30',
            'rc_number' => 'RC-KA01-9988',
            'notes' => 'Primary cold-chain urban truck',
        ])->assertCreated();

        $vehicleId = (string) $createRes->json('data.id');
        $createRes
            ->assertJsonPath('data.code', 'KA-01-284')
            ->assertJsonPath('data.name', 'Tata Ace Gold #1')
            ->assertJsonPath('data.vehicle_type', 'mini_truck')
            ->assertJsonPath('data.max_load_kg', 750)
            ->assertJsonPath('data.fuel_level_pct', 92)
            ->assertJsonPath('data.status', 'idle')
            ->assertJsonPath('data.home_store_name', 'Koramangala Central Hub')
            ->assertJsonPath('data.home_store_city', 'Bengaluru')
            ->assertJsonPath('data.assigned_driver_name', 'Ravi Kumar')
            ->assertJsonPath('data.current_load_kg', 0)
            ->assertJsonPath('data.free_capacity_kg', 750)
            ->assertJsonPath('data.insurance_expires_on', '2027-06-30');

        $this->assertEqualsWithDelta(12.9352, (float) $createRes->json('data.last_lat'), 0.0001);
        $this->assertEqualsWithDelta(77.6245, (float) $createRes->json('data.last_lng'), 0.0001);

        // 2. Duplicate code per tenant rejected with 422
        $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'KA-01-284',
            'name' => 'Duplicate Vehicle',
            'vehicle_type' => 'box_truck',
        ])->assertStatus(422);

        // 3. List & filter vehicles
        $this->actingAsOwner($ws)->getJson('/api/v1/fleet/vehicles?q=Tata')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $vehicleId);

        // 4. Update vehicle
        $this->actingAsOwner($ws)->putJson("/api/v1/fleet/vehicles/{$vehicleId}", [
            'name' => 'Tata Ace Gold EV Upgraded',
            'fuel_type' => 'electric',
            'fuel_level_pct' => 88,
            'max_load_kg' => 850,
            'status' => 'maintenance',
        ])->assertOk()
            ->assertJsonPath('data.name', 'Tata Ace Gold EV Upgraded')
            ->assertJsonPath('data.fuel_type', 'electric')
            ->assertJsonPath('data.fuel_level_pct', 88)
            ->assertJsonPath('data.max_load_kg', 850)
            ->assertJsonPath('data.status', 'maintenance');

        // 5. Soft delete vehicle
        $this->actingAsOwner($ws)->deleteJson("/api/v1/fleet/vehicles/{$vehicleId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true)
            ->assertJsonPath('data.id', $vehicleId);

        $this->assertSoftDeleted('fleet_vehicles', ['id' => $vehicleId]);

        // 6. Code can be cleanly reused after soft-delete
        $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'KA-01-284',
            'name' => 'Replacement Ace',
            'vehicle_type' => 'mini_truck',
        ])->assertCreated()
            ->assertJsonPath('data.code', 'KA-01-284');
    }

    public function test_multistop_trip_bundles_real_order_and_stock_transfer_and_updates_dispatch_snapshot(): void
    {
        $ws = $this->createWorkspace('trip');
        PlatformConfig::put(['maps' => ['api_key' => 'AIzaFleetSuperAdminTestKey']]);

        $orderId = $this->seedOrder($ws['tenant'], $ws['hub'], 'ORD-FLT-1001', 12.9121, 77.6446, 'ready');
        $transferId = $this->seedTransfer($ws['tenant'], $ws['hub'], $ws['branch'], 'TRF-FLT-2001', 'dispatched');

        $vehicleId = (string) $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'KA-05-901',
            'name' => 'Eicher Pro 2049',
            'vehicle_type' => 'box_truck',
            'max_load_kg' => 1500,
            'fuel_level_pct' => 80,
            'home_store_id' => (string) $ws['hub']->id,
            'assigned_driver_id' => $ws['driverA']['staff_id'],
        ])->assertCreated()->json('data.id');

        // Dispatchable items include both the online delivery order and the dispatched stock transfer
        $itemsRes = $this->actingAsOwner($ws)->getJson('/api/v1/fleet/dispatchable-items')->assertOk();
        $items = collect($itemsRes->json('data'));
        $this->assertCount(2, $items);
        $this->assertTrue($items->contains(fn (array $i): bool => $i['id'] === $orderId && $i['kind'] === 'customer_order'));
        $this->assertTrue($items->contains(fn (array $i): bool => $i['id'] === $transferId && $i['kind'] === 'branch_transfer'));

        // Create mixed multi-stop trip bundling both order and transfer
        $tripRes = $this->actingAsOwner($ws)->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicleId,
            'origin_store_id' => (string) $ws['hub']->id,
            'order_ids' => [$orderId],
            'transfer_ids' => [$transferId],
            'optimize_route' => true,
            'include_hub_pickup' => true,
            'start_now' => true,
            'notes' => 'Morning Bengaluru east loop',
        ])->assertCreated();

        $tripId = (string) $tripRes->json('data.id');
        $tripRes
            ->assertJsonPath('data.trip_kind', 'mixed')
            ->assertJsonPath('data.status', 'in_transit')
            ->assertJsonPath('data.vehicle_id', $vehicleId)
            ->assertJsonPath('data.driver_id', $ws['driverA']['staff_id'])
            ->assertJsonPath('data.driver_name', 'Ravi Kumar')
            ->assertJsonPath('data.origin_store_name', 'Koramangala Central Hub')
            ->assertJsonCount(3, 'data.stops');

        $polyline = (string) $tripRes->json('data.route_polyline');
        $this->assertNotEmpty($polyline);
        $this->assertGreaterThan(0.0, (float) $tripRes->json('data.total_distance_km'));
        $this->assertGreaterThan(0.0, (float) $tripRes->json('data.total_load_kg'));

        // Order is linked to the assigned driver
        $linkedDriverId = app(TenantContext::class)->actingAsTenant(
            (string) $ws['tenant']->id,
            fn () => DB::table('orders')->where('id', $orderId)->value('delivery_staff_id'),
        );
        $this->assertSame($ws['driverA']['staff_id'], (string) $linkedDriverId);

        // Dispatch snapshot matches FleetDispatchPayload 100%
        $dispatchRes = $this->actingAsOwner($ws)->getJson('/api/v1/fleet/dispatch')->assertOk();
        $dispatchRes
            ->assertJsonPath('data.region_label', 'Bengaluru')
            ->assertJsonPath('data.timezone', 'Asia/Kolkata')
            ->assertJsonPath('data.google_maps_api_key', 'AIzaFleetSuperAdminTestKey')
            ->assertJsonPath('data.summary.all', 1)
            ->assertJsonPath('data.summary.in_transit', 1)
            ->assertJsonPath('data.summary.delayed', 0)
            ->assertJsonPath('data.summary.idle', 0)
            ->assertJsonPath('data.summary.unassigned_orders_count', 0)
            ->assertJsonPath('data.summary.pending_transfers_count', 0)
            ->assertJsonPath('data.vehicles.0.status', 'in_transit')
            ->assertJsonPath('data.vehicles.0.active_trip.id', $tripId)
            ->assertJsonCount(3, 'data.vehicles.0.active_trip.stops');

        $currentLoad = (float) $dispatchRes->json('data.vehicles.0.current_load_kg');
        $freeCap = (float) $dispatchRes->json('data.vehicles.0.free_capacity_kg');
        $this->assertGreaterThan(0.0, $currentLoad);
        $this->assertEqualsWithDelta(1500.0 - $currentLoad, $freeCap, 0.01);

        // Trips listing filter check
        $this->actingAsOwner($ws)->getJson("/api/v1/fleet/trips?status=in_transit&vehicle_id={$vehicleId}&q=ORD-FLT-1001")
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $tripId);
    }

    public function test_update_trip_progression_hold_reorder_and_auto_complete_resets_vehicle_to_idle(): void
    {
        $ws = $this->createWorkspace('upd');

        $vehicleId = (string) $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'KA-02-444',
            'name' => 'Mahindra Bolero Pickup',
            'vehicle_type' => 'mini_truck',
            'max_load_kg' => 1000,
            'home_store_id' => (string) $ws['hub']->id,
            'assigned_driver_id' => $ws['driverA']['staff_id'],
        ])->assertCreated()->json('data.id');

        $tripRes = $this->actingAsOwner($ws)->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicleId,
            'origin_store_id' => (string) $ws['hub']->id,
            'include_hub_pickup' => false,
            'optimize_route' => false,
            'start_now' => true,
            'stops' => [
                ['label' => 'Stop Alpha', 'address' => 'HSR Layout', 'lat' => 12.9121, 'lng' => 77.6446, 'load_kg' => 120, 'stop_type' => 'customer_order'],
                ['label' => 'Stop Beta', 'address' => 'Indiranagar', 'lat' => 12.9784, 'lng' => 77.6408, 'load_kg' => 230, 'stop_type' => 'branch_transfer'],
            ],
        ])->assertCreated();

        $tripId = (string) $tripRes->json('data.id');
        $stop1Id = (string) $tripRes->json('data.stops.0.id');
        $stop2Id = (string) $tripRes->json('data.stops.1.id');

        // 1. Reorder stops (Beta first, Alpha second)
        $reordered = $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'reorder_stops',
            'stop_ids' => [$stop2Id, $stop1Id],
        ])->assertOk();
        $this->assertSame($stop2Id, $reordered->json('data.stops.0.id'));
        $this->assertSame(1, $reordered->json('data.stops.0.sequence'));
        $this->assertSame($stop1Id, $reordered->json('data.stops.1.id'));
        $this->assertSame(2, $reordered->json('data.stops.1.sequence'));

        // 2. Put trip on_hold and resume
        $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'set_status',
            'status' => 'on_hold',
            'notes' => 'Waiting for warehouse manifest signature',
        ])->assertOk()
            ->assertJsonPath('data.status', 'on_hold')
            ->assertJsonPath('data.notes', 'Waiting for warehouse manifest signature');

        $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'set_status',
            'status' => 'in_transit',
        ])->assertOk()->assertJsonPath('data.status', 'in_transit');

        // 3. Progress first stop (Beta): delayed -> arrived -> completed
        $delayedRes = $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'update_stop',
            'stop_id' => $stop2Id,
            'status' => 'delayed',
            'delay_reason' => 'Road closure on 100ft Rd',
        ])->assertOk();
        $delayedRes
            ->assertJsonPath('data.status', 'delayed')
            ->assertJsonPath('data.stops.0.status', 'delayed')
            ->assertJsonPath('data.stops.0.delay_reason', 'Road closure on 100ft Rd');

        // 3b. Add a custom stop then remove it cleanly
        $addedRes = $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'add_stop',
            'label' => 'Ad-hoc Urgent Drop',
            'address' => 'Koramangala 4th Block',
            'lat' => 12.9360,
            'lng' => 77.6260,
            'load_kg' => 50,
            'stop_type' => 'customer_order',
        ])->assertOk()->assertJsonCount(3, 'data.stops');
        $addedStopId = (string) $addedRes->json('data.stops.2.id');

        $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'remove_stop',
            'stop_id' => $addedStopId,
        ])->assertOk()->assertJsonCount(2, 'data.stops');

        $arrivedRes = $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'update_stop',
            'stop_id' => $stop2Id,
            'status' => 'arrived',
        ])->assertOk();
        $this->assertSame('arrived', $arrivedRes->json('data.stops.0.status'));
        $this->assertSame('in_transit', $arrivedRes->json('data.status'));
        $this->assertNotNull($arrivedRes->json('data.stops.0.arrived_at'));

        $firstDoneRes = $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'update_stop',
            'stop_id' => $stop2Id,
            'status' => 'completed',
        ])->assertOk();
        $this->assertSame('completed', $firstDoneRes->json('data.stops.0.status'));
        $this->assertNotNull($firstDoneRes->json('data.stops.0.completed_at'));
        $this->assertSame(50, $firstDoneRes->json('data.progress_pct'));
        $this->assertSame('in_transit', $firstDoneRes->json('data.status'));

        // 4. Complete final stop (Alpha) -> trip auto-completes and vehicle resets to idle
        $finalDoneRes = $this->actingAsOwner($ws)->postJson("/api/v1/fleet/trips/{$tripId}/update", [
            'action' => 'update_stop',
            'stop_id' => $stop1Id,
            'status' => 'completed',
        ])->assertOk();
        $finalDoneRes
            ->assertJsonPath('data.status', 'completed')
            ->assertJsonPath('data.progress_pct', 100)
            ->assertJsonPath('data.remaining_distance_km', 0);
        $this->assertNotNull($finalDoneRes->json('data.completed_at'));

        $vehicleStatus = app(TenantContext::class)->actingAsTenant(
            (string) $ws['tenant']->id,
            fn () => FleetVehicle::query()->where('id', $vehicleId)->value('status'),
        );
        $this->assertSame('idle', $vehicleStatus);
    }

    public function test_driver_roster_capacity_fuel_and_atomic_reassignment(): void
    {
        $ws = $this->createWorkspace('roster');

        $vehicle1Id = (string) $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'KA-01-111',
            'name' => 'Ashok Leyland Dost',
            'vehicle_type' => 'box_truck',
            'max_load_kg' => 1200,
            'fuel_level_pct' => 74,
            'home_store_id' => (string) $ws['hub']->id,
            'assigned_driver_id' => $ws['driverA']['staff_id'],
        ])->assertCreated()->json('data.id');

        $vehicle2Id = (string) $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'KA-01-222',
            'name' => 'Piaggio Ape EV',
            'vehicle_type' => 'ev_three_wheeler',
            'max_load_kg' => 500,
            'fuel_type' => 'electric',
            'fuel_level_pct' => 95,
            'home_store_id' => (string) $ws['hub']->id,
            'assigned_driver_id' => $ws['driverB']['staff_id'],
        ])->assertCreated()->json('data.id');

        $orderId = $this->seedOrder($ws['tenant'], $ws['hub'], 'ORD-RST-1', 12.95, 77.65, 'ready');

        $tripRes = $this->actingAsOwner($ws)->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicle1Id,
            'include_hub_pickup' => false,
            'order_ids' => [$orderId],
            'stops' => [
                ['label' => 'Heavy Bulk Drop', 'lat' => 12.97, 'lng' => 77.66, 'load_kg' => 300, 'stop_type' => 'branch_transfer'],
            ],
        ])->assertCreated();
        $tripId = (string) $tripRes->json('data.id');
        $expectedLoad = (float) $tripRes->json('data.total_load_kg'); // 6.0 (order) + 300.0 = 306.0

        // Check Driver Roster calculations
        $rosterRes = $this->actingAsOwner($ws)->getJson('/api/v1/fleet/drivers')->assertOk();
        $rows = collect($rosterRes->json('data'));
        $rowA = $rows->firstWhere('driver_id', $ws['driverA']['staff_id']);
        $rowB = $rows->firstWhere('driver_id', $ws['driverB']['staff_id']);

        $this->assertNotNull($rowA);
        $this->assertNotNull($rowB);
        $this->assertSame('RK', $rowA['initials']);
        $this->assertSame(74, $rowA['fuel_level_pct']);
        $this->assertEqualsWithDelta($expectedLoad, (float) $rowA['current_load_kg'], 0.01);
        $this->assertEqualsWithDelta(1200.0 - $expectedLoad, (float) $rowA['free_capacity_kg'], 0.01);
        $this->assertSame($tripId, $rowA['active_trip_id']);
        $this->assertNotNull($rowA['next_stop_label']);
        $this->assertSame(500.0, (float) $rowB['free_capacity_kg']);
        $this->assertSame(95, $rowB['fuel_level_pct']);

        // Atomic vehicle swap: assign vehicle1 to driverB with swap=true -> driverA gets vehicle2, trip moves to driverB
        $swapRes = $this->actingAsOwner($ws)->postJson("/api/v1/fleet/drivers/{$ws['driverB']['staff_id']}/reassign", [
            'vehicle_id' => $vehicle1Id,
            'swap' => true,
        ])->assertOk();

        $swapRes
            ->assertJsonPath('data.driver_id', $ws['driverB']['staff_id'])
            ->assertJsonPath('data.assigned_vehicle.id', $vehicle1Id)
            ->assertJsonPath('data.active_trip_id', $tripId);

        // Verify driverA now holds vehicle2 and order is synced to driverB
        $rosterAfter = collect($this->actingAsOwner($ws)->getJson('/api/v1/fleet/drivers')->assertOk()->json('data'));
        $rowAAfter = $rosterAfter->firstWhere('driver_id', $ws['driverA']['staff_id']);
        $this->assertSame($vehicle2Id, $rowAAfter['assigned_vehicle']['id']);

        $orderDriverAfter = app(TenantContext::class)->actingAsTenant(
            (string) $ws['tenant']->id,
            fn () => DB::table('orders')->where('id', $orderId)->value('delivery_staff_id'),
        );
        $this->assertSame($ws['driverB']['staff_id'], (string) $orderDriverAfter);

        // Also verify trip_id + target_driver_id atomic reassignment back to driverA, plus null vehicle unassign
        $this->actingAsOwner($ws)->postJson("/api/v1/fleet/drivers/{$ws['driverB']['staff_id']}/reassign", [
            'trip_id' => $tripId,
            'target_driver_id' => $ws['driverA']['staff_id'],
        ])->assertOk()
            ->assertJsonPath('data.driver_id', $ws['driverB']['staff_id'])
            ->assertJsonPath('data.assigned_vehicle', null);

        $tripDriverAfter = app(TenantContext::class)->actingAsTenant(
            (string) $ws['tenant']->id,
            fn () => FleetTrip::query()->where('id', $tripId)->value('driver_id'),
        );
        $this->assertSame($ws['driverA']['staff_id'], (string) $tripDriverAfter);

        // Unassign vehicle from driverA cleanly
        $this->actingAsOwner($ws)->postJson("/api/v1/fleet/drivers/{$ws['driverA']['staff_id']}/reassign", [
            'vehicle_id' => null,
        ])->assertOk()
            ->assertJsonPath('data.assigned_vehicle', null);

        // Verify AuditLog wrote fleet.driver_reassigned
        $auditExists = app(TenantContext::class)->actingAsTenant(
            (string) $ws['tenant']->id,
            fn () => DB::table('audit_logs')
                ->where('tenant_id', $ws['tenant']->id)
                ->where('action', 'fleet.driver_reassigned')
                ->exists(),
        );
        $this->assertTrue($auditExists);
    }

    public function test_driver_pwa_location_syncs_vehicle_telemetry_logs_breadcrumb_and_flags_delay(): void
    {
        $ws = $this->createWorkspace('gps');

        $vehicleId = (string) $this->actingAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'KA-03-777',
            'name' => 'BharatBenz 1217C',
            'vehicle_type' => 'heavy_truck',
            'max_load_kg' => 5000,
            'fuel_level_pct' => 90,
            'home_store_id' => (string) $ws['hub']->id,
            'assigned_driver_id' => $ws['driverA']['staff_id'],
        ])->assertCreated()->json('data.id');

        $tripRes = $this->actingAsOwner($ws)->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicleId,
            'include_hub_pickup' => false,
            'start_now' => true,
            'stops' => [
                ['label' => 'Electronic City Warehouse', 'lat' => 12.8399, 'lng' => 77.6770, 'load_kg' => 800, 'stop_type' => 'branch_transfer'],
            ],
        ])->assertCreated();
        $tripId = (string) $tripRes->json('data.id');

        // Set tight planned ETA (10 min from now) so a ping ~25km away causes dynamic ETA > 15 min slip
        app(TenantContext::class)->actingAsTenant((string) $ws['tenant']->id, function () use ($tripId): void {
            FleetTrip::query()->where('id', $tripId)->update([
                'eta_at' => now()->addMinutes(10),
            ]);
        });

        $driverToken = app(DeliveryDeskController::class)->issueTokenForDriver(
            (string) $ws['tenant']->id,
            $ws['driverA']['staff_id'],
            $ws['driverA']['user_id'],
        );

        // Send GPS telemetry from Hebbal (~25 km north of Electronic City) at slow speed
        $gpsRes = $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson('/api/v1/driver-pwa/location', [
                'lat' => 13.0358,
                'lng' => 77.5970,
                'speed_kmh' => 22.5,
                'heading_deg' => 165.0,
                'fuel_level_pct' => 68,
                'accuracy_m' => 12.4,
            ])
            ->assertOk()
            ->assertJsonPath('data.recorded', true)
            ->assertJsonPath('data.fleet_synced', true)
            ->assertJsonPath('data.vehicle_id', $vehicleId)
            ->assertJsonPath('data.trip_id', $tripId)
            ->assertJsonPath('data.trip_status', 'delayed');

        $this->assertGreaterThan(20.0, (float) $gpsRes->json('data.remaining_distance_km'));

        // Verify vehicle live telemetry & status updated, breadcrumb logged, and trip flagged delayed
        app(TenantContext::class)->actingAsTenant((string) $ws['tenant']->id, function () use ($vehicleId, $tripId): void {
            $vehicle = FleetVehicle::query()->findOrFail($vehicleId);
            $this->assertEqualsWithDelta(13.0358, (float) $vehicle->last_lat, 0.0001);
            $this->assertEqualsWithDelta(77.5970, (float) $vehicle->last_lng, 0.0001);
            $this->assertEqualsWithDelta(22.5, (float) $vehicle->last_speed_kmh, 0.01);
            $this->assertEqualsWithDelta(165.0, (float) $vehicle->last_heading_deg, 0.01);
            $this->assertSame(68, (int) $vehicle->fuel_level_pct);
            $this->assertSame('delayed', $vehicle->status);
            $this->assertNotNull($vehicle->last_telemetry_at);

            $trip = FleetTrip::query()->findOrFail($tripId);
            $this->assertSame('delayed', $trip->status);
            $this->assertGreaterThan(20.0, (float) $trip->remaining_distance_km);

            $logs = FleetTelemetryLog::query()->where('vehicle_id', $vehicleId)->get();
            $this->assertCount(1, $logs);
            $this->assertSame($tripId, (string) $logs->first()->trip_id);
            $this->assertEqualsWithDelta(12.4, (float) $logs->first()->accuracy_m, 0.01);
        });

        // Verify legacy latitude/longitude/speed/heading payload still works 100%
        $this->withHeader('X-Driver-Token', $driverToken)
            ->postJson('/api/v1/driver-pwa/location', [
                'latitude' => 13.0100,
                'longitude' => 77.6000,
                'speed' => 30,
                'heading' => 170,
            ])
            ->assertOk()
            ->assertJsonPath('data.recorded', true);
    }

    public function test_performance_analytics_kpis_trend_utilization_split_and_leaderboard(): void
    {
        $ws = $this->createWorkspace('perf');

        app(TenantContext::class)->actingAsTenant((string) $ws['tenant']->id, function () use ($ws): void {
            $v1 = FleetVehicle::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'home_store_id' => $ws['hub']->id,
                'code' => 'PF-BOX-1',
                'name' => 'Box Truck 1',
                'vehicle_type' => 'box_truck',
                'max_load_kg' => 1000,
                'assigned_driver_id' => $ws['driverA']['staff_id'],
                'status' => 'in_transit',
            ]);

            $v2 = FleetVehicle::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'home_store_id' => $ws['hub']->id,
                'code' => 'PF-EV-2',
                'name' => 'EV Three Wheeler',
                'vehicle_type' => 'ev_three_wheeler',
                'max_load_kg' => 400,
                'assigned_driver_id' => $ws['driverB']['staff_id'],
                'status' => 'idle',
            ]);

            // Completed on-time trip (Driver A)
            $t1 = FleetTrip::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'origin_store_id' => $ws['hub']->id,
                'vehicle_id' => $v1->id,
                'driver_id' => $ws['driverA']['staff_id'],
                'trip_number' => 'TRP-PERF-001',
                'trip_kind' => 'customer_delivery',
                'status' => 'completed',
                'total_load_kg' => 500,
                'total_distance_km' => 18.5,
                'remaining_distance_km' => 0,
                'started_at' => now()->subMinutes(50),
                'eta_at' => now()->subMinutes(5),
                'completed_at' => now()->subMinutes(10),
            ]);
            FleetTripStop::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'trip_id' => $t1->id,
                'sequence' => 1,
                'stop_type' => 'customer_order',
                'label' => 'On-Time Stop',
                'load_kg' => 500,
                'status' => 'completed',
                'completed_at' => now()->subMinutes(10),
            ]);

            // Completed delayed trip (Driver B)
            $t2 = FleetTrip::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'origin_store_id' => $ws['hub']->id,
                'vehicle_id' => $v2->id,
                'driver_id' => $ws['driverB']['staff_id'],
                'trip_number' => 'TRP-PERF-002',
                'trip_kind' => 'branch_replenishment',
                'status' => 'completed',
                'total_load_kg' => 200,
                'total_distance_km' => 11.5,
                'remaining_distance_km' => 0,
                'started_at' => now()->subHours(2),
                'eta_at' => now()->subMinutes(80),
                'completed_at' => now()->subMinutes(40),
            ]);
            FleetTripStop::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'trip_id' => $t2->id,
                'sequence' => 1,
                'stop_type' => 'branch_transfer',
                'label' => 'Delayed Transfer Drop',
                'load_kg' => 200,
                'status' => 'completed',
                'delay_reason' => 'Heavy Silk Board traffic',
                'completed_at' => now()->subMinutes(40),
            ]);

            // Active mixed trip (Driver A)
            FleetTrip::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'origin_store_id' => $ws['hub']->id,
                'vehicle_id' => $v1->id,
                'driver_id' => $ws['driverA']['staff_id'],
                'trip_number' => 'TRP-PERF-003',
                'trip_kind' => 'mixed',
                'status' => 'in_transit',
                'total_load_kg' => 600,
                'total_distance_km' => 20.0,
                'remaining_distance_km' => 14.0,
                'started_at' => now()->subMinutes(15),
                'eta_at' => now()->addMinutes(40),
            ]);
        });

        $res = $this->actingAsOwner($ws)->getJson('/api/v1/fleet/performance?days=7')->assertOk();

        $res
            ->assertJsonPath('data.kpis.on_time_pct', 50)
            ->assertJsonPath('data.kpis.active_utilization_pct', 50)
            ->assertJsonPath('data.kpis.completed_trips_count', 2)
            ->assertJsonPath('data.kpis.active_trips_count', 1)
            ->assertJsonPath('data.kpis.delayed_stops_count', 1)
            ->assertJsonPath('data.kpis.total_distance_km', 50)
            ->assertJsonCount(7, 'data.daily_trend')
            ->assertJsonCount(2, 'data.utilization_by_type')
            ->assertJsonCount(3, 'data.trip_kind_split')
            ->assertJsonCount(2, 'data.driver_leaderboard');

        $this->assertGreaterThan(0.0, (float) $res->json('data.kpis.avg_trip_minutes'));
        $this->assertGreaterThan(0.0, (float) $res->json('data.kpis.avg_load_factor_pct'));
    }

    public function test_cross_tenant_isolation_blocks_access_to_other_tenants_vehicles_trips_and_drivers(): void
    {
        $wsA = $this->createWorkspace('iso-a');
        $wsB = $this->createWorkspace('iso-b');

        $orderA = $this->seedOrder($wsA['tenant'], $wsA['hub'], 'ORD-ISO-A1', 12.94, 77.63, 'ready');

        $vehicleAId = (string) $this->actingAsOwner($wsA)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'ISO-A-01',
            'name' => 'Tenant A Truck',
            'vehicle_type' => 'box_truck',
            'home_store_id' => (string) $wsA['hub']->id,
            'assigned_driver_id' => $wsA['driverA']['staff_id'],
        ])->assertCreated()->json('data.id');

        $tripAId = (string) $this->actingAsOwner($wsA)->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicleAId,
            'order_ids' => [$orderA],
        ])->assertCreated()->json('data.id');

        $vehicleBId = (string) $this->actingAsOwner($wsB)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'ISO-B-01',
            'name' => 'Tenant B Truck',
            'vehicle_type' => 'cargo_van',
            'home_store_id' => (string) $wsB['hub']->id,
        ])->assertCreated()->json('data.id');

        // Tenant B cannot see Tenant A's vehicles, trips, or drivers
        $this->actingAsOwner($wsB)->getJson('/api/v1/fleet/vehicles')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $vehicleBId);

        $this->actingAsOwner($wsB)->getJson('/api/v1/fleet/trips')
            ->assertOk()
            ->assertJsonCount(0, 'data');

        // Tenant B cannot update or delete Tenant A's vehicle
        $this->actingAsOwner($wsB)->putJson("/api/v1/fleet/vehicles/{$vehicleAId}", ['name' => 'Hijacked'])
            ->assertStatus(404);
        $this->actingAsOwner($wsB)->deleteJson("/api/v1/fleet/vehicles/{$vehicleAId}")
            ->assertStatus(404);

        // Tenant B cannot update Tenant A's trip
        $this->actingAsOwner($wsB)->postJson("/api/v1/fleet/trips/{$tripAId}/update", [
            'action' => 'set_status',
            'status' => 'cancelled',
        ])->assertStatus(404);

        // Tenant B cannot reassign Tenant A's driver
        $this->actingAsOwner($wsB)->postJson("/api/v1/fleet/drivers/{$wsA['driverA']['staff_id']}/reassign", [
            'vehicle_id' => $vehicleBId,
        ])->assertStatus(404);

        // Tenant B cannot bundle Tenant A's order into a Tenant B trip
        $this->actingAsOwner($wsB)->postJson('/api/v1/fleet/trips', [
            'vehicle_id' => $vehicleBId,
            'order_ids' => [$orderA],
        ])->assertStatus(422);
    }

    public function test_prune_fleet_telemetry_command_removes_old_rows_and_preserves_recent_ones(): void
    {
        $ws = $this->createWorkspace('prune');

        $vehicleId = app(TenantContext::class)->actingAsTenant((string) $ws['tenant']->id, function () use ($ws): string {
            $vehicle = FleetVehicle::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'code' => 'PRN-01',
                'name' => 'Telemetry Van',
                'vehicle_type' => 'cargo_van',
            ]);

            FleetTelemetryLog::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'vehicle_id' => $vehicle->id,
                'lat' => 12.9352,
                'lng' => 77.6245,
                'speed_kmh' => 35.0,
                'recorded_at' => now()->subDays(10),
            ]);

            FleetTelemetryLog::query()->create([
                'tenant_id' => $ws['tenant']->id,
                'vehicle_id' => $vehicle->id,
                'lat' => 12.9400,
                'lng' => 77.6300,
                'speed_kmh' => 40.0,
                'recorded_at' => now()->subDays(2),
            ]);

            return (string) $vehicle->id;
        });

        $exit = Artisan::call('fleet:prune-telemetry', ['--days' => 7]);
        $this->assertSame(0, $exit);

        $remaining = app(TenantContext::class)->actingAsTenant(
            (string) $ws['tenant']->id,
            fn () => FleetTelemetryLog::query()->where('vehicle_id', $vehicleId)->get(),
        );
        $this->assertCount(1, $remaining);
        $this->assertEqualsWithDelta(12.9400, (float) $remaining->first()->lat, 0.0001);
    }

    public function test_fleet_google_maps_service_polyline_fallback_and_cached_directions(): void
    {
        // 1. Exact Google Encoded Polyline official test vector
        $encoded = FleetGoogleMapsService::encodePolyline([
            [38.5, -120.2],
            [40.7, -120.95],
            [43.252, -126.453],
        ]);
        $this->assertSame('_p~iF~ps|U_ulLnnqC_mqNvxq`@', $encoded);

        $svc = app(FleetGoogleMapsService::class);
        Cache::flush();

        // 2. Haversine nearest-neighbor fallback optimizes stop order when key is absent
        PlatformConfig::put(['maps' => ['api_key' => '']]);
        $fallback = $svc->computeMultiStopRoute(
            ['lat' => 12.9352, 'lng' => 77.6245],
            [
                ['lat' => 13.0827, 'lng' => 80.2707], // far (Chennai)
                ['lat' => 12.9716, 'lng' => 77.5946], // near (Bengaluru CBD)
            ],
            true,
        );
        $this->assertSame('haversine_fallback', $fallback['source']);
        $this->assertSame([1, 0], $fallback['ordered_indices']);
        $this->assertGreaterThan(300.0, $fallback['total_distance_km']);
        $this->assertNotEmpty($fallback['polyline']);

        // 3. Google Directions API call via PlatformConfig::mapsKey() + 6h cache deduplication
        Cache::flush();
        PlatformConfig::put(['maps' => ['api_key' => 'AIzaFakeDirectionsKey999']]);

        Http::fake([
            'https://maps.googleapis.com/maps/api/directions/json*' => Http::response([
                'status' => 'OK',
                'routes' => [[
                    'waypoint_order' => [1, 0],
                    'overview_polyline' => ['points' => '_p~iF~ps|U_ulLnnqC_mqNvxq`@'],
                    'legs' => [
                        ['distance' => ['value' => 4200], 'duration' => ['value' => 600], 'duration_in_traffic' => ['value' => 720]],
                        ['distance' => ['value' => 6800], 'duration' => ['value' => 900], 'duration_in_traffic' => ['value' => 1080]],
                        ['distance' => ['value' => 3500], 'duration' => ['value' => 500]],
                    ],
                ]],
            ], 200),
        ]);

        $origin = ['lat' => 12.9352, 'lng' => 77.6245];
        $stops = [
            ['lat' => 12.9784, 'lng' => 77.6408],
            ['lat' => 12.9121, 'lng' => 77.6446],
            ['lat' => 12.9716, 'lng' => 77.5946],
        ];

        $first = $svc->computeMultiStopRoute($origin, $stops, true);
        $second = $svc->computeMultiStopRoute($origin, $stops, true);

        $this->assertSame('google_directions', $first['source']);
        $this->assertSame([1, 0, 2], $first['ordered_indices']);
        $this->assertEqualsWithDelta(14.5, $first['total_distance_km'], 0.01);
        $this->assertSame([720, 1080, 500], $first['leg_durations_sec']);
        $this->assertSame('_p~iF~ps|U_ulLnnqC_mqNvxq`@', $first['polyline']);
        $this->assertSame($first, $second);

        Http::assertSentCount(1);
    }

    public function test_modules_nav_registers_fleet_route_under_delivery_module(): void
    {
        $modules = collect(config('modules_nav.modules', []));
        $delivery = $modules->firstWhere('key', 'delivery');
        $this->assertIsArray($delivery);
        $this->assertContains('/fleet', $delivery['routes'] ?? []);
    }
}
