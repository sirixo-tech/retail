<?php

namespace Tests\Feature;

use App\Http\Middleware\EnforceTenantContext;
use App\Jobs\CheckExpiringStockJob;
use App\Jobs\CheckLowStockJob;
use App\Modules\Inventory\Jobs\SendDailyStockDigestJob;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Printing\Services\PairingService;
use App\Modules\Printing\Services\PrintProfileService;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\BatchManagementService;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase1SchemaAndTenancyTest extends TestCase
{
    use RefreshDatabase;

    private function createTenantAndStore(string $slug = 'phase1-shop'): array
    {
        $tenantId = (string) Str::uuid7();
        $storeId = (string) Str::uuid7();

        DB::table('tenants')->insert([
            'id' => $tenantId,
            'kind' => 'single_store',
            'name' => 'Phase 1 Retail',
            'slug' => $slug,
            'status' => 'active',
            'email' => "owner@{$slug}.test",
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stores')->insert([
            'id' => $storeId,
            'tenant_id' => $tenantId,
            'name' => 'Main Store',
            'code' => 'MAIN-'.strtoupper(Str::random(4)),
            'public_slug' => $slug.'-main',
            'location_role' => 'store',
            'status' => 'active',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return [$tenantId, $storeId];
    }

    public function test_w1_1_warehouse_type_and_warehouse_locations_schema_and_uniqueness(): void
    {
        [$tenantId] = $this->createTenantAndStore('wh-loc-test');
        $warehouseId = (string) Str::uuid7();

        DB::table('stores')->insert([
            'id' => $warehouseId,
            'tenant_id' => $tenantId,
            'name' => 'Central Warehouse',
            'code' => 'WH-01',
            'public_slug' => 'wh-01-loc-test',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'status' => 'active',
            'is_default' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->assertTrue(Schema::hasColumn('stores', 'warehouse_type'));
        $this->assertTrue(Schema::hasTable('warehouse_locations'));

        DB::table('warehouse_locations')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $warehouseId,
            'zone' => 'A',
            'aisle' => '01',
            'rack' => 'R1',
            'shelf' => 'S2',
            'bin' => 'B04',
            'code' => 'A-01-R1-S2-B04',
            'location_type' => 'pick_face',
            'max_capacity_units' => 500,
            'is_default_pick' => true,
            'is_active' => true,
            'sort_order' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->expectException(QueryException::class);
        DB::table('warehouse_locations')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $warehouseId,
            'code' => 'A-01-R1-S2-B04',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_w1_2_all_tenant_tables_have_leading_tenant_id_index_and_new_tables_exist(): void
    {
        $expectedTables = [
            'idempotency_keys',
            'opening_stock_imports',
            'opening_stock_import_rows',
            'delivery_time_slots',
            'delivery_slot_exceptions',
            'product_license_keys',
            'supplier_invoices',
            'warehouse_locations',
        ];

        foreach ($expectedTables as $t) {
            $this->assertTrue(Schema::hasTable($t), "Expected table {$t} to exist");
        }

        $this->assertTrue(Schema::hasColumn('store_items', 'is_digital_license'));
        $this->assertTrue(Schema::hasColumn('store_items', 'license_pool_low_threshold'));
        $this->assertTrue(Schema::hasColumn('orders', 'delivery_slot_id'));
        $this->assertTrue(Schema::hasColumn('orders', 'delivery_slot_date'));
        $this->assertTrue(Schema::hasColumn('supplier_invoices', 'po_expected_paise'));
        $this->assertTrue(Schema::hasColumn('supplier_invoices', 'payment_status'));

        // Verify all 35 previously unindexed tenant tables now have a leading tenant_id index
        if (DB::getDriverName() === 'sqlite') {
            $tables = array_map(
                fn ($r) => (string) $r->name,
                DB::select("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
            );

            $missingLeading = [];
            foreach ($tables as $t) {
                if ($t === 'sessions') {
                    continue;
                }
                $cols = Schema::getColumnListing($t);
                if (! in_array('tenant_id', $cols, true)) {
                    continue;
                }
                $indexes = DB::select("PRAGMA index_list(\"{$t}\")");
                $hasLeading = false;
                foreach ($indexes as $idx) {
                    $info = DB::select("PRAGMA index_info(\"{$idx->name}\")");
                    if (! empty($info) && (string) $info[0]->name === 'tenant_id') {
                        $hasLeading = true;
                        break;
                    }
                }
                if (! $hasLeading) {
                    $missingLeading[] = $t;
                }
            }

            $this->assertSame([], $missingLeading, 'Tables missing leading tenant_id index: '.implode(', ', $missingLeading));
        }

        // Verify stock_balances UNIQUE(store_item_id, store_id) and product_license_keys UNIQUE(tenant_id, key_hash)
        [$tenantId, $storeId] = $this->createTenantAndStore('uniq-test');
        $itemId = (string) Str::uuid7();

        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => 'DIGI-001',
            'name_override' => 'Digital Software Key',
            'is_digital_license' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'store_id' => $storeId,
            'on_hand' => 10,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $caughtBalanceDup = false;
        try {
            DB::transaction(function () use ($itemId, $storeId): void {
                DB::table('stock_balances')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $itemId,
                    'store_id' => $storeId,
                    'on_hand' => 5,
                    'reserved' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            });
        } catch (QueryException) {
            $caughtBalanceDup = true;
        }
        $this->assertTrue($caughtBalanceDup, 'stock_balances must reject duplicate (store_item_id, store_id)');

        $hash = hash('sha256', 'LIC-KEY-ABC-1234');
        DB::table('product_license_keys')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'store_item_id' => $itemId,
            'key_ciphertext' => encrypt('LIC-KEY-ABC-1234'),
            'key_hash' => $hash,
            'key_last4' => '1234',
            'status' => 'available',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $caughtKeyDup = false;
        try {
            DB::transaction(function () use ($tenantId, $storeId, $itemId, $hash): void {
                DB::table('product_license_keys')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $storeId,
                    'store_item_id' => $itemId,
                    'key_ciphertext' => encrypt('LIC-KEY-ABC-1234'),
                    'key_hash' => $hash,
                    'key_last4' => '1234',
                    'status' => 'available',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            });
        } catch (QueryException) {
            $caughtKeyDup = true;
        }
        $this->assertTrue($caughtKeyDup, 'product_license_keys must reject duplicate (tenant_id, key_hash)');
    }

    public function test_w1_3_every_rls_table_has_tenant_id_and_services_populate_it(): void
    {
        $missingTenantCol = [];
        foreach (RlsHelper::TENANT_TABLES as $table) {
            if (! Schema::hasTable($table)) {
                continue;
            }
            if (! Schema::hasColumn($table, 'tenant_id')) {
                $missingTenantCol[] = $table;
            }
        }
        $this->assertSame(
            [],
            $missingTenantCol,
            'RlsHelper::TENANT_TABLES contains tables lacking tenant_id: '.implode(', ', $missingTenantCol)
        );

        [$tenantId, $storeId] = $this->createTenantAndStore('rls-write-test');

        $pairing = app(PairingService::class)->initiatePairing($storeId, 'agent-fp-01');
        $this->assertSame($tenantId, (string) $pairing->tenant_id);

        $printerId = (string) Str::uuid7();
        DB::table('printers')->insert([
            'id' => $printerId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Counter Thermal',
            'transport' => 'network',
            'driver' => 'escpos',
            'status' => 'online',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $profile = app(PrintProfileService::class)->saveProfile($storeId, 'receipt', ['printer_id' => $printerId]);
        $this->assertSame($tenantId, (string) $profile->tenant_id);

        // EnforceTenantContext::terminate() resets TenantContext cleanly
        $ctx = app(TenantContext::class);
        $ctx->setTenantId($tenantId);
        $this->assertSame($tenantId, $ctx->id());

        $middleware = new EnforceTenantContext($ctx);
        $middleware->terminate(Request::create('/api/v1/health'), new Response);
        $this->assertNull($ctx->id());
        $this->assertFalse($ctx->isBypassed());
    }

    public function test_w1_3_queue_jobs_execute_with_real_tenant_models_and_rls_context(): void
    {
        [$tenantId, $storeId] = $this->createTenantAndStore('jobs-rls-test');

        // Enable lowStockEmailAlerts on store to exercise SendDailyStockDigestJob full path
        Store::withoutGlobalScopes()->where('id', $storeId)->update([
            'settings' => json_encode(['tenant' => ['lowStockEmailAlerts' => true]]),
        ]);

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => 'MILK-1L',
            'name_override' => 'Fresh Milk 1L',
            'track_stock' => true,
            'reorder_point' => 10,
            'cost_paise' => 5000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'store_id' => $storeId,
            'on_hand' => 2,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $expiredBatchId = (string) Str::uuid7();
        DB::table('stock_batches')->insert([
            'id' => $expiredBatchId,
            'tenant_id' => $tenantId,
            'store_item_id' => $itemId,
            'batch_number' => 'B-OLD-01',
            'expiry_date' => now()->subDays(2)->toDateString(),
            'qty_purchased' => 10,
            'qty_remaining' => 2,
            'cost_paise' => 5000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $nearBatchId = (string) Str::uuid7();
        DB::table('stock_batches')->insert([
            'id' => $nearBatchId,
            'tenant_id' => $tenantId,
            'store_item_id' => $itemId,
            'batch_number' => 'B-NEAR-02',
            'expiry_date' => now()->addDays(5)->toDateString(),
            'qty_purchased' => 10,
            'qty_remaining' => 4,
            'cost_paise' => 5000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. CheckExpiringStockJob — must pass Tenant model (not stdClass) and mark expired inside tenant scope
        (new CheckExpiringStockJob)->handle(app(BatchManagementService::class));

        $this->assertSame('expired', DB::table('stock_batches')->where('id', $expiredBatchId)->value('status'));
        $this->assertSame('active', DB::table('stock_batches')->where('id', $nearBatchId)->value('status'));
        $this->assertTrue(
            DB::table('stock_alerts')->where('tenant_id', $tenantId)->where('alert_type', 'expiring_stock')->exists()
        );

        // 2. CheckLowStockJob — must pass Tenant model & create low_stock alert
        (new CheckLowStockJob)->handle();
        $this->assertTrue(
            DB::table('stock_alerts')->where('tenant_id', $tenantId)->where('alert_type', 'low_stock')->exists()
        );

        // 3. SendDailyStockDigestJob — must iterate tenants safely & resolve owner email without users.tenant_id crash
        $sent = [];
        $mockNotifier = $this->createMock(TenantNotificationService::class);
        $mockNotifier->expects($this->once())
            ->method('sendEmail')
            ->willReturnCallback(function (string $tId, string $to, string $subject) use (&$sent) {
                $sent[] = [$tId, $to, $subject];

                return ['status' => 'sent'];
            });

        (new SendDailyStockDigestJob)->handle($mockNotifier);
        $this->assertCount(1, $sent);
        $this->assertSame($tenantId, $sent[0][0]);
        $this->assertSame('owner@jobs-rls-test.test', $sent[0][1]);

        // Tenant context must be cleanly restored after jobs complete
        $this->assertNull(app(TenantContext::class)->id());
    }
}
