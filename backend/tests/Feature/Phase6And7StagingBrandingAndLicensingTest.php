<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\BrandConfig;
use App\Support\Licensing\Ed25519LicenseService;
use App\Support\Tenancy\TenantContext;
use Database\Seeders\StagingSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class Phase6And7StagingBrandingAndLicensingTest extends TestCase
{
    use RefreshDatabase;

    public function test_staging_seeder_is_idempotent_and_seeds_retail_topology_and_five_plans(): void
    {
        $this->seed(StagingSeeder::class);
        $this->seed(StagingSeeder::class);

        // Q2: 5 plans preserved (3 single_store + 2 organization)
        $this->assertSame(5, DB::table('plans')->count());
        $this->assertSame(3, DB::table('plans')->where('target_kind', 'single_store')->count());
        $this->assertSame(2, DB::table('plans')->where('target_kind', 'organization')->count());

        $tenant = DB::table('tenants')->where('slug', 'staging-mart')->first();
        $this->assertNotNull($tenant);

        $storesCount = DB::table('stores')->where('tenant_id', $tenant->id)->count();
        $this->assertSame(4, $storesCount); // Default + Indiranagar Branch + Central Warehouse + In-Store Hub
        $this->assertSame(1, DB::table('stores')->where('tenant_id', $tenant->id)->where('warehouse_type', 'warehouse')->count());
        $this->assertSame(1, DB::table('stores')->where('tenant_id', $tenant->id)->where('warehouse_type', 'in_store_hub')->count());

        $this->assertSame(5, DB::table('store_items')->where('tenant_id', $tenant->id)->count());
        $this->assertSame(5, DB::table('stock_ledger_entries')->where('tenant_id', $tenant->id)->where('reason', 'opening')->count());
        $this->assertSame(0, DB::table('product_license_keys')->where('tenant_id', $tenant->id)->count());
    }

    public function test_option_c_custom_domain_white_label_and_q6_saas_routing(): void
    {
        $this->seed(StagingSeeder::class);

        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $owner = User::query()->where('email', 'owner@staging-mart.test')->firstOrFail();

        // Q6: Default SaaS storefront URL routes via /store/{slug}
        $brandSvc = app(BrandConfig::class);
        $this->assertSame('https://retail.sirixo.com/store/staging-mart', $brandSvc->storefrontUrl('staging-mart', $tenant));

        // Unverified or unknown domain must be refused by Caddy On-Demand TLS ask endpoint
        $this->getJson('/api/v1/public/domains/allow?domain=shop.acmetest.com')->assertStatus(403);
        $this->getJson('/api/v1/public/domains/allow?domain=retail.sirixo.com')->assertOk();

        // Tenant owner configures custom domain (Business plan has module.custom_domain = 1)
        $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id])
            ->putJson('/api/v1/tenant/custom-domain', [
                'custom_domain' => 'shop.acmetest.com',
            ])
            ->assertOk()
            ->assertJsonPath('data.custom_domain', 'shop.acmetest.com')
            ->assertJsonPath('data.verified', false);

        $tenant->refresh();
        $this->assertNotEmpty($tenant->custom_domain_verification_token);

        // Still blocked for TLS until verified
        $this->getJson('/api/v1/public/domains/allow?domain=shop.acmetest.com')->assertStatus(403);

        // Verify DNS ownership & set white-label branding
        $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id])
            ->postJson('/api/v1/tenant/custom-domain/verify', [
                'verification_token' => $tenant->custom_domain_verification_token,
            ])
            ->assertOk()
            ->assertJsonPath('data.verified', true)
            ->assertJsonPath('data.active_storefront_url', 'https://shop.acmetest.com/');

        $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id])
            ->putJson('/api/v1/tenant/brand', [
                'app_name' => 'Acme Fresh Mart',
                'short_name' => 'Acme',
                'support_email' => 'care@acmetest.com',
                'accent_hex' => '#1D4ED8',
                'powered_by_visible' => false,
            ])
            ->assertOk();

        // Caddy TLS endpoint now allows verified domain
        $this->getJson('/api/v1/public/domains/allow?domain=shop.acmetest.com')
            ->assertOk()
            ->assertJsonPath('data.allowed', true);

        // Public Brand API & Dynamic PWA Manifest leak ZERO "SelfX" or "retail.sirixo.com" strings
        $brandRes = $this->getJson('/api/v1/public/brand?host=shop.acmetest.com')->assertOk();
        $brandRes->assertJsonPath('data.app_name', 'Acme Fresh Mart')
            ->assertJsonPath('data.short_name', 'Acme')
            ->assertJsonPath('data.domain', 'shop.acmetest.com')
            ->assertJsonPath('data.white_label', true)
            ->assertJsonPath('data.powered_by_visible', false);

        $rawBrandJson = strtolower((string) $brandRes->getContent());
        $this->assertStringNotContainsString('selfx', $rawBrandJson);
        $this->assertStringNotContainsString('retail.sirixo.com', $rawBrandJson);

        $manifestRes = $this->get('/api/v1/public/manifest.webmanifest?host=shop.acmetest.com')
            ->assertOk();
        $this->assertStringContainsString('Acme Fresh Mart', (string) $manifestRes->getContent());
        $this->assertStringNotContainsString('SelfX', (string) $manifestRes->getContent());
    }

    public function test_option_a_ed25519_offline_licensing_grace_entitlements_and_saas_route_isolation(): void
    {
        $this->seed(StagingSeeder::class);

        $svc = app(Ed25519LicenseService::class);
        $kp = $svc->generateKeypair();

        $expiresAt = now()->addDays(30);
        $payload = [
            'license_id' => 'LIC-2026-ACME01',
            'client_name' => 'Acme Enterprise Retail',
            'edition' => 'enterprise_licensed',
            'allowed_domains' => ['retail.acmemart.in'],
            'issued_at' => now()->toIso8601String(),
            'expires_at' => $expiresAt->toIso8601String(),
            'offline_grace_days' => 14,
            'limits' => [
                'stores' => 12,
                'warehouses' => 4,
                'terminals' => 30,
                'staff' => 80,
                'products' => 50000,
            ],
            'modules' => ['pos', 'inventory', 'storefront', 'ai'],
        ];

        $token = $svc->issue($payload, $kp['secret_key_b64']);

        // 1. Offline verification passes for valid domain & time
        $ok = $svc->verify($token, $kp['public_key_b64'], 'retail.acmemart.in');
        $this->assertTrue($ok['valid']);
        $this->assertSame('valid', $ok['status']);

        // 2. Domain mismatch rejected
        $wrongHost = $svc->verify($token, $kp['public_key_b64'], 'pirate.evil.test');
        $this->assertFalse($wrongHost['valid']);
        $this->assertSame('invalid', $wrongHost['status']);

        // 3. Payload tampering rejected
        [$encodedPayload, $encodedSig] = explode('.', $token);
        $tampered = rtrim(strtr(base64_encode(json_encode(array_merge($payload, ['limits' => ['stores' => 999]]))), '+/', '-_'), '=').'.'.$encodedSig;
        $tamperCheck = $svc->verify($tampered, $kp['public_key_b64'], 'retail.acmemart.in');
        $this->assertFalse($tamperCheck['valid']);
        $this->assertSame('invalid', $tamperCheck['status']);

        // 4. Offline 14-day grace period honored, then hard-blocked past grace
        $inGrace = $svc->verify($token, $kp['public_key_b64'], 'retail.acmemart.in', $expiresAt->copy()->addDays(7));
        $this->assertTrue($inGrace['valid']);
        $this->assertSame('grace', $inGrace['status']);

        $pastGrace = $svc->verify($token, $kp['public_key_b64'], 'retail.acmemart.in', $expiresAt->copy()->addDays(15));
        $this->assertFalse($pastGrace['valid']);
        $this->assertSame('expired', $pastGrace['status']);

        // 5. Switch to APP_DEPLOYMENT_MODE=licensed and verify Entitlements + SaaS route hiding
        config([
            'deployment.mode' => 'licensed',
            'license.public_key_b64' => $kp['public_key_b64'],
            'license.license_key' => $token,
        ]);

        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $entitlement = app(Entitlement::class);
        $this->assertSame(12, $entitlement->value((string) $tenant->id, 'limit.stores'));
        $this->assertSame(30, $entitlement->value((string) $tenant->id, 'limit.counters'));
        $this->assertTrue($entitlement->allows((string) $tenant->id, 'module.pos'));
        $this->assertTrue($entitlement->allows((string) $tenant->id, 'module.ai_reports'));
        $this->assertFalse($entitlement->allows((string) $tenant->id, 'module.whatsapp'));

        $admin = User::query()->where('email', 'admin@selfx.test')->firstOrFail();

        // SaaS-only endpoints cleanly return 404 in licensed mode
        $this->actingAs($admin)->getJson('/api/v1/platform/tenants')->assertStatus(404);
        $this->postJson('/api/v1/auth/register-tenant', [])->assertStatus(404);
        $this->getJson('/api/v1/platform/plans')->assertStatus(404);

        // Licensed System Admin endpoints remain active, reject tampered keys, and emit zero-PII heartbeat
        $licRes = $this->actingAs($admin)->getJson('/api/v1/platform/license')->assertOk();
        $licRes->assertJsonPath('data.deployment_mode', 'licensed')
            ->assertJsonPath('data.license.status', 'valid')
            ->assertJsonPath('data.heartbeat_preview.license_id', 'LIC-2026-ACME01');

        $heartbeat = $licRes->json('data.heartbeat_preview');
        $this->assertArrayNotHasKey('customers', $heartbeat);
        $this->assertArrayNotHasKey('revenue', $heartbeat);
        $this->assertArrayNotHasKey('emails', $heartbeat);

        $this->actingAs($admin)
            ->putJson('/api/v1/platform/license', ['license_key' => $tampered])
            ->assertStatus(422);

        $this->actingAs($admin)
            ->putJson('/api/v1/platform/brand', [
                'app_name' => 'Acme Licensed Cloud',
                'short_name' => 'Acme',
                'domain' => 'retail.acmemart.in',
                'powered_by_visible' => false,
            ])
            ->assertOk()
            ->assertJsonPath('data.brand.app_name', 'Acme Licensed Cloud')
            ->assertJsonPath('data.brand.white_label', true);
    }

    public function test_super_admin_platform_brand_persists_in_saas_mode_without_altering_public_brand(): void
    {
        $this->seed(StagingSeeder::class);

        config(['deployment.mode' => 'saas']);
        $admin = User::query()->where('email', 'admin@selfx.test')->firstOrFail();

        $this->actingAs($admin)
            ->putJson('/api/v1/platform/brand', [
                'app_name' => 'Staged Enterprise Retail',
                'short_name' => 'StagedRetail',
                'accent_hex' => '#0f766e',
                'powered_by_visible' => false,
            ])
            ->assertOk()
            ->assertJsonPath('data.brand.app_name', 'Staged Enterprise Retail')
            ->assertJsonPath('data.brand.short_name', 'StagedRetail')
            ->assertJsonPath('data.brand.accent_hex', '#0F766E')
            ->assertJsonPath('data.brand.powered_by_visible', false)
            ->assertJsonPath('data.brand.deployment_mode', 'saas')
            ->assertJsonPath('data.brand.white_label', false);

        // Reloading /api/v1/platform/license in saas mode retains saved brand edits
        $this->actingAs($admin)
            ->getJson('/api/v1/platform/license')
            ->assertOk()
            ->assertJsonPath('data.deployment_mode', 'saas')
            ->assertJsonPath('data.brand.app_name', 'Staged Enterprise Retail')
            ->assertJsonPath('data.brand.short_name', 'StagedRetail')
            ->assertJsonPath('data.brand.accent_hex', '#0F766E')
            ->assertJsonPath('data.brand.powered_by_visible', false)
            ->assertJsonPath('data.brand.white_label', false);

        // Public /api/v1/public/brand stays SaaS default until APP_DEPLOYMENT_MODE=licensed
        $this->getJson('/api/v1/public/brand')
            ->assertOk()
            ->assertJsonPath('data.app_name', (string) config('brand.app_name', 'SelfX Retail'))
            ->assertJsonPath('data.deployment_mode', 'saas')
            ->assertJsonPath('data.white_label', false);
    }

    public function test_saas_to_licensed_export_and_import_achieves_100_percent_row_and_ledger_parity(): void
    {
        $this->seed(StagingSeeder::class);

        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $tenantId = (string) $tenant->id;
        $exportPath = sys_get_temp_dir().'/staging-mart-licensed-'.uniqid().'.json';

        try {
            // 1. Export single SaaS tenant with checksum manifest
            $exitExport = Artisan::call('tenant:export-licensed', [
                'tenant' => 'staging-mart',
                '--output' => $exportPath,
            ]);
            $this->assertSame(0, $exitExport);
            $this->assertFileExists($exportPath);

            $archive = json_decode((string) file_get_contents($exportPath), true);
            $this->assertSame($tenantId, $archive['tenant_id']);
            $this->assertSame(4, $archive['manifest']['table_counts']['stores']);
            $this->assertSame(5, $archive['manifest']['table_counts']['store_items']);
            $this->assertSame(0, $archive['manifest']['table_counts']['product_license_keys']);
            $this->assertGreaterThan(0, $archive['manifest']['stock_ledger_net_qty']);

            $expectedLedgerNet = (float) $archive['manifest']['stock_ledger_net_qty'];

            // 2. Simulate fresh Licensed target DB by wiping tenant's records
            app(TenantContext::class)->withoutTenantScope(function () use ($tenantId): void {
                $driver = DB::getDriverName();
                $storeIds = DB::table('stores')->where('tenant_id', $tenantId)->pluck('id')->all();
                $itemIds = DB::table('store_items')->where('tenant_id', $tenantId)->pluck('id')->all();

                if ($driver === 'sqlite') {
                    DB::statement('PRAGMA foreign_keys = OFF');
                } elseif ($driver === 'pgsql') {
                    DB::statement('ALTER TABLE stock_ledger_entries DISABLE TRIGGER trg_stock_ledger_immutable');
                }
                try {
                    if ($storeIds !== [] && Schema::hasTable('stock_balances')) {
                        DB::table('stock_balances')->whereIn('store_id', $storeIds)->delete();
                    }
                    if ($itemIds !== [] && Schema::hasTable('store_item_prices')) {
                        DB::table('store_item_prices')->whereIn('store_item_id', $itemIds)->delete();
                    }
                    foreach ([
                        'product_license_keys',
                        'stock_ledger_entries',
                        'stock_batches',
                        'store_item_barcodes',
                        'store_items',
                        'delivery_time_slots',
                        'warehouse_locations',
                        'suppliers',
                        'staff_profiles',
                        'roles',
                        'stores',
                    ] as $table) {
                        if (Schema::hasTable($table)
                            && Schema::hasColumn($table, 'tenant_id')) {
                            DB::table($table)->where('tenant_id', $tenantId)->delete();
                        }
                    }
                    DB::table('tenants')->where('id', $tenantId)->delete();
                } finally {
                    try {
                        if ($driver === 'sqlite') {
                            DB::statement('PRAGMA foreign_keys = ON');
                        } elseif ($driver === 'pgsql') {
                            DB::statement('ALTER TABLE stock_ledger_entries ENABLE TRIGGER trg_stock_ledger_immutable');
                        }
                    } catch (\Throwable) {
                        // Do not mask an earlier exception if transaction is aborted
                    }
                }
            });

            $this->assertSame(0, DB::table('stores')->where('tenant_id', $tenantId)->count());
            $this->assertSame(0, DB::table('stock_ledger_entries')->where('tenant_id', $tenantId)->count());

            // 3. Import into clean DB and assert 100% row-count + stock-ledger parity
            $exitImport = Artisan::call('licensed:import', ['archive' => $exportPath]);
            $this->assertSame(0, $exitImport, Artisan::output());

            $this->assertSame(1, DB::table('tenants')->where('id', $tenantId)->count());
            $this->assertSame(4, DB::table('stores')->where('tenant_id', $tenantId)->count());
            $this->assertSame(5, DB::table('store_items')->where('tenant_id', $tenantId)->count());
            $this->assertSame(0, DB::table('product_license_keys')->where('tenant_id', $tenantId)->count());

            $actualLedgerNet = round((float) DB::table('stock_ledger_entries')->where('tenant_id', $tenantId)->sum('qty_delta'), 4);
            $this->assertEqualsWithDelta($expectedLedgerNet, $actualLedgerNet, 0.0001);

            // 4. Tampered archive must be rejected by SHA-256 check
            $tamperedPath = $exportPath.'.tampered.json';
            $tamperedArchive = $archive;
            $tamperedArchive['data']['stores'][0]['name'] = 'Tampered Store';
            file_put_contents($tamperedPath, json_encode($tamperedArchive));
            try {
                $exitTampered = Artisan::call('licensed:import', ['archive' => $tamperedPath]);
                $this->assertNotSame(0, $exitTampered);
            } finally {
                @unlink($tamperedPath);
            }
        } finally {
            @unlink($exportPath);
        }
    }
}
