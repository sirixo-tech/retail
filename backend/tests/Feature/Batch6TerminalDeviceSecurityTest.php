<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Pos\Models\TerminalDevice;
use App\Support\Observability\ErrorReporter;
use App\Support\SimplePdf;
use App\Support\Tenancy\TenantContext;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Mockery;
use RuntimeException;
use Tests\TestCase;

class Batch6TerminalDeviceSecurityTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{
     *   tenant_id: string,
     *   store_id: string,
     *   other_store_id: string,
     *   pos_counter_id: string,
     *   kiosk_counter_id: string,
     *   item_id: string,
     *   owner: User,
     *   cashier: User
     * }
     */
    private function seedStoreWithTerminals(): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenantId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $tenantId,
            'name' => 'Apex Retail Mart',
            'slug' => 'apex-retail-mart',
            'email' => 'owner@apexmart.test',
            'kind' => 'single_store',
            'status' => 'active',
            'currency' => 'INR',
            'settings' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Attach highest-tier plan so module.kiosk entitlement is enabled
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

        $otherStoreId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $otherStoreId,
            'tenant_id' => $tenantId,
            'name' => 'Apex Annex Branch',
            'code' => 'APX2',
            'public_slug' => 'apex-annex',
            'state_code' => 'KA',
            'status' => 'active',
            'is_default' => false,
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
            'name' => 'Self-Order Kiosk 1',
            'code' => 'K1',
            'kind' => 'kiosk',
            'pin_hash' => Hash::make('2580'),
            'pairing_code' => '778899',
            'pairing_expires_at' => now()->addMinutes(10),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        foreach ([$posCounterId => 'APX1-T1-', $kioskCounterId => 'APX1-K1-'] as $cid => $prefix) {
            DB::table('invoice_series')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'counter_id' => $cid,
                'fiscal_year' => '2026-27',
                'prefix' => $prefix,
                'next_number' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $priceListId = (string) Str::uuid7();
        DB::table('price_lists')->insert([
            'id' => $priceListId,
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
            'sku' => 'LATTE-01',
            'name_override' => 'Iced Oat Latte',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'status' => 'active',
            'cost_paise' => 8000,
            'gst_bps' => 500,
            'details' => json_encode(['kiosk_visible' => true]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'price_list_id' => $priceListId,
            'mrp_paise' => 18000,
            'selling_price_paise' => 16000,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $storeId,
            'store_item_id' => $itemId,
            'on_hand' => 50,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $owner = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Apex Owner',
            'email' => 'owner@apexmart.test',
            'password' => Hash::make('OwnerPass!123'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $owner->id,
            'display_name' => 'Apex Owner',
            'pin_hash' => Hash::make('4321'),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $cashier = User::create([
            'id' => (string) Str::uuid7(),
            'name' => 'Dev Cashier',
            'email' => 'cashier@apexmart.test',
            'password' => Hash::make('CashierPass!123'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $cashier->id,
            'display_name' => 'Dev Cashier',
            'pin_hash' => Hash::make('7890'),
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
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $ownerRoleId,
            'model_type' => User::class,
            'model_id' => $owner->id,
            'tenant_id' => $tenantId,
            'store_id' => null,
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
        ]);

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'other_store_id' => $otherStoreId,
            'pos_counter_id' => $posCounterId,
            'kiosk_counter_id' => $kioskCounterId,
            'item_id' => $itemId,
            'owner' => $owner,
            'cashier' => $cashier,
        ];
    }

    /**
     * Helper to pair the POS counter via public pairing + admin console claim and return Bearer token.
     */
    private function pairPosTerminal(array $env): string
    {
        $this->flushHeaders();
        $gen = $this->postJson('/api/v1/public/terminal-pairings')->assertOk();
        $code = (string) $gen->json('data.raw_code');
        $pollToken = (string) $gen->json('data.token');

        $this->flushHeaders();
        $this->actingAs($env['owner'])
            ->withSession(['tenant_id' => $env['tenant_id'], 'active_store_id' => $env['store_id']])
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['pos_counter_id']}/pair", [
                'code' => $code,
                'device_name' => 'Counter 1 POS Tablet',
            ])
            ->assertOk();

        $this->app['auth']->forgetGuards();
        $this->flushHeaders();
        $claim = $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $code,
            'poll_token' => $pollToken,
            'device_name' => 'Counter 1 POS Tablet',
        ])->assertOk();

        return (string) $claim->json('data.token');
    }

    public function test_1_kiosk_pairing_issues_terminal_device_token_not_user_token(): void
    {
        $env = $this->seedStoreWithTerminals();

        $claim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '778899',
            'device_name' => 'Lobby Kiosk 1',
            'platform' => 'android',
            'app_version' => '2.4.0',
        ])->assertCreated();

        $token = (string) $claim->json('data.token');
        $this->assertStringContainsString('|', $token);
        $this->assertSame($env['kiosk_counter_id'], $claim->json('data.counter_id'));
        $this->assertSame($env['store_id'], $claim->json('data.store_id'));
        $this->assertSame($env['tenant_id'], $claim->json('data.tenant_id'));

        $pat = PersonalAccessToken::findToken($token);
        $this->assertNotNull($pat);
        $this->assertSame(TerminalDevice::class, $pat->tokenable_type);
        $this->assertNotSame(User::class, $pat->tokenable_type);
        $this->assertSame($env['kiosk_counter_id'], (string) $pat->tokenable_id);

        /** @var TerminalDevice $device */
        $device = app(TenantContext::class)->withoutTenantScope(static fn () => $pat->tokenable);
        $this->assertInstanceOf(TerminalDevice::class, $device);
        $this->assertTrue($device->isTerminalDevice());
        $this->assertSame('kiosk', $device->deviceKind());
        $this->assertTrue($device->isActivelyPaired());

        // Hidden secrets must never serialize
        $serialized = $device->toArray();
        $this->assertArrayNotHasKey('pin_hash', $serialized);
        $this->assertArrayNotHasKey('device_token_hash', $serialized);
        $this->assertArrayNotHasKey('pairing_code', $serialized);

        // Auth provider registration check
        $this->assertSame(TerminalDevice::class, config('auth.providers.terminals.model'));
        $this->assertSame('eloquent', config('auth.providers.terminals.driver'));
    }

    public function test_2_pos_pairing_issues_terminal_device_token_not_user_token(): void
    {
        $env = $this->seedStoreWithTerminals();

        $bearer = $this->pairPosTerminal($env);
        $this->assertStringContainsString('|', $bearer);

        $pat = PersonalAccessToken::findToken($bearer);
        $this->assertNotNull($pat);
        $this->assertSame(TerminalDevice::class, $pat->tokenable_type);
        $this->assertNotSame(User::class, $pat->tokenable_type);
        $this->assertSame($env['pos_counter_id'], (string) $pat->tokenable_id);

        // Paired POS TerminalDevice works on POS endpoints
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-bootstrap")
            ->assertOk()
            ->assertJsonPath('data.store.id', $env['store_id'])
            ->assertJsonPath('data.user.is_owner', false)
            ->assertJsonPath('data.user.role', 'pos_terminal');

        // Paired POS TerminalDevice is 403 FORBIDDEN on owner/admin/platform endpoints & cross-store header
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->getJson('/api/v1/staff')
            ->assertStatus(403);

        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->getJson('/api/v1/billing/subscription')
            ->assertStatus(403);

        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->getJson('/api/v1/platform/tenants')
            ->assertStatus(403);

        $this->app['auth']->forgetGuards();
        $this->withHeaders([
            'Authorization' => 'Bearer '.$bearer,
            'X-Store-Id' => $env['other_store_id'],
        ])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-bootstrap")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // Staff PIN login on paired POS still issues a real human Staff User token!
        $this->app['auth']->forgetGuards();
        $this->flushHeaders();
        $pinLogin = $this->withHeaders(['Authorization' => 'Bearer '.$bearer])
            ->postJson('/api/v1/pos/staff-pin-login', [
                'pin' => '7890',
                'store_id' => $env['store_id'],
                'terminal_id' => $env['pos_counter_id'],
            ])
            ->assertOk();
        $staffToken = (string) $pinLogin->json('data.token');
        $staffPat = PersonalAccessToken::findToken($staffToken);
        $this->assertNotNull($staffPat);
        $this->assertSame(User::class, $staffPat->tokenable_type);
        $this->assertSame((string) $env['cashier']->id, (string) $staffPat->tokenable_id);
        $this->assertContains('terminal:'.$env['pos_counter_id'], $staffPat->abilities);
        $this->assertContains('store:'.$env['store_id'], $staffPat->abilities);
    }

    public function test_3_kiosk_terminal_device_can_order_but_is_forbidden_from_admin_and_cross_store(): void
    {
        $env = $this->seedStoreWithTerminals();

        $claim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '778899',
            'device_name' => 'Lobby Kiosk 1',
        ])->assertCreated();
        $kioskToken = (string) $claim->json('data.token');

        // Allowed: Kiosk bootstrap
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$kioskToken])
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();

        // Allowed: Kiosk catalog
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$kioskToken])
            ->getJson('/api/v1/kiosk/catalog')
            ->assertOk()
            ->assertJsonPath('data.store_id', $env['store_id']);

        // Allowed: Kiosk prepaid order placement
        $this->app['auth']->forgetGuards();
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'kiosk-order-'.Str::uuid7(),
        ])
            ->postJson('/api/v1/kiosk/orders', [
                'payment_method' => 'upi_qr',
                'payment_captured' => true,
                'order_type' => 'express_pickup',
                'lines' => [
                    ['store_item_id' => $env['item_id'], 'qty' => 1],
                ],
            ])
            ->assertCreated();

        // FORBIDDEN (403): Owner / Admin / Billing / Platform endpoints
        foreach ([
            '/api/v1/staff',
            '/api/v1/tenant/operating-profile',
            '/api/v1/billing/subscription',
            '/api/v1/platform/tenants',
        ] as $forbiddenPath) {
            $this->app['auth']->forgetGuards();
            $this->withHeaders(['Authorization' => 'Bearer '.$kioskToken])
                ->getJson($forbiddenPath)
                ->assertStatus(403);
        }

        // FORBIDDEN (403): Cross-store X-Store-Id header must be rejected with permission.branch_denied
        $this->app['auth']->forgetGuards();
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'X-Store-Id' => $env['other_store_id'],
        ])
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // Verify PermissionResolver enforces strict least-privilege directly on TerminalDevice
        /** @var PermissionResolver $resolver */
        $resolver = app(PermissionResolver::class);
        $kioskDevice = app(TenantContext::class)->withoutTenantScope(
            static fn () => TerminalDevice::query()->findOrFail($env['kiosk_counter_id'])
        );

        $this->assertSame(['kiosk.order', 'kiosk.read', 'catalog.read', 'printers.read'], $resolver->permissionsFor($kioskDevice, $env['tenant_id']));
        $this->assertTrue($resolver->hasPermission($kioskDevice, 'kiosk.order', $env['tenant_id']));
        $this->assertFalse($resolver->hasPermission($kioskDevice, 'staff.manage', $env['tenant_id']));
        $this->assertFalse($resolver->hasPermission($kioskDevice, 'settings.edit', $env['tenant_id']));
        $this->assertFalse($resolver->hasPermission($kioskDevice, 'billing.manage', $env['tenant_id']));
        $this->assertFalse($resolver->hasPermission($kioskDevice, 'users.manage', $env['tenant_id']));
        $this->assertSame([$env['store_id']], $resolver->allowedStoreIds($kioskDevice, $env['tenant_id']));
    }

    public function test_4_unpairing_or_deactivating_terminal_immediately_invalidates_token_with_401(): void
    {
        $env = $this->seedStoreWithTerminals();

        // Pair kiosk and verify it works
        $kioskClaim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '778899',
            'device_name' => 'Lobby Kiosk 1',
        ])->assertCreated();
        $kioskToken = (string) $kioskClaim->json('data.token');

        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$kioskToken])
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();

        // Unpair via Web Console -> revokes all tokens immediately
        $this->flushHeaders();
        $this->actingAs($env['owner'])
            ->withSession(['tenant_id' => $env['tenant_id'], 'active_store_id' => $env['store_id']])
            ->postJson("/api/v1/stores/{$env['store_id']}/terminals/{$env['kiosk_counter_id']}/unpair")
            ->assertOk()
            ->assertJsonPath('data.unpaired', true);

        // Next request with the old token MUST be 401 Unauthorized
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$kioskToken])
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertStatus(401);

        // Also test inactive terminal state (even if token row still exists in DB) -> 401 auth.terminal_unpaired
        $posToken = $this->pairPosTerminal($env);
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$posToken])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-sync-pulse")
            ->assertOk();

        app(TenantContext::class)->actingAsTenant($env['tenant_id'], static function () use ($env): void {
            DB::table('counters')->where('id', $env['pos_counter_id'])->update([
                'status' => 'inactive',
                'updated_at' => now(),
            ]);
        });

        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$posToken])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-sync-pulse")
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.terminal_unpaired');
    }

    public function test_5_owner_password_change_does_not_break_paired_terminal_device_tokens(): void
    {
        $env = $this->seedStoreWithTerminals();

        // Pair BOTH a Kiosk and a POS terminal
        $kioskClaim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '778899',
            'device_name' => 'Lobby Kiosk 1',
        ])->assertCreated();
        $kioskToken = (string) $kioskClaim->json('data.token');

        $posToken = $this->pairPosTerminal($env);

        // Also issue a human owner personal token to prove owner tokens ARE revoked on password change
        $ownerPersonalToken = $env['owner']->createToken('Owner Laptop', ['*', 'tenant:'.$env['tenant_id']])->plainTextToken;

        // Owner changes password via staff password change endpoint
        $this->flushHeaders();
        $this->actingAs($env['owner'])
            ->withSession(['tenant_id' => $env['tenant_id'], 'active_store_id' => $env['store_id']])
            ->postJson('/api/v1/auth/staff/password/change', [
                'current_password' => 'OwnerPass!123',
                'password' => 'BrandNewPass!456',
                'password_confirmation' => 'BrandNewPass!456',
            ])
            ->assertOk();

        // Owner's personal User token was revoked
        $this->assertNull(PersonalAccessToken::findToken($ownerPersonalToken));

        // Paired Kiosk TerminalDevice token MUST still work seamlessly!
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$kioskToken])
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();

        // Paired POS TerminalDevice token MUST still work seamlessly!
        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$posToken])
            ->getJson("/api/v1/stores/{$env['store_id']}/pos-sync-pulse")
            ->assertOk();
    }

    public function test_6_simple_pdf_removed_and_horizon_sentry_error_reporter_work_safely(): void
    {
        // SimplePdf must be completely retired
        $this->assertFileDoesNotExist(app_path('Support/SimplePdf.php'));
        $this->assertFalse(class_exists(SimplePdf::class));

        // Horizon config tuned supervisors
        $horizonDefaults = config('horizon.defaults');
        $this->assertIsArray($horizonDefaults);
        $this->assertSame(['printing', 'notifications'], $horizonDefaults['supervisor-realtime']['queue'] ?? null);
        $this->assertSame(['default', 'webhooks', 'fleet'], $horizonDefaults['supervisor-default']['queue'] ?? null);
        $this->assertSame(['imports'], $horizonDefaults['supervisor-imports']['queue'] ?? null);
        $this->assertSame(600, $horizonDefaults['supervisor-imports']['timeout'] ?? null);
        $this->assertSame(512, $horizonDefaults['supervisor-imports']['memory'] ?? null);

        // Sentry config strict PII protection default
        $this->assertFalse((bool) config('sentry.send_default_pii'));

        // ErrorReporter safely captures exception with tenant/store/terminal/request_id when DSN is empty
        Config::set('sentry.dsn', '');

        $logged = [];
        $fakeLogger = Mockery::mock();
        $fakeLogger->shouldReceive('error')
            ->once()
            ->andReturnUsing(static function (string $msg, array $ctx) use (&$logged): void {
                $logged = ['message' => $msg, 'context' => $ctx];
            });
        Log::shouldReceive('channel')->with('stack')->once()->andReturn($fakeLogger);

        $tenantId = (string) Str::uuid7();
        $storeId = (string) Str::uuid7();
        $terminalId = (string) Str::uuid7();

        $request = Request::create('/api/v1/kiosk/orders', 'POST');
        $request->headers->set('X-Request-Id', 'req-test-b6b');
        $request->attributes->set('token_tenant_id', $tenantId);
        $request->attributes->set('token_store_id', $storeId);
        $request->attributes->set('terminal_id', $terminalId);

        $exception = new RuntimeException('Payment failed for Bearer secret_tok_999 user@example.com +919876543210');
        $context = ErrorReporter::report($exception, $request);

        $this->assertSame($tenantId, $context['tenant_id']);
        $this->assertSame($storeId, $context['store_id']);
        $this->assertSame($terminalId, $context['terminal_id']);
        $this->assertSame('req-test-b6b', $context['request_id']);
        $this->assertStringNotContainsString('secret_tok_999', (string) $context['message']);
        $this->assertStringNotContainsString('user@example.com', (string) $context['message']);
        $this->assertStringNotContainsString('9876543210', (string) $context['message']);
        $this->assertNotEmpty($logged);
        $this->assertSame($tenantId, $logged['context']['tenant_id']);
    }
}
