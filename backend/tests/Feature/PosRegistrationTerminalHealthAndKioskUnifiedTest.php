<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Pos\Support\TerminalHealthService;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class PosRegistrationTerminalHealthAndKioskUnifiedTest extends TestCase
{
    use RefreshDatabase;

    private function seedMerchantAndOrganization(): array
    {
        $this->seed(DatabaseSeeder::class);

        $planPrice = DB::table('plan_prices')->orderByDesc('amount_paise')->first();

        // 1. Retail Store Tenant
        $tenantId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $tenantId,
            'name' => 'Apex Retail Co',
            'slug' => 'apex-retail-co',
            'email' => 'owner@apexretail.test',
            'phone_e164' => '+919811223344',
            'kind' => 'single_store',
            'status' => 'active',
            'currency' => 'INR',
            'settings' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        if ($planPrice) {
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'plan_id' => $planPrice->plan_id,
                'plan_price_id' => $planPrice->id,
                'status' => 'active',
                'current_period_start' => now()->subDay(),
                'current_period_end' => now()->addMonth(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $storeId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $storeId,
            'tenant_id' => $tenantId,
            'name' => 'Apex Flagship',
            'code' => 'APX1',
            'public_slug' => 'apex-flagship',
            'state_code' => 'KA',
            'status' => 'active',
            'is_default' => true,
            'location_role' => 'store',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $posCounterId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $posCounterId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'POS Counter 1',
            'code' => 'T1',
            'kind' => 'pos',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $kioskCounterId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $kioskCounterId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Lobby Kiosk 1',
            'code' => 'K1',
            'kind' => 'kiosk',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $owner = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Kavya Owner',
            'email' => 'owner@apexretail.test',
            'phone_e164' => '+919811223344',
            'password' => Hash::make('StrongPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $owner->id,
            'display_name' => 'Kavya Owner',
            'pin_hash' => Hash::make('2468'),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $ownerRoleId = DB::table('roles')->where('name', 'owner')->value('id');
        if ($ownerRoleId) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $ownerRoleId,
                'model_type' => User::class,
                'model_id' => $owner->id,
                'tenant_id' => $tenantId,
            ]);
        }

        // 2. Organization Tenant
        $orgId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $orgId,
            'name' => 'Orion Mall Hub',
            'slug' => 'orion-mall-hub',
            'email' => 'hq@orionmall.test',
            'kind' => 'organization',
            'status' => 'active',
            'currency' => 'INR',
            'settings' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        if ($planPrice) {
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $orgId,
                'plan_id' => $planPrice->plan_id,
                'plan_price_id' => $planPrice->id,
                'status' => 'active',
                'current_period_start' => now()->subDay(),
                'current_period_end' => now()->addMonth(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('tenants')->where('id', $tenantId)->update(['organization_id' => $orgId]);

        $orgOwner = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Rohan HQ Admin',
            'email' => 'hq@orionmall.test',
            'phone_e164' => '+919822334455',
            'password' => Hash::make('StrongPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $orgId,
            'user_id' => $orgOwner->id,
            'display_name' => 'Rohan HQ Admin',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        if ($ownerRoleId) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $ownerRoleId,
                'model_type' => User::class,
                'model_id' => $orgOwner->id,
                'tenant_id' => $orgId,
            ]);
        }

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'pos_counter_id' => $posCounterId,
            'kiosk_counter_id' => $kioskCounterId,
            'owner' => $owner,
            'org_id' => $orgId,
            'org_owner' => $orgOwner,
        ];
    }

    public function test_1_pos_register_tenant_with_demo_seed_and_bootstrap(): void
    {
        $this->seed(DatabaseSeeder::class);

        // Request registration OTP first
        $otpReq = $this->postJson('/api/v1/public/pos/phone/request', [
            'phone' => '9876501234',
            'purpose' => 'register',
        ])->assertOk();
        $otpCode = (string) $otpReq->json('data.code');
        $this->assertSame(6, strlen($otpCode));

        // Register a new retail store directly from POS app with seed_demo = true
        $reg = $this->postJson('/api/v1/public/pos/register-tenant', [
            'business_name' => 'Fresh Basket Mart',
            'owner_name' => 'Meera Nair',
            'email' => 'meera@freshbasket.test',
            'phone' => '9876501234',
            'password' => 'RetailPass123!',
            'store_type' => 'grocery',
            'otp' => $otpCode,
            'seed_demo' => true,
            'device_name' => 'iPad Air POS',
        ]);

        $reg->assertCreated()
            ->assertJsonPath('data.seeded_demo_count', 6)
            ->assertJsonPath('data.must_change_password', false)
            ->assertJsonPath('data.user.email', 'meera@freshbasket.test')
            ->assertJsonPath('data.tenant.name', 'Fresh Basket Mart');

        $token = (string) $reg->json('data.token');
        $storeId = (string) $reg->json('data.active_store_id');
        $tenantId = (string) $reg->json('data.tenant.id');
        $userId = (string) $reg->json('data.user.id');

        $this->assertStringContainsString('|', $token);
        $this->assertNotEmpty($storeId);

        // Verify must_change_password = false and store_type persisted in stores.settings['operating_profile']
        $this->assertFalse((bool) DB::table('users')->where('id', $userId)->value('must_change_password'));
        $storeSettings = json_decode((string) DB::table('stores')->where('id', $storeId)->value('settings'), true);
        $this->assertSame('grocery', $storeSettings['operating_profile'] ?? null);

        // Verify 2 categories + 6 demo retail products + opening stock + 2-variant Whole Wheat
        $categories = DB::table('tenant_categories')->where('tenant_id', $tenantId)->pluck('name')->all();
        $this->assertCount(2, $categories);
        $this->assertContains('Beverages', $categories);
        $this->assertContains('Daily Essentials', $categories);

        $items = DB::table('store_items')->where('store_id', $storeId)->whereNull('deleted_at')->get();
        $this->assertCount(6, $items);
        $wheatVariants = $items->filter(fn ($i) => str_contains((string) $i->name_override, 'Whole Wheat'));
        $this->assertCount(2, $wheatVariants);
        $groupIds = $wheatVariants->map(fn ($i) => (json_decode((string) $i->details, true) ?: [])['variant_group_id'] ?? null)->unique()->filter()->values();
        $this->assertCount(1, $groupIds);

        // Verify every seeded item has opening stock > 0
        $stockedCount = DB::table('stock_balances')->where('store_id', $storeId)->where('on_hand', '>', 0)->count();
        $this->assertSame(6, $stockedCount);

        // Returned Sanctum token works immediately on /stores/{store}/pos-bootstrap (passes password.changed middleware!)
        $this->app['auth']->forgetGuards();
        $boot = $this->withHeader('Authorization', 'Bearer '.$token)
            ->getJson("/api/v1/stores/{$storeId}/pos-bootstrap");
        $boot->assertOk()
            ->assertJsonPath('data.store.id', $storeId)
            ->assertJsonPath('data.tenant.id', $tenantId)
            ->assertJsonCount(2, 'data.categories');

        // Calling POST /stores/{store}/demo-seed again is strictly idempotent (creates 0 duplicates)
        $reseed = $this->withHeader('Authorization', 'Bearer '.$token)
            ->postJson("/api/v1/stores/{$storeId}/demo-seed")
            ->assertCreated();
        $reseed->assertJsonPath('data.seeded_demo_count', 0)
            ->assertJsonPath('data.total_demo_products', 6);
        $this->assertSame(6, DB::table('store_items')->where('store_id', $storeId)->whereNull('deleted_at')->count());
    }

    public function test_2_pos_phone_otp_login_and_token_login_with_phone_e164(): void
    {
        $env = $this->seedMerchantAndOrganization();

        // 1. Request staff OTP via mobile number
        $req = $this->postJson('/api/v1/public/pos/phone/request', [
            'phone' => '9811223344',
            'purpose' => 'staff',
        ])->assertOk();
        $code = (string) $req->json('data.code');
        $this->assertSame(6, strlen($code));

        // 2. Verify staff OTP -> returns full tokenLogin payload with Sanctum token
        $verify = $this->postJson('/api/v1/public/pos/phone/verify', [
            'phone' => '+91 98112 23344',
            'code' => $code,
            'purpose' => 'staff',
            'device_name' => 'Android POS Phone',
        ])->assertOk();

        $verify->assertJsonPath('data.user.email', 'owner@apexretail.test')
            ->assertJsonPath('data.tenant.id', $env['tenant_id'])
            ->assertJsonPath('data.active_store_id', $env['store_id']);
        $otpToken = (string) $verify->json('data.token');
        $this->assertStringContainsString('|', $otpToken);

        // OTP is burned and cannot be reused
        $this->postJson('/api/v1/public/pos/phone/verify', [
            'phone' => '9811223344',
            'code' => $code,
            'purpose' => 'staff',
        ])->assertStatus(422);

        // Token works on pos-bootstrap
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$otpToken)
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-bootstrap")
            ->assertOk();

        // 3. Direct tokenLogin works with 10-digit phone, +91 E.164 phone, AND email!
        $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => '9811223344',
            'password' => 'StrongPass123!',
            'device_name' => 'Counter Phone 10d',
        ])->assertOk()->assertJsonPath('data.user.email', 'owner@apexretail.test');

        $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => '+919811223344',
            'password' => 'StrongPass123!',
            'device_name' => 'Counter Phone E164',
        ])->assertOk()->assertJsonPath('data.user.email', 'owner@apexretail.test');

        $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => 'owner@apexretail.test',
            'password' => 'StrongPass123!',
            'device_name' => 'Counter Email',
        ])->assertOk()->assertJsonPath('data.user.email', 'owner@apexretail.test');
    }

    public function test_3_strict_4_digit_pin_enforcement_and_unconfigured_kiosk_pin_unlock(): void
    {
        $env = $this->seedMerchantAndOrganization();
        $staffSession = ['tenant_id' => $env['tenant_id'], 'active_store_id' => $env['store_id']];

        // 1. Creating terminal with 6-digit PIN -> 422
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals", [
                'name' => 'Bad PIN Terminal',
                'kind' => 'pos',
                'pin' => '123456',
            ])->assertStatus(422);

        // Creating terminal with 4-digit PIN -> 201
        $okCreate = $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals", [
                'name' => 'Good PIN Terminal',
                'kind' => 'pos',
                'pin' => '4567',
            ])->assertCreated();
        $newTermId = (string) $okCreate->json('data.id');

        // setPin rejects 6-digit (422), accepts 4-digit (200)
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$newTermId}/pin", ['pin' => '123456'])
            ->assertStatus(422);
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$newTermId}/pin", ['pin' => '7890'])
            ->assertOk()
            ->assertJsonPath('data.has_pin', true);

        // verifyPin rejects 6-digit (422), accepts 4-digit (200)
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$newTermId}/verify-pin", ['pin' => '123456'])
            ->assertStatus(422);
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$newTermId}/verify-pin", ['pin' => '7890'])
            ->assertOk()
            ->assertJsonPath('data.verified', true);

        // staffPinLogin & verifyPosPin reject 6-digit (422), accept 4-digit (200)
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson('/api/v1/pos/staff-pin-login', ['pin' => '123456'])
            ->assertStatus(422);
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson('/api/v1/pos/staff-pin-login', ['pin' => '2468'])
            ->assertOk();

        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/pos/verify-pin", ['pin' => '123456'])
            ->assertStatus(422);
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/pos/verify-pin", ['pin' => '2468'])
            ->assertOk()
            ->assertJsonPath('data.verified', true);

        // Store Kiosk with NO PIN configured -> verifyAdminPin returns { verified: true, pin_configured: false }!
        $pairK = $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['kiosk_counter_id']}/pair", [])
            ->assertOk();
        $claimK = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairK->json('data.raw_code'),
            'device_name' => 'No-PIN Kiosk',
        ])->assertCreated();
        $kioskToken = (string) $claimK->json('data.token');

        $this->app['auth']->forgetGuards();
        // 6-digit PIN still rejected with 422!
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/admin/verify-pin', ['pin' => '123456'])
            ->assertStatus(422);
        // Empty or 4-digit PIN returns verified: true, pin_configured: false cleanly!
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/admin/verify-pin', ['pin' => '1111'])
            ->assertOk()
            ->assertJsonPath('data.verified', true)
            ->assertJsonPath('data.pin_configured', false);

        // Organization Kiosk strict 4-digit PIN + unconfigured PIN unlock
        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $orgSession = ['tenant_id' => $env['org_id']];
        $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->postJson('/api/v1/organization/kiosks', [
                'name' => 'Bad Hub Kiosk',
                'pin' => '123456',
            ])->assertStatus(422);

        $orgKioskRes = $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->postJson('/api/v1/organization/kiosks', [
                'name' => 'Open Lobby Hub Kiosk',
            ])->assertCreated();
        $orgKioskId = (string) $orgKioskRes->json('data.created_id');

        $rawOrgToken = 'orgksk_'.Str::random(48);
        DB::table('organization_kiosks')->where('id', $orgKioskId)->update([
            'status' => 'connected',
            'paired_at' => now(),
            'device_token_hash' => hash('sha256', $rawOrgToken),
        ]);

        $this->withHeader('Authorization', 'Bearer '.$rawOrgToken)
            ->postJson('/api/v1/org-kiosk/verify-pin', ['pin' => '123456'])
            ->assertStatus(422);

        $this->withHeader('Authorization', 'Bearer '.$rawOrgToken)
            ->postJson('/api/v1/org-kiosk/verify-pin', [])
            ->assertOk()
            ->assertJsonPath('data.verified', true)
            ->assertJsonPath('data.pin_configured', false);
    }

    public function test_4_terminal_health_telemetry_connection_history_and_app_vs_web_unpair(): void
    {
        $env = $this->seedMerchantAndOrganization();
        $staffSession = ['tenant_id' => $env['tenant_id'], 'active_store_id' => $env['store_id']];

        // Unit assertions for computeHealthStatus
        $this->assertSame('unpaired', TerminalHealthService::computeHealthStatus(false, null, null));
        $this->assertSame('online', TerminalHealthService::computeHealthStatus(true, now()->toIso8601String(), null));
        $this->assertSame('online', TerminalHealthService::computeHealthStatus(true, now()->subHour()->toIso8601String(), now()->subMinute()->toIso8601String()));
        $this->assertSame('idle', TerminalHealthService::computeHealthStatus(true, now()->subHour()->toIso8601String(), now()->subMinutes(8)->toIso8601String()));
        $this->assertSame('offline', TerminalHealthService::computeHealthStatus(true, now()->subHour()->toIso8601String(), now()->subMinutes(20)->toIso8601String()));

        // 1. Pair POS terminal via Direction-B (device code -> web pair -> device claim)
        $gen = $this->postJson('/api/v1/public/terminal-pairings')->assertOk();
        $code = (string) $gen->json('data.raw_code');
        $pollToken = (string) $gen->json('data.token');

        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['pos_counter_id']}/pair", [
                'code' => $code,
                'device_name' => 'Counter 1 Surface Pro',
            ])->assertOk();

        $claim = $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $code,
            'poll_token' => $pollToken,
            'device_name' => 'Counter 1 Surface Pro',
            'platform' => 'windows',
            'app_version' => '3.2.1',
        ])->assertOk();
        $posBearer = (string) $claim->json('data.token');

        // 2. Send POS terminal heartbeat -> updates last_seen_at, app_version, platform, printer_online, health_status = 'online'
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$posBearer)
            ->postJson("/api/v1/pos/terminals/{$env['pos_counter_id']}/heartbeat", [
                'app_version' => '3.2.2',
                'platform' => 'windows',
                'printer_online' => true,
            ])->assertOk()
            ->assertJsonPath('data.health_status', 'online');

        // Also verify sync-pulse touches last_seen_at for counter-scoped token
        $this->withHeader('Authorization', 'Bearer '.$posBearer)
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-sync-pulse")
            ->assertOk();

        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $healthOnline = $this->actingAs($env['owner'])->withSession($staffSession)
            ->getJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['pos_counter_id']}/health")
            ->assertOk();
        $healthOnline->assertJsonPath('data.terminal.health_status', 'online')
            ->assertJsonPath('data.terminal.app_version', '3.2.2')
            ->assertJsonPath('data.terminal.platform', 'windows')
            ->assertJsonPath('data.terminal.printer_online', true);
        $this->assertNotEmpty($healthOnline->json('data.terminal.last_seen_at'));

        // 3. App-side unpair -> sets disconnected_by = 'app', logs event, revokes token!
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$posBearer)
            ->postJson("/api/v1/pos/terminals/{$env['pos_counter_id']}/unpair-device", [
                'device_name' => 'Counter 1 Surface Pro',
                'reason' => 'Cashier logged out terminal',
            ])->assertOk()
            ->assertJsonPath('data.unpaired', true)
            ->assertJsonPath('data.disconnected_by', 'app');

        // Revoked POS token must fail with 401
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$posBearer)
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-bootstrap")
            ->assertStatus(401);

        $counterAfterAppUnpair = DB::table('counters')->where('id', $env['pos_counter_id'])->first();
        $this->assertSame('app', $counterAfterAppUnpair->disconnected_by);
        $this->assertSame('Counter 1 Surface Pro', $counterAfterAppUnpair->disconnected_by_name);
        $this->assertNotNull($counterAfterAppUnpair->disconnected_at);

        // 4. Re-pair via Web, then unpair via Web -> sets disconnected_by = 'web' & actor name!
        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['pos_counter_id']}/pair", [
                'code' => '777888',
                'device_name' => 'Replacement iPad',
            ])->assertOk();

        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['pos_counter_id']}/unpair")
            ->assertOk()
            ->assertJsonPath('data.unpaired', true);

        // Verify GET .../health returns full timeline + web disconnect metadata
        $healthAfterWeb = $this->actingAs($env['owner'])->withSession($staffSession)
            ->getJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['pos_counter_id']}/health")
            ->assertOk();

        $healthAfterWeb->assertJsonPath('data.terminal.health_status', 'unpaired')
            ->assertJsonPath('data.terminal.disconnected_by', 'web')
            ->assertJsonPath('data.terminal.disconnected_by_name', 'Kavya Owner');
        $this->assertNotEmpty($healthAfterWeb->json('data.terminal.disconnected_at'));

        $events = collect($healthAfterWeb->json('data.events'));
        $this->assertTrue($events->contains(fn ($e) => $e['event'] === 'paired' && $e['initiated_by'] === 'web'));
        $this->assertTrue($events->contains(fn ($e) => $e['event'] === 'paired' && $e['initiated_by'] === 'app'));
        $this->assertTrue($events->contains(fn ($e) => $e['event'] === 'unpaired' && $e['initiated_by'] === 'app'));
        $this->assertTrue($events->contains(fn ($e) => $e['event'] === 'unpaired' && $e['initiated_by'] === 'web' && $e['actor_name'] === 'Kavya Owner'));

        // 5. Store Kiosk heartbeat & app-side unpair (/kiosk/heartbeat + /kiosk/unpair)
        $pairK = $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['kiosk_counter_id']}/pair", [])
            ->assertOk();
        $claimK = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairK->json('data.raw_code'),
            'device_name' => 'Entrance Android Kiosk',
            'platform' => 'android',
            'app_version' => '2.1.0',
        ])->assertCreated();
        $kioskBearer = (string) $claimK->json('data.token');

        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$kioskBearer)
            ->postJson('/api/v1/kiosk/heartbeat', [
                'app_version' => '2.1.5',
                'platform' => 'android',
                'printer_online' => true,
            ])->assertOk()
            ->assertJsonPath('data.health_status', 'online');

        $kRow = DB::table('counters')->where('id', $env['kiosk_counter_id'])->first();
        $this->assertSame('2.1.5', $kRow->app_version);
        $this->assertSame('android', $kRow->platform);
        $this->assertEquals(1, (int) $kRow->printer_online);
        $this->assertNotNull($kRow->last_seen_at);

        $this->withHeader('Authorization', 'Bearer '.$kioskBearer)
            ->postJson('/api/v1/kiosk/unpair', ['device_name' => 'Entrance Android Kiosk'])
            ->assertOk()
            ->assertJsonPath('data.disconnected_by', 'app');

        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$kioskBearer)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertStatus(401);

        // 6. Org Hub Kiosk heartbeat, app-side unpair, & GET /organization/kiosks/{kioskId}/health
        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $orgSession = ['tenant_id' => $env['org_id']];
        $createdOrgK = $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->postJson('/api/v1/organization/kiosks', [
                'name' => 'West Atrium Kiosk',
                'pin' => '4321',
            ])->assertCreated();
        $orgKioskId = (string) $createdOrgK->json('data.created_id');

        $orgPairCode = $this->postJson('/api/v1/public/org-kiosk-pairings', [
            'device_name' => 'Atrium Stand 1',
            'app_version' => '4.0.0',
        ])->assertCreated();
        $orgCode = (string) $orgPairCode->json('data.code');
        $orgPoll = (string) $orgPairCode->json('data.poll_token');

        $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->postJson("/api/v1/organization/kiosks/{$orgKioskId}/pair", ['code' => $orgCode])
            ->assertOk();

        $orgClaimed = $this->postJson("/api/v1/public/org-kiosk-pairings/{$orgCode}/poll", ['poll_token' => $orgPoll])
            ->assertOk();
        $orgBearer = (string) $orgClaimed->json('data.token');

        $this->withHeader('Authorization', 'Bearer '.$orgBearer)
            ->postJson('/api/v1/org-kiosk/heartbeat', [
                'app_version' => '4.0.1',
                'platform' => 'android',
                'printer_online' => true,
            ])->assertOk()
            ->assertJsonPath('data.health_status', 'online');

        $this->withHeader('Authorization', 'Bearer '.$orgBearer)
            ->postJson('/api/v1/org-kiosk/unpair', ['device_name' => 'Atrium Stand 1'])
            ->assertOk()
            ->assertJsonPath('data.disconnected_by', 'app');

        $this->withHeader('Authorization', 'Bearer '.$orgBearer)
            ->getJson('/api/v1/org-kiosk/bootstrap')
            ->assertStatus(401);

        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $orgHealth = $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->getJson("/api/v1/organization/kiosks/{$orgKioskId}/health")
            ->assertOk();
        $orgHealth->assertJsonPath('data.kiosk.health_status', 'unpaired')
            ->assertJsonPath('data.kiosk.disconnected_by', 'app')
            ->assertJsonPath('data.kiosk.app_version', '4.0.1')
            ->assertJsonPath('data.kiosk.platform', 'android')
            ->assertJsonPath('data.kiosk.printer_online', true);
        $orgEvents = collect($orgHealth->json('data.events'));
        $this->assertTrue($orgEvents->contains(fn ($e) => $e['event'] === 'paired' && $e['initiated_by'] === 'web'));
        $this->assertTrue($orgEvents->contains(fn ($e) => $e['event'] === 'unpaired' && $e['initiated_by'] === 'app'));
    }

    public function test_5_unified_kiosk_pairing_staff_login_session_and_dynamic_theme_colors(): void
    {
        $env = $this->seedMerchantAndOrganization();
        $staffSession = ['tenant_id' => $env['tenant_id'], 'active_store_id' => $env['store_id']];
        $orgSession = ['tenant_id' => $env['org_id']];

        // A. Unified pairing -> Store Kiosk mode!
        $sessStore = $this->postJson('/api/v1/public/kiosk-unified/session', [
            'device_name' => 'Unified Tablet Store',
            'platform' => 'android',
            'app_version' => '2.5.0',
        ])->assertCreated();
        $storeCode = (string) $sessStore->json('data.raw_code');
        $storePoll = (string) $sessStore->json('data.poll_token');
        $this->assertSame(6, strlen($storeCode));
        $this->assertNotEmpty($sessStore->json('data.formatted_code'));

        // Poll before claim -> pending
        $this->postJson('/api/v1/public/kiosk-unified/poll', [
            'code' => $storeCode,
            'poll_token' => $storePoll,
        ])->assertOk()
            ->assertJsonPath('data.paired', false)
            ->assertJsonPath('data.status', 'pending');

        // Store Console claims the unified code on Store Kiosk
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['kiosk_counter_id']}/pair", [
                'code' => $storeCode,
            ])->assertOk();

        // Kiosk app polls unified endpoint -> pairs in 'store' mode & burns org half!
        $polledStore = $this->postJson('/api/v1/public/kiosk-unified/poll', [
            'code' => $storeCode,
            'poll_token' => $storePoll,
            'device_name' => 'Unified Tablet Store',
            'platform' => 'android',
            'app_version' => '2.5.0',
        ])->assertOk();
        $polledStore->assertJsonPath('data.paired', true)
            ->assertJsonPath('data.mode', 'store')
            ->assertJsonPath('data.terminal_id', $env['kiosk_counter_id']);
        $storeKioskToken = (string) $polledStore->json('data.token');

        // Update Store Kiosk dynamic theme colors & verify returned in /kiosk/bootstrap
        $this->actingAs($env['owner'])->withSession($staffSession)
            ->putJson("/api/v1/stores/{$env['store_id']}/kiosk-settings", [
                'primary_color' => '#2563eb',
                'secondary_color' => '#10b981',
                'allow_promo_code' => true,
                'require_customer_email' => true,
            ])->assertOk()
            ->assertJsonPath('data.kiosk_settings.primary_color', '#2563eb')
            ->assertJsonPath('data.kiosk_settings.accent_color', '#2563eb')
            ->assertJsonPath('data.kiosk_settings.secondary_color', '#10b981');

        $this->app['auth']->forgetGuards();
        $bootStore = $this->withHeader('Authorization', 'Bearer '.$storeKioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $bootStore->assertJsonPath('data.kiosk_settings.primary_color', '#2563eb')
            ->assertJsonPath('data.kiosk_settings.accent_color', '#2563eb')
            ->assertJsonPath('data.kiosk_settings.secondary_color', '#10b981')
            ->assertJsonPath('data.kiosk_settings.allow_promo_code', true)
            ->assertJsonPath('data.kiosk_settings.require_customer_email', true);

        // B. Unified pairing -> Organization Hub Kiosk mode!
        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $orgKioskRes = $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->postJson('/api/v1/organization/kiosks', [
                'name' => 'Central Food Court Hub',
            ])->assertCreated();
        $orgKioskId = (string) $orgKioskRes->json('data.created_id');

        $sessOrg = $this->postJson('/api/v1/public/kiosk-unified/session', [
            'device_name' => 'Unified Tablet Org',
            'platform' => 'android',
            'app_version' => '2.5.0',
        ])->assertCreated();
        $orgCode = (string) $sessOrg->json('data.raw_code');
        $orgPoll = (string) $sessOrg->json('data.poll_token');

        // Org Console claims the unified code
        $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->postJson("/api/v1/organization/kiosks/{$orgKioskId}/pair", [
                'code' => $orgCode,
            ])->assertOk();

        // Kiosk app polls unified endpoint -> pairs in 'organization' mode!
        $polledOrg = $this->postJson('/api/v1/public/kiosk-unified/poll', [
            'code' => $orgCode,
            'poll_token' => $orgPoll,
            'device_name' => 'Unified Tablet Org',
            'platform' => 'android',
            'app_version' => '2.5.0',
        ])->assertOk();
        $polledOrg->assertJsonPath('data.paired', true)
            ->assertJsonPath('data.mode', 'organization')
            ->assertJsonPath('data.kiosk_id', $orgKioskId)
            ->assertJsonPath('data.organization_id', $env['org_id']);
        $orgKioskToken = (string) $polledOrg->json('data.token');

        // Save Org Hub Kiosk dynamic theme colors & verify returned in /org-kiosk/bootstrap
        $this->actingAs($env['org_owner'])->withSession($orgSession)
            ->putJson('/api/v1/organization/kiosks/theme', [
                'primary_color' => '#7c3aed',
                'secondary_color' => '#059669',
            ])->assertOk()
            ->assertJsonPath('data.theme.primary_color', '#7c3aed')
            ->assertJsonPath('data.theme.secondary_color', '#059669');

        $bootOrg = $this->withHeader('Authorization', 'Bearer '.$orgKioskToken)
            ->getJson('/api/v1/org-kiosk/bootstrap')
            ->assertOk();
        $bootOrg->assertJsonPath('data.organization.primary_color', '#7c3aed')
            ->assertJsonPath('data.organization.secondary_color', '#059669')
            ->assertJsonPath('data.theme.primary_color', '#7c3aed')
            ->assertJsonPath('data.theme.secondary_color', '#059669');

        // C. Unified Claim endpoint (enter Console-generated code) -> Store mode
        $this->flushHeaders();
        $this->app['auth']->forgetGuards();
        $genStoreCode = $this->actingAs($env['owner'])->withSession($staffSession)
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['kiosk_counter_id']}/pair", [])
            ->assertOk();
        $claimedUnified = $this->postJson('/api/v1/public/kiosk-unified/claim', [
            'code' => (string) $genStoreCode->json('data.raw_code'),
            'device_name' => 'Unified Claim Store Kiosk',
            'platform' => 'android',
        ])->assertCreated();
        $claimedUnified->assertJsonPath('data.mode', 'store')
            ->assertJsonPath('data.terminal_id', $env['kiosk_counter_id']);

        // D. Optional Kiosk Staff Login Session (auto-creates K1 when no kiosk exists!)
        DB::table('counters')->where('store_id', $env['store_id'])->where('kind', 'kiosk')->delete();
        $staffTokenRes = $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => 'owner@apexretail.test',
            'password' => 'StrongPass123!',
            'device_name' => 'Kiosk Staff Auth',
        ])->assertOk();
        $staffBearer = (string) $staffTokenRes->json('data.token');

        $this->app['auth']->forgetGuards();
        $kioskSessionRes = $this->withHeader('Authorization', 'Bearer '.$staffBearer)
            ->postJson("/api/v1/stores/{$env['store_id']}/kiosk-login-session", [
                'device_name' => 'Staff Activated Kiosk',
                'platform' => 'android',
                'app_version' => '2.5.0',
            ])->assertOk();

        $kioskSessionRes->assertJsonPath('data.mode', 'store')
            ->assertJsonPath('data.store_id', $env['store_id'])
            ->assertJsonPath('data.store_name', 'Apex Flagship')
            ->assertJsonPath('data.terminal_code', 'K1');
        $staffMintedKioskToken = (string) $kioskSessionRes->json('data.token');
        $autoCreatedKioskId = (string) $kioskSessionRes->json('data.terminal_id');

        // Verify connection event logged with reason 'Staff account login'
        $this->assertDatabaseHas('terminal_connection_events', [
            'tenant_id' => $env['tenant_id'],
            'terminal_id' => $autoCreatedKioskId,
            'terminal_type' => 'kiosk',
            'event' => 'paired',
            'initiated_by' => 'app',
            'reason' => 'Staff account login',
        ]);

        // Minted kiosk token works immediately on GET /api/v1/kiosk/bootstrap
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$staffMintedKioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk()
            ->assertJsonPath('data.terminal.id', $autoCreatedKioskId);
    }
}
