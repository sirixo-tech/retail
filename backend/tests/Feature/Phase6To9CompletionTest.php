<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Models\TimeSlot;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use Carbon\Carbon;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase6To9CompletionTest extends TestCase
{
    use RefreshDatabase;

    private function bootstrapTenant(string $slug = 'phase6-mart'): array
    {
        $this->seed(DatabaseSeeder::class);
        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Phase6 Mart',
            'owner_name' => 'Phase6 Owner',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);
        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        return [$tenant, $store, $owner->fresh()];
    }

    public function test_time_slots_normalize_int_days_channels_and_union_overlap(): void
    {
        [$tenant, $store] = $this->bootstrapTenant('ts-test');
        $catA = (string) Str::uuid7();
        $catB = (string) Str::uuid7();

        // Slot 1: Morning 06:00 - 12:00 using integer days [0..6] and 'storefront' channel alias
        TimeSlot::create([
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'name' => 'Morning',
            'start_time' => '06:00',
            'end_time' => '12:00',
            'days_of_week' => [0, 1, 2, 3, 4, 5, 6],
            'channels' => ['pos', 'storefront'],
            'category_ids' => [$catA],
            'is_active' => true,
        ]);

        // Slot 2: Evening 17:00 - 22:00 covering BOTH catA and catB
        TimeSlot::create([
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'name' => 'Evening',
            'start_time' => '17:00',
            'end_time' => '22:00',
            'days_of_week' => ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
            'channels' => ['pos', 'online'],
            'category_ids' => [$catA, $catB],
            'is_active' => true,
        ]);

        // At 09:00 IST: Morning is open => catA is ALLOWED (even though Evening is closed!), catB is BLOCKED
        $morningTime = Carbon::create(2026, 12, 8, 9, 0, 0, 'Asia/Kolkata');
        $eval = TimeSlot::evaluateRestrictions((string) $tenant->id, (string) $store->id, 'online', $morningTime);
        $this->assertNotContains($catA, $eval['blocked_category_ids']);
        $this->assertContains($catB, $eval['blocked_category_ids']);
        $this->assertContains('Morning', $eval['active_slot_names']);

        // Public store slug endpoint resolves store & tenant properly
        $pub = $this->getJson("/api/v1/public/stores/{$store->public_slug}/time-slot-restrictions?channel=online");
        $pub->assertStatus(200);
        $pub->assertJsonStructure(['data' => ['blocked_category_ids', 'active_slot_names']]);
    }

    public function test_supplier_permissions_persist_cleanly_without_db_crash(): void
    {
        [$tenant, $store, $owner] = $this->bootstrapTenant('sup-perm');
        $session = ['tenant_id' => $tenant->id, 'active_store_id' => $store->id];

        $supplierUser = User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Vendor One',
            'email' => 'vendor1@sup-perm.test',
            'password' => Hash::make('VendorPass123!'),
            'status' => 'active',
        ]);
        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $tenant->id,
            'user_id' => $supplierUser->id,
            'name' => 'Vendor One Pvt Ltd',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $put = $this->actingAs($owner)->withSession($session)
            ->putJson("/api/v1/suppliers/{$supplierId}/permissions", [
                'permissions' => ['supplier.dashboard', 'supplier.orders'],
            ]);
        $put->assertStatus(200);
        $this->assertSame(['supplier.dashboard', 'supplier.orders'], $put->json('data.permissions'));

        $get = $this->actingAs($owner)->withSession($session)
            ->getJson("/api/v1/suppliers/{$supplierId}/permissions");
        $get->assertStatus(200);
        $this->assertSame(['supplier.dashboard', 'supplier.orders'], $get->json('data.permissions'));
    }

    public function test_pos_reports_api_reconciles_and_has_no_dine_in_channel(): void
    {
        [$tenant, $store, $owner] = $this->bootstrapTenant('pos-rep');
        $session = ['tenant_id' => $tenant->id, 'active_store_id' => $store->id];

        $counterId = DB::table('counters')->where('store_id', $store->id)->value('id');
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => $counterId,
            'client_uuid' => (string) Str::uuid7(),
            'number' => 'POS-20261208-00001',
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 10000,
            'discount_paise' => 0,
            'cgst_paise' => 900,
            'sgst_paise' => 900,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'round_off_paise' => 0,
            'total_paise' => 11800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleId,
            'method' => 'upi',
            'amount_paise' => 11800,
            'change_paise' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Sales Summary reconciles to exact paise
        $sum = $this->actingAs($owner)->withSession($session)
            ->getJson("/api/v1/pos/reports/sales-summary?store_id={$store->id}");
        $sum->assertStatus(200);
        $this->assertSame(1, $sum->json('data.report.bills_count'));
        $this->assertSame(11800, $sum->json('data.report.gross_sales_paise'));
        $this->assertSame(1800, $sum->json('data.report.tax_paise'));

        // Sales Channel contains retail-only channels (zero Dine-in)
        $chan = $this->actingAs($owner)->withSession($session)
            ->getJson("/api/v1/pos/reports/sales-channel?store_id={$store->id}");
        $chan->assertStatus(200);
        $channelNames = array_column($chan->json('data.report.channels'), 'channel');
        $this->assertContains('POS Counter', $channelNames);
        $this->assertContains('Online Store', $channelNames);
        $this->assertNotContains('Dine in', $channelNames);
        $this->assertNotContains('Dine-in', $channelNames);
    }

    public function test_live_openapi_spec_covers_registered_api_routes(): void
    {
        $this->seed();
        // Public unauthenticated OpenAPI route was removed (W3.2) so internal platform routes never leak
        $this->getJson('/api/v1/public/docs/openapi.json')->assertStatus(404);

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->getJson('/api/v1/platform/docs/openapi.json');
        $res->assertStatus(200);
        $this->assertSame('3.1.0', $res->json('openapi'));
        $this->assertGreaterThan(300, (int) $res->json('x-total-endpoints'));
        $this->assertArrayHasKey('/api/v1/pos/reports/{type}', $res->json('paths'));
        $this->assertArrayHasKey('/api/v1/platform/roles', $res->json('paths'));
        $this->assertArrayHasKey('/api/v1/push/tokens', $res->json('paths'));
    }

    public function test_push_device_token_registration_and_campaign_dispatch(): void
    {
        $adminRoleId = DB::table('platform_roles')->where('slug', 'platform-admin')->value('id');
        $admin = User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'name' => 'Push Admin',
            'email' => 'push-admin@selfx.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
            'platform_role_id' => $adminRoleId,
        ]);

        $this->actingAs($admin)->postJson('/api/v1/push/tokens', [
            'token' => 'fcm_device_token_1234567890abcdef',
            'platform' => 'android',
            'topics' => ['all', 'orders'],
        ])->assertStatus(201);

        // FLOW-13: Dispatch without Firebase Service Account JSON must fail cleanly (no fake 'sent' stub)
        $this->actingAs($admin)->postJson('/api/v1/platform/push-notifications/campaigns', [
            'title' => 'Unconfigured Blast',
            'body' => 'Should be rejected.',
            'target_platform' => 'android',
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'push.not_configured');

        // Configure valid ephemeral RSA Firebase Service Account & verify real OAuth2 + FCM HTTP v1 dispatch
        $rsaKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $privateKeyPem = '';
        openssl_pkey_export($rsaKey, $privateKeyPem);

        $this->actingAs($admin)->putJson('/api/v1/platform/push-notifications', [
            'project_id' => 'selfx-retail',
            'service_account_json' => json_encode([
                'type' => 'service_account',
                'project_id' => 'selfx-retail',
                'private_key' => $privateKeyPem,
                'client_email' => 'firebase-adminsdk@selfx-retail.iam.gserviceaccount.com',
            ]),
        ])->assertOk();

        Http::fake([
            'oauth2.googleapis.com/token' => Http::response([
                'access_token' => 'ya29.test_campaign_token',
                'expires_in' => 3600,
                'token_type' => 'Bearer',
            ], 200),
            'fcm.googleapis.com/*' => Http::response([
                'name' => 'projects/selfx-retail/messages/msg-123',
            ], 200),
        ]);

        $camp = $this->actingAs($admin)->postJson('/api/v1/platform/push-notifications/campaigns', [
            'title' => 'Flash Sale Live',
            'body' => 'Save 20% across stores today.',
            'target_platform' => 'android',
        ])->assertStatus(201);

        $this->assertSame(1, (int) $camp->json('data.sent_count'));
    }
}
