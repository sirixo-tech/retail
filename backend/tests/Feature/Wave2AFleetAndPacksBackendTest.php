<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetTripStop;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Actions\CancelOrderOrSale;
use App\Modules\Pos\Actions\CompleteCashSale;
use App\Modules\Pos\Actions\VoidSale;
use App\Modules\Pos\Http\Controllers\DeliveryDeskController;
use App\Modules\Pos\Models\Sale;
use App\Modules\Pos\Support\DriverTelemetryResolver;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\EInvoiceService;
use App\Support\ActiveItemPrice;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;
use ZipArchive;

class Wave2AFleetAndPacksBackendTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant: Tenant, store: Store, owner: User}
     */
    private function createProvisionedWorkspace(string $slug = 'wave2a-mart'): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Wave2A Retail Pvt Ltd',
            'legal_name' => 'Wave2A Retail Pvt Ltd',
            'owner_name' => 'Wave2A Owner',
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
            'serviceable_pincodes' => ['560034', '560001'],
        ]);

        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        TenantSettings::merge((string) $tenant->id, [
            'direct_store_purchasing' => true,
            'ecommerce_enabled' => true,
            'gift_voucher_enabled' => true,
            'wallet_tender_enabled' => true,
        ]);

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner,
        ];
    }

    private function actAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])->withSession([
            'tenant_id' => $ws['tenant']->id,
            'active_store_id' => $ws['store']->id,
        ]);
    }

    private function createItem(array $ws, string $sku, string $name, int $pricePaise, float $stock = 50.0, array $extra = []): StoreItem
    {
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;

        $priceListId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id');
        if (! $priceListId) {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenantId,
                'name' => 'Default Retail',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $itemId = (string) Str::uuid7();
        $insert = array_merge([
            'id' => $itemId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'status' => 'active',
            'cost_paise' => (int) round($pricePaise * 0.7),
            'gst_bps' => 1800,
            'cess_bps' => 0,
            'hsn_code' => '100630',
            'created_at' => now(),
            'updated_at' => now(),
        ], $extra);

        DB::table('store_items')->insert($insert);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'price_list_id' => $priceListId,
            'mrp_paise' => max($pricePaise, (int) round($pricePaise * 1.1)),
            'selling_price_paise' => $pricePaise,
            'min_qty' => 1,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $model = StoreItem::withoutGlobalScopes()->findOrFail($itemId);
        if ($stock > 0) {
            app(PostStock::class)->post($model, $stock, 'opening_stock', (int) round($pricePaise * 0.7), true, 'test', $itemId);
        }

        return $model;
    }

    private function openPosShift(array $ws): string
    {
        $counterId = (string) (DB::table('counters')->where('store_id', $ws['store']->id)->value('id') ?? '');
        if ($counterId === '') {
            $counterId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $ws['tenant']->id,
                'store_id' => $ws['store']->id,
                'code' => 'C1',
                'name' => 'Counter 1',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'counter_id' => $counterId,
            'user_id' => $ws['owner']->id,
            'opening_cash_paise' => 50000,
            'status' => 'open',
            'opened_at' => now()->subHour(),
            'created_at' => now()->subHour(),
            'updated_at' => now()->subHour(),
        ]);

        return $shiftId;
    }

    /**
     * @return array{customer: object, token: string, global_shopper_id: string, global_token: string}
     */
    private function createAuthenticatedStorefrontCustomer(array $ws, string $phone = '+919876543210', string $name = 'Aarav Sharma'): array
    {
        $tenantId = (string) $ws['tenant']->id;
        $shopperId = (string) Str::uuid7();
        DB::table('global_shoppers')->insert([
            'id' => $shopperId,
            'name' => $name,
            'phone_e164' => $phone,
            'phone_verified_at' => now(),
            'email' => 'aarav@example.test',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $tenantId,
            'global_shopper_id' => $shopperId,
            'name' => $name,
            'phone_e164' => $phone,
            'email' => 'aarav@example.test',
            'loyalty_points' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $auth = app(StorefrontCustomerAuthService::class);
        $sessionToken = $auth->issueSession($tenantId, null, $customerId, 'phpunit');
        $customer = DB::table('customers')->where('id', $customerId)->first();
        $globalToken = $auth->issueGlobalSession($shopperId, 'phpunit');

        return [
            'customer' => $customer,
            'token' => $sessionToken,
            'global_shopper_id' => $shopperId,
            'global_token' => $globalToken,
        ];
    }

    // =========================================================================
    // 1. BATCH B5 — FLEET LIVE VEHICLE GPS HARDWARE TELEMATICS
    // =========================================================================

    public function test_fleet_telematics_hmac_bearer_unpaired_dual_source_alerts_playback_and_watchdog(): void
    {
        $ws = $this->createProvisionedWorkspace('fleet-tel');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;

        // Verify all new tenant tables are registered in RlsHelper::TENANT_TABLES
        foreach ([
            'fleet_gps_devices', 'fleet_geofences', 'fleet_alerts',
            'promotions', 'product_reviews', 'gift_cards', 'gift_card_transactions',
            'customer_subscriptions', 'subscription_skips', 'subscription_runs', 'wallet_topup_intents',
        ] as $tbl) {
            $this->assertContains($tbl, RlsHelper::TENANT_TABLES);
        }

        // Create driver staff profile
        $driverUser = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Ramesh Driver',
            'email' => 'driver@fleet-tel.test',
            'phone_e164' => '+919900112233',
            'password' => bcrypt('DriverPass123!'),
            'status' => 'active',
            'must_change_password' => false,
        ]);
        $driverStaff = StaffProfile::withoutGlobalScopes()->create([
            'tenant_id' => $tenantId,
            'user_id' => $driverUser->id,
            'display_name' => 'Ramesh Driver',
            'status' => 'active',
        ]);
        $driverStaffId = (string) $driverStaff->id;
        $driverRoleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', 'delivery')->value('id');
        if (! $driverRoleId) {
            $driverRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $driverRoleId,
                'tenant_id' => $tenantId,
                'name' => 'delivery',
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $driverRoleId,
            'model_type' => User::class,
            'model_id' => $driverUser->id,
            'tenant_id' => $tenantId,
            'store_id' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Store cold-chain vehicle -> must have last_telemetry_at = null & last_telemetry_source = 'none'
        $vehRes = $this->actAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'REEFER-01',
            'name' => 'Tata Ace Reefer #1',
            'vehicle_type' => 'reefer_truck',
            'home_store_id' => $storeId,
            'assigned_driver_id' => $driverStaffId,
            'is_cold_chain' => true,
            'target_temp_min_c' => 2.0,
            'target_temp_max_c' => 8.0,
            'speed_limit_kmh' => 60,
            'telemetry_priority' => 'hardware_primary',
        ])->assertCreated();

        $vehicleId = (string) $vehRes->json('data.id');
        $this->assertNull($vehRes->json('data.last_telemetry_at'));
        $this->assertSame('none', $vehRes->json('data.last_telemetry_source'));
        $this->assertTrue((bool) $vehRes->json('data.is_cold_chain'));

        // 2. Register GPS hardware device (gets per-device Bearer token + webhook secret)
        $devRes = $this->actAsOwner($ws)->postJson('/api/v1/fleet/devices', [
            'imei' => '862894041234567',
            'vehicle_id' => $vehicleId,
            'provider' => 'traccar',
            'auth_mode' => 'device_token',
            'has_ignition_sensor' => true,
            'has_temp_sensor' => true,
            'has_door_sensor' => true,
        ])->assertCreated();

        $deviceId = (string) $devRes->json('data.id');
        $deviceToken = (string) $devRes->json('data.ingest_token');
        $deviceSecret = (string) $devRes->json('data.webhook_secret');
        $this->assertStringStartsWith('sxf_gps_', $deviceToken);

        // Configure tenant-level telematics webhook secret for unpaired IMEI auto-detection
        $tenantWebhookSecret = 'tenant_wh_secret_2026_test';
        TenantSettings::merge($tenantId, ['telematics_webhook_secret' => $tenantWebhookSecret]);

        // 3. Unpaired IMEI detection via valid tenant HMAC-SHA256
        $unpairedBody = json_encode([
            'imei' => '869999000111222',
            'lat' => 12.9401,
            'lng' => 77.6210,
            'speed_kmh' => 22.0,
        ]);
        $ts = (string) time();
        $sig = hash_hmac('sha256', "{$ts}.{$unpairedBody}", $tenantWebhookSecret);

        $this->withHeaders([
            'X-SelfX-Tenant' => $tenantId,
            'X-SelfX-Timestamp' => $ts,
            'X-SelfX-Signature' => $sig,
            'Content-Type' => 'application/json',
        ])->postJson('/api/v1/telematics/ingest/webhook/teltonika', json_decode($unpairedBody, true))
            ->assertStatus(202)
            ->assertJsonPath('data.status', 'unpaired_detected')
            ->assertJsonPath('data.imei', '869999000111222');

        // Replay attack (>5m old timestamp) must be rejected with 401
        $oldTs = (string) (time() - 600);
        $oldSig = hash_hmac('sha256', "{$oldTs}.{$unpairedBody}", $tenantWebhookSecret);
        $this->withHeaders([
            'X-SelfX-Tenant' => $tenantId,
            'X-SelfX-Timestamp' => $oldTs,
            'X-SelfX-Signature' => $oldSig,
        ])->postJson('/api/v1/telematics/ingest/webhook/teltonika', json_decode($unpairedBody, true))
            ->assertStatus(401);

        // Detected unpaired IMEI appears in Fleet Console detected list
        $this->actAsOwner($ws)->getJson('/api/v1/fleet/devices/detected')
            ->assertOk()
            ->assertJsonPath('data.detected.0.imei', '869999000111222');

        // 4. Signal hygiene: drop (0,0) and >250 km/h
        $this->withHeaders(['Authorization' => "Bearer {$deviceToken}"])
            ->postJson('/api/v1/telematics/ingest/traccar', [
                'device' => ['uniqueId' => '862894041234567'],
                'position' => ['latitude' => 0.0, 'longitude' => 0.0, 'speed' => 10],
            ])
            ->assertOk()
            ->assertJsonPath('data.accepted', false)
            ->assertJsonPath('data.dropped_reason', 'null_island_0_0');

        // IMEI mismatch against Bearer token must return 403
        $this->withHeaders(['Authorization' => "Bearer {$deviceToken}"])
            ->postJson('/api/v1/telematics/ingest/traccar', [
                'device' => ['uniqueId' => '999999999999999'],
                'position' => ['latitude' => 12.935, 'longitude' => 77.624, 'speed' => 10],
            ])
            ->assertStatus(403);

        // 5. Create Circle Geofence (Depot) + Active Trip with Order for playback & alert evaluation
        $gfRes = $this->actAsOwner($ws)->postJson('/api/v1/fleet/geofences', [
            'name' => 'Koramangala Depot',
            'zone_type' => 'depot',
            'shape' => 'circle',
            'center_lat' => 12.9352,
            'center_lng' => 77.6245,
            'radius_m' => 500,
            'alert_on_enter' => true,
            'alert_on_exit' => true,
        ])->assertCreated();
        $this->assertSame('circle', $gfRes->json('data.shape'));

        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'number' => 'ORD-TEL-1',
            'status' => 'out_for_delivery',
            'delivery_status' => 'out_for_delivery',
            'delivery_staff_id' => $driverStaffId,
            'fulfillment' => 'delivery',
            'customer_name' => 'Priya Customer',
            'customer_phone' => '9876500001',
            'subtotal_paise' => 50000,
            'delivery_fee_paise' => 0,
            'total_paise' => 50000,
            'payment_status' => 'paid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $trip = FleetTrip::query()->withoutGlobalScopes()->create([
            'tenant_id' => $tenantId,
            'origin_store_id' => $storeId,
            'vehicle_id' => $vehicleId,
            'driver_id' => $driverStaffId,
            'trip_number' => 'TRP-TEL-01',
            'trip_kind' => 'customer_delivery',
            'status' => 'in_transit',
            'started_at' => now()->subMinutes(10),
        ]);
        FleetTripStop::query()->withoutGlobalScopes()->create([
            'tenant_id' => $tenantId,
            'trip_id' => $trip->id,
            'sequence' => 1,
            'stop_type' => 'customer_order',
            'order_id' => $orderId,
            'label' => 'Priya Customer',
            'lat' => 12.9716,
            'lng' => 77.5946,
            'status' => 'en_route',
        ]);

        // 6. First hardware GPS ping INSIDE depot (sets geofence state = inside)
        $this->withHeaders(['Authorization' => "Bearer {$deviceToken}"])
            ->postJson('/api/v1/telematics/ingest/traccar', [
                'device' => ['uniqueId' => '862894041234567'],
                'position' => [
                    'latitude' => 12.9352,
                    'longitude' => 77.6245,
                    'speed' => 15, // ~27.8 km/h
                    'course' => 90,
                    'attributes' => ['ignition' => true, 'temp1' => 4.5, 'door' => false, 'power' => 12.8, 'battery' => 4.1, 'sat' => 11],
                ],
            ])
            ->assertOk()
            ->assertJsonPath('data.accepted', true)
            ->assertJsonPath('data.gps_source', 'hardware_gps');

        // 7. Second hardware GPS ping OUTSIDE depot + overspeed (85 km/h) + cold-chain temp breach (14.2°C) + door open!
        $breachRes = $this->withHeaders(['Authorization' => "Bearer {$deviceToken}"])
            ->postJson('/api/v1/telematics/ingest/webhook/teltonika', [
                'imei' => '862894041234567',
                'lat' => 12.9650,
                'lng' => 77.6050,
                'speed_kmh' => 85.0,
                'heading_deg' => 315,
                'ignition_on' => true,
                'temp_c' => 14.2,
                'door_open' => true,
                'battery_v' => 4.0,
                'ext_power_v' => 12.6,
            ])
            ->assertOk();

        $alertTypes = $breachRes->json('data.alert_types');
        $this->assertContains('overspeed', $alertTypes);
        $this->assertContains('temp_breach_high', $alertTypes);
        $this->assertContains('door_open_breach', $alertTypes);
        $this->assertContains('geofence_exit', $alertTypes);

        // Cooldown deduplication: immediate duplicate breach ping must create 0 new duplicate alerts
        $dupRes = $this->withHeaders(['Authorization' => "Bearer {$deviceToken}"])
            ->postJson('/api/v1/telematics/ingest/webhook/teltonika', [
                'imei' => '862894041234567',
                'lat' => 12.9660,
                'lng' => 77.6040,
                'speed_kmh' => 88.0,
                'temp_c' => 15.0,
                'door_open' => true,
            ])->assertOk();
        $this->assertSame(0, (int) $dupRes->json('data.alerts_created'));

        // 8. Dual-source arbitration: fresh hardware GPS (<90s) blocks Driver App overwrite!
        $driverToken = app(DeliveryDeskController::class)->issueTokenForDriver($tenantId, $driverStaffId, (string) $driverUser->id);
        $driverPingWhileHwFresh = $this->withHeaders(['Authorization' => "Bearer {$driverToken}"])
            ->postJson('/api/v1/driver-pwa/location', [
                'lat' => 12.9100,
                'lng' => 77.6400,
                'speed_kmh' => 30,
            ])->assertOk();
        $driverPingWhileHwFresh
            ->assertJsonPath('data.hardware_device_active', true)
            ->assertJsonPath('data.gps_source', 'hardware_gps');

        // Vehicle live coordinates must still be hardware GPS (12.9660), NOT driver app (12.9100)
        $vehFresh = FleetVehicle::withoutGlobalScopes()->findOrFail($vehicleId);
        $this->assertEqualsWithDelta(12.9660, (float) $vehFresh->last_lat, 0.001);

        // DriverTelemetryResolver must prefer fresh hardware GPS (<120s) over driver_gps cache!
        $orderRow = DB::table('orders')->where('id', $orderId)->first();
        $resolvedTelemetry = DriverTelemetryResolver::forOrder($orderRow);
        $this->assertSame('hardware_gps', $resolvedTelemetry['gps_source']);
        $this->assertEqualsWithDelta(12.9660, (float) $resolvedTelemetry['driver_lat'], 0.001);

        // Now age hardware GPS > 90s -> Driver App smoothly takes over as live fallback!
        DB::table('fleet_vehicles')->where('id', $vehicleId)->update(['last_hardware_gps_at' => now()->subSeconds(150)]);
        DB::table('fleet_gps_devices')->where('id', $deviceId)->update(['last_seen_at' => now()->subSeconds(150)]);

        $driverFallbackPing = $this->withHeaders(['Authorization' => "Bearer {$driverToken}"])
            ->postJson('/api/v1/driver-pwa/location', [
                'lat' => 12.9123,
                'lng' => 77.6456,
                'speed_kmh' => 25,
            ])->assertOk();
        $driverFallbackPing
            ->assertJsonPath('data.hardware_device_active', false)
            ->assertJsonPath('data.gps_source', 'driver_app');
        $this->assertEqualsWithDelta(12.9123, (float) FleetVehicle::withoutGlobalScopes()->findOrFail($vehicleId)->last_lat, 0.001);

        // 9. Trip playback, vehicle history, ping-status, rotate-token, and alert acknowledge/resolve
        $this->actAsOwner($ws)->getJson("/api/v1/fleet/trips/{$trip->id}/playback")
            ->assertOk()
            ->assertJsonPath('data.stats.point_count', 5);

        $this->actAsOwner($ws)->getJson("/api/v1/fleet/vehicles/{$vehicleId}/history")
            ->assertOk()
            ->assertJsonPath('data.vehicle_code', 'REEFER-01');

        $this->actAsOwner($ws)->getJson("/api/v1/fleet/devices/{$deviceId}/ping-status")
            ->assertOk()
            ->assertJsonPath('data.imei', '862894041234567');

        $alertsRes = $this->actAsOwner($ws)->getJson('/api/v1/fleet/alerts?status=open')->assertOk();
        $firstAlertId = (string) $alertsRes->json('data.alerts.0.id');
        $this->assertNotEmpty($firstAlertId);

        $this->actAsOwner($ws)->postJson("/api/v1/fleet/alerts/{$firstAlertId}/acknowledge", ['note' => 'Called driver'])
            ->assertOk()
            ->assertJsonPath('data.status', 'acknowledged');
        $this->actAsOwner($ws)->postJson("/api/v1/fleet/alerts/{$firstAlertId}/resolve", ['resolution_note' => 'Door latched'])
            ->assertOk()
            ->assertJsonPath('data.status', 'resolved');

        // Rotate token -> old token rejected, new token accepted via OsmAnd GET
        $newToken = (string) $this->actAsOwner($ws)->postJson("/api/v1/fleet/devices/{$deviceId}/rotate-token", [
            'rotate_webhook_secret' => true,
        ])->assertOk()->json('data.ingest_token');
        $this->assertNotSame($deviceToken, $newToken);

        $this->flushHeaders();
        $this->getJson("/api/v1/telematics/ingest/osmand?id=862894041234567&lat=12.95&lon=77.61&speed=30&token={$deviceToken}")
            ->assertStatus(401);
        $this->getJson("/api/v1/telematics/ingest/osmand?id=862894041234567&lat=12.95&lon=77.61&speed=30&token={$newToken}")
            ->assertOk()
            ->assertJsonPath('data.accepted', true);

        // 10. Heartbeat watchdog `fleet:check-offline-devices` marks stale tracker offline & emits gps_offline alert
        DB::table('fleet_gps_devices')->where('id', $deviceId)->update([
            'status' => 'online',
            'last_seen_at' => now()->subMinutes(10),
        ]);
        Artisan::call('fleet:check-offline-devices', ['--minutes' => 5]);
        $this->assertSame('offline', FleetGpsDevice::withoutGlobalScopes()->findOrFail($deviceId)->status);
        $this->assertTrue(
            DB::table('fleet_alerts')->where('tenant_id', $tenantId)->where('alert_type', 'gps_offline')->exists()
        );
    }

    // =========================================================================
    // 2. PACK 1 — GSTR-3B, FIXED B2B/B2CL/B2CS gstAuditPack & TALLY PRIME XML
    // =========================================================================

    public function test_pack1_gstr3b_fixed_gst_audit_pack_and_tally_prime_xml(): void
    {
        $ws = $this->createProvisionedWorkspace('pack1-gst');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;
        $shiftId = $this->openPosShift($ws);
        $counterId = (string) DB::table('shifts')->where('id', $shiftId)->value('counter_id');

        // B2B Customer with GSTIN
        $b2bCustomerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $b2bCustomerId,
            'tenant_id' => $tenantId,
            'name' => 'Apex Distributors LLP',
            'phone_e164' => '+919811223344',
            'gstin' => '29AABCA1234F1Z2',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. B2B Sale (₹10,000 taxable + ₹900 CGST + ₹900 SGST = ₹11,800)
        $b2bSaleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $b2bSaleId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
            'customer_id' => $b2bCustomerId,
            'number' => 'INV-B2B-001',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 1000000,
            'discount_paise' => 0,
            'cgst_paise' => 90000,
            'sgst_paise' => 90000,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'round_off_paise' => 0,
            'total_paise' => 1180000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'sale_id' => $b2bSaleId,
            'description_snapshot' => 'Bulk Basmati Rice 25kg',
            'hsn_snapshot' => '100630',
            'qty' => 10,
            'unit_price_paise' => 100000,
            'discount_paise' => 0,
            'taxable_paise' => 1000000,
            'gst_bps' => 1800,
            'cgst_paise' => 90000,
            'sgst_paise' => 90000,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'line_total_paise' => 1180000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $b2bSaleId,
            'method' => 'upi',
            'amount_paise' => 1180000,
            'change_paise' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 2. B2CL Interstate Sale > ₹2.5L (₹3,00,000 taxable + ₹54,000 IGST = ₹3,54,000)
        $b2clSaleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $b2clSaleId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
            'number' => 'INV-B2CL-001',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 30000000,
            'discount_paise' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 5400000,
            'cess_paise' => 0,
            'round_off_paise' => 0,
            'total_paise' => 35400000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'sale_id' => $b2clSaleId,
            'description_snapshot' => 'Interstate Commercial Consignment',
            'hsn_snapshot' => '847130',
            'qty' => 1,
            'unit_price_paise' => 30000000,
            'discount_paise' => 0,
            'taxable_paise' => 30000000,
            'gst_bps' => 1800,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 5400000,
            'cess_paise' => 0,
            'line_total_paise' => 35400000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 3. Purchase GRN for Eligible ITC (₹5,000 taxable + ₹900 GST = ₹5,900 total)
        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $tenantId,
            'name' => 'Karnataka Mills',
            'gstin' => '29AABCK9999A1Z1',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $poId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'supplier_id' => $supplierId,
            'number' => 'PO-GST-01',
            'status' => 'received',
            'order_tax_paise' => 90000,
            'total_paise' => 590000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('goods_receipts')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'purchase_order_id' => $poId,
            'grn_number' => 'GRN-GST-01',
            'good_total_paise' => 590000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Verify GSTR-3B endpoint
        $month = now()->format('Y-m');
        $gstr3bRes = $this->actAsOwner($ws)->getJson("/api/v1/reports/gstr3b/{$month}")->assertOk();
        $gstr3bRes
            ->assertJsonPath('data.outward_supplies.3_1_a.taxable_paise', 31000000)
            ->assertJsonPath('data.outward_supplies.3_1_a.cgst_paise', 90000)
            ->assertJsonPath('data.outward_supplies.3_1_a.sgst_paise', 90000)
            ->assertJsonPath('data.outward_supplies.3_1_a.igst_paise', 5400000)
            ->assertJsonPath('data.eligible_itc.4_a.total_paise', 90000)
            ->assertJsonPath('data.eligible_itc.4_a.cgst_paise', 45000)
            ->assertJsonPath('data.eligible_itc.4_a.sgst_paise', 45000)
            ->assertJsonPath('data.net_tax_payable.cgst_paise', 45000)
            ->assertJsonPath('data.net_tax_payable.sgst_paise', 45000)
            ->assertJsonPath('data.net_tax_payable.igst_paise', 5400000);

        // Verify fixed gstAuditPack ZIP classifies B2B and B2CL properly
        $today = now()->toDateString();
        $zipRes = $this->actAsOwner($ws)->get("/api/v1/reports/gst-audit-pack?from={$today}&to={$today}")->assertOk();
        $zipFile = $zipRes->getFile()->getPathname();
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($zipFile) === true);
        $gstr1Csv = (string) $zip->getFromName('1_GSTR1_Outward_Supplies.csv');
        $zip->close();
        $this->assertStringContainsString('B2B (Registered)', $gstr1Csv);
        $this->assertStringContainsString('29AABCA1234F1Z2', $gstr1Csv);
        $this->assertStringContainsString('B2CL (Interstate >2.5L)', $gstr1Csv);

        // Verify genuine Tally Prime XML export
        $xmlRes = $this->actAsOwner($ws)->get("/api/v1/reports/tally-xml?from={$today}&to={$today}")->assertOk();
        $xmlStr = (string) $xmlRes->getContent();
        $this->assertStringContainsString('<TALLYREQUEST>Import Data</TALLYREQUEST>', $xmlStr);
        $this->assertStringContainsString('VCHTYPE="Sales"', $xmlStr);
        $this->assertStringContainsString('VCHTYPE="Purchase"', $xmlStr);
        $this->assertStringContainsString('VCHTYPE="Receipt"', $xmlStr);
        $this->assertStringContainsString('Output CGST', $xmlStr);
        $this->assertStringContainsString('Input CGST', $xmlStr);
        $parsedXml = simplexml_load_string($xmlStr);
        $this->assertNotFalse($parsedXml);

        // Verify existing report schedules pagination works cleanly
        $this->actAsOwner($ws)->postJson('/api/v1/reports/schedules', [
            'email' => 'ca@wave2a.test',
            'frequency' => 'weekly',
            'report_type' => 'sales_summary',
        ])->assertCreated();
        $this->actAsOwner($ws)->getJson('/api/v1/reports/schedules?page=1&per_page=10')
            ->assertOk()
            ->assertJsonPath('meta.total', 1);
    }

    // =========================================================================
    // 3. PACK 2 — BOGO/SLAB PROMOTIONS, MULTI-TIER PRICE LISTS, REVIEWS & SCALE PLU
    // =========================================================================

    public function test_pack2_promotions_bogo_slab_price_lists_reviews_and_scale_plu_export(): void
    {
        $ws = $this->createProvisionedWorkspace('pack2-growth');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;
        $slug = (string) $ws['store']->public_slug;
        $this->openPosShift($ws);

        $cookies = $this->createItem($ws, 'COOK-01', 'Butter Cookies', 10000, 100.0); // ₹100
        $apples = $this->createItem($ws, 'APP-KG', 'Kashmir Apples', 18000, 50.0, [
            'plu_code' => '00105',
            'shelf_life_value' => 7,
            'shelf_life_unit' => 'days',
            'details' => json_encode(['sold_by' => 'weight', 'tare_g' => 15]),
        ]);

        // --- A. Promotions Engine (BOGO + Slab + Line-aware BOGO Coupon) ---
        $promoRes = $this->actAsOwner($ws)->postJson('/api/v1/promotions', [
            'name' => 'Buy 2 Get 1 Free Cookies',
            'promo_type' => 'bogo',
            'channels' => ['all'],
            'buy_scope' => 'item',
            'buy_target_ids' => [$cookies->id],
            'buy_qty' => 2,
            'get_scope' => 'same',
            'get_qty' => 1,
            'get_discount_bps' => 10000,
            'is_active' => true,
        ])->assertCreated();
        $promoId = (string) $promoRes->json('data.id');

        // Public promotions endpoint exposes it
        $this->getJson("/api/v1/public/stores/{$slug}/promotions")
            ->assertOk()
            ->assertJsonPath('data.promotions.0.name', 'Buy 2 Get 1 Free Cookies');

        // Storefront cart quote with 3 cookies auto-applies ₹100 (10000 paise) BOGO discount!
        $quoteRes = $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'lines' => [['store_item_id' => $cookies->id, 'qty' => 3]],
            'pincode' => '560034',
        ])->assertOk();
        $quoteRes
            ->assertJsonPath('data.subtotal_paise', 30000)
            ->assertJsonPath('data.promo_discount_paise', 10000)
            ->assertJsonPath('data.discount_paise', 10000)
            ->assertJsonPath('data.free_items.0.store_item_id', $cookies->id);

        // POS Quote & CompleteCashSale also auto-apply the ₹100 BOGO discount!
        $this->actAsOwner($ws)->postJson("/api/v1/stores/{$storeId}/pos/quote", [
            'lines' => [['store_item_id' => $cookies->id, 'qty' => 3]],
        ])->assertOk()
            ->assertJsonPath('data.promo_discount_paise', 10000)
            ->assertJsonPath('data.total_paise', 20000);

        $saleRes = $this->actAsOwner($ws)->postJson("/api/v1/stores/{$storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 20000,
            'lines' => [['store_item_id' => $cookies->id, 'qty' => 3]],
        ])->assertCreated();
        $this->assertSame(20000, (int) $saleRes->json('data.total_paise'));

        // Toggle BOGO off and test Slab Discount + Line-aware BOGO Coupon
        $this->actAsOwner($ws)->postJson("/api/v1/promotions/{$promoId}/toggle")->assertOk()->assertJsonPath('data.is_active', false);

        $this->actAsOwner($ws)->postJson('/api/v1/promotions', [
            'name' => 'Bulk Slab 10% off 5+',
            'promo_type' => 'slab_discount',
            'channels' => ['pos', 'online'],
            'buy_scope' => 'item',
            'buy_target_ids' => [$cookies->id],
            'slab_tiers_json' => [
                ['min_qty' => 5, 'discount_bps' => 1000],
            ],
            'is_active' => true,
        ])->assertCreated();

        $this->actAsOwner($ws)->postJson("/api/v1/stores/{$storeId}/pos/quote", [
            'lines' => [['store_item_id' => $cookies->id, 'qty' => 5]],
        ])->assertOk()
            ->assertJsonPath('data.promo_discount_paise', 5000);

        // Create line-aware BOGO coupon via CouponController (activated buy_qty/get_qty)
        $this->actAsOwner($ws)->postJson('/api/v1/coupons', [
            'code' => 'BOGO1',
            'kind' => 'bogo',
            'value' => 0,
            'buy_qty' => 1,
            'get_qty' => 1,
            'applies_to_pos' => true,
        ])->assertCreated();

        $this->actAsOwner($ws)->postJson("/api/v1/stores/{$storeId}/pos/coupons/validate", [
            'code' => 'BOGO1',
            'subtotal_paise' => 20000,
            'lines' => [['store_item_id' => $cookies->id, 'qty' => 2, 'unit_price_paise' => 10000]],
        ])->assertOk()
            ->assertJsonPath('data.valid', true)
            ->assertJsonPath('data.discount_paise', 10000);

        // --- B. Multi-Tier Price Lists & Bulk Quantity Pricing (STRICTLY NO VIP/LOYALTY TIERS!) ---
        $this->actAsOwner($ws)->postJson('/api/v1/price-lists', [
            'name' => 'Invalid VIP List',
            'channel' => 'vip',
        ])->assertStatus(422);

        $b2bListId = (string) $this->actAsOwner($ws)->postJson('/api/v1/price-lists', [
            'name' => 'Wholesale B2B Rate Card',
            'channel' => 'wholesale',
            'priority' => 5,
            'is_active' => true,
        ])->assertCreated()->json('data.id');

        // Upsert bulk quantity tiers: qty 1+ = ₹95, qty 6+ = ₹85
        $this->actAsOwner($ws)->postJson("/api/v1/price-lists/{$b2bListId}/items", [
            'items' => [
                ['store_item_id' => $cookies->id, 'min_qty' => 1, 'selling_price_paise' => 9500, 'mrp_paise' => 11000],
                ['store_item_id' => $cookies->id, 'min_qty' => 6, 'selling_price_paise' => 8500, 'mrp_paise' => 11000],
            ],
        ])->assertOk()->assertJsonPath('data.applied', 2);

        // Bulk CSV upload test
        $this->actAsOwner($ws)->postJson("/api/v1/price-lists/{$b2bListId}/items", [
            'store_id' => $storeId,
            'csv_text' => "sku,min_qty,selling_price_rupees,mrp_rupees\nAPP-KG,5,160,180",
        ])->assertOk()->assertJsonPath('data.applied', 1);

        // ActiveItemPrice resolves qty 2 -> ₹95 and qty 6 -> ₹85 on B2B price list!
        $this->assertSame(9500, (int) ActiveItemPrice::forItem($cookies->id, null, $b2bListId, 2)->selling_price_paise);
        $this->assertSame(8500, (int) ActiveItemPrice::forItem($cookies->id, null, $b2bListId, 6)->selling_price_paise);
        $this->assertTrue(ActiveItemPrice::matchesActivePriceListRate($tenantId, $cookies->id, 8500));

        // --- C. Persistent Verified Product Reviews & Moderation ---
        $custAuth = $this->createAuthenticatedStorefrontCustomer($ws, '+919822334455', 'Neha Reviewer');
        $delivOrderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $delivOrderId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'customer_id' => $custAuth['customer']->id,
            'number' => 'ORD-REV-1',
            'status' => 'delivered',
            'fulfillment' => 'delivery',
            'customer_name' => 'Neha Reviewer',
            'customer_phone' => '+919822334455',
            'subtotal_paise' => 10000,
            'delivery_fee_paise' => 0,
            'total_paise' => 10000,
            'payment_status' => 'paid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'order_id' => $delivOrderId,
            'store_item_id' => $cookies->id,
            'name_snapshot' => 'Butter Cookies',
            'qty' => 1,
            'unit_price_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $revRes = $this->withHeaders(['Authorization' => 'Bearer '.$custAuth['token']])
            ->postJson("/api/v1/public/stores/{$slug}/products/{$cookies->id}/reviews", [
                'rating' => 5,
                'title' => 'Crisp & Fresh!',
                'body' => 'Loved the buttery texture.',
            ])->assertCreated();
        $revId = (string) $revRes->json('data.id');
        $this->assertTrue((bool) $revRes->json('data.is_verified_purchase'));

        // Public product reviews endpoint returns avg_rating, review_count & star histogram
        $this->getJson("/api/v1/public/stores/{$slug}/products/{$cookies->id}/reviews")
            ->assertOk()
            ->assertJsonPath('data.avg_rating', 5)
            ->assertJsonPath('data.review_count', 1)
            ->assertJsonPath('data.histogram.5', 1);

        // Public catalog exposes avg_rating & review_count
        $catalogRes = $this->getJson("/api/v1/public/stores/{$slug}/items")->assertOk();
        $cookieCard = collect($catalogRes->json('data'))->firstWhere('id', $cookies->id);
        $this->assertSame(5, (int) $cookieCard['avg_rating']);
        $this->assertSame(1, (int) $cookieCard['review_count']);

        // Console merchant reply & hide moderation updates rating
        $this->actAsOwner($ws)->patchJson("/api/v1/reviews/{$revId}", [
            'merchant_reply' => 'Thank you Neha!',
            'status' => 'hidden',
        ])->assertOk()
            ->assertJsonPath('data.status', 'hidden')
            ->assertJsonPath('data.merchant_reply', 'Thank you Neha!');
        $this->assertSame(0, (int) DB::table('store_items')->where('id', $cookies->id)->value('review_count'));

        // Order & Delivery Rating end-to-end: customer submits dual rating -> Console /api/v1/reviews/delivery lists, replies & deletes
        $fbRes = $this->withHeaders(['Authorization' => 'Bearer '.$custAuth['token']])
            ->postJson("/api/v1/public/stores/{$slug}/orders/{$delivOrderId}/feedback", [
                'rating' => 5,
                'delivery_rating' => 4,
                'tags' => ['Fast Delivery', 'Fresh Items'],
                'comment' => 'Arrived super fast!',
            ])->assertOk()
            ->assertJsonPath('data.rating', 5)
            ->assertJsonPath('data.delivery_rating', 4);
        $feedbackId = (string) $fbRes->json('data.id');

        $this->actAsOwner($ws)->getJson('/api/v1/reviews/delivery')
            ->assertOk()
            ->assertJsonPath('meta.total', 1)
            ->assertJsonPath('data.0.id', $feedbackId)
            ->assertJsonPath('data.0.rating', 5)
            ->assertJsonPath('data.0.delivery_rating', 4);

        $this->actAsOwner($ws)->patchJson("/api/v1/reviews/delivery/{$feedbackId}", [
            'merchant_reply' => 'Glad you loved the speed!',
        ])->assertOk()
            ->assertJsonPath('data.merchant_reply', 'Glad you loved the speed!');

        $this->actAsOwner($ws)->deleteJson("/api/v1/reviews/delivery/{$feedbackId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        // --- D. Weighing Scale PLU Master Export ---
        foreach (['csv', 'essae', 'tvs', 'cas', 'mettler'] as $fmt) {
            $pluRes = $this->actAsOwner($ws)->get("/api/v1/stores/{$storeId}/scale/plu-export?format={$fmt}")->assertOk();
            $body = (string) $pluRes->getContent();
            $this->assertStringContainsString('00105', $body);
            $this->assertStringContainsString('Kashmir Apples', $body);
            $this->assertStringContainsString('180.00', $body);
        }
    }

    // =========================================================================
    // 4. PACK 3 — GIFT CARDS, E-WAY BILL v1.03 & DAILY MILK SUBSCRIPTIONS
    // =========================================================================

    public function test_pack3_gift_cards_eway_bill_v103_and_daily_milk_subscriptions(): void
    {
        $ws = $this->createProvisionedWorkspace('pack3-ent');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;
        $slug = (string) $ws['store']->public_slug;
        $this->openPosShift($ws);

        $milk = $this->createItem($ws, 'MILK-1L', 'A2 Farm Milk 1L', 8000, 100.0, [
            'is_subscribable' => true,
            'subscription_discount_bps' => 500, // 5% off -> ₹76
            'subscription_frequencies' => json_encode(['daily', 'alternate_days', 'weekdays']),
        ]);
        $bread = $this->createItem($ws, 'BREAD-WW', 'Whole Wheat Bread', 5000, 100.0, [
            'is_subscribable' => true,
            'subscription_discount_bps' => 0,
            'subscription_frequencies' => json_encode(['daily', 'alternate_days']),
        ]);

        // --- A. Multi-Branch Gift Cards (Issue, Top-Up, Lookup, POS Redeem + Void Restore, Checkout Redeem + Cancel Restore) ---
        $gcRes = $this->actAsOwner($ws)->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 10000, // ₹100
            'pin' => '4321',
            'recipient_name' => 'Rohan Mehta',
            'recipient_phone' => '+919800001122',
        ])->assertCreated();
        $cardId = (string) $gcRes->json('data.id');
        $cardCode = (string) $gcRes->json('data.code');
        $this->assertStringStartsWith('SXGC-', $cardCode);

        // Top-up +₹50 -> ₹150 balance
        $this->actAsOwner($ws)->postJson("/api/v1/gift-cards/{$cardId}/topup", [
            'amount_paise' => 5000,
        ])->assertOk()->assertJsonPath('data.balance_paise', 15000);

        // Public lookup: wrong PIN fails, correct PIN succeeds
        $this->postJson("/api/v1/public/stores/{$slug}/gift-cards/lookup", [
            'code' => $cardCode,
            'pin' => '9999',
        ])->assertStatus(422);

        $this->postJson("/api/v1/public/stores/{$slug}/gift-cards/lookup", [
            'code' => $cardCode,
            'pin' => '4321',
        ])->assertOk()->assertJsonPath('data.balance_paise', 15000);

        // POS Sale redeeming ₹80 via gift_voucher + gift_card_code -> balance becomes ₹70
        $posSale = $this->actAsOwner($ws)->postJson("/api/v1/stores/{$storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'lines' => [['store_item_id' => $milk->id, 'qty' => 1]],
            'payments' => [[
                'method' => 'gift_voucher',
                'amount_paise' => 8000,
                'gift_card_code' => $cardCode,
                'gift_card_pin' => '4321',
            ]],
        ])->assertCreated();
        $posSaleId = (string) $posSale->json('data.id');
        $this->assertSame(7000, (int) DB::table('gift_cards')->where('id', $cardId)->value('balance_paise'));

        // Void POS Sale -> Gift Card balance atomically restored to ₹150!
        app(VoidSale::class)->handle($tenantId, $posSaleId, 'Customer changed mind');
        $this->assertSame(15000, (int) DB::table('gift_cards')->where('id', $cardId)->value('balance_paise'));

        // Storefront Cart Quote + Checkout with Gift Card + Cancel Order restores Gift Card!
        $this->postJson("/api/v1/public/stores/{$slug}/cart/quote", [
            'lines' => [['store_item_id' => $milk->id, 'qty' => 1]],
            'pincode' => '560034',
            'gift_card_code' => $cardCode,
            'gift_card_pin' => '4321',
        ])->assertOk()
            ->assertJsonPath('data.gift_card_discount_paise', 8000)
            ->assertJsonPath('data.payable_total_paise', 0);

        $checkoutRes = $this->postJson("/api/v1/public/stores/{$slug}/checkout", [
            'customer_name' => 'Rohan Mehta',
            'customer_phone' => '9800001122',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'pincode' => '560034',
            'address' => '12 Main Road, Koramangala',
            'gift_card_code' => $cardCode,
            'gift_card_pin' => '4321',
            'lines' => [['store_item_id' => $milk->id, 'qty' => 1]],
        ])->assertCreated();
        $gcOrderId = (string) $checkoutRes->json('data.id');
        $this->assertSame(7000, (int) DB::table('gift_cards')->where('id', $cardId)->value('balance_paise'));

        app(CancelOrderOrSale::class)->handle($tenantId, $gcOrderId, (string) $ws['owner']->id, ['reason' => 'Test cancel']);
        $this->assertSame(15000, (int) DB::table('gift_cards')->where('id', $cardId)->value('balance_paise'));

        $this->actAsOwner($ws)->getJson("/api/v1/gift-cards/{$cardId}/ledger")
            ->assertOk()
            ->assertJsonPath('data.card.balance_paise', 15000);

        // --- B. Indian E-Way Bill JSON v1.03 (>₹50,000 Transfers & B2B Sales) + Transfer HSN Fix ---
        $einvService = app(EInvoiceService::class);
        $b2bCustId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $b2bCustId,
            'tenant_id' => $tenantId,
            'name' => 'Big Buyer Corp',
            'phone_e164' => '+919877665544',
            'gstin' => '27AABCB1234F1Z9',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // ₹600 B2B sale should NOT require E-Invoice (threshold fixed to 5000000 paise = ₹50,000!)
        $smallSale = new Sale(['tenant_id' => $tenantId, 'store_id' => $storeId, 'customer_id' => $b2bCustId, 'total_paise' => 60000]);
        $this->assertFalse($einvService->requiresEInvoice($smallSale));

        // Create Stock Transfer > ₹50,000 + verify HSN on transferDocument + E-Way Bill JSON v1.03
        $destStoreId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $destStoreId,
            'tenant_id' => $tenantId,
            'name' => 'Indiranagar Branch',
            'code' => 'BLR-IND',
            'public_slug' => 'indiranagar-branch-ewb',
            'status' => 'active',
            'gstin' => '29AAACW1234F1Z5',
            'state_code' => '29',
            'pincode' => '560038',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $transferId = (string) Str::uuid7();
        DB::table('stock_transfers')->insert([
            'id' => $transferId,
            'tenant_id' => $tenantId,
            'from_store_id' => $storeId,
            'to_store_id' => $destStoreId,
            'transfer_number' => 'TR-EWB-01',
            'status' => 'in_transit',
            'vehicle_number' => 'KA01AB9876',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_transfer_lines')->insert([
            'id' => (string) Str::uuid7(),
            'transfer_id' => $transferId,
            'store_item_id' => $milk->id,
            'qty' => 1000,
            'requested_qty' => 1000,
            'dispatched_qty' => 1000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // transferDocument now returns real HSN code & gst_bps!
        $this->actAsOwner($ws)->getJson("/api/v1/transfers/{$transferId}/document")
            ->assertOk()
            ->assertJsonPath('data.lines.0.hsn', '100630')
            ->assertJsonPath('data.lines.0.gst_bps', 1800);

        // PATCH E-Way Bill metadata & GET NIC v1.03 JSON
        $this->actAsOwner($ws)->patchJson("/api/v1/transfers/{$transferId}/eway-bill", [
            'eway_bill_no' => '331009988776',
            'transporter_name' => 'VRL Logistics',
            'transporter_id' => '29AABCV1234D1Z5',
            'transport_mode' => 'road',
            'approx_distance_km' => 18,
        ])->assertOk()->assertJsonPath('data.eway_bill_no', '331009988776');

        $this->actAsOwner($ws)->getJson("/api/v1/transfers/{$transferId}/eway-bill.json")
            ->assertOk()
            ->assertJsonPath('schema_version', '1.03')
            ->assertJsonPath('requires_eway_bill', true)
            ->assertJsonPath('eway_bill_no', '331009988776')
            ->assertJsonPath('billLists.0.docType', 'CHL')
            ->assertJsonPath('billLists.0.itemList.0.hsnCode', 100630);

        // Sale E-Way Bill JSON v1.03
        $this->actAsOwner($ws)->patchJson("/api/v1/sales/{$posSaleId}/eway-bill", [
            'eway_bill_no' => '331001122334',
            'transport_mode' => 'road',
            'approx_distance_km' => 12,
        ])->assertOk()->assertJsonPath('data.eway_bill_no', '331001122334');

        $this->actAsOwner($ws)->getJson("/api/v1/sales/{$posSaleId}/eway-bill.json")
            ->assertOk()
            ->assertJsonPath('schema_version', '1.03')
            ->assertJsonPath('billLists.0.docType', 'INV');

        // --- C. Daily Essentials / Milk Subscriptions + Wallet Top-Up + Nightly Run + Morning Fleet Dispatch ---
        $subCustomer = $this->createAuthenticatedStorefrontCustomer($ws, '+919988776655', 'Kavita Subscriber');
        $custHeaders = ['Authorization' => 'Bearer '.$subCustomer['token']];

        // 1. Public Wallet Top-Up initiate + verify (and verify idempotency = no double credit!)
        $topupInit = $this->withHeaders($custHeaders)
            ->postJson("/api/v1/public/stores/{$slug}/wallet/topup/initiate", [
                'amount_paise' => 50000, // ₹500
                'provider' => 'razorpay',
            ])->assertCreated();
        $intentId = (string) $topupInit->json('data.intent_id');

        $this->withHeaders($custHeaders)
            ->postJson("/api/v1/public/stores/{$slug}/wallet/topup/verify", [
                'intent_id' => $intentId,
                'gateway_payment_id' => 'pay_test_999',
            ])->assertOk()
            ->assertJsonPath('data.balance_paise', 50000);

        // Second verify call must NOT double-credit
        $this->withHeaders($custHeaders)
            ->postJson("/api/v1/public/stores/{$slug}/wallet/topup/verify", [
                'intent_id' => $intentId,
                'gateway_payment_id' => 'pay_test_999',
            ])->assertOk()
            ->assertJsonPath('data.already_verified', true)
            ->assertJsonPath('data.balance_paise', 50000);

        // 2. Create 2 daily subscriptions for SAME customer + address (milk + bread) -> must combine into 1 morning order!
        $tomorrow = Carbon::now('Asia/Kolkata')->addDay()->toDateString();
        $addrSnap = ['address' => 'Flat 4B, Palm Grove, HSR Layout', 'pincode' => '560034', 'latitude' => 12.912, 'longitude' => 77.644];

        $milkSubRes = $this->withHeaders(['Authorization' => 'Bearer '.$subCustomer['global_token']])
            ->postJson("/api/v1/public/stores/{$slug}/subscriptions", [
                'store_item_id' => $milk->id,
                'qty' => 2,
                'frequency' => 'daily',
                'delivery_slot' => '06:00-08:00',
                'no_ring_doorstep_drop' => true,
                'start_date' => $tomorrow,
                'address_snapshot' => $addrSnap,
            ])->assertCreated();
        $milkSubId = (string) $milkSubRes->json('data.id');

        $breadSubRes = $this->withHeaders(['Authorization' => 'Bearer '.$subCustomer['global_token']])
            ->postJson("/api/v1/public/stores/{$slug}/subscriptions", [
                'store_item_id' => $bread->id,
                'qty' => 1,
                'frequency' => 'daily',
                'delivery_slot' => '06:00-08:00',
                'no_ring_doorstep_drop' => true,
                'start_date' => $tomorrow,
                'address_snapshot' => $addrSnap,
            ])->assertCreated();
        $breadSubId = (string) $breadSubRes->json('data.id');

        // Global Shopper cross-store view returns both subscriptions
        $this->withHeaders(['Authorization' => 'Bearer '.$subCustomer['global_token']])
            ->getJson('/api/v1/public/shopper/subscriptions')
            ->assertOk()
            ->assertJsonCount(2, 'data.subscriptions');

        // Pause & Resume + Skip future date
        $dayAfter = Carbon::now('Asia/Kolkata')->addDays(2)->toDateString();
        $this->withHeaders($custHeaders)
            ->postJson("/api/v1/public/stores/{$slug}/subscriptions/{$milkSubId}/pause")
            ->assertOk()->assertJsonPath('data.status', 'paused');
        $this->withHeaders($custHeaders)
            ->postJson("/api/v1/public/stores/{$slug}/subscriptions/{$milkSubId}/resume")
            ->assertOk()->assertJsonPath('data.status', 'active');
        $this->withHeaders($custHeaders)
            ->postJson("/api/v1/public/stores/{$slug}/subscriptions/{$milkSubId}/skip", [
                'skip_date' => $dayAfter,
                'reason' => 'Travelling',
            ])->assertCreated();

        // 3. Console Morning Forecast shows exact tomorrow SKU demand (2 milk + 1 bread)
        $forecastRes = $this->actAsOwner($ws)
            ->getJson("/api/v1/subscriptions/morning-forecast?date={$tomorrow}&store_id={$storeId}")
            ->assertOk();
        $forecastRes
            ->assertJsonPath('data.due_subscriptions_count', 2)
            ->assertJsonPath('data.unique_customers_count', 1);

        // 4. Nightly artisan command `subscriptions:generate-orders` creates 1 combined order, debits wallet (2*₹76 + 1*₹50 = ₹202 = 20200 paise), sets otp_required = false!
        Artisan::call('subscriptions:generate-orders', ['--date' => $tomorrow, '--tenant' => $tenantId]);

        $runs = DB::table('subscription_runs')
            ->where('tenant_id', $tenantId)
            ->where('run_date', $tomorrow)
            ->where('status', 'generated')
            ->get();
        $this->assertCount(2, $runs);
        $combinedOrderIds = $runs->pluck('order_id')->unique()->values()->all();
        $this->assertCount(1, $combinedOrderIds, 'Same customer+address subscriptions must combine into 1 morning order');

        $morningOrder = DB::table('orders')->where('id', $combinedOrderIds[0])->first();
        $this->assertSame(20200, (int) $morningOrder->total_paise); // 2 * 7600 + 5000
        $this->assertFalse((bool) $morningOrder->otp_required);
        $this->assertSame('captured', (string) $morningOrder->payment_status);

        // Wallet debited atomically: 50000 - 20200 = 29800 paise
        $remainingWallet = app(CustomerWalletService::class)->balancePaise($tenantId, (string) $subCustomer['customer']->id);
        $this->assertSame(29800, $remainingWallet);

        // 5. Console Dispatch Morning Run creates `morning_subscription` FleetTrip with `subscription_drop` stop!
        $vanId = (string) $this->actAsOwner($ws)->postJson('/api/v1/fleet/vehicles', [
            'code' => 'MILK-VAN-1',
            'name' => 'Morning Milk Van',
            'vehicle_type' => 'ev_three_wheeler',
            'home_store_id' => $storeId,
        ])->assertCreated()->json('data.id');

        $dispatchRes = $this->actAsOwner($ws)->postJson('/api/v1/subscriptions/dispatch-morning-run', [
            'date' => $tomorrow,
            'store_id' => $storeId,
            'vehicle_id' => $vanId,
        ])->assertCreated();
        $dispatchRes
            ->assertJsonPath('data.trip.trip_kind', 'morning_subscription')
            ->assertJsonPath('data.trip.stops_count', 1)
            ->assertJsonPath('data.trip.stops.0.stop_type', 'subscription_drop');
        $this->assertStringContainsString('NO-RING DOORSTEP DROP', (string) $dispatchRes->json('data.trip.stops.0.label'));

        // 6. Test low-wallet notification on day+3 when wallet is drained
        $dayThree = Carbon::now('Asia/Kolkata')->addDays(3)->toDateString();
        app(CustomerWalletService::class)->debit($tenantId, (string) $subCustomer['customer']->id, 29000, ['source' => 'test_drain']);
        Artisan::call('subscriptions:generate-orders', ['--date' => $dayThree, '--tenant' => $tenantId]);
        $this->assertSame(2, DB::table('subscription_runs')->where('tenant_id', $tenantId)->where('run_date', $dayThree)->where('status', 'insufficient_wallet')->count());
        $this->assertTrue(DB::table('notification_logs')->where('tenant_id', $tenantId)->where('template', 'subscription.low_wallet_balance')->exists());
    }
}
