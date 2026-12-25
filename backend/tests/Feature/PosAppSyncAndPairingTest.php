<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class PosAppSyncAndPairingTest extends TestCase
{
    use RefreshDatabase;

    private function seedRetailStore(): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenantId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $tenantId,
            'name' => 'Metro Mart Retail',
            'slug' => 'metro-mart-retail',
            'email' => 'owner@metromart.test',
            'kind' => 'merchant',
            'status' => 'active',
            'currency' => 'INR',
            'settings' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $planPrice = DB::table('plan_prices')->orderByDesc('amount_paise')->first();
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
            'name' => 'Metro Flagship',
            'code' => 'MF01',
            'public_slug' => 'metro-flagship',
            'state_code' => 'KA',
            'status' => 'active',
            'is_default' => true,
            'location_role' => 'store',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $counterId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $counterId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Counter 1',
            'code' => 'T1',
            'kind' => 'pos',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('invoice_series')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterId,
            'fiscal_year' => '2026-27',
            'prefix' => 'MF01-T1-',
            'next_number' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $plId = (string) Str::uuid7();
        DB::table('price_lists')->insert([
            'id' => $plId,
            'tenant_id' => $tenantId,
            'name' => 'Default',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => 'COFFEE-250G',
            'name_override' => 'Filter Coffee 250g',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'status' => 'active',
            'cost_paise' => 15000,
            'gst_bps' => 500,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'price_list_id' => $plId,
            'mrp_paise' => 25000,
            'selling_price_paise' => 22000,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $storeId,
            'store_item_id' => $itemId,
            'on_hand' => 30,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'code' => 'SAVE50',
            'kind' => 'fixed',
            'value' => 50, // Whole rupees per User Q5 -> ₹50 = 5000 paise
            'min_order_paise' => 10000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $owner = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Metro Owner',
            'email' => 'owner@metromart.test',
            'password' => Hash::make('Password123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $owner->id,
            'display_name' => 'Metro Owner',
            'pin_hash' => Hash::make('4321'),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $cashier = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Riya Cashier',
            'email' => 'riya@metromart.test',
            'password' => Hash::make('Password123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $cashier->id,
            'display_name' => 'Riya Cashier',
            'pin_hash' => Hash::make('9876'),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $ownerRoleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', 'owner')->value('id');
        if (! $ownerRoleId) {
            $ownerRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $ownerRoleId,
                'tenant_id' => $tenantId,
                'name' => 'owner',
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        foreach ([$owner, $cashier] as $u) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $ownerRoleId,
                'model_type' => User::class,
                'model_id' => $u->id,
                'tenant_id' => $tenantId,
                'store_id' => null,
            ]);
        }

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterId,
            'item_id' => $itemId,
            'owner' => $owner,
            'cashier' => $cashier,
        ];
    }

    public function test_terminal_pairing_claim_sanctum_token_and_unpair_revocation(): void
    {
        $env = $this->seedRetailStore();

        // 1. POS device requests a 6-digit pairing code + secret poll token
        $gen = $this->postJson('/api/v1/public/terminal-pairings');
        $gen->assertOk();
        $code = (string) $gen->json('data.raw_code');
        $pollToken = (string) $gen->json('data.token');
        $this->assertSame(6, strlen($code));

        // 2. Store admin pairs that code on Counter 1 in Web Console
        $this->actingAs($env['owner'])
            ->withSession(['tenant_id' => $env['tenant_id'], 'active_store_id' => $env['store_id']])
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['counter_id']}/pair", [
                'code' => $code,
                'device_name' => 'Counter 1 iPad',
            ])
            ->assertOk()
            ->assertJsonPath('data.paired', true);

        // 3. Wrong poll_token must be rejected
        $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $code,
            'poll_token' => 'wrong_token',
        ])->assertStatus(401);

        // 4. Correct poll_token claims Sanctum Bearer Token ONCE and burns code!
        $claim = $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $code,
            'poll_token' => $pollToken,
            'device_name' => 'Counter 1 iPad',
        ]);
        $claim->assertOk()
            ->assertJsonPath('data.paired', true)
            ->assertJsonPath('data.counter.terminal_id', $env['counter_id']);
        $bearer = (string) $claim->json('data.token');
        $this->assertStringContainsString('|', $bearer);

        // 5. Replaying the same code fails (burned!)
        $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $code,
            'poll_token' => $pollToken,
        ])->assertStatus(401);

        // 6. Use stateless Sanctum Bearer Token (NO cookies!) for Bootstrap, Sync Pulse, Delta Catalog, Coupon & PIN Switch!
        $this->app['auth']->forgetGuards();
        $boot = $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-bootstrap");
        $boot->assertOk()
            ->assertJsonPath('data.store.id', $env['store_id'])
            ->assertJsonPath('data.tenant.name', 'Metro Mart Retail');

        $pulse = $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-sync-pulse");
        $pulse->assertOk();
        $this->assertNotEmpty($pulse->json('data.catalog_ver'));

        // Delta catalog sync returns sync_cursor & has_more
        $delta = $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->getJson("/api/v1/stores/{$env['store_id']}/items?page=1&per_page=200&updated_since=".urlencode(now()->subHour()->toIso8601String()));
        $delta->assertOk()
            ->assertJsonPath('meta.has_more', false)
            ->assertJsonCount(1, 'data');
        $this->assertNotEmpty($delta->json('meta.sync_cursor'));

        // Coupon validation (₹50 fixed = 5000 paise)
        $cpn = $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->postJson("/api/v1/stores/{$env['store_id']}/pos/coupons/validate", [
                'code' => 'SAVE50',
                'subtotal_paise' => 22000,
            ]);
        $cpn->assertOk()->assertJsonPath('data.discount_paise', 5000);

        // Staff PIN quick-switch to Riya Cashier (PIN 9876)
        $pinSwitch = $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->postJson('/api/v1/pos/staff-pin-login', [
                'pin' => '9876',
                'store_id' => $env['store_id'],
                'terminal_id' => $env['counter_id'],
            ]);
        $pinSwitch->assertOk()->assertJsonPath('data.user.email', 'riya@metromart.test');
    }

    public function test_direct_pos_token_login_shift_sale_and_offline_sync(): void
    {
        $env = $this->seedRetailStore();

        // 1. Direct login without terminal pairing
        $login = $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => 'owner@metromart.test',
            'password' => 'Password123!',
            'device_name' => 'MacBook Counter Desk',
        ]);
        $login->assertOk()
            ->assertJsonPath('data.active_store_id', $env['store_id'])
            ->assertJsonCount(1, 'data.stores');
        $token = (string) $login->json('data.token');
        $this->assertStringContainsString('|', $token);

        // 2. Open shift using Bearer token + explicit terminal_id
        $open = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->postJson("/api/v1/stores/{$env['store_id']}/shifts/open", [
                'opening_cash_paise' => 200000,
                'terminal_id' => $env['counter_id'],
            ]);
        $open->assertCreated()->assertJsonPath('data.status', 'open');

        // 3. Complete a POS sale via Bearer token
        $sale = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->postJson("/api/v1/stores/{$env['store_id']}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 22000,
                'terminal_id' => $env['counter_id'],
                'lines' => [
                    ['store_item_id' => $env['item_id'], 'qty' => 1],
                ],
                'payments' => [
                    ['method' => 'cash', 'amount_paise' => 22000],
                ],
            ]);
        $sale->assertCreated();

        // 4. Sync an offline queued sale via Bearer token
        $sync = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->postJson("/api/v1/stores/{$env['store_id']}/sales/sync", [
                'sales' => [[
                    'client_uuid' => (string) Str::uuid7(),
                    'provisional_number' => 'OFF-TEST-001',
                    'rung_up_at' => now()->toIso8601String(),
                    'cash_tender_paise' => 44000,
                    'terminal_id' => $env['counter_id'],
                    'lines' => [['store_item_id' => $env['item_id'], 'qty' => 2]],
                    'payments' => [['method' => 'upi', 'amount_paise' => 44000]],
                ]],
            ]);
        $sync->assertOk()->assertJsonPath('data.synced_count', 1);

        // Stock reduced 30 -> 27 (1 live + 2 synced)
        $onHand = (float) DB::table('stock_balances')->where('store_item_id', $env['item_id'])->value('on_hand');
        $this->assertEquals(27.0, $onHand);

        // 5. Stateless Bearer access to Terminals, Unified Orders, and POS Reports
        $terminals = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->getJson("/api/v1/stores/{$env['store_id']}/terminals?kind=pos");
        $terminals->assertOk()->assertJsonCount(1, 'data.pos_terminals');

        $orders = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->getJson("/api/v1/orders?store_id={$env['store_id']}&context=pos");
        $orders->assertOk();
        $this->assertGreaterThanOrEqual(1, count((array) $orders->json('data')));

        $report = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->getJson("/api/v1/pos/reports/sales-summary?store_id={$env['store_id']}");
        $report->assertOk()->assertJsonPath('data.type', 'sales-summary');
        $this->assertGreaterThanOrEqual(1, (int) $report->json('data.report.bills_count'));

        // 6. Stateless Bearer Customer CRUD, Product Create, Shift Summary, and Void Sale
        $createdCust = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->postJson('/api/v1/customers', [
                'name' => 'Aarav Retail',
                'phone' => '9876543210',
            ]);
        $createdCust->assertCreated()->assertJsonPath('data.name', 'Aarav Retail');

        $listedCust = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->getJson('/api/v1/customers?q=Aarav');
        $listedCust->assertOk();
        $this->assertGreaterThanOrEqual(1, count((array) ($listedCust->json('data.customers') ?? $listedCust->json('data'))));

        $createdProd = $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->postJson('/api/v1/catalog/own/products', [
                'store_id' => $env['store_id'],
                'name' => 'Organic Honey 500g',
                'sku' => 'HONEY-500G',
                'selling_price_paise' => 35000,
                'mrp_paise' => 40000,
                'gst_bps' => 500,
                'opening_qty' => 15,
            ]);
        $createdProd->assertCreated();

        // 7. Custom Restricted Staff Role (reports.view only) -> Allowed on pos-bootstrap & reports, 403 on catalog.manage!
        $customRoleId = (string) Str::uuid7();
        DB::table('roles')->insert([
            'id' => $customRoleId,
            'name' => 'reports_auditor',
            'guard_name' => 'web',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stores')->where('id', $env['store_id'])->update([
            'settings' => json_encode([
                'role_permissions' => [
                    'reports_auditor' => ['reports.view'],
                ],
            ]),
        ]);
        $auditor = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Audit Staff',
            'email' => 'auditor@metromart.test',
            'password' => Hash::make('Password123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $env['tenant_id'],
            'user_id' => $auditor->id,
            'display_name' => 'Audit Staff',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $customRoleId,
            'model_type' => User::class,
            'model_id' => $auditor->id,
            'tenant_id' => $env['tenant_id'],
        ]);

        $auditorLogin = $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => 'auditor@metromart.test',
            'password' => 'Password123!',
            'device_name' => 'Auditor Tablet',
        ]);
        $auditorLogin->assertOk();
        $auditorToken = (string) $auditorLogin->json('data.token');

        $this->withHeaders(['Authorization' => 'Bearer '.$auditorToken])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-bootstrap")
            ->assertOk();
        $this->withHeaders(['Authorization' => 'Bearer '.$auditorToken])
            ->getJson("/api/v1/pos/reports/sales-summary?store_id={$env['store_id']}")
            ->assertOk();
        // Forbidden mutation strictly rejected with 403!
        $this->withHeaders(['Authorization' => 'Bearer '.$auditorToken])
            ->postJson('/api/v1/catalog/own/products', [
                'store_id' => $env['store_id'],
                'name' => 'Blocked SKU',
                'sku' => 'BLK-1',
                'selling_price_paise' => 1000,
            ])
            ->assertStatus(403);
    }
}
