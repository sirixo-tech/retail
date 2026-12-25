<?php

namespace Tests\Feature;

use App\Console\Commands\LicensedImportCommand;
use App\Console\Commands\TenantExportLicensedCommand;
use App\Http\Middleware\VerifyBrowserCsrf;
use App\Jobs\GenerateEInvoiceJob;
use App\Jobs\ProcessTenantCatalogImportJob;
use App\Modules\Identity\Models\User;
use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Notifications\PlatformMailer;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Pos\Models\Sale;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\EInvoiceService;
use App\Support\PlatformConfig;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Database\Seeders\StagingSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Mockery;
use RuntimeException;
use Tests\TestCase;

class WaveP5JobsQueueAndSecurityTest extends TestCase
{
    use RefreshDatabase;

    private function createTenantWithOwner(string $slug, string $planCode = 'enterprise', string $kind = 'organization'): array
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Owner '.Str::upper($slug),
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'business_name' => 'Business '.Str::upper($slug),
            'slug' => $slug,
            'kind' => $kind,
            'plan_code' => $planCode,
        ])->assertCreated();

        $tenantId = (string) $res->json('data.id');
        $store = Store::withoutTenancy()->where('tenant_id', $tenantId)->firstOrFail();

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        return [
            'tenant_id' => $tenantId,
            'store_id' => (string) $store->id,
            'email' => "owner@{$slug}.test",
            'slug' => $slug,
        ];
    }

    public function test_send_report_schedules_discovers_across_tenants_delivers_via_tenant_service_and_isolates_failures(): void
    {
        $t1 = $this->createTenantWithOwner('rep-t1', 'enterprise');
        $t2 = $this->createTenantWithOwner('rep-t2', 'enterprise');

        // Configure Tenant 1 email integration (enabled) and Tenant 2 email integration (disabled -> falls back to PlatformMailer)
        TenantIntegrationStore::put($t1['tenant_id'], 'email', [
            'enabled' => true,
            'fields' => [
                'driver' => 'smtp',
                'host' => 'smtp.tenant1.test',
                'port' => 587,
                'from_email' => 'reports@rep-t1.test',
                'from_name' => 'Rep T1 Store',
            ],
        ]);

        // Seed a valid sale 4 days ago (included in weekly window) + a cancelled sale (excluded!)
        $counter1Id = (string) DB::table('counters')->where('store_id', $t1['store_id'])->value('id');
        $saleId = (string) Str::uuid7();
        $cancelledSaleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            [
                'id' => $saleId,
                'tenant_id' => $t1['tenant_id'],
                'store_id' => $t1['store_id'],
                'counter_id' => $counter1Id,
                'client_uuid' => (string) Str::uuid7(),
                'number' => 'INV-W5-001',
                'gst_pricing_mode' => 'inclusive',
                'subtotal_paise' => 100000,
                'discount_paise' => 0,
                'cgst_paise' => 9000,
                'sgst_paise' => 9000,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'round_off_paise' => 0,
                'total_paise' => 118000,
                'status' => 'completed',
                'created_at' => now()->subDays(4),
                'updated_at' => now()->subDays(4),
            ],
            [
                'id' => $cancelledSaleId,
                'tenant_id' => $t1['tenant_id'],
                'store_id' => $t1['store_id'],
                'counter_id' => $counter1Id,
                'client_uuid' => (string) Str::uuid7(),
                'number' => 'INV-W5-CANCEL',
                'gst_pricing_mode' => 'inclusive',
                'subtotal_paise' => 50000,
                'discount_paise' => 0,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'round_off_paise' => 0,
                'total_paise' => 50000,
                'status' => 'cancelled',
                'created_at' => now()->subHours(2),
                'updated_at' => now()->subHours(2),
            ],
        ]);
        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleId,
            'method' => 'upi',
            'amount_paise' => 118000,
            'change_paise' => 0,
            'created_at' => now()->subDays(4),
            'updated_at' => now()->subDays(4),
        ]);

        // Seed low-stock SKU on Tenant 2
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $t2['tenant_id'],
            'store_id' => $t2['store_id'],
            'sku' => 'LOW-MILK-01',
            'name_override' => 'Organic Milk 1L',
            'track_stock' => true,
            'reorder_point' => 10,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $t2['store_id'],
            'store_item_id' => $itemId,
            'on_hand' => 2,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Schedule 1: Tenant 1 weekly sales_summary; Schedule 2: Tenant 2 daily low_stock
        $sched1 = (string) Str::uuid7();
        $sched2 = (string) Str::uuid7();
        DB::table('report_schedules')->insert([
            [
                'id' => $sched1,
                'tenant_id' => $t1['tenant_id'],
                'email' => 'digest@rep-t1.test',
                'frequency' => 'weekly',
                'report_type' => 'sales_summary',
                'next_run_at' => now()->subHour(),
                'created_at' => now(),
            ],
            [
                'id' => $sched2,
                'tenant_id' => $t2['tenant_id'],
                'email' => 'digest@rep-t2.test',
                'frequency' => 'daily',
                'report_type' => 'low_stock',
                'next_run_at' => now()->subHour(),
                'created_at' => now(),
            ],
        ]);

        // Configure PlatformMailer fallback for Tenant 2
        PlatformConfig::put([
            'mail' => [
                'host' => 'smtp.platform.test',
                'port' => 587,
                'from_address' => 'noreply@selfx.test',
                'from_name' => 'SelfX Platform',
            ],
        ]);

        config(['mail.default' => 'array']);
        Mail::fake();

        // Bind TenantContext to Tenant 1 explicitly BEFORE running CLI command to prove
        // outer discovery uses withoutTenantScope() and still finds Tenant 2's schedule.
        $ctx = app(TenantContext::class);
        $ctx->setTenantId($t1['tenant_id']);

        $exit = Artisan::call('reports:send-schedules');
        $this->assertSame(0, $exit, Artisan::output());

        // Tenant 1 weekly schedule delivered via TenantNotificationService with cancelled sale excluded (Rs. 1,180.00, 1 order)
        $log1 = DB::table('notification_logs')
            ->where('tenant_id', $t1['tenant_id'])
            ->where('template', 'report.daily')
            ->first();
        $this->assertNotNull($log1);
        $this->assertSame('sent', $log1->status);
        $this->assertStringContainsString('1,180.00', (string) $log1->detail);
        $this->assertStringContainsString('1 orders', (string) $log1->detail);

        // Tenant 2 low_stock schedule delivered via PlatformMailer fallback
        $log2 = DB::table('notification_logs')
            ->where('tenant_id', $t2['tenant_id'])
            ->where('template', 'report.daily')
            ->first();
        $this->assertNotNull($log2);
        $this->assertSame('sent', $log2->status);
        $this->assertStringContainsString('Low-stock SKUs: 1', (string) $log2->detail);

        // Both next_run_at timestamps advanced into the future
        $this->assertTrue(now()->lt(DB::table('report_schedules')->where('id', $sched1)->value('next_run_at')));
        $this->assertTrue(now()->lt(DB::table('report_schedules')->where('id', $sched2)->value('next_run_at')));

        // Per-schedule exception isolation: force TenantNotificationService to throw on Tenant 1 only
        $mockNotifier = Mockery::mock(TenantNotificationService::class);
        $mockNotifier->shouldReceive('sendEmail')
            ->with($t1['tenant_id'], Mockery::any(), Mockery::any(), Mockery::any(), Mockery::any())
            ->andThrow(new RuntimeException('Simulated SMTP crash for tenant 1'));
        $mockNotifier->shouldReceive('sendEmail')
            ->with($t2['tenant_id'], Mockery::any(), Mockery::any(), Mockery::any(), Mockery::any())
            ->andReturn([
                'status' => 'sent',
                'sent' => true,
                'detail' => 'Delivered via mock',
                'error' => null,
                'provider' => 'smtp',
                'provider_message_id' => null,
            ]);

        $mockPlatformMailer = Mockery::mock(PlatformMailer::class);
        $mockPlatformMailer->shouldReceive('isConfigured')->andReturn(false);

        $this->app->instance(TenantNotificationService::class, $mockNotifier);
        $this->app->instance(PlatformMailer::class, $mockPlatformMailer);

        $exitIsolated = Artisan::call('reports:send-schedules', ['--force' => true]);
        $this->assertSame(0, $exitIsolated);

        $t2SentCount = DB::table('notification_logs')
            ->where('tenant_id', $t2['tenant_id'])
            ->where('template', 'report.daily')
            ->where('status', 'sent')
            ->count();
        $this->assertSame(2, $t2SentCount);
    }

    public function test_generate_einvoice_job_persists_failed_record_with_required_non_null_columns(): void
    {
        $t = $this->createTenantWithOwner('einv-test', 'enterprise');

        $counterId = (string) DB::table('counters')->where('store_id', $t['store_id'])->value('id');
        $sale1Id = (string) Str::uuid7();
        $sale2Id = (string) Str::uuid7();
        DB::table('sales')->insert([
            [
                'id' => $sale1Id,
                'tenant_id' => $t['tenant_id'],
                'store_id' => $t['store_id'],
                'counter_id' => $counterId,
                'client_uuid' => (string) Str::uuid7(),
                'number' => 'INV-EI-001',
                'gst_pricing_mode' => 'inclusive',
                'subtotal_paise' => 10000,
                'discount_paise' => 0,
                'cgst_paise' => 900,
                'sgst_paise' => 900,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'round_off_paise' => 0,
                'total_paise' => 11800,
                'status' => 'completed',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $sale2Id,
                'tenant_id' => $t['tenant_id'],
                'store_id' => $t['store_id'],
                'counter_id' => $counterId,
                'client_uuid' => (string) Str::uuid7(),
                'number' => 'INV-EI-002',
                'gst_pricing_mode' => 'inclusive',
                'subtotal_paise' => 20000,
                'discount_paise' => 0,
                'cgst_paise' => 1800,
                'sgst_paise' => 1800,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'round_off_paise' => 0,
                'total_paise' => 23600,
                'status' => 'completed',
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $mockService = Mockery::mock(EInvoiceService::class);
        $mockService->shouldReceive('generateEInvoice')
            ->andThrow(new RuntimeException('NIC IRP 503 Gateway Timeout'));

        $ctx = app(TenantContext::class);

        // 1. First failure on sale1 (no existing row) must rethrow original error AND insert valid e_invoices row
        try {
            (new GenerateEInvoiceJob($sale1Id))->handle($mockService, $ctx);
            $this->fail('Expected original E-Invoice exception to be rethrown.');
        } catch (RuntimeException $e) {
            $this->assertSame('NIC IRP 503 Gateway Timeout', $e->getMessage());
        }

        $row1 = DB::table('e_invoices')->where('sale_id', $sale1Id)->first();
        $this->assertNotNull($row1);
        $this->assertTrue(Str::isUuid((string) $row1->id));
        $this->assertSame($t['tenant_id'], (string) $row1->tenant_id);
        $this->assertSame('failed', $row1->status);
        $this->assertSame('NIC IRP 503 Gateway Timeout', $row1->error_message);
        $this->assertNotEmpty($row1->irn);
        $this->assertLessThanOrEqual(64, strlen((string) $row1->irn));
        $this->assertNotNull($row1->created_at);
        $this->assertNotNull($row1->updated_at);

        // 2. Failure on sale2 must also succeed with a distinct unique IRN sentinel (no UNIQUE constraint crash)
        try {
            (new GenerateEInvoiceJob($sale2Id))->handle($mockService, $ctx);
            $this->fail('Expected original E-Invoice exception for sale2.');
        } catch (RuntimeException $e) {
            $this->assertSame('NIC IRP 503 Gateway Timeout', $e->getMessage());
        }

        $row2 = DB::table('e_invoices')->where('sale_id', $sale2Id)->first();
        $this->assertNotNull($row2);
        $this->assertNotSame($row1->irn, $row2->irn);

        // 3. Subsequent retry failure on sale1 updates the existing row in place preserving its UUID id
        $mockService2 = Mockery::mock(EInvoiceService::class);
        $mockService2->shouldReceive('generateEInvoice')
            ->andThrow(new RuntimeException('NIC IRP invalid HSN code'));

        try {
            (new GenerateEInvoiceJob($sale1Id))->handle($mockService2, $ctx);
            $this->fail('Expected retry exception for sale1.');
        } catch (RuntimeException $e) {
            $this->assertSame('NIC IRP invalid HSN code', $e->getMessage());
        }

        $row1Updated = DB::table('e_invoices')->where('sale_id', $sale1Id)->first();
        $this->assertSame($row1->id, $row1Updated->id);
        $this->assertSame('failed', $row1Updated->status);
        $this->assertSame('NIC IRP invalid HSN code', $row1Updated->error_message);
    }

    public function test_queue_retry_after_exceeds_max_job_timeout_and_ecosystem_config_includes_notifications_queue(): void
    {
        $maxJobTimeout = (new ProcessTenantCatalogImportJob('dummy-job-id', 'dummy-tenant-id'))->timeout;
        $this->assertSame(600, $maxJobTimeout);

        $dbRetryAfter = (int) config('queue.connections.database.retry_after');
        $redisRetryAfter = (int) config('queue.connections.redis.retry_after');

        $this->assertSame(660, $dbRetryAfter);
        $this->assertSame(660, $redisRetryAfter);
        $this->assertGreaterThan($maxJobTimeout, $dbRetryAfter);
        $this->assertGreaterThan($maxJobTimeout, $redisRetryAfter);

        $ecosystemPath = base_path('../deploy/ecosystem.config.cjs');
        $this->assertFileExists($ecosystemPath);
        $contents = (string) file_get_contents($ecosystemPath);

        $this->assertStringContainsString('--queue=', $contents);
        $this->assertStringContainsString('notifications', $contents);
        $this->assertStringContainsString('default', $contents);
        $this->assertStringContainsString('high', $contents);
        $this->assertStringContainsString('emails', $contents);
        $this->assertStringContainsString('--timeout=600', $contents);
    }

    public function test_tenant_context_each_tenant_isolates_exceptions_and_restores_previous_context(): void
    {
        $t1 = $this->createTenantWithOwner('each-t1', 'enterprise');
        $t2 = $this->createTenantWithOwner('each-t2', 'enterprise');

        $ctx = app(TenantContext::class);
        $ctx->clear();

        $visited = [];
        $ctx->eachTenant(function (Tenant $tenant) use (&$visited, $t1, $ctx): void {
            $visited[] = (string) $tenant->id;
            $this->assertSame((string) $tenant->id, $ctx->id());
            $ctx->setStoreId((string) Str::uuid7());

            if ((string) $tenant->id === $t1['tenant_id']) {
                throw new RuntimeException('Simulated tenant 1 job crash');
            }
        });

        // Both tenants were visited despite tenant 1 throwing
        $this->assertContains($t1['tenant_id'], $visited);
        $this->assertContains($t2['tenant_id'], $visited);

        // Context was fully cleared in finally
        $this->assertNull($ctx->id());
        $this->assertNull($ctx->storeId());
        $this->assertFalse($ctx->isBypassed());

        // When stopOnError = true, throws and STILL restores outer tenant context in finally
        $ctx->setTenantId($t2['tenant_id']);
        $ctx->setStoreId($t2['store_id']);
        try {
            $ctx->eachTenant(function (Tenant $tenant): void {
                throw new RuntimeException('Fatal stop-on-error failure');
            }, stopOnError: true);
            $this->fail('Expected exception when stopOnError is true.');
        } catch (RuntimeException $e) {
            $this->assertSame('Fatal stop-on-error failure', $e->getMessage());
        }

        $this->assertSame($t2['tenant_id'], $ctx->id());
        $this->assertSame($t2['store_id'], $ctx->storeId());
        $ctx->clear();
    }

    public function test_licensed_export_and_import_dynamically_covers_all_rls_tables_and_preserves_public_catalog_tables(): void
    {
        $this->seed(StagingSeeder::class);

        $discovered = TenantExportLicensedCommand::discoverExportTables();
        foreach (RlsHelper::TENANT_TABLES as $rlsTable) {
            if (Schema::hasTable($rlsTable)) {
                $this->assertContains($rlsTable, $discovered, "Missing RLS table '{$rlsTable}' from licensed export discovery.");
            }
        }
        $this->assertGreaterThanOrEqual(170, count($discovered));

        // Verify PostgreSQL schema mapping does NOT corrupt public.catalog_subscriptions or public.catalog_sync_runs
        $importer = new LicensedImportCommand;
        $this->assertSame('catalog.products', $importer->resolveTargetTable('catalog_products', 'pgsql'));
        $this->assertSame('catalog.tax_classes', $importer->resolveTargetTable('catalog_tax_classes', 'pgsql'));
        $this->assertSame('catalog_subscriptions', $importer->resolveTargetTable('catalog_subscriptions', 'pgsql'));
        $this->assertSame('catalog_sync_runs', $importer->resolveTargetTable('catalog_sync_runs', 'pgsql'));
        $this->assertSame('catalog_products', $importer->resolveTargetTable('catalog.products', 'sqlite'));

        // Seed rows in previously omitted tables (promotions, gift_cards, fleet_vehicles, hrm_departments, catalog_subscriptions)
        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $tenantId = (string) $tenant->id;
        $store = Store::withoutTenancy()->where('tenant_id', $tenantId)->firstOrFail();

        $promoId = (string) Str::uuid7();
        DB::table('promotions')->insert([
            'id' => $promoId,
            'tenant_id' => $tenantId,
            'name' => 'Wave P5 Export Promo',
            'promo_type' => 'flat_order',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $giftCardId = (string) Str::uuid7();
        DB::table('gift_cards')->insert([
            'id' => $giftCardId,
            'tenant_id' => $tenantId,
            'code' => 'GC-WAVEP5-001',
            'initial_amount_paise' => 50000,
            'balance_paise' => 50000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $vehicleId = (string) Str::uuid7();
        DB::table('fleet_vehicles')->insert([
            'id' => $vehicleId,
            'tenant_id' => $tenantId,
            'home_store_id' => $store->id,
            'code' => 'VEH-WP5',
            'registration_number' => 'KA01WP5001',
            'name' => 'Wave P5 Scooter',
            'vehicle_type' => 'bike',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $deptId = (string) Str::uuid7();
        DB::table('hrm_departments')->insert([
            'id' => $deptId,
            'tenant_id' => $tenantId,
            'name' => 'Operations Wave P5',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $catSubId = (string) Str::uuid7();
        $firstItemId = (string) DB::table('store_items')->where('tenant_id', $tenantId)->value('id');
        DB::table('catalog_subscriptions')->insert([
            'id' => $catSubId,
            'tenant_id' => $tenantId,
            'master_product_id' => (string) Str::uuid7(),
            'store_item_id' => $firstItemId ?: (string) Str::uuid7(),
            'auto_update_price' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $exportPath = sys_get_temp_dir().'/wave-p5-licensed-'.uniqid().'.json';
        try {
            $exitExport = Artisan::call('tenant:export-licensed', [
                'tenant' => 'staging-mart',
                '--output' => $exportPath,
            ]);
            $this->assertSame(0, $exitExport, Artisan::output());

            $archive = json_decode((string) file_get_contents($exportPath), true);
            $this->assertArrayHasKey('promotions', $archive['data']);
            $this->assertArrayHasKey('gift_cards', $archive['data']);
            $this->assertArrayHasKey('fleet_vehicles', $archive['data']);
            $this->assertArrayHasKey('hrm_departments', $archive['data']);
            $this->assertArrayHasKey('catalog_subscriptions', $archive['data']);
            $this->assertArrayHasKey('plans', $archive['data']);
            $this->assertArrayHasKey('features', $archive['data']);
            $this->assertGreaterThanOrEqual(170, count($archive['manifest']['table_counts']));

            // Verify FK-safe import order puts parents before children
            $importOrder = $importer->resolveImportOrder($archive['data'], 'pgsql');
            $this->assertLessThan(array_search('stores', $importOrder, true), array_search('tenants', $importOrder, true));
            $this->assertLessThan(array_search('store_items', $importOrder, true), array_search('stores', $importOrder, true));
            $this->assertLessThan(array_search('stock_balances', $importOrder, true), array_search('store_items', $importOrder, true));

            // Wipe the newly seeded tables and verify round-trip restore
            DB::table('promotions')->where('id', $promoId)->delete();
            DB::table('gift_cards')->where('id', $giftCardId)->delete();
            DB::table('fleet_vehicles')->where('id', $vehicleId)->delete();
            DB::table('hrm_departments')->where('id', $deptId)->delete();
            DB::table('catalog_subscriptions')->where('id', $catSubId)->delete();

            $exitImport = Artisan::call('licensed:import', ['archive' => $exportPath]);
            $this->assertSame(0, $exitImport, Artisan::output());

            $this->assertDatabaseHas('promotions', ['id' => $promoId, 'tenant_id' => $tenantId]);
            $this->assertDatabaseHas('gift_cards', ['id' => $giftCardId, 'code' => 'GC-WAVEP5-001']);
            $this->assertDatabaseHas('fleet_vehicles', ['id' => $vehicleId, 'registration_number' => 'KA01WP5001']);
            $this->assertDatabaseHas('hrm_departments', ['id' => $deptId, 'name' => 'Operations Wave P5']);
            $this->assertDatabaseHas('catalog_subscriptions', ['id' => $catSubId, 'tenant_id' => $tenantId]);
        } finally {
            @unlink($exportPath);
        }
    }

    public function test_verify_browser_csrf_protects_cookie_kiosk_validate_qr_while_allowing_bearer_tokens(): void
    {
        $t = $this->createTenantWithOwner('csrf-kiosk', 'enterprise');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $t['email'],
            'password' => 'first-pass-1',
            'slug' => $t['slug'],
        ])->assertOk();
        $this->changeRequiredPassword();

        // Issue a Sanctum Bearer token for stateless API test
        $tokenRes = $this->postJson('/api/v1/auth/tokens', ['device_name' => 'POS Terminal'])->assertCreated();
        $bearer = (string) $tokenRes->json('data.plain_text_token');

        VerifyBrowserCsrf::$enforceInTests = true;
        try {
            // 1. Cookie-authenticated POST /api/v1/kiosk/validate-qr WITHOUT CSRF token MUST be rejected with 419
            $this->postJson('/api/v1/kiosk/validate-qr', [
                'token' => 'NONEXISTENT-QR',
            ])->assertStatus(419);

            // 2. Cookie-authenticated POST /api/v1/kiosk/validate-qr WITH valid CSRF token passes CSRF (reaches controller -> 404/422, not 419)
            $csrfToken = (string) session()->token();
            $withCsrf = $this->withHeader('X-CSRF-TOKEN', $csrfToken)
                ->postJson('/api/v1/kiosk/validate-qr', [
                    'token' => 'NONEXISTENT-QR',
                ]);
            $this->assertNotSame(419, $withCsrf->getStatusCode());

            // 3. Stateless Sanctum Bearer token request bypasses CSRF cleanly (does NOT return 419)
            $withBearer = $this->withHeader('Authorization', 'Bearer '.$bearer)
                ->postJson('/api/v1/kiosk/validate-qr', [
                    'token' => 'NONEXISTENT-QR',
                ]);
            $this->assertNotSame(419, $withBearer->getStatusCode());
        } finally {
            VerifyBrowserCsrf::$enforceInTests = false;
        }
    }

    public function test_bootstrap_trust_proxies_fails_closed_when_env_is_blank_and_preserves_explicit_configs(): void
    {
        $backendDir = base_path();

        // 1. TRUSTED_PROXIES="" must fail-closed to [] (never '*')
        $cmdBlank = sprintf(
            'cd %s && TRUSTED_PROXIES="" php -r %s',
            escapeshellarg($backendDir),
            escapeshellarg('require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap(); $r = new ReflectionProperty(Illuminate\Http\Middleware\TrustProxies::class, "alwaysTrustProxies"); $r->setAccessible(true); echo json_encode($r->getValue());')
        );
        $blankOut = trim((string) shell_exec($cmdBlank));
        $this->assertSame('[]', $blankOut);

        // 2. Explicit TRUSTED_PROXIES="*" is preserved
        $cmdStar = sprintf(
            'cd %s && TRUSTED_PROXIES="*" php -r %s',
            escapeshellarg($backendDir),
            escapeshellarg('require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap(); $r = new ReflectionProperty(Illuminate\Http\Middleware\TrustProxies::class, "alwaysTrustProxies"); $r->setAccessible(true); echo json_encode($r->getValue());')
        );
        $starOut = trim((string) shell_exec($cmdStar));
        $this->assertSame('"*"', $starOut);

        // 3. Explicit CIDR/IP list is preserved
        $cmdCidr = sprintf(
            'cd %s && TRUSTED_PROXIES="10.0.0.1, 10.20.0.0/16" php -r %s',
            escapeshellarg($backendDir),
            escapeshellarg('require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap(); $r = new ReflectionProperty(Illuminate\Http\Middleware\TrustProxies::class, "alwaysTrustProxies"); $r->setAccessible(true); echo json_encode($r->getValue());')
        );
        $cidrOut = trim((string) shell_exec($cmdCidr));
        $this->assertSame('["10.0.0.1","10.20.0.0\/16"]', $cidrOut);

        // 4. Runtime verification: with TrustProxies::at([]), spoofed X-Forwarded-For is completely ignored
        $ref = new \ReflectionProperty(TrustProxies::class, 'alwaysTrustProxies');
        $ref->setAccessible(true);
        $previous = $ref->getValue();
        try {
            TrustProxies::at([]);
            $req = Request::create('/api/v1/health', 'GET', [], [], [], [
                'REMOTE_ADDR' => '198.51.100.10',
                'HTTP_X_FORWARDED_FOR' => '203.0.113.77',
            ]);
            $capturedIp = null;
            (new TrustProxies)->handle($req, function (Request $r) use (&$capturedIp) {
                $capturedIp = $r->ip();

                return response('ok');
            });
            $this->assertSame('198.51.100.10', $capturedIp);
        } finally {
            TrustProxies::at($previous ?? []);
        }
    }

    public function test_store_controller_is_tenant_owner_uses_permission_resolver_for_deletion_approvals(): void
    {
        $t = $this->createTenantWithOwner('owner-del', 'enterprise');

        // Enable require_owner_approval_for_deletion governance rule
        $tenantRow = Tenant::query()->findOrFail($t['tenant_id']);
        $settings = is_array($tenantRow->settings) ? $tenantRow->settings : [];
        $settings['governance']['require_owner_approval_for_deletion'] = true;
        $tenantRow->update(['settings' => $settings]);

        // Log in as Owner to create two extra empty branches + a Manager staff member
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $t['email'],
            'password' => 'first-pass-1',
            'slug' => $t['slug'],
        ])->assertOk();
        $this->changeRequiredPassword();

        $branchA = (string) $this->postJson('/api/v1/stores', ['name' => 'Branch Alpha', 'code' => 'BRAL'])->assertCreated()->json('data.id');
        $branchB = (string) $this->postJson('/api/v1/stores', ['name' => 'Branch Beta', 'code' => 'BRBT'])->assertCreated()->json('data.id');

        // Create a non-owner Manager user with branches.manage permission
        $managerId = (string) Str::uuid7();
        DB::table('users')->insert([
            'id' => $managerId,
            'name' => 'Branch Manager',
            'email' => 'manager@owner-del.test',
            'password' => Hash::make('manager-pass-1'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $t['tenant_id'],
            'user_id' => $managerId,
            'display_name' => 'Branch Manager',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $managerRoleId = (string) DB::table('roles')
            ->where('tenant_id', $t['tenant_id'])
            ->whereRaw('LOWER(name) = ?', ['manager'])
            ->value('id');
        if ($managerRoleId === '') {
            $managerRoleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $managerRoleId,
                'tenant_id' => $t['tenant_id'],
                'name' => 'manager',
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $managerRoleId,
            'model_type' => User::class,
            'model_id' => $managerId,
            'tenant_id' => $t['tenant_id'],
            'store_id' => null,
        ]);

        // Ensure default store grants branches.manage to manager role so middleware allows reaching StoreController::destroy
        $defaultStore = Store::withoutTenancy()->findOrFail($t['store_id']);
        $storeSettings = is_array($defaultStore->settings) ? $defaultStore->settings : [];
        $storeSettings['role_permissions']['manager'] = ['branches.manage', 'settings.view'];
        $defaultStore->update(['settings' => $storeSettings]);

        // 1. Manager requests deletion -> 202 pending_approval (NOT deleted yet)
        $managerUser = User::query()->findOrFail($managerId);
        $reqRes = $this->actingAs($managerUser)
            ->withSession(['tenant_id' => $t['tenant_id'], 'active_store_id' => $t['store_id']])
            ->deleteJson("/api/v1/stores/{$branchA}")
            ->assertStatus(202)
            ->assertJsonPath('data.pending_approval', true);
        $approvalId = (string) $reqRes->json('data.approval_request_id');
        $this->assertNotEmpty($approvalId);

        // 2. Manager cannot approve their own deletion request -> 403
        $this->actingAs($managerUser)
            ->withSession(['tenant_id' => $t['tenant_id'], 'active_store_id' => $t['store_id']])
            ->postJson("/api/v1/approvals/location-deletions/{$approvalId}/decide", ['decision' => 'approved'])
            ->assertStatus(403);

        // 3. Real Owner (using model_has_roles without any session('role') or nonexistent role_assignments table!) CAN approve -> 200
        $ownerUser = User::query()->where('email', $t['email'])->firstOrFail();
        $this->actingAs($ownerUser)
            ->withSession(['tenant_id' => $t['tenant_id'], 'active_store_id' => $t['store_id']])
            ->postJson("/api/v1/approvals/location-deletions/{$approvalId}/decide", ['decision' => 'approved'])
            ->assertOk()
            ->assertJsonPath('data.status', 'approved');

        $this->assertSoftDeleted('stores', ['id' => $branchA]);

        // 4. Real Owner directly deleting branchB succeeds immediately (200, pending_approval: false)
        $this->actingAs($ownerUser)
            ->withSession(['tenant_id' => $t['tenant_id'], 'active_store_id' => $t['store_id']])
            ->deleteJson("/api/v1/stores/{$branchB}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true)
            ->assertJsonPath('data.pending_approval', false);
        $this->assertSoftDeleted('stores', ['id' => $branchB]);
    }

    public function test_store_controller_enforces_entitlement_plan_limits_on_stores_warehouses_conversions_and_restores(): void
    {
        // 1. Starter tenant has limit.stores = 1 (already has 1 default store)
        $starter = $this->createTenantWithOwner('plan-cap', 'starter', 'single_store');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $starter['email'],
            'password' => 'first-pass-1',
            'slug' => $starter['slug'],
        ])->assertOk();
        $this->changeRequiredPassword();

        // Creating a 2nd retail store MUST be rejected with 403 plan.limit_reached
        $this->postJson('/api/v1/stores', [
            'name' => 'Second Store Blocked',
            'location_role' => 'store',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'plan.limit_reached');

        // Seed explicit limit.warehouses feature + tenant override = 1
        $whLimitFeatureId = (string) (DB::table('features')->where('key', 'limit.warehouses')->value('id') ?: '');
        if ($whLimitFeatureId === '') {
            $whLimitFeatureId = (string) Str::uuid7();
            DB::table('features')->insert([
                'id' => $whLimitFeatureId,
                'key' => 'limit.warehouses',
                'name' => 'Warehouses',
                'value_type' => 'integer',
                'show_on_pricing' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('tenant_feature_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $starter['tenant_id'],
            'feature_id' => $whLimitFeatureId,
            'value' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1st warehouse succeeds (201)
        $wh1Id = (string) $this->postJson('/api/v1/stores', [
            'name' => 'Warehouse One',
            'location_role' => 'warehouse',
        ])->assertCreated()->json('data.id');

        // 2nd warehouse hits limit.warehouses = 1 -> 403 plan.limit_reached
        $this->postJson('/api/v1/stores', [
            'name' => 'Warehouse Two Blocked',
            'location_role' => 'warehouse',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'plan.limit_reached');

        // Converting warehouse -> retail store MUST NOT bypass limit.stores = 1 -> 403 plan.limit_reached
        $this->putJson("/api/v1/stores/{$wh1Id}", [
            'location_role' => 'store',
        ])->assertStatus(403)
            ->assertJsonPath('error.code', 'plan.limit_reached');

        // Soft-delete wh1, create replacement wh2, then attempting to restore wh1 MUST be blocked by limit.warehouses = 1
        $this->deleteJson("/api/v1/stores/{$wh1Id}")->assertOk();
        $this->postJson('/api/v1/stores', [
            'name' => 'Warehouse Replacement',
            'location_role' => 'warehouse',
        ])->assertCreated();

        $this->postJson("/api/v1/stores/{$wh1Id}/restore")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'plan.limit_reached');

        // Setting unlimited (-1) overrides allows creating additional stores & warehouses cleanly
        $storeLimitFeatureId = (string) DB::table('features')->where('key', 'limit.stores')->value('id');
        DB::table('tenant_feature_overrides')->updateOrInsert(
            ['tenant_id' => $starter['tenant_id'], 'feature_id' => $storeLimitFeatureId],
            ['id' => (string) Str::uuid7(), 'value' => -1, 'created_at' => now(), 'updated_at' => now()]
        );
        DB::table('tenant_feature_overrides')
            ->where('tenant_id', $starter['tenant_id'])
            ->where('feature_id', $whLimitFeatureId)
            ->update(['value' => -1]);

        $this->postJson('/api/v1/stores', ['name' => 'Unlimited Store 2', 'location_role' => 'store'])->assertCreated();
        $this->postJson('/api/v1/stores', ['name' => 'Unlimited WH 2', 'location_role' => 'warehouse'])->assertCreated();

        // Disabling module.warehouse = 0 blocks warehouse creation cleanly with 403 plan.limit_reached
        $whModuleFeatureId = (string) DB::table('features')->where('key', 'module.warehouse')->value('id');
        if ($whModuleFeatureId !== '') {
            DB::table('tenant_feature_overrides')->updateOrInsert(
                ['tenant_id' => $starter['tenant_id'], 'feature_id' => $whModuleFeatureId],
                ['id' => (string) Str::uuid7(), 'value' => 0, 'created_at' => now(), 'updated_at' => now()]
            );

            $this->postJson('/api/v1/stores', ['name' => 'Blocked Module WH', 'location_role' => 'warehouse'])
                ->assertStatus(403)
                ->assertJsonPath('error.code', 'plan.limit_reached');
        }
    }
}
