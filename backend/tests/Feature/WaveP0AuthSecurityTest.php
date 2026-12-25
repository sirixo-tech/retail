<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiGateway;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\Totp;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP0AuthSecurityTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant_id: string, store_id: string, slug: string, owner_id: string, owner_email: string}
     */
    private function provisionStore(string $slug = 'wave-p0-mart', string $ownerEmail = 'owner@wavep0.store'): array
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Wave P0 Owner',
            'email' => $ownerEmail,
            'password' => 'OwnerPass#2026',
            'business_name' => 'Wave P0 Mart',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();

        $tenantId = (string) $tenantRes->json('data.id');
        $store = app(TenantContext::class)->withoutTenantScope(fn () => DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->first());
        $owner = User::query()->where('email', $ownerEmail)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        return [
            'tenant_id' => $tenantId,
            'store_id' => (string) $store->id,
            'slug' => (string) ($store->public_slug ?: $slug),
            'owner_id' => (string) $owner->id,
            'owner_email' => $ownerEmail,
        ];
    }

    private function createStoreItem(string $tenantId, string $storeId, string $sku, string $name, int $pricePaise, float $stock = 20.0): string
    {
        return app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $storeId, $sku, $name, $pricePaise, $stock): string {
            $itemId = (string) Str::uuid7();
            DB::table('store_items')->insert([
                'id' => $itemId,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'sku' => $sku,
                'name_override' => $name,
                'gst_bps' => 500,
                'cess_bps' => 0,
                'cost_paise' => (int) round($pricePaise * 0.6),
                'status' => 'active',
                'online_visible' => true,
                'is_available' => true,
                'track_stock' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $priceListId = DB::table('price_lists')->where('tenant_id', $tenantId)->where('is_default', true)->value('id');
            if (! $priceListId) {
                $priceListId = (string) Str::uuid7();
                DB::table('price_lists')->insert([
                    'id' => $priceListId,
                    'tenant_id' => $tenantId,
                    'name' => 'Default',
                    'is_default' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $itemId,
                'price_list_id' => (string) $priceListId,
                'mrp_paise' => $pricePaise,
                'selling_price_paise' => $pricePaise,
                'starts_at' => now()->subDay(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $storeId,
                'store_item_id' => $itemId,
                'on_hand' => $stock,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $itemId;
        });
    }

    public function test_crit01_impersonation_rejects_unauthenticated_and_wrong_user_and_preserves_2fa_gate(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $ctx = $this->provisionStore('imp-sec-mart', 'owner@impsec.store');
        $platformAdmin = User::query()->where('email', 'admin@selfx.test')->firstOrFail();

        // 1. Platform admin starts impersonation and gets a one-time ticket
        $ticket = (string) $this->postJson("/api/v1/platform/tenants/{$ctx['tenant_id']}/impersonate")
            ->assertOk()
            ->json('data.ticket');
        $this->assertNotEmpty($ticket);

        // 2. Attack A: Unauthenticated caller intercepts ticket and tries to call accept -> MUST fail 401
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.unauthorized');

        // Ticket MUST still be unconsumed after unauthenticated attempt
        $usedAt = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('impersonation_tickets')->where('token_hash', hash('sha256', $ticket))->value('used_at')
        );
        $this->assertNull($usedAt);

        // 3. Attack B: Different authenticated user (store owner) tries to redeem admin's ticket -> MUST fail 403
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ctx['owner_email'],
            'password' => 'OwnerPass#2026',
        ])->assertOk();
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'impersonation.denied');

        // 4. Attack C: Tampered/unverified session impersonator_id cannot escalate to Super Admin on stop()
        $this->withSession([
            'tenant_id' => $ctx['tenant_id'],
            'impersonator_id' => (string) $platformAdmin->id,
        ])->postJson('/api/v1/auth/impersonation/stop')
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'impersonation.session_unverified');
        $this->assertGuest();

        // 5. Legitimate flow: Original platform admin accepts ticket, impersonates store, stops, and 2FA gate is preserved
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        // A session blocked by forced 2FA cannot even redeem an impersonation ticket
        $this->withSession(['auth.must_setup_2fa' => true])
            ->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.two_factor_setup_required');

        // Clear flag so normal accept proceeds, then verify stop() preserves impersonator_must_setup_2fa if set
        session()->forget('auth.must_setup_2fa');
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])
            ->assertOk()
            ->assertJsonPath('data.impersonation.tenant_name', 'Wave P0 Mart');

        // Replay of used ticket fails 401
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])
            ->assertStatus(401);

        // Simulate forced 2FA pending on the original admin -> stop() MUST preserve auth.must_setup_2fa rather than wiping it
        session()->put('impersonator_must_setup_2fa', true);
        $this->postJson('/api/v1/auth/impersonation/stop')
            ->assertOk()
            ->assertJsonPath('data.kind', 'platform')
            ->assertJsonPath('data.require_two_factor_setup', true);
        $this->assertTrue((bool) session('auth.must_setup_2fa'));

        // Platform admin with preserved must_setup_2fa remains blocked from non-2FA routes
        $this->getJson('/api/v1/platform/tenants')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.two_factor_setup_required');

        // 6. Suspending tenant between start() and accept() blocks accept() with 403
        session()->forget('auth.must_setup_2fa');
        $ticket2 = (string) $this->postJson("/api/v1/platform/tenants/{$ctx['tenant_id']}/impersonate")
            ->assertOk()
            ->json('data.ticket');
        DB::table('tenants')->where('id', $ctx['tenant_id'])->update(['status' => 'suspended']);
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket2])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.suspended');
    }

    public function test_crit27_crit28_account_confirm_2fa_clears_gate_and_sole_owner_cannot_self_disable(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $ctx = $this->provisionStore('acct-sec-mart', 'owner@acctsec.store');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        // Log in as store owner and create a cashier
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ctx['owner_email'],
            'password' => 'OwnerPass#2026',
        ])->assertOk();

        $this->postJson('/api/v1/staff', [
            'name' => 'Cashier One',
            'email' => 'cashier@acctsec.store',
            'password' => 'CashierPass#2026',
            'role' => 'cashier',
        ])->assertCreated();

        // Enable mandatory 2FA policy on tenant
        $rawSettings = DB::table('tenants')->where('id', $ctx['tenant_id'])->value('settings');
        $settings = is_string($rawSettings) ? json_decode($rawSettings, true) : (array) $rawSettings;
        $settings['profile']['auth_policy']['require_two_factor'] = true;
        DB::table('tenants')->where('id', $ctx['tenant_id'])->update(['settings' => json_encode($settings)]);

        // Re-login as owner -> hits mandatory 2FA setup gate (403 on normal endpoints)
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ctx['owner_email'],
            'password' => 'OwnerPass#2026',
        ])->assertOk()->assertJsonPath('data.require_two_factor_setup', true);

        $this->getJson('/api/v1/customers')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.two_factor_setup_required');

        // Complete 2FA setup -> auth.must_setup_2fa MUST be cleared immediately
        $begin = $this->postJson('/api/v1/auth/two-factor/begin')->assertOk();
        $secret = (string) $begin->json('data.secret');
        $this->postJson('/api/v1/auth/two-factor/confirm', [
            'code' => Totp::current($secret),
        ])->assertOk()->assertJsonPath('data.enabled', true);

        $this->assertFalse((bool) session('auth.must_setup_2fa'));
        $this->getJson('/api/v1/customers')->assertOk();

        // Attempting to disable 2FA while tenant policy mandates it MUST fail 403
        $this->postJson('/api/v1/auth/two-factor/disable', [
            'current_password' => 'OwnerPass#2026',
            'code' => Totp::current($secret),
        ])->assertStatus(403)->assertJsonPath('error.code', 'auth.two_factor_required');

        // Sole active tenant owner MUST be blocked from self-disabling (422)
        $this->postJson('/api/v1/auth/account/disable', [
            'current_password' => 'OwnerPass#2026',
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'owner.cannot_disable_sole_owner');

        $this->assertSame('active', User::query()->findOrFail($ctx['owner_id'])->status);

        // Non-owner staff self-disable MUST succeed and revoke all Sanctum personal access tokens + suspend staff_profiles
        $settings['profile']['auth_policy']['require_two_factor'] = false;
        DB::table('tenants')->where('id', $ctx['tenant_id'])->update(['settings' => json_encode($settings)]);
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $cashier = User::query()->where('email', 'cashier@acctsec.store')->firstOrFail();
        $cashier->update(['must_change_password' => false]);

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'cashier@acctsec.store',
            'password' => 'CashierPass#2026',
        ])->assertOk();

        $issued = $this->postJson('/api/v1/auth/tokens', ['device_name' => 'Cashier Tablet'])->assertCreated();
        $bearer = (string) $issued->json('data.token');
        $this->assertNotEmpty($bearer);
        $this->assertSame(1, DB::table('personal_access_tokens')->where('tokenable_id', (string) $cashier->id)->count());

        $this->postJson('/api/v1/auth/account/disable', [
            'current_password' => 'CashierPass#2026',
        ])->assertOk()->assertJsonPath('data.disabled', true);

        $this->assertSame('disabled', $cashier->fresh()->status);
        $this->assertSame(0, DB::table('personal_access_tokens')->where('tokenable_id', (string) $cashier->id)->count());
        $staffStatus = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('staff_profiles')->where('user_id', (string) $cashier->id)->value('status')
        );
        $this->assertSame('disabled', $staffStatus);

        // Previously issued Sanctum Bearer token MUST immediately return 401
        $this->withToken($bearer)->getJson('/api/v1/auth/me')->assertStatus(401);
    }

    public function test_crit06_global_shopper_oauth_neutralizes_pre_account_takeover_and_otp_is_atomic(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $this->seed();

        // 1. Google pre-account takeover defense
        $cfg = PlatformConfig::all();
        $cfg['google_auth'] = [
            'web_client_id' => 'wave-p0-google-client.apps.googleusercontent.com',
            'android_client_id' => '',
            'ios_client_id' => '',
            'enable_customers' => true,
            'enable_staff' => false,
        ];
        PlatformConfig::put($cfg);

        // Attacker pre-registers victim's email with attacker password & unverified phone
        $attackerReg = $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Attacker Squatter',
            'email' => 'victim.google@example.com',
            'password' => 'AttackerPass#999',
            'phone' => '9111111111',
        ])->assertCreated();
        $attackerToken = (string) $attackerReg->json('data.token');

        Http::fake([
            'https://oauth2.googleapis.com/tokeninfo*' => Http::response([
                'aud' => 'wave-p0-google-client.apps.googleusercontent.com',
                'iss' => 'https://accounts.google.com',
                'exp' => time() + 3600,
                'sub' => 'google-victim-sub-001',
                'email' => 'victim.google@example.com',
                'email_verified' => 'true',
                'name' => 'Real Victim',
                'picture' => 'https://lh3.googleusercontent.com/real.jpg',
            ], 200),
        ]);

        // Legitimate owner signs in via Google OAuth
        $victimGoogle = $this->postJson('/api/v1/public/shopper/auth/google', [
            'id_token' => str_repeat('g', 40),
        ])->assertOk();
        $victimToken = (string) $victimGoogle->json('data.token');
        $victimGoogle->assertJsonPath('data.shopper.name', 'Real Victim')
            ->assertJsonPath('data.shopper.email_verified', true)
            ->assertJsonPath('data.shopper.has_password', false)
            ->assertJsonPath('data.shopper.phone', null);

        // Attacker's pre-OAuth session token MUST be revoked (401)
        $this->withToken($attackerToken)->getJson('/api/v1/public/shopper/me')->assertStatus(401);
        // Attacker's password MUST be invalidated (401)
        $this->postJson('/api/v1/public/shopper/login', [
            'email' => 'victim.google@example.com',
            'password' => 'AttackerPass#999',
        ])->assertStatus(401);
        // Victim's new session works
        $this->withToken($victimToken)->getJson('/api/v1/public/shopper/me')->assertOk();

        // 2. Apple pre-account takeover defense
        config()->set('services.apple.enabled', true);
        config()->set('services.apple.client_id', 'com.selfx.wavep0.app');
        Cache::forget('apple_auth_jwks:v1');

        $appleAttacker = $this->postJson('/api/v1/public/shopper/register', [
            'name' => 'Apple Squatter',
            'email' => 'victim.apple@example.com',
            'password' => 'AppleAttacker#999',
        ])->assertCreated();
        $appleAttackerToken = (string) $appleAttacker->json('data.token');

        $rsaKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $details = openssl_pkey_get_details($rsaKey);
        $b64url = static fn (string $bin): string => rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
        $jwk = [
            'kty' => 'RSA',
            'kid' => 'wave-p0-apple-kid',
            'use' => 'sig',
            'alg' => 'RS256',
            'n' => $b64url($details['rsa']['n']),
            'e' => $b64url($details['rsa']['e']),
        ];

        Http::fake([
            'https://appleid.apple.com/auth/keys' => Http::response(['keys' => [$jwk]], 200),
        ]);

        $header = $b64url(json_encode(['alg' => 'RS256', 'kid' => 'wave-p0-apple-kid', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
        $payload = $b64url(json_encode([
            'iss' => 'https://appleid.apple.com',
            'aud' => 'com.selfx.wavep0.app',
            'exp' => time() + 600,
            'sub' => 'apple-victim-sub-002',
            'email' => 'victim.apple@example.com',
            'email_verified' => 'true',
        ], JSON_THROW_ON_ERROR));
        $sig = '';
        openssl_sign("{$header}.{$payload}", $sig, $rsaKey, OPENSSL_ALGO_SHA256);
        $appleJwt = "{$header}.{$payload}.".$b64url($sig);

        $this->postJson('/api/v1/public/shopper/auth/apple', [
            'identity_token' => $appleJwt,
            'name' => 'Real Apple Victim',
        ])->assertOk()
            ->assertJsonPath('data.shopper.has_password', false)
            ->assertJsonPath('data.shopper.email_verified', true);

        $this->withToken($appleAttackerToken)->getJson('/api/v1/public/shopper/me')->assertStatus(401);
        $this->postJson('/api/v1/public/shopper/login', [
            'email' => 'victim.apple@example.com',
            'password' => 'AppleAttacker#999',
        ])->assertStatus(401);

        // 3. OTP attempt lockout & atomic single-use consumption
        $otpReq = $this->postJson('/api/v1/public/shopper/otp/request', ['phone' => '9876509988'])->assertOk();
        $realOtp = (string) $otpReq->json('data.dev_otp');
        $wrongOtp = $realOtp === '000000' ? '111111' : '000000';

        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/v1/public/shopper/otp/verify', [
                'phone' => '9876509988',
                'otp' => $wrongOtp,
            ])->assertStatus(422);
        }

        // Even the real OTP is now strictly locked at 423 after 5 failed attempts
        $this->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => '9876509988',
            'otp' => $realOtp,
        ])->assertStatus(423)->assertJsonPath('error.code', 'auth.locked');

        // Fresh OTP succeeds once and cannot be replayed
        $otpReq2 = $this->postJson('/api/v1/public/shopper/otp/request', ['phone' => '9876509977'])->assertOk();
        $realOtp2 = (string) $otpReq2->json('data.dev_otp');
        $this->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => '9876509977',
            'otp' => $realOtp2,
        ])->assertOk();
        $this->postJson('/api/v1/public/shopper/otp/verify', [
            'phone' => '9876509977',
            'otp' => $realOtp2,
        ])->assertStatus(422);
    }

    public function test_crit06_public_orders_track_and_storefront_support_ai_prevent_unauthenticated_pii_and_maps_key_leak(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $ctx = $this->provisionStore('track-sec-mart', 'owner@tracksec.store');

        // Configure Google Maps API key and AI readiness
        $cfg = PlatformConfig::all();
        $cfg['maps']['api_key'] = 'AIzaSyWaveP0SecretMapsKey999';
        PlatformConfig::put($cfg);
        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'local_rag',
            'fallback_to_local_rag' => true,
            'support_ai_enabled' => true,
            'storefront_ai_enabled' => true,
        ]);

        // Log in as owner, enable online store, create item & driver
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ctx['owner_email'],
            'password' => 'OwnerPass#2026',
        ])->assertOk();

        $itemId = $this->createStoreItem($ctx['tenant_id'], $ctx['store_id'], 'SEC-MED-01', 'Secret Medicine Pack', 45000);

        // Place guest online order
        $orderRes = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/checkout", [
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'customer_name' => 'Kavya Private',
            'customer_phone' => '9876543210',
            'address' => '42 Secret Lane, Indiranagar',
            'city' => 'Bengaluru',
            'pincode' => '560038',
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertCreated();
        $orderId = (string) $orderRes->json('data.id');
        $orderNumber = (string) $orderRes->json('data.number');
        $trackingToken = (string) $orderRes->json('data.tracking_token');

        // Attach a driver name directly onto the order so we verify driver identity redaction
        app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($orderId): void {
            DB::table('orders')->where('id', $orderId)->update([
                'delivery_staff_name' => 'Ramesh Driver',
                'delivery_staff_phone' => '+919876500001',
            ]);
        });

        // 1. Unauthenticated bare order-number track MUST redact PII, lines, last-4 phone, driver name, and Maps key!
        $bareTrack = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
        ])->assertOk();

        $bareTrack->assertJsonPath('data.verified', false)
            ->assertJsonPath('data.id', null)
            ->assertJsonPath('data.number', $orderNumber)
            ->assertJsonPath('data.customer_name', null)
            ->assertJsonPath('data.customer_phone', null)
            ->assertJsonPath('data.address_snapshot', null)
            ->assertJsonPath('data.total_paise', null)
            ->assertJsonPath('data.payment_status', null)
            ->assertJsonPath('data.delivery_staff_name', null)
            ->assertJsonPath('data.delivery_staff_phone', null)
            ->assertJsonPath('data.store.show_live_map', false)
            ->assertJsonPath('data.store.google_maps_api_key', null)
            ->assertJsonPath('data.lines', []);

        // 2. Valid tracking_token unlocks full details, items, driver name & Maps key
        $tokenTrack = $this->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk();
        $tokenTrack->assertJsonPath('data.verified', true)
            ->assertJsonPath('data.id', $orderId)
            ->assertJsonPath('data.customer_name', 'Kavya Private')
            ->assertJsonPath('data.delivery_staff_name', 'Ramesh Driver')
            ->assertJsonPath('data.store.google_maps_api_key', 'AIzaSyWaveP0SecretMapsKey999');
        $this->assertCount(1, $tokenTrack->json('data.lines'));

        // 3. Support AI MUST reject order_number + last-4 phone digits alone (B-CRIT-08) while unauthenticated
        $last4Attempt = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/support/ai", [
            'message' => 'Where is my order?',
            'order_number' => $orderNumber,
            'phone' => '3210',
        ])->assertOk();
        $this->assertNull($last4Attempt->json('data.order'));

        // 4. Support AI succeeds with valid tracking_token OR full 10-digit phone
        $this->postJson("/api/v1/public/stores/{$ctx['slug']}/support/ai", [
            'message' => 'Where is my order?',
            'order_number' => $orderNumber,
            'tracking_token' => $trackingToken,
        ])->assertOk()->assertJsonPath('data.order.number', $orderNumber);

        $this->postJson("/api/v1/public/stores/{$ctx['slug']}/support/ai", [
            'message' => 'Where is my order?',
            'order_number' => $orderNumber,
            'phone' => '9876543210',
        ])->assertOk()->assertJsonPath('data.order.number', $orderNumber);

        // 5. Authenticated storefront customer session (matching verified phone on prior guest order) unlocks tracking & Support AI!
        $otpReq = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/otp", ['phone' => '9876543210'])->assertOk();
        $custAuth = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/otp/verify", [
            'phone' => '9876543210',
            'code' => (string) $otpReq->json('data.dev_otp'),
        ])->assertOk();
        $custToken = (string) $custAuth->json('data.customer_session_token');

        $sessionTrack = $this->withToken($custToken)->postJson('/api/v1/public/orders/track', [
            'number' => $orderNumber,
        ])->assertOk();
        $sessionTrack->assertJsonPath('data.verified', true)
            ->assertJsonPath('data.id', $orderId)
            ->assertJsonPath('data.customer_name', 'Kavya Private');
        $this->assertCount(1, $sessionTrack->json('data.lines'));

        $this->withToken($custToken)->postJson("/api/v1/public/stores/{$ctx['slug']}/support/ai", [
            'message' => 'Where is my order?',
            'order_number' => $orderNumber,
        ])->assertOk()->assertJsonPath('data.order.number', $orderNumber);
    }

    public function test_crit09_purge_storage_only_deletes_explicit_temp_dirs_and_preserves_media_and_backups(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tempFile1 = storage_path('app/temp/wave_p0_ephemeral_1.tmp');
        $tempFile2 = storage_path('app/tmp/wave_p0_ephemeral_2.tmp');
        $tenantMediaFile = storage_path('app/public/wave_p0_template_logo.png');
        $backupFile = storage_path('app/backups/pre_restore_wave_p0_safety.sqlite');

        try {
            File::ensureDirectoryExists(dirname($tempFile1));
            File::ensureDirectoryExists(dirname($tempFile2));
            File::ensureDirectoryExists(dirname($tenantMediaFile));
            File::ensureDirectoryExists(dirname($backupFile));

            File::put($tempFile1, 'temp-payload-1');
            File::put($tempFile2, 'temp-payload-2');
            File::put($tenantMediaFile, 'tenant-brand-logo-bytes');
            File::put($backupFile, 'critical-pre-restore-backup-bytes');

            $res = $this->postJson('/api/v1/platform/storage/purge')->assertOk();
            $this->assertGreaterThanOrEqual(2, (int) $res->json('data.purgedCount'));

            // Temp files in explicit temp dirs MUST be purged
            $this->assertFileDoesNotExist($tempFile1);
            $this->assertFileDoesNotExist($tempFile2);

            // Tenant media containing "temp" and backups containing "pre_restore" MUST survive!
            $this->assertFileExists($tenantMediaFile);
            $this->assertFileExists($backupFile);
        } finally {
            @unlink($tempFile1);
            @unlink($tempFile2);
            @unlink($tenantMediaFile);
            @unlink($backupFile);
        }
    }

    public function test_crit09_support_internal_platform_notes_never_leak_to_tenants_or_tenant_ai(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);
        $ctx = $this->provisionStore('support-sec-mart', 'owner@supportsec.store');

        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'local_rag',
            'fallback_to_local_rag' => true,
            'support_ai_enabled' => true,
        ]);

        // Tenant creates a ticket
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ctx['owner_email'],
            'password' => 'OwnerPass#2026',
        ])->assertOk();

        $ticketId = (string) $this->postJson('/api/v1/support/tickets', [
            'category' => 'billing_subscription',
            'subject' => 'Invoice question',
            'description' => 'Please clarify my GST invoice line item.',
        ])->assertCreated()->json('data.id');

        // Super Admin posts one public reply and one confidential internal note
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson("/api/v1/platform/support/tickets/{$ticketId}/reply", [
            'body' => 'Public platform reply: we are reviewing your invoice.',
            'is_internal_note' => false,
        ])->assertOk();

        $secretNote = 'CONFIDENTIAL_RISK_NOTE_DO_NOT_DISCLOSE_TO_TENANT';
        $this->postJson("/api/v1/platform/support/tickets/{$ticketId}/reply", [
            'body' => $secretNote,
            'is_internal_note' => true,
        ])->assertOk();

        // Super Admin still sees the internal note
        $platformShow = $this->getJson("/api/v1/platform/support/tickets/{$ticketId}")->assertOk();
        $platformBodies = collect($platformShow->json('data.messages'))->pluck('body')->all();
        $this->assertContains($secretNote, $platformBodies);

        // Tenant MUST NEVER see platform internal notes in list, detail, reply, preview, OR Support AI Copilot!
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ctx['owner_email'],
            'password' => 'OwnerPass#2026',
        ])->assertOk();

        $tenantList = $this->getJson('/api/v1/support/tickets')->assertOk();
        $listItem = collect($tenantList->json('data.tickets'))->firstWhere('id', $ticketId);
        $this->assertNotNull($listItem);
        $listBodies = collect($listItem['messages'])->pluck('body')->all();
        $this->assertContains('Public platform reply: we are reviewing your invoice.', $listBodies);
        $this->assertNotContains($secretNote, $listBodies);
        $this->assertStringNotContainsString($secretNote, (string) ($listItem['last_message_preview'] ?? ''));

        $tenantShow = $this->getJson("/api/v1/support/tickets/{$ticketId}")->assertOk();
        $showBodies = collect($tenantShow->json('data.messages'))->pluck('body')->all();
        $this->assertNotContains($secretNote, $showBodies);
        $this->assertStringNotContainsString($secretNote, (string) $tenantShow->json('data.last_message_preview'));

        $tenantReply = $this->postJson("/api/v1/support/tickets/{$ticketId}/reply", [
            'body' => 'Thanks for checking.',
            'is_internal_note' => false,
        ])->assertOk();
        $replyBodies = collect($tenantReply->json('data.messages'))->pluck('body')->all();
        $this->assertNotContains($secretNote, $replyBodies);

        // Capture exact prompt sent to AiGateway by tenantSupportAssist -> MUST NOT contain internal note!
        $capturedPrompt = '';
        $spyGateway = new class($capturedPrompt) extends AiGateway
        {
            public function __construct(private string &$captured) {}

            public function chat(string $systemPrompt, string $userPrompt, array $history = [], array $meta = []): array
            {
                $this->captured = $systemPrompt."\n".$userPrompt;

                return ['ok' => true, 'text' => 'Safe drafted reply', 'provider' => 'spy'];
            }
        };
        $this->app->instance(AiGateway::class, $spyGateway);

        $this->postJson('/api/v1/support/ai-assist', [
            'ticket_id' => $ticketId,
            'mode' => 'summarize',
        ])->assertOk()->assertJsonPath('data.suggestion', 'Safe drafted reply');

        $this->assertStringContainsString('Public platform reply: we are reviewing your invoice.', $capturedPrompt);
        $this->assertStringNotContainsString($secretNote, $capturedPrompt);
    }

    public function test_crit09_fcm_service_rejects_untrusted_token_uri_ssrf(): void
    {
        $rsaKey = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $privatePem = '';
        openssl_pkey_export($rsaKey, $privatePem);

        Http::fake([
            'https://oauth2.googleapis.com/token' => Http::response(['access_token' => 'ya29.valid_token', 'expires_in' => 3600], 200),
            '*' => Http::response(['leaked' => true], 200),
        ]);

        $svc = app(FcmHttpV1Service::class);

        // Metadata SSRF attempt MUST be rejected with zero outbound HTTP calls
        $ssrfMeta = $svc->accessToken([
            'project_id' => 'selfx-ssrf-test',
            'client_email' => 'fcm@selfx-ssrf-test.iam.gserviceaccount.com',
            'private_key' => $privatePem,
            'token_uri' => 'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
        ]);
        $this->assertFalse($ssrfMeta['ok']);
        $this->assertStringContainsString('token_uri', (string) ($ssrfMeta['error'] ?? ''));

        // Arbitrary external host SSRF attempt MUST also be rejected
        $ssrfHost = $svc->accessToken([
            'project_id' => 'selfx-ssrf-test',
            'client_email' => 'fcm@selfx-ssrf-test.iam.gserviceaccount.com',
            'private_key' => $privatePem,
            'token_uri' => 'https://attacker.example.com/steal-jwt',
        ]);
        $this->assertFalse($ssrfHost['ok']);
        Http::assertNothingSent();

        // Allowlisted Google token_uri succeeds cleanly
        $valid = $svc->accessToken([
            'project_id' => 'selfx-valid-proj',
            'client_email' => 'fcm@selfx-valid-proj.iam.gserviceaccount.com',
            'private_key' => $privatePem,
            'token_uri' => 'https://oauth2.googleapis.com/token',
        ]);
        $this->assertTrue($valid['ok']);
        $this->assertSame('ya29.valid_token', $valid['access_token']);
        Http::assertSentCount(1);
    }

    public function test_high15_ensure_kind_returns_dynamic_account_hint_for_staff_and_platform(): void
    {
        $ctx = $this->provisionStore('kind-msg-mart', 'owner@kindmsg.store');

        // Signed in as platform admin -> hitting kind:staff endpoint must ask for a store staff account (NOT Super Admin!)
        $platformHitsStaff = $this->getJson('/api/v1/customers')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');
        $staffMsg = (string) $platformHitsStaff->json('error.message');
        $this->assertStringContainsString('requires [staff]', $staffMsg);
        $this->assertStringContainsString('store staff account', $staffMsg);
        $this->assertStringNotContainsString('platform Super Admin account', $staffMsg);

        // Signed in as staff -> hitting kind:platform endpoint must ask for a platform Super Admin account
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ctx['owner_email'],
            'password' => 'OwnerPass#2026',
        ])->assertOk();

        $staffHitsPlatform = $this->getJson('/api/v1/platform/tenants')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');
        $platformMsg = (string) $staffHitsPlatform->json('error.message');
        $this->assertStringContainsString('requires [platform]', $platformMsg);
        $this->assertStringContainsString('platform Super Admin account', $platformMsg);
    }
}
