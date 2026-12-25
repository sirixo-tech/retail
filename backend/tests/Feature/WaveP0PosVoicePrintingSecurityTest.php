<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Pos\Services\MaskedCallingService;
use App\Modules\Printing\Models\Printer;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Database\Seeders\PrintingTemplateSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Tests\TestCase;

class WaveP0PosVoicePrintingSecurityTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant: Tenant, store: Store, owner: User}
     */
    private function createWorkspace(string $slug = 'p0-sec-mart'): array
    {
        $this->seed(DatabaseSeeder::class);
        $this->seed(PrintingTemplateSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'P0 Security Retail Pvt Ltd',
            'legal_name' => 'P0 Security Retail Pvt Ltd',
            'owner_name' => 'Security Owner',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'business',
        ], null);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        TenantSettings::merge((string) $tenant->id, [
            'ecommerce_enabled' => true,
        ]);

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner,
        ];
    }

    /**
     * @param  array{tenant: Tenant, store: Store, owner: User}  $ws
     */
    private function actAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])->withSession([
            'tenant_id' => $ws['tenant']->id,
            'active_store_id' => $ws['store']->id,
        ]);
    }

    /**
     * @param  array{tenant: Tenant, store: Store, owner: User}  $ws
     * @return array{terminal_id: string, token: string}
     */
    private function pairPosTerminal(array $ws, string $code = 'P01'): array
    {
        $storeId = (string) $ws['store']->id;
        $created = $this->actAsOwner($ws)->postJson("/api/v1/stores/{$storeId}/terminals", [
            'name' => 'Counter '.$code,
            'code' => $code,
            'kind' => 'pos',
            'auto_lock_enabled' => true,
            'auto_lock_minutes' => 5,
        ])->assertCreated();

        $terminalId = (string) ($created->json('data.id') ?: $created->json('data.terminal.id'));
        $genPair = $this->postJson('/api/v1/public/terminal-pairings', [])->assertOk();
        $pairCode = (string) $genPair->json('data.raw_code');
        $pollToken = (string) ($genPair->json('data.token') ?: $genPair->json('data.poll_token'));

        $this->actAsOwner($ws)
            ->postJson("/api/v1/stores/{$storeId}/terminals/{$terminalId}/pair", [
                'code' => $pairCode,
                'device_name' => 'POS Security Terminal',
            ])
            ->assertOk();

        $claim = $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $pairCode,
            'poll_token' => $pollToken,
            'device_name' => 'POS Security Terminal',
            'platform' => 'android',
            'app_version' => '2.0.0',
        ])->assertOk();

        return [
            'terminal_id' => $terminalId,
            'token' => (string) $claim->json('data.token'),
        ];
    }

    public function test_crit04_supervisor_pin_hash_is_never_leaked_in_receipt_settings_or_pos_bootstrap(): void
    {
        $ws = $this->createWorkspace('crit04-strip');
        $storeId = (string) $ws['store']->id;

        // 1. Before configuring PIN: has_supervisor_pin is false and no hash key exists
        $initialGet = $this->actAsOwner($ws)
            ->getJson("/api/v1/stores/{$storeId}/receipt")
            ->assertOk();
        $initialGet->assertJsonPath('data.has_supervisor_pin', false)
            ->assertJsonPath('data.pos_settings.has_supervisor_pin', false);
        $this->assertStringNotContainsString('supervisor_pin_hash', (string) $initialGet->getContent());

        // 2. Save 4-digit supervisor PIN via PUT /receipt -> persisted hashed in DB, NEVER serialized in API response
        $putRes = $this->actAsOwner($ws)->putJson("/api/v1/stores/{$storeId}/receipt", [
            'pos_settings' => [
                'requireOpenShift' => true,
                'posSupervisorPin' => '4829',
            ],
        ])->assertOk();

        $putRes->assertJsonPath('data.has_supervisor_pin', true)
            ->assertJsonPath('data.pos_settings.has_supervisor_pin', true)
            ->assertJsonPath('data.pos_settings.has_pos_pin', true);
        $this->assertStringNotContainsString('supervisor_pin_hash', (string) $putRes->getContent());
        $this->assertStringNotContainsString('posSupervisorPin', (string) $putRes->getContent());
        $this->assertStringNotContainsString('$2y$', (string) $putRes->getContent());

        // Verify bcrypt hash is persisted in DB
        $storedSettings = Store::withoutTenancy()->findOrFail($storeId)->settings;
        $storedHash = (string) ($storedSettings['pos']['supervisor_pin_hash'] ?? '');
        $this->assertNotSame('', $storedHash);
        $this->assertTrue(Hash::check('4829', $storedHash));

        // 3. Subsequent GET /receipt MUST NOT expose supervisor_pin_hash
        $getRes = $this->actAsOwner($ws)
            ->getJson("/api/v1/stores/{$storeId}/receipt")
            ->assertOk();
        $getRes->assertJsonPath('data.has_supervisor_pin', true)
            ->assertJsonPath('data.pos_settings.has_supervisor_pin', true);
        $this->assertStringNotContainsString('supervisor_pin_hash', (string) $getRes->getContent());
        $this->assertStringNotContainsString($storedHash, (string) $getRes->getContent());

        // 4. GET /pos-bootstrap MUST NOT expose supervisor_pin_hash (to staff OR paired TerminalDevice)
        $bootstrapRes = $this->actAsOwner($ws)
            ->getJson("/api/v1/stores/{$storeId}/pos-bootstrap")
            ->assertOk();
        $bootstrapRes->assertJsonPath('data.store.has_supervisor_pin', true)
            ->assertJsonPath('data.store.pos.has_supervisor_pin', true)
            ->assertJsonPath('data.store.pos.has_pos_pin', true);
        $this->assertStringNotContainsString('supervisor_pin_hash', (string) $bootstrapRes->getContent());
        $this->assertStringNotContainsString($storedHash, (string) $bootstrapRes->getContent());

        // 5. Attempting to inject raw supervisor_pin_hash via PUT is ignored (cannot overwrite stored hash)
        $forgedHash = Hash::make('0000');
        $this->actAsOwner($ws)->putJson("/api/v1/stores/{$storeId}/receipt", [
            'pos_settings' => [
                'supervisor_pin_hash' => $forgedHash,
                'tapSound' => false,
            ],
        ])->assertOk()
            ->assertJsonPath('data.pos_settings.has_supervisor_pin', true);
        $afterInjectHash = (string) (Store::withoutTenancy()->findOrFail($storeId)->settings['pos']['supervisor_pin_hash'] ?? '');
        $this->assertTrue(Hash::check('4829', $afterInjectHash));
        $this->assertFalse(Hash::check('0000', $afterInjectHash));

        // 6. Explicit clear_supervisor_pin clears the stored hash cleanly
        $clearRes = $this->actAsOwner($ws)->putJson("/api/v1/stores/{$storeId}/receipt", [
            'pos_settings' => [
                'clear_supervisor_pin' => true,
            ],
        ])->assertOk();
        $clearRes->assertJsonPath('data.has_supervisor_pin', false)
            ->assertJsonPath('data.pos_settings.has_supervisor_pin', false);
        $this->assertStringNotContainsString('supervisor_pin_hash', (string) $clearRes->getContent());
        $this->assertEmpty(Store::withoutTenancy()->findOrFail($storeId)->settings['pos']['supervisor_pin_hash'] ?? null);
    }

    public function test_crit04_terminal_security_requires_current_pin_for_autolock_changes_and_enforces_rate_limit(): void
    {
        $ws = $this->createWorkspace('crit04-term');
        $storeId = (string) $ws['store']->id;
        $terminal = $this->pairPosTerminal($ws, 'T04');
        $termId = $terminal['terminal_id'];
        $termToken = $terminal['token'];

        // Log out owner session to test strictly as paired POS terminal device
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Set initial 4-digit terminal PIN when no PIN is configured yet
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'auto_lock_enabled' => true,
                'auto_lock_minutes' => 5,
                'pin' => '2468',
            ])->assertOk()
            ->assertJsonPath('data.has_pin', true)
            ->assertJsonPath('data.auto_lock_enabled', true);

        // 1. Disabling auto_lock_enabled WITHOUT current_pin MUST be rejected (401 auth.pin_required)
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'auto_lock_enabled' => false,
            ])->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.pin_required');

        // 2. Extending auto_lock_minutes WITHOUT current_pin MUST be rejected (401 auth.pin_required)
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'auto_lock_minutes' => 120,
            ])->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.pin_required');

        // 3. Brute-force protection: 5 wrong current_pin attempts -> 401, 6th attempt -> 423 Locked!
        RateLimiter::clear('terminal_pin:'.$termId.':127.0.0.1');
        for ($i = 1; $i <= 5; $i++) {
            $this->withToken($termToken)
                ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                    'auto_lock_enabled' => false,
                    'current_pin' => '000'.$i,
                ])->assertStatus(401)
                ->assertJsonPath('error.code', 'auth.invalid_pin');
        }

        // 6th attempt (even with the correct PIN!) is locked out with HTTP 423
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'auto_lock_enabled' => false,
                'current_pin' => '2468',
            ])->assertStatus(423)
            ->assertJsonPath('error.code', 'auth.locked');

        // 4. After lockout clears, valid current_pin updates auto_lock_enabled cleanly
        RateLimiter::clear('terminal_pin:'.$termId.':127.0.0.1');
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'auto_lock_enabled' => false,
                'auto_lock_minutes' => 10,
                'current_pin' => '2468',
            ])->assertOk()
            ->assertJsonPath('data.auto_lock_enabled', false)
            ->assertJsonPath('data.auto_lock_minutes', 10);

        // 5. Store-level supervisor_pin_hash also protects terminal auto-lock changes when terminal has no own PIN
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'clear_pin' => true,
                'auto_lock_enabled' => true,
                'current_pin' => '2468',
            ])->assertOk()
            ->assertJsonPath('data.has_pin', false);

        $store = Store::withoutTenancy()->findOrFail($storeId);
        $stSettings = is_array($store->settings) ? $store->settings : [];
        $stSettings['pos']['supervisor_pin_hash'] = Hash::make('7788');
        $store->settings = $stSettings;
        $store->save();

        // Trying to disable auto_lock_enabled without store supervisor PIN -> 401
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'auto_lock_enabled' => false,
            ])->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.pin_required');

        // Valid store supervisor PIN succeeds
        $this->withToken($termToken)
            ->patchJson("/api/v1/pos/terminals/{$termId}/security", [
                'auto_lock_enabled' => false,
                'current_pin' => '7788',
            ])->assertOk()
            ->assertJsonPath('data.auto_lock_enabled', false)
            ->assertJsonPath('data.has_supervisor_pin', true);
    }

    public function test_crit05_masked_calling_auto_generates_webhook_token_fails_closed_enforces_twilio_hmac_and_blocks_exotel_ssrf(): void
    {
        $ws = $this->createWorkspace('crit05-voice');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;

        // 1. Saving with BLANK webhook_token MUST auto-generate a cryptographic 32-byte hex webhook_token
        $saveRes = $this->actAsOwner($ws)->putJson('/api/v1/integrations/voice-calling', [
            'enabled' => true,
            'provider' => 'exotel',
            'webhook_token' => '',
            'exotel' => [
                'account_sid' => 'selfxtest1',
                'api_key' => 'exo_key_1',
                'api_token' => 'exo_tok_1',
                'subdomain' => 'api.in.exotel.com',
                'exophone' => '+918047189999',
            ],
            'twilio' => [
                'account_sid' => 'AC9999999999abcdef',
                'auth_token' => 'twilio_hmac_secret_12345',
                'caller_id' => '+14155550111',
            ],
        ])->assertOk();

        $saveRes->assertJsonPath('data.webhook_token_configured', true)
            ->assertJsonPath('data.webhook_token', MaskedCallingService::MASKED_SENTINEL);

        $cfg = app(MaskedCallingService::class)->getConfig($tenantId);
        $autoToken = (string) ($cfg['webhook_token'] ?? '');
        $this->assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $autoToken);

        // Seed an active call log & masked session for webhook auth tests
        $orderId = (string) Str::uuid7();
        $sessionId = (string) Str::uuid7();
        DB::table('masked_call_sessions')->insert([
            'id' => $sessionId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'order_id' => $orderId,
            'provider' => 'exotel',
            'virtual_number' => '+918047189999',
            'caller_role' => 'customer',
            'customer_phone_e164' => '+919876500111',
            'driver_phone_e164' => '+919876500222',
            'status' => 'active',
            'expires_at' => now()->addHour(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('masked_call_logs')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'order_id' => $orderId,
            'session_id' => $sessionId,
            'provider' => 'exotel',
            'provider_call_sid' => 'exo_sid_sec_001',
            'direction' => 'driver_to_customer',
            'caller_role' => 'driver',
            'callee_role' => 'customer',
            'virtual_number' => '+918047189999',
            'status' => 'initiated',
            'duration_seconds' => 0,
            'started_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('masked_call_logs')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'order_id' => $orderId,
            'session_id' => $sessionId,
            'provider' => 'twilio',
            'provider_call_sid' => 'tw_sid_sec_001',
            'direction' => 'driver_to_customer',
            'caller_role' => 'driver',
            'callee_role' => 'customer',
            'virtual_number' => '+14155550111',
            'status' => 'initiated',
            'duration_seconds' => 0,
            'started_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 2. Exotel webhook with missing/wrong token -> 403; with auto-generated token -> 200
        $this->postJson('/api/v1/webhooks/telephony/exotel', [
            'From' => '+919876500111',
            'To' => '+918047189999',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.invalid_webhook_token');

        $this->postJson('/api/v1/webhooks/telephony/exotel', [
            'CallSid' => 'exo_sid_sec_001',
            'Status' => 'completed',
            'Duration' => 42,
        ], ['X-Telephony-Webhook-Token' => $autoToken])
            ->assertOk()
            ->assertJsonPath('data.duration_seconds', 42);

        // 3. Simulate legacy blank webhook_token in DB -> MUST FAIL CLOSED (403), NEVER leak route_to_e164!
        DB::table('tenant_integrations')
            ->where('tenant_id', $tenantId)
            ->where('provider', 'voice_calling')
            ->update([
                'secrets_encrypted' => encrypt(json_encode([
                    'exotel_api_token' => 'exo_tok_1',
                    'twilio_auth_token' => 'twilio_hmac_secret_12345',
                ])),
            ]);

        $blankTokenInbound = $this->postJson('/api/v1/webhooks/telephony/exotel', [
            'From' => '+919876500111',
            'To' => '+918047189999',
        ]);
        $blankTokenInbound->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.invalid_webhook_token');
        $this->assertStringNotContainsString('+919876500222', (string) $blankTokenInbound->getContent());

        // 4. Twilio webhook ALWAYS enforces X-Twilio-Signature HMAC even when webhook_token is blank!
        $twilioParams = [
            'CallSid' => 'tw_sid_sec_001',
            'CallStatus' => 'completed',
            'CallDuration' => '65',
        ];
        // Missing signature -> 403
        $this->post('/api/v1/webhooks/telephony/twilio', $twilioParams, ['Accept' => 'application/json'])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.invalid_webhook_signature');

        // Forged signature -> 403
        $this->post('/api/v1/webhooks/telephony/twilio', $twilioParams, [
            'Accept' => 'application/json',
            'X-Twilio-Signature' => 'forged-invalid-hmac',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.invalid_webhook_signature');

        // Valid Twilio HMAC signature -> 200 OK
        $webhookUrl = url('/api/v1/webhooks/telephony/twilio');
        $sorted = $twilioParams;
        ksort($sorted);
        $sigInput = $webhookUrl;
        foreach ($sorted as $k => $v) {
            $sigInput .= $k.$v;
        }
        $validTwilioSig = base64_encode(hash_hmac('sha1', $sigInput, 'twilio_hmac_secret_12345', true));

        $this->post('/api/v1/webhooks/telephony/twilio', $twilioParams, [
            'Accept' => 'application/json',
            'X-Twilio-Signature' => $validTwilioSig,
        ])->assertOk()
            ->assertJsonPath('data.type', 'cdr_update')
            ->assertJsonPath('data.duration_seconds', 65);

        // 5. Exotel subdomain SSRF validation: reject all malicious hosts with 422
        $ssrfSubdomains = [
            '169.254.169.254',
            '127.0.0.1:6379',
            'evil.example.com',
            'api.exotel.com.evil.com',
            'api.exotel.com/../../latest/meta-data',
            'http://api.exotel.com',
            'user:pass@api.exotel.com',
            'api.exotel.com:8443',
            'metadata.google.internal',
        ];
        foreach ($ssrfSubdomains as $badSubdomain) {
            $this->actAsOwner($ws)->putJson('/api/v1/integrations/voice-calling', [
                'provider' => 'exotel',
                'exotel' => [
                    'subdomain' => $badSubdomain,
                ],
            ])->assertStatus(422);
        }

        // Valid Exotel subdomains are accepted
        foreach (['api.exotel.com', 'api.in.exotel.com', 'ccm-api.exotel.com'] as $goodSubdomain) {
            $this->actAsOwner($ws)->putJson('/api/v1/integrations/voice-calling', [
                'provider' => 'exotel',
                'exotel' => [
                    'subdomain' => $goodSubdomain,
                ],
            ])->assertOk()
                ->assertJsonPath('data.exotel.subdomain', $goodSubdomain);
        }

        // Tampered DB row with SSRF subdomain MUST refuse outbound HTTP dispatch
        $rawFields = json_decode((string) DB::table('tenant_integrations')
            ->where('tenant_id', $tenantId)
            ->where('provider', 'voice_calling')
            ->value('fields_json'), true);
        $rawFields['exotel']['subdomain'] = '169.254.169.254';
        DB::table('tenant_integrations')
            ->where('tenant_id', $tenantId)
            ->where('provider', 'voice_calling')
            ->update(['fields_json' => json_encode($rawFields)]);

        Http::fake();
        $this->actAsOwner($ws)->postJson('/api/v1/integrations/voice-calling/test', [
            'provider' => 'exotel',
            'caller_phone' => '9876543210',
            'callee_phone' => '9876500001',
        ])->assertStatus(502);
        Http::assertNothingSent();
    }

    public function test_crit03_print_profiles_strips_device_token_hash_and_print_jobs_blocks_tcp_ssrf_and_metadata_injection(): void
    {
        $ws = $this->createWorkspace('crit03-print');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;

        $secretHash = hash('sha256', 'super_secret_agent_token_value');
        $lanPrinter = Printer::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Counter LAN Thermal',
            'transport' => 'network',
            'driver' => 'escpos',
            'connection_params' => [
                'ip' => '192.168.1.50',
                'port' => '9100',
            ],
            'device_token' => 'legacy_raw_secret_token',
            'device_token_hash' => $secretHash,
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
        ]);

        // 1. PUT & GET /api/v1/print-profiles MUST NEVER serialize device_token or device_token_hash
        $putProf = $this->actAsOwner($ws)->putJson('/api/v1/print-profiles', [
            'store_id' => $storeId,
            'document_kind' => 'receipt',
            'printer_id' => (string) $lanPrinter->id,
            'driver_name' => 'escpos',
            'cut_mode' => 'partial',
            'open_drawer_on' => 'cash',
        ])->assertOk();
        $this->assertStringNotContainsString('device_token_hash', (string) $putProf->getContent());
        $this->assertStringNotContainsString('device_token', (string) $putProf->getContent());
        $this->assertStringNotContainsString($secretHash, (string) $putProf->getContent());
        $this->assertStringNotContainsString('legacy_raw_secret_token', (string) $putProf->getContent());

        $getProf = $this->actAsOwner($ws)
            ->getJson("/api/v1/print-profiles?store_id={$storeId}")
            ->assertOk();
        $this->assertStringNotContainsString('device_token_hash', (string) $getProf->getContent());
        $this->assertStringNotContainsString('device_token', (string) $getProf->getContent());
        $this->assertStringNotContainsString($secretHash, (string) $getProf->getContent());

        // 2. POST /api/v1/print-jobs with caller SSRF metadata MUST be rejected with 422
        $ssrfCases = [
            ['printer_ip' => '127.0.0.1', 'printer_port' => 9100],
            ['printer_ip' => '127.0.0.1', 'printer_port' => 5432],
            ['printer_ip' => '::1', 'printer_port' => 9100],
            ['printer_ip' => 'localhost', 'printer_port' => 9100],
            ['printer_ip' => '169.254.169.254', 'printer_port' => 9100],
            ['printer_ip' => 'fe80::1', 'printer_port' => 9100],
            ['printer_ip' => '0.0.0.0', 'printer_port' => 9100],
            ['printer_ip' => '::', 'printer_port' => 9100],
            ['printer_ip' => '192.168.1.50', 'printer_port' => 22],
            ['printer_ip' => '192.168.1.50', 'printer_port' => 80],
        ];
        foreach ($ssrfCases as $badMeta) {
            $this->actAsOwner($ws)->postJson('/api/v1/print-jobs', [
                'store_id' => $storeId,
                'kind' => 'receipt',
                'printer_id' => (string) $lanPrinter->id,
                'command_plan' => [
                    'format' => 'escpos',
                    'data' => base64_encode("TEST\n"),
                    'metadata' => $badMeta,
                ],
            ])->assertStatus(422);
        }

        // 3. Caller routing metadata injection (arbitrary LAN IP / device_path) is stripped; DB printer metadata wins
        $jobRes = $this->actAsOwner($ws)->postJson('/api/v1/print-jobs', [
            'store_id' => $storeId,
            'kind' => 'receipt',
            'printer_id' => (string) $lanPrinter->id,
            'command_plan' => [
                'format' => 'escpos',
                'data' => base64_encode("SAFE RECEIPT\n"),
                'metadata' => [
                    'printer_ip' => '10.99.99.99',
                    'printer_port' => '6379',
                    'device_path' => '/etc/cron.d/pwn',
                    'custom_note' => 'keep-non-routing',
                ],
            ],
        ])->assertCreated();

        $savedPlan = json_decode((string) DB::table('print_jobs')->where('id', $jobRes->json('data.id'))->value('command_plan'), true);
        $this->assertSame('192.168.1.50', $savedPlan['metadata']['printer_ip'] ?? null);
        $this->assertSame('9100', $savedPlan['metadata']['printer_port'] ?? null);
        $this->assertArrayNotHasKey('device_path', $savedPlan['metadata'] ?? []);
        $this->assertSame('keep-non-routing', $savedPlan['metadata']['custom_note'] ?? null);

        // 4. DB network printer pointing at SSRF target (cloud metadata / loopback / invalid port) -> 422
        $ssrfPrinter = Printer::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Malicious Metadata Printer',
            'transport' => 'network',
            'driver' => 'escpos',
            'connection_params' => [
                'ip' => '169.254.169.254',
                'port' => '9100',
            ],
            'status' => 'online',
            'is_active' => true,
        ]);

        $this->actAsOwner($ws)->postJson('/api/v1/print-jobs', [
            'store_id' => $storeId,
            'kind' => 'receipt',
            'printer_id' => (string) $ssrfPrinter->id,
            'command_plan' => [
                'format' => 'escpos',
                'data' => base64_encode("SSRF\n"),
            ],
        ])->assertStatus(422);

        $this->actAsOwner($ws)->postJson('/api/v1/print-jobs', [
            'store_id' => $storeId,
            'kind' => 'receipt',
            'purpose' => 'test',
            'printer_id' => (string) $ssrfPrinter->id,
        ])->assertStatus(422);
    }
}
