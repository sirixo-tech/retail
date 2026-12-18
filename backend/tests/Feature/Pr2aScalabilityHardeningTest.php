<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Jobs\CheckBackupStatusJob;
use App\Jobs\CheckExpiringStockJob;
use App\Jobs\CheckLowStockJob;
use App\Jobs\CommitOpeningStockImportJob;
use App\Jobs\DispatchIntegrationNotificationsJob;
use App\Jobs\GenerateEInvoiceJob;
use App\Jobs\ProcessCatalogImportJob;
use App\Jobs\PushExternalStockJob;
use App\Jobs\SyncStoreItemFromMasterJob;
use App\Modules\Catalog\Actions\ImportCatalog;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\EInvoiceService;
use App\Support\Tenancy\TenantScope;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use ReflectionClass;
use RuntimeException;
use Tests\TestCase;

class Pr2aScalabilityHardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_hot_performance_indexes_exist_in_schema(): void
    {
        $expectedIndexes = [
            'perf_orders_allocated_store_status_created_idx',
            'perf_sale_payments_sale_id_idx',
            'perf_order_lines_order_id_idx',
            'perf_sale_lines_store_item_id_idx',
            'perf_payments_provider_ref_idx',
            'perf_store_item_prices_item_starts_idx',
            'perf_print_jobs_store_status_created_idx',
            'perf_users_phone_e164_idx',
            'perf_stores_public_slug_lower_idx',
        ];

        $existing = DB::getDriverName() === 'pgsql'
            ? DB::table('pg_indexes')
                ->where('schemaname', 'public')
                ->pluck('indexname')
                ->all()
            : DB::table('sqlite_master')
                ->where('type', 'index')
                ->pluck('name')
                ->all();

        foreach ($expectedIndexes as $idx) {
            $this->assertContains($idx, $existing, "Missing expected hot performance index: {$idx}");
        }
    }

    public function test_store_resolve_public_uses_cache_and_invalidates_on_save(): void
    {
        $tenant = Tenant::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'single_store',
            'name' => 'Cache Test Mart',
            'slug' => 'cache-test-mart',
            'email' => 'cache@test.com',
            'status' => 'active',
        ]);
        $store = Store::withoutGlobalScope(TenantScope::class)->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'name' => 'Cache Mart',
            'code' => 'CM1',
            'public_slug' => 'cache-mart',
            'status' => 'active',
            'is_default' => true,
        ]);

        // 1st resolve populates cache
        $resolved = Store::resolvePublic('cache-mart');
        $this->assertNotNull($resolved);
        $this->assertSame($store->id, $resolved->id);
        $this->assertSame($store->id, Cache::get('store:public_slug:cache-mart'));

        // Custom storeUrlPath resolves cleanly & invalidates old slug cache on save
        $store->settings = ['online_store' => ['basics' => ['storeUrlPath' => 'custom-mart']]];
        $store->save();

        $this->assertNull(Cache::get('store:public_slug:cache-mart'));
        $this->assertNull(Store::resolvePublic('cache-mart'));

        $customResolved = Store::resolvePublic('custom-mart');
        $this->assertNotNull($customResolved);
        $this->assertSame($store->id, $customResolved->id);
        $this->assertSame($store->id, Cache::get('store:public_slug:custom-mart'));
    }

    public function test_public_stores_avoids_n_plus_one_and_public_items_supports_sql_pagination(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Perf Owner',
            'email' => 'perf@store.test',
            'password' => 'first-pass-1',
            'business_name' => 'Perf Store',
            'slug' => 'perf-store',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $storeId = (string) Store::query()->where('public_slug', 'perf-store')->value('id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'perf@store.test',
            'password' => 'first-pass-1',
            'slug' => 'perf-store',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        for ($i = 1; $i <= 5; $i++) {
            $res = $this->postJson('/api/v1/catalog/own/products', [
                'store_id' => $storeId,
                'name' => "Widget Item {$i}",
                'sku' => "WDG-00{$i}",
                'selling_price_paise' => 1000 * $i,
                'cost_paise' => 500 * $i,
                'opening_qty' => 10,
            ])->assertCreated();
            DB::table('store_items')->where('id', $res->json('data.id'))->update(['online_visible' => true]);
        }

        // Verify /public/stores executes constant query count (<= 5 data queries, excluding PG RLS set_config)
        DB::flushQueryLog();
        DB::enableQueryLog();
        $storesRes = $this->getJson('/api/v1/public/stores')->assertOk();
        $queryCount = count(array_filter(
            DB::getQueryLog(),
            static fn (array $entry): bool => ! str_contains((string) ($entry['query'] ?? ''), 'set_config')
        ));
        DB::disableQueryLog();

        $this->assertLessThanOrEqual(5, $queryCount);
        $this->assertNotEmpty($storesRes->json('data'));

        // Verify /public/stores/{slug}/items SQL pagination
        $page1 = $this->getJson('/api/v1/public/stores/perf-store/items?page=1&per_page=2')->assertOk();
        $this->assertCount(2, $page1->json('data'));
        $this->assertSame(5, $page1->json('meta.total'));
        $this->assertSame(3, $page1->json('meta.last_page'));
        $this->assertSame(1, $page1->json('meta.current_page'));

        $page3 = $this->getJson('/api/v1/public/stores/perf-store/items?page=3&per_page=2')->assertOk();
        $this->assertCount(1, $page3->json('data'));

        // Verify SQL search
        $search = $this->getJson('/api/v1/public/stores/perf-store/items?q=WDG-004')->assertOk();
        $this->assertCount(1, $search->json('data'));
        $this->assertSame('WDG-004', $search->json('data.0.sku'));
    }

    public function test_streaming_sales_export_and_einvoice_circuit_breaker(): void
    {
        // 1. E-Invoice circuit breaker trips after 5 consecutive failures
        Cache::forget('cb:gst_irp:failures');
        Cache::forget('cb:gst_irp:open_until');
        config()->set('services.gst_portal', [
            'environment' => 'production',
            'production_url' => 'https://irp.example.test',
            'client_id' => 'live_client',
            'client_secret' => 'live_secret',
            'username' => 'user',
            'password' => 'pass',
        ]);
        Http::fake(['https://irp.example.test/*' => Http::response(['error' => 'upstream down'], 503)]);

        $service = app(EInvoiceService::class);
        for ($i = 0; $i < 5; $i++) {
            try {
                $service->authenticate();
                $this->fail('Expected authenticate() to throw on 503');
            } catch (RuntimeException $e) {
                $this->assertStringContainsString('GST IRP authentication failed', $e->getMessage());
            }
        }

        // 6th call should fail fast with circuit_open without making an outbound HTTP call
        try {
            $service->authenticate();
            $this->fail('Expected circuit breaker to block 6th call');
        } catch (RuntimeException $e) {
            $this->assertSame('einvoice.circuit_open', $e->getMessage());
        }
        Http::assertSentCount(5);

        // 2. Sales export streaming mode returns StreamedResponse with exact CSV content
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Stream Owner',
            'email' => 'stream@store.test',
            'password' => 'first-pass-1',
            'business_name' => 'Stream Store',
            'slug' => 'stream-store',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'stream@store.test',
            'password' => 'first-pass-1',
            'slug' => 'stream-store',
        ])->assertOk();
        $this->changeRequiredPassword();

        $streamed = $this->get('/api/v1/reports/sales?format=csv&stream=1')->assertOk();
        $this->assertStringContainsString('number,total_paise,cgst_paise,sgst_paise,igst_paise,created_at', $streamed->streamedContent());
    }

    public function test_all_app_jobs_are_hardened_and_large_catalog_import_queues_async(): void
    {
        $jobClasses = [
            CheckBackupStatusJob::class,
            CheckExpiringStockJob::class,
            CheckLowStockJob::class,
            CommitOpeningStockImportJob::class,
            DispatchIntegrationNotificationsJob::class,
            GenerateEInvoiceJob::class,
            ProcessCatalogImportJob::class,
            PushExternalStockJob::class,
            SyncStoreItemFromMasterJob::class,
        ];

        foreach ($jobClasses as $class) {
            $rc = new ReflectionClass($class);
            $this->assertTrue($rc->hasProperty('tries'), "{$class} missing \$tries");
            $this->assertTrue($rc->hasProperty('backoff'), "{$class} missing \$backoff");
            $this->assertTrue($rc->hasProperty('timeout'), "{$class} missing \$timeout");
            $this->assertTrue($rc->hasMethod('failed'), "{$class} missing failed() hook");
        }

        // Verify ImportCatalog dispatches ProcessCatalogImportJob for >500 committed rows
        Queue::fake();
        $rows = [];
        for ($i = 1; $i <= 505; $i++) {
            $rows[] = [
                'name' => "Bulk Product {$i}",
                'gtin' => '',
            ];
        }
        $batch = app(ImportCatalog::class)->stageRows($rows, 'bulk.csv', true, [
            'auto_generate_gtin' => true,
        ]);

        $this->assertSame('queued', $batch->status);
        $this->assertSame(505, $batch->stats['valid'] ?? 0);
        Queue::assertPushed(ProcessCatalogImportJob::class, fn (ProcessCatalogImportJob $job) => $job->batchId === $batch->id);
    }
}
