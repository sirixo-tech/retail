<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Billing\Services\SaasBillingService;
use App\Modules\Catalog\Support\ProviderSchemaRegistry;
use App\Modules\Identity\Models\User;
use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Modules\Notifications\PlatformMailer;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Platform\Support\DeveloperGuidesRegistry;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Http\Controllers\TenantController;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\OpenApiGenerator;
use App\Support\UrlResolver;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use ReflectionMethod;
use Tests\TestCase;

class WaveP2UrlResolverTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'app.url' => 'https://retail.sirixo.com',
            'app.api_url' => null,
            'app.console_url' => null,
            'app.frontend_url' => null,
            'app.admin_url' => null,
            'app.storefront_url' => null,
            'brand.primary_domain' => 'retail.sirixo.com',
            'brand.storefront_domain' => 'retail.sirixo.com',
            'brand.cname_target' => 'retail.sirixo.com',
            'brand.support_email' => 'support@sirixo.com',
        ]);
    }

    public function test_default_production_origin_and_surface_helpers(): void
    {
        $this->assertSame('https://retail.sirixo.com', UrlResolver::primaryOrigin());
        $this->assertSame('https://retail.sirixo.com/api/v1', UrlResolver::apiBaseUrl());
        $this->assertSame('https://retail.sirixo.com/api/v1/webhooks/phonepe', UrlResolver::webhookUrl('/api/v1/webhooks/phonepe'));
        $this->assertSame('https://retail.sirixo.com/login', UrlResolver::consoleUrl('/login'));
        $this->assertSame('https://retail.sirixo.com/superadmin', UrlResolver::adminUrl());
        $this->assertSame('https://retail.sirixo.com/superadmin/tenants', UrlResolver::adminUrl('/tenants'));
        $this->assertSame('https://retail.sirixo.com/track', UrlResolver::storefrontUrl('/track'));
        $this->assertSame('https://retail.sirixo.com/store/fresh-mart', UrlResolver::storePublicUrl('fresh-mart'));
        $this->assertSame('https://retail.sirixo.com/store/fresh-mart/deals', UrlResolver::storePublicUrl('fresh-mart', null, 'deals'));
        $this->assertSame(
            'https://retail.sirixo.com/track?order=ORD-1001&token=tok_abc&store=fresh-mart',
            UrlResolver::trackOrderUrl('ORD-1001', 'tok_abc', null, 'fresh-mart'),
        );
        $this->assertSame('https://retail.sirixo.com/pay/pay_tok_99', UrlResolver::paymentLinkUrl('pay_tok_99'));
        $this->assertSame(
            'https://retail.sirixo.com/customer-display?terminal=POS-1&store=fresh-mart',
            UrlResolver::customerDisplayUrl('POS-1', 'fresh-mart'),
        );
        $this->assertSame('fresh-mart.retail.sirixo.com', UrlResolver::tenantDomain('fresh-mart'));
    }

    public function test_verified_custom_white_label_domain_takes_precedence(): void
    {
        $tenantId = $this->insertTenant([
            'slug' => 'acme-fresh',
            'subdomain' => 'acme',
            'custom_domain' => 'shop.acme.com',
            'custom_domain_verified_at' => now(),
        ]);

        $this->assertSame('https://shop.acme.com', UrlResolver::resolveTenantOrigin($tenantId, 'storefront'));
        $this->assertSame('https://shop.acme.com/login', UrlResolver::consoleUrl('/login', $tenantId));
        $this->assertSame('https://shop.acme.com/track', UrlResolver::storefrontUrl('/track', $tenantId));
        $this->assertSame('https://shop.acme.com/store/acme-fresh', UrlResolver::storePublicUrl('acme-fresh', $tenantId));
        $this->assertSame(
            'https://shop.acme.com/track?order=ORD-42&token=sec123',
            UrlResolver::trackOrderUrl('ORD-42', 'sec123', $tenantId),
        );
        $this->assertSame('https://shop.acme.com/pay/tok_acme', UrlResolver::paymentLinkUrl('tok_acme', $tenantId));
        $this->assertSame('shop.acme.com', UrlResolver::tenantDomain('acme-fresh', $tenantId));
        $this->assertContains('shop.acme.com', UrlResolver::allowedRedirectHosts($tenantId));
    }

    public function test_unverified_custom_domain_is_ignored_safely(): void
    {
        $tenantWithSub = $this->insertTenant([
            'slug' => 'unverified-sub',
            'subdomain' => 'acme',
            'custom_domain' => 'evil.unverified.example',
            'custom_domain_verified_at' => null,
        ]);

        $this->assertSame('https://acme.retail.sirixo.com', UrlResolver::resolveTenantOrigin($tenantWithSub, 'storefront'));
        $this->assertSame('https://acme.retail.sirixo.com/store/unverified-sub', UrlResolver::storePublicUrl('unverified-sub', $tenantWithSub));
        $this->assertSame('acme.retail.sirixo.com', UrlResolver::tenantDomain('unverified-sub', $tenantWithSub));

        $tenantWithoutSub = $this->insertTenant([
            'slug' => 'unverified-plain',
            'subdomain' => null,
            'custom_domain' => 'spoof.unverified.example',
            'custom_domain_verified_at' => null,
        ]);

        $this->assertNull(UrlResolver::resolveTenantOrigin($tenantWithoutSub, 'storefront'));
        $this->assertSame('https://retail.sirixo.com/store/unverified-plain', UrlResolver::storePublicUrl('unverified-plain', $tenantWithoutSub));
        $this->assertSame('unverified-plain.retail.sirixo.com', UrlResolver::tenantDomain('unverified-plain', $tenantWithoutSub));
    }

    public function test_tenant_subdomain_resolution(): void
    {
        $tenantId = $this->insertTenant([
            'slug' => 'acme-retail',
            'subdomain' => 'acme',
            'custom_domain' => null,
            'custom_domain_verified_at' => null,
        ]);

        $this->assertSame('https://acme.retail.sirixo.com', UrlResolver::resolveTenantOrigin($tenantId, 'storefront'));
        $this->assertSame('https://acme.retail.sirixo.com/login', UrlResolver::consoleUrl('/login', $tenantId));
        $this->assertSame('https://acme.retail.sirixo.com/store/acme-retail', UrlResolver::storePublicUrl('acme-retail', $tenantId));
        $this->assertSame('acme.retail.sirixo.com', UrlResolver::tenantDomain('acme-retail', $tenantId));
    }

    public function test_localhost_fallback_is_refused_in_production_environment(): void
    {
        $originalEnv = $this->app['env'];
        $this->app['env'] = 'production';

        try {
            config([
                'app.env' => 'production',
                'app.url' => 'http://localhost:8000',
                'app.api_url' => 'http://127.0.0.1:8000',
                'app.console_url' => 'http://localhost:3002',
                'app.frontend_url' => 'http://localhost:3000',
                'app.admin_url' => 'http://localhost:3001/superadmin',
                'app.storefront_url' => 'http://localhost:3003',
                'brand.primary_domain' => 'localhost',
                'brand.storefront_domain' => '127.0.0.1',
            ]);

            $this->assertSame('https://retail.sirixo.com', UrlResolver::primaryOrigin());
            $this->assertSame('https://retail.sirixo.com', UrlResolver::apiOrigin());
            $this->assertSame('https://retail.sirixo.com/login', UrlResolver::consoleUrl('/login'));
            $this->assertSame('https://retail.sirixo.com/superadmin/tenants', UrlResolver::adminUrl('/tenants'));
            $this->assertSame('https://retail.sirixo.com/store/demo', UrlResolver::storePublicUrl('demo'));
            $this->assertSame('https://retail.sirixo.com/api/v1/public/webhooks/phonepe', UrlResolver::webhookUrl('/api/v1/public/webhooks/phonepe'));

            $allowed = UrlResolver::allowedRedirectHosts();
            $this->assertNotContains('localhost', $allowed);
            $this->assertNotContains('127.0.0.1', $allowed);
            $this->assertContains('retail.sirixo.com', $allowed);
        } finally {
            $this->app['env'] = $originalEnv;
            config(['app.env' => $originalEnv]);
        }
    }

    public function test_openapi_generator_export_command_and_committed_spec_emit_zero_localhost_urls(): void
    {
        $liveSpec = app(OpenApiGenerator::class)->generate();
        $this->assertSame('https://retail.sirixo.com', $liveSpec['servers'][0]['url'] ?? null);

        // Even if APP_URL is localhost during local dev export, openapi:export must never write localhost
        config(['app.url' => 'http://localhost:8000']);
        $tmpPath = storage_path('framework/testing/openapi-wave-p2-test.json');
        @unlink($tmpPath);

        $exitCode = Artisan::call('openapi:export', ['--path' => $tmpPath]);
        $this->assertSame(0, $exitCode);
        $this->assertFileExists($tmpPath);

        $exported = json_decode((string) file_get_contents($tmpPath), true, 512, JSON_THROW_ON_ERROR);
        @unlink($tmpPath);

        $this->assertSame('https://retail.sirixo.com', $exported['servers'][0]['url'] ?? null);
        $this->assertStringNotContainsString('localhost', (string) ($exported['servers'][0]['url'] ?? ''));

        $committedPath = dirname(base_path()).'/docs/api/openapi.json';
        $this->assertFileExists($committedPath);
        $committed = json_decode((string) file_get_contents($committedPath), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame('https://retail.sirixo.com', $committed['servers'][0]['url'] ?? null);
    }

    public function test_emails_notifications_billing_guides_and_tenant_urls_emit_zero_localhost_or_selfx_in(): void
    {
        $this->seed();

        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Acme Owner',
            'email' => 'owner@acme-urltest.test',
            'password' => 'StrongPass!123',
            'business_name' => 'Acme UrlTest Mart',
            'legal_name' => 'Acme UrlTest Pvt Ltd',
            'slug' => 'acme-urltest',
            'kind' => 'single_store',
            'plan_code' => 'professional',
            'cycle' => 'monthly',
        ], null);

        $tenant->update([
            'custom_domain' => 'shop.acme-urltest.com',
            'custom_domain_verified_at' => now(),
            'access_method' => 'custom_domain',
        ]);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();

        // 1. StoreOrderNotifier tracking URL uses verified custom domain (zero localhost)
        $notifier = app(StoreOrderNotifier::class);
        $resolveTracking = new ReflectionMethod($notifier, 'resolveTrackingUrl');
        $resolveTracking->setAccessible(true);
        $trackingUrl = (string) $resolveTracking->invoke($notifier, $store, 'ORD-7788', '+919876543210');
        $this->assertStringStartsWith('https://shop.acme-urltest.com/track?', $trackingUrl);
        $this->assertStringNotContainsString('localhost', $trackingUrl);

        // 2. SaasBillingService::sendBillingReminder injects verified console_url (zero localhost:3000)
        $capturedVars = [];
        $mockMailer = $this->createMock(PlatformMailer::class);
        $mockMailer->expects($this->once())
            ->method('sendTemplate')
            ->willReturnCallback(function (string $tpl, string $to, array $vars) use (&$capturedVars): array {
                $capturedVars = $vars;

                return ['status' => 'sent', 'detail' => 'ok'];
            });
        $this->app->instance(PlatformMailer::class, $mockMailer);

        app(SaasBillingService::class)->sendBillingReminder('subscription_renewal_reminder', (string) $tenant->id, []);
        $this->assertSame('https://shop.acme-urltest.com', $capturedVars['console_url'] ?? null);
        $this->assertStringNotContainsString('localhost', (string) ($capturedVars['console_url'] ?? ''));

        // 3. AuthController forgotPassword email link uses tenant verified domain (zero localhost)
        $this->app->forgetInstance(PlatformMailer::class);
        $realMailerMock = $this->createMock(PlatformMailer::class);
        $realMailerMock->method('applyConfig')->willReturn(true);
        $this->app->instance(PlatformMailer::class, $realMailerMock);

        $sentResetBody = null;
        Mail::shouldReceive('raw')->once()->withArgs(function (string $text, callable $callback) use (&$sentResetBody): bool {
            $sentResetBody = $text;

            return true;
        });

        $owner = User::query()->where('email', 'owner@acme-urltest.test')->firstOrFail();
        $owner->update(['status' => 'active']);

        $this->postJson('/api/v1/auth/forgot-password', [
            'email' => 'owner@acme-urltest.test',
        ])->assertOk();

        $this->assertIsString($sentResetBody);
        $this->assertStringContainsString('https://shop.acme-urltest.com/reset-password?token=', $sentResetBody);
        $this->assertStringNotContainsString('localhost', $sentResetBody);

        // 4. PaymentLinkController email link uses UrlResolver::paymentLinkUrl (zero localhost)
        $payLinkUrl = UrlResolver::paymentLinkUrl('tok_live_42', (string) $tenant->id);
        $this->assertSame('https://shop.acme-urltest.com/pay/tok_live_42', $payLinkUrl);
        $this->assertStringNotContainsString('localhost', $payLinkUrl);

        // 5. MarketingDispatchService resolves verified custom domain + canonical API base
        $marketingUrls = app(MarketingDispatchService::class)->resolveStorefrontUrl((string) $tenant->id);
        $this->assertSame('https://shop.acme-urltest.com/', $marketingUrls['store_url']);
        $this->assertSame('https://retail.sirixo.com', $marketingUrls['api_base']);

        // 6. DeveloperGuidesRegistry uses UrlResolver::primaryOrigin() when baseUrl is blank
        $guidesPayload = app(DeveloperGuidesRegistry::class)->build('');
        $guidesJson = json_encode($guidesPayload);
        $this->assertIsString($guidesJson);
        $this->assertStringNotContainsString('localhost:8000', $guidesJson);

        // 7. ProviderSchemaRegistry contains zero stale selfx.in references
        $schemasJson = json_encode(ProviderSchemaRegistry::all());
        $this->assertIsString($schemasJson);
        $this->assertStringNotContainsString('selfx.in', $schemasJson);

        // 8. TenantController::resource() never emits stale .retail.selfx.in
        $tenantController = app(TenantController::class);
        $resourceMethod = new ReflectionMethod($tenantController, 'resource');
        $resourceMethod->setAccessible(true);
        $tenantResource = $resourceMethod->invoke($tenantController, $tenant->fresh());
        $this->assertSame('shop.acme-urltest.com', $tenantResource['domain'] ?? null);
        $this->assertStringNotContainsString('selfx.in', (string) ($tenantResource['domain'] ?? ''));
    }

    public function test_sanctum_config_builds_production_stateful_domains_without_localhost(): void
    {
        $vars = ['APP_ENV', 'SANCTUM_STATEFUL_DOMAINS', 'BRAND_PRIMARY_DOMAIN', 'APP_URL'];
        $backup = [];
        foreach ($vars as $key) {
            $backup[$key] = [
                'getenv' => getenv($key),
                'env' => array_key_exists($key, $_ENV) ? $_ENV[$key] : null,
                'has_env' => array_key_exists($key, $_ENV),
                'server' => array_key_exists($key, $_SERVER) ? $_SERVER[$key] : null,
                'has_server' => array_key_exists($key, $_SERVER),
            ];
        }

        $this->setEnvValue('APP_ENV', 'production');
        $this->setEnvValue('SANCTUM_STATEFUL_DOMAINS', '');
        $this->setEnvValue('BRAND_PRIMARY_DOMAIN', 'retail.sirixo.com');
        $this->setEnvValue('APP_URL', 'https://retail.sirixo.com');

        try {
            /** @var array{stateful: list<string>} $sanctumConfig */
            $sanctumConfig = require base_path('config/sanctum.php');
            $stateful = $sanctumConfig['stateful'];

            $this->assertContains('retail.sirixo.com', $stateful);
            $this->assertContains('*.retail.sirixo.com', $stateful);
            $this->assertNotContains('localhost', $stateful);
            $this->assertNotContains('localhost:3000', $stateful);
            $this->assertNotContains('127.0.0.1:8000', $stateful);
        } finally {
            foreach ($backup as $key => $state) {
                if ($state['getenv'] === false) {
                    putenv($key);
                } else {
                    putenv("{$key}={$state['getenv']}");
                }
                if ($state['has_env']) {
                    $_ENV[$key] = $state['env'];
                } else {
                    unset($_ENV[$key]);
                }
                if ($state['has_server']) {
                    $_SERVER[$key] = $state['server'];
                } else {
                    unset($_SERVER[$key]);
                }
            }
        }
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function insertTenant(array $overrides): string
    {
        $id = (string) Str::uuid7();
        $slug = (string) ($overrides['slug'] ?? 'tenant-'.Str::lower(Str::random(6)));

        DB::table('tenants')->insert(array_merge([
            'id' => $id,
            'name' => ucfirst($slug),
            'slug' => $slug,
            'kind' => 'single_store',
            'status' => 'active',
            'email' => $slug.'@example.test',
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));

        return $id;
    }

    private function setEnvValue(string $key, string $value): void
    {
        putenv("{$key}={$value}");
        $_ENV[$key] = $value;
        $_SERVER[$key] = $value;
    }
}
