<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use Database\Seeders\StagingSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase8AuditClosureAndHardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_pay_at_store_is_removed_from_provisioning_gateways_and_checkout(): void
    {
        $this->seed(StagingSeeder::class);

        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $store = DB::table('stores')->where('tenant_id', $tenant->id)->whereNull('warehouse_type')->first();
        $this->assertNotNull($store);
        $owner = User::query()->where('email', 'owner@staging-mart.test')->firstOrFail();

        // Provisioned gateways never contain pay_at_store
        $this->assertFalse(
            DB::table('payment_gateways')->where('store_id', $store->id)->where('provider', 'pay_at_store')->exists(),
        );

        // Updating pay_at_store gateway is rejected with 422
        $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store->id])
            ->putJson('/api/v1/gateways/pay_at_store', [
                'status' => 'active',
                'mode' => 'live',
            ])
            ->assertStatus(422);

        // Enable storefront on tenant so public checkout runs payment validation
        $settings = is_array($tenant->settings) ? $tenant->settings : [];
        $settings['profile'] = array_merge($settings['profile'] ?? [], ['ecommerce_enabled' => true]);
        $tenant->update(['settings' => $settings]);

        $itemId = (string) DB::table('store_items')->where('store_id', $store->id)->value('id');
        $this->assertNotEmpty($itemId);

        // Public checkout rejects pay_at_store with 422
        $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Asha Rao',
            'customer_phone' => '9876543210',
            'fulfillment' => 'delivery',
            'payment_method' => 'pay_at_store',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertStatus(422);

        // Public checkout rejects store pickup with 422 (online storefront is delivery-only)
        $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Asha Rao',
            'customer_phone' => '9876543210',
            'fulfillment' => 'pickup',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertStatus(422);
    }

    public function test_stop_impersonation_redirects_to_superadmin_stores_page(): void
    {
        $this->seed(StagingSeeder::class);

        $platformAdmin = User::query()->where('kind', 'platform')->firstOrFail();
        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();

        $start = $this->actingAs($platformAdmin)
            ->postJson("/api/v1/platform/tenants/{$tenant->id}/impersonate", [
                'reason' => 'Testing impersonation exit redirect',
            ])
            ->assertOk();

        $code = (string) ($start->json('data.code') ?? $start->json('data.ticket') ?? '');
        $this->assertNotEmpty($code);

        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $code])->assertOk();

        $stop = $this->postJson('/api/v1/auth/impersonation/stop')
            ->assertOk();

        $stop->assertJsonPath('data.redirect_to', '/superadmin/tenants');
    }

    public function test_overselling_is_strictly_blocked_on_pos_and_online_store(): void
    {
        $this->seed(StagingSeeder::class);

        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $store = DB::table('stores')->where('tenant_id', $tenant->id)->whereNull('warehouse_type')->first();
        $this->assertNotNull($store);
        $owner = User::query()->where('email', 'owner@staging-mart.test')->firstOrFail();

        $itemId = (string) DB::table('store_items')
            ->where('store_id', $store->id)
            ->where('sku', 'STG-APPLE-KG')
            ->value('id');
        $this->assertNotEmpty($itemId);

        // Enable storefront for online store test
        $settings = is_array($tenant->settings) ? $tenant->settings : [];
        $settings['profile'] = array_merge($settings['profile'] ?? [], ['ecommerce_enabled' => true]);
        $tenant->update(['settings' => $settings]);

        // Pin stock to exactly 2 units on hand
        DB::table('stock_balances')
            ->where('store_item_id', $itemId)
            ->update(['on_hand' => 2, 'reserved' => 0]);

        $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store->id])
            ->postJson("/api/v1/stores/{$store->id}/shifts/open", ['opening_cash_paise' => 10000])
            ->assertCreated();

        // POS sale attempting to sell 3 units with oversell: true MUST fail with 409
        $sellRes = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store->id])
            ->withHeader('Idempotency-Key', 'oversell-test-1')
            ->postJson("/api/v1/stores/{$store->id}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 500000,
                'oversell' => true,
                'lines' => [['store_item_id' => $itemId, 'qty' => 3]],
            ]);
        $sellRes->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.insufficient_stock');

        // Ensure COD gateway is active for online checkout
        DB::table('payment_gateways')->updateOrInsert(
            ['store_id' => $store->id, 'provider' => 'cod', 'mode' => 'live'],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'status' => 'active',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );

        // Online checkout reserving 2 units succeeds -> sellable stock becomes 0
        $this->withoutHeader('Idempotency-Key')
            ->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
                'customer_name' => 'Rohan Mehta',
                'customer_phone' => '9876500111',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
            ])->assertCreated();

        // Public items API now reports on_hand = 0 and in_stock = false (reserved subtracted!)
        $pubItems = $this->getJson("/api/v1/public/stores/{$store->public_slug}/items")->assertOk();
        $row = collect($pubItems->json('data'))->firstWhere('id', $itemId);
        $this->assertNotNull($row);
        $this->assertEqualsWithDelta(0, (float) $row['on_hand'], 0.001);
        $this->assertFalse((bool) $row['in_stock']);

        // Second customer trying to order 1 more unit is strictly blocked (cannot oversell)
        $oversellOnline = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Priya Nair',
            'customer_phone' => '9876500222',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ]);
        $this->assertContains($oversellOnline->getStatusCode(), [409, 422]);
        $this->assertContains($oversellOnline->json('error.code'), ['conflict.insufficient_stock', 'validation.failed']);
    }

    public function test_google_login_one_tap_config_customer_session_and_takeover_protection(): void
    {
        $this->seed(StagingSeeder::class);

        $platformAdmin = User::query()->where('kind', 'platform')->firstOrFail();
        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $store = DB::table('stores')->where('tenant_id', $tenant->id)->whereNull('warehouse_type')->first();
        $this->assertNotNull($store);

        // 1. Save Google Login + One Tap config from Super Admin
        $this->actingAs($platformAdmin)
            ->putJson('/api/v1/platform/google-auth', [
                'web_client_id' => '1234567890-web.apps.googleusercontent.com',
                'staff_web_client_id' => '1234567890-staff.apps.googleusercontent.com',
                'enable_customers' => true,
                'one_tap_enabled' => true,
                'enable_staff' => true,
            ])
            ->assertOk()
            ->assertJsonPath('data.one_tap_enabled', true);

        // 2. Public config exposes One Tap & distinct staff client ID
        $this->getJson('/api/v1/public/auth/google-config')
            ->assertOk()
            ->assertJsonPath('data.enabled_for_customers', true)
            ->assertJsonPath('data.one_tap_enabled', true)
            ->assertJsonPath('data.enabled_for_staff', true)
            ->assertJsonPath('data.web_client_id', '1234567890-web.apps.googleusercontent.com')
            ->assertJsonPath('data.staff_web_client_id', '1234567890-staff.apps.googleusercontent.com');

        // 3. Customer Google sign-in creates/links customer + returns real HMAC session token
        Http::fake([
            'https://oauth2.googleapis.com/tokeninfo*' => Http::sequence()
                ->push([
                    'aud' => '1234567890-web.apps.googleusercontent.com',
                    'iss' => 'https://accounts.google.com',
                    'exp' => (string) (time() + 3600),
                    'email_verified' => 'true',
                    'email' => 'shopper@example.com',
                    'sub' => 'google-sub-001',
                    'name' => 'Maya Kapoor',
                ], 200)
                ->push([
                    'aud' => '1234567890-web.apps.googleusercontent.com',
                    'iss' => 'https://accounts.google.com',
                    'exp' => (string) (time() + 3600),
                    'email_verified' => 'true',
                    'email' => 'shopper@example.com',
                    'sub' => 'google-sub-DIFFERENT',
                    'name' => 'Attacker',
                ], 200)
                ->push([
                    'aud' => '1234567890-staff.apps.googleusercontent.com',
                    'iss' => 'https://accounts.google.com',
                    'exp' => (string) (time() + 3600),
                    'email_verified' => 'true',
                    'email' => 'owner@staging-mart.test',
                    'sub' => 'google-sub-owner',
                    'name' => 'Staging Owner',
                ], 200),
        ]);

        $custRes = $this->postJson('/api/v1/auth/google/verify', [
            'id_token' => str_repeat('a', 40),
            'scope' => 'customer',
            'store_slug' => $store->public_slug,
        ])->assertOk();

        $custRes->assertJsonPath('data.verified', true)
            ->assertJsonPath('data.email', 'shopper@example.com');
        $this->assertNotEmpty($custRes->json('data.customer_session_token'));
        $this->assertSame(
            'google-sub-001',
            DB::table('customers')->where('tenant_id', $tenant->id)->where('email', 'shopper@example.com')->value('google_sub'),
        );

        // 4. Different Google sub trying to claim same email is blocked (403 account takeover protection)
        $this->postJson('/api/v1/auth/google/verify', [
            'id_token' => str_repeat('b', 40),
            'scope' => 'customer',
            'store_slug' => $store->public_slug,
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.google_mismatch');

        // 5. Staff Google sign-in succeeds through LoginUser::loginVerified
        $staffRes = $this->postJson('/api/v1/auth/google/verify', [
            'id_token' => str_repeat('c', 40),
            'scope' => 'staff',
        ])->assertOk();

        $staffRes->assertJsonPath('data.user.email', 'owner@staging-mart.test');
    }

    public function test_pos_discount_requires_pos_discount_permission(): void
    {
        $this->seed(StagingSeeder::class);

        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $store = DB::table('stores')->where('tenant_id', $tenant->id)->whereNull('warehouse_type')->first();
        $this->assertNotNull($store);
        $owner = User::query()->where('email', 'owner@staging-mart.test')->firstOrFail();

        // Create a cashier role with pos.sell ONLY (no pos.discount)
        $roleId = (string) Str::uuid7();
        DB::table('roles')->insert([
            'id' => $roleId,
            'tenant_id' => $tenant->id,
            'name' => 'restricted_cashier',
            'guard_name' => 'web',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $cashier = User::query()->create([
            'tenant_id' => $tenant->id,
            'kind' => 'staff',
            'name' => 'No Discount Cashier',
            'email' => 'nodiscount@staging-mart.test',
            'password' => bcrypt('Pass@12345'),
            'status' => 'active',
        ]);
        $cashierId = (string) $cashier->id;
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'user_id' => $cashierId,
            'display_name' => 'No Discount Cashier',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $roleId,
            'model_type' => User::class,
            'model_id' => $cashierId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
        ]);

        $itemId = (string) DB::table('store_items')->where('store_id', $store->id)->value('id');
        DB::table('stock_balances')->where('store_item_id', $itemId)->update(['on_hand' => 10, 'reserved' => 0]);

        $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store->id])
            ->postJson("/api/v1/stores/{$store->id}/shifts/open", ['opening_cash_paise' => 10000])
            ->assertCreated();

        // Cashier without pos.discount gets 403 when applying discount_paise > 0
        $this->actingAs($cashier)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store->id])
            ->postJson("/api/v1/stores/{$store->id}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 50000,
                'discount_paise' => 500,
                'discount_reason' => 'Promo',
                'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');
    }
}
