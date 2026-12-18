<?php

namespace Tests\Feature;

use App\Modules\Catalog\Jobs\IngestCatalogPage;
use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Tenancy\Models\Store;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class Phase6IntegrationsAuditTest extends TestCase
{
    use RefreshDatabase;

    public function test_catalog_pull_due_carbon3_fix_dispatches_overdue_source(): void
    {
        $this->seed();
        Bus::fake();

        ExternalSource::query()->updateOrCreate(
            ['provider' => 'open_food_facts'],
            [
                'enabled' => true,
                'licence_note' => 'ODbL',
                'config' => ['cron_sync' => 'hourly'],
                'last_pulled_at' => now()->subMinutes(120),
                'last_cursor_page' => 2,
            ]
        );

        $this->artisan('catalog:pull-due')->assertSuccessful();

        Bus::assertDispatched(IngestCatalogPage::class, function (IngestCatalogPage $job) {
            return $job->provider === 'open_food_facts' && $job->page === 2;
        });
    }

    public function test_platform_config_encrypts_secrets_persists_to_db_and_masks_api_response(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $rawSmtpPass = 'SuperSecretSmtpPass_9988';
        $rawRazorpaySecret = 'rzp_live_secret_776655';

        $this->putJson('/api/v1/platform/settings', [
            'mail' => [
                'host' => 'smtp.example.com',
                'password' => $rawSmtpPass,
            ],
            'gateways' => [
                'razorpay' => [
                    'key_id' => 'rzp_test_1234',
                    'key_secret' => $rawRazorpaySecret,
                ],
            ],
        ])->assertOk();

        // DB row must exist and must NOT contain plaintext secrets
        $dbVal = (string) DB::table('platform_config_store')
            ->where('key', 'selfx_platform_config_v1')
            ->value('value');
        $this->assertNotEmpty($dbVal);
        $this->assertStringNotContainsString($rawSmtpPass, $dbVal);
        $this->assertStringNotContainsString($rawRazorpaySecret, $dbVal);

        // Survives full cache flush
        Cache::flush();
        $decrypted = PlatformConfig::all();
        $this->assertSame($rawSmtpPass, $decrypted['mail']['password']);
        $this->assertSame($rawRazorpaySecret, $decrypted['gateways']['razorpay']['key_secret']);

        // GET /api/v1/platform/settings must mask secrets
        $getRes = $this->getJson('/api/v1/platform/settings')->assertOk();
        $this->assertStringNotContainsString($rawSmtpPass, (string) $getRes->getContent());
        $this->assertStringNotContainsString($rawRazorpaySecret, (string) $getRes->getContent());
    }

    public function test_email_bounce_webhook_records_suppression_for_tenant(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Chan Owner',
            'email' => 'owner@chan.test',
            'password' => 'first-pass-1',
            'business_name' => 'Chan Retail',
            'slug' => 'chan',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $tenantId = (string) Store::query()->firstOrFail()->tenant_id;

        PlatformConfig::put(['mail' => ['bounce_webhook_secret' => 'bounce-secret-2026']]);

        // Unauthenticated bounce webhook without secret is rejected (401)
        $this->postJson("/api/v1/public/integrations/email/{$tenantId}/bounce", [
            'email' => 'bounced@customer.test',
            'reason' => 'bounce',
            'event' => 'hard_bounce',
        ])->assertStatus(401);

        $this->withHeader('X-Webhook-Secret', 'bounce-secret-2026')
            ->postJson("/api/v1/public/integrations/email/{$tenantId}/bounce", [
                'email' => 'bounced@customer.test',
                'reason' => 'bounce',
                'event' => 'hard_bounce',
            ])->assertOk()->assertJsonPath('data.suppressed', true);

        $this->assertDatabaseHas('email_suppressions', [
            'tenant_id' => $tenantId,
            'email' => 'bounced@customer.test',
            'reason' => 'bounce',
        ]);
    }
}
