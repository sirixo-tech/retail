<?php

namespace Tests\Feature;

use App\Modules\Notifications\PlatformMailer;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class TenantIntegrationsPhase1Test extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Priya Nair',
            'email' => 'owner@kaveri.store',
            'password' => 'first-pass-1',
            'business_name' => 'Kaveri Mart',
            'slug' => 'kaveri',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@kaveri.store',
            'password' => 'first-pass-1',
            'slug' => 'kaveri',
        ])->assertOk();
        $this->changeRequiredPassword();
    }

    public function test_platform_config_survives_cache_flush_via_db_table(): void
    {
        PlatformConfig::put([
            'mail' => [
                'host' => 'smtp.example.test',
                'port' => 587,
                'from_address' => 'auth@selfx.test',
            ],
        ]);

        $this->assertDatabaseHas('platform_config_store', ['key' => 'selfx_platform_config_v1']);

        Cache::flush();

        $reloaded = PlatformConfig::all();
        $this->assertSame('smtp.example.test', $reloaded['mail']['host'] ?? null);
        $this->assertSame('auth@selfx.test', $reloaded['mail']['from_address'] ?? null);
    }

    public function test_platform_mailer_send_html_handles_unconfigured_gracefully(): void
    {
        PlatformConfig::put([]);
        $result = app(PlatformMailer::class)->sendHtml(
            'user@example.com',
            'Your OTP',
            '<p>123456</p>'
        );

        $this->assertSame('not_configured', $result['status']);
    }

    public function test_tenant_integrations_catalog_includes_whatsapp_email_and_sms(): void
    {
        $res = $this->getJson('/api/v1/integrations')->assertOk();
        $providers = collect($res->json('data.integrations'))->pluck('provider')->all();

        $this->assertContains('whatsapp', $providers);
        $this->assertContains('email', $providers);
        $this->assertContains('sms', $providers);
    }

    public function test_can_save_and_check_channel_status_for_whatsapp_email_and_sms(): void
    {
        // Initially all 3 channels are not configured
        $initial = $this->getJson('/api/v1/integrations/channel-status')->assertOk();
        $this->assertFalse($initial->json('data.channels.whatsapp.configured'));
        $this->assertFalse($initial->json('data.channels.email.configured'));
        $this->assertFalse($initial->json('data.channels.sms.configured'));

        // Save WhatsApp Business with sender_number & encrypted token
        $this->putJson('/api/v1/integrations/whatsapp', [
            'fields' => [
                'sender_number' => '+919876543210',
                'phone_number_id' => '109283746512345',
                'waba_id' => '102938475610293',
                'api_version' => 'v21.0',
            ],
            'secrets' => [
                'access_token' => 'EAAG_secret_test_token',
            ],
        ])->assertOk()
            ->assertJsonPath('data.integration.fields.sender_number', '+919876543210')
            ->assertJsonPath('data.integration.secret_keys', ['access_token']);

        // Save Tenant Email (SMTP)
        $this->putJson('/api/v1/integrations/email', [
            'fields' => [
                'driver' => 'smtp',
                'host' => 'smtp.kaveri.store',
                'port' => '587',
                'encryption' => 'tls',
                'username' => 'orders@kaveri.store',
                'from_email' => 'orders@kaveri.store',
                'from_name' => 'Kaveri Mart',
            ],
            'secrets' => [
                'password' => 'super-secret-smtp-pass',
            ],
        ])->assertOk()
            ->assertJsonPath('data.integration.fields.from_email', 'orders@kaveri.store')
            ->assertJsonPath('data.integration.secret_keys', ['password']);

        // Save Tenant SMS (Log provider for test verification)
        $this->putJson('/api/v1/integrations/sms', [
            'fields' => [
                'provider' => 'log',
                'sender_header' => 'KAVERI',
                'dlt_entity_id' => '1201159876543210001',
            ],
            'secrets' => [
                'api_key' => 'sms-test-key',
            ],
        ])->assertOk()
            ->assertJsonPath('data.integration.fields.sender_header', 'KAVERI');

        // Test SMS connection (log driver succeeds)
        $this->postJson('/api/v1/integrations/sms/test')
            ->assertOk()
            ->assertJsonPath('data.ok', true);

        // Verify secrets are encrypted in tenant_integrations (not stored plaintext)
        $emailRow = DB::table('tenant_integrations')->where('provider', 'email')->first();
        $this->assertNotNull($emailRow);
        $this->assertStringNotContainsString('super-secret-smtp-pass', (string) $emailRow->secrets_encrypted);

        // Channel status now reports all 3 configured
        $status = $this->getJson('/api/v1/integrations/channel-status')->assertOk();
        $this->assertTrue($status->json('data.channels.whatsapp.configured'));
        $this->assertTrue($status->json('data.channels.email.configured'));
        $this->assertTrue($status->json('data.channels.sms.configured'));
        $this->assertTrue($status->json('data.channels.sms.connected'));
        $this->assertSame('KAVERI', $status->json('data.channels.sms.sender'));
    }

    public function test_sms_probe_rejects_invalid_trai_sender_header(): void
    {
        $this->putJson('/api/v1/integrations/sms', [
            'fields' => [
                'provider' => 'log',
                'sender_header' => 'BAD',
            ],
        ])->assertOk();

        $this->postJson('/api/v1/integrations/sms/test')
            ->assertOk()
            ->assertJsonPath('data.ok', false);
    }
}
