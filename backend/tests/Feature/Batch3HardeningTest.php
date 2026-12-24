<?php

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product as CatalogProduct;
use App\Modules\Catalog\Models\TaxClass as CatalogTaxClass;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Licensing\Ed25519LicenseService;
use App\Support\Tenancy\TenantContext;
use Database\Seeders\StagingSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Batch3HardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_enforce_license_validity_blocks_expired_or_wrong_host_and_gates_tenant_saas_billing(): void
    {
        $this->seed(StagingSeeder::class);

        $svc = app(Ed25519LicenseService::class);
        $kp = $svc->generateKeypair();

        // 1. Expired beyond grace period -> 402 license.invalid on protected routes, but /health & /api/v1/public/brand stay open
        $expiredToken = $svc->issue([
            'license_id' => 'LIC-EXPIRED-001',
            'allowed_domains' => ['localhost'],
            'limits' => ['stores' => 5],
            'modules' => ['pos'],
            'expires_at' => now()->subDays(30)->toIso8601String(),
            'offline_grace_days' => 14,
        ], $kp['secret_key_b64']);

        config([
            'deployment.mode' => 'licensed',
            'license.public_key_b64' => $kp['public_key_b64'],
            'license.license_key' => $expiredToken,
        ]);

        $this->getJson('/health/live')->assertOk();
        $this->getJson('/api/v1/public/brand')->assertOk();
        $this->getJson('/api/v1/auth/staff/me')
            ->assertStatus(402)
            ->assertJsonPath('error.code', 'license.invalid');

        // 2. Active grace-period license passes with X-License-Status: grace header, and tenant SaaS billing routes return 404
        $graceToken = $svc->issue([
            'license_id' => 'LIC-GRACE-002',
            'allowed_domains' => ['localhost'],
            'limits' => ['stores' => 5],
            'modules' => ['pos'],
            'expires_at' => now()->subDays(3)->toIso8601String(),
            'offline_grace_days' => 14,
        ], $kp['secret_key_b64']);

        config(['license.license_key' => $graceToken]);

        $owner = User::query()->where('email', 'owner@staging-mart.test')->firstOrFail();
        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();

        $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->getJson('/api/v1/billing/features')
            ->assertOk()
            ->assertHeader('X-License-Status', 'grace');

        $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->getJson('/api/v1/billing/subscription')
            ->assertStatus(404);
    }

    public function test_licensed_export_includes_real_tables_and_referenced_catalog_products(): void
    {
        $this->seed(StagingSeeder::class);

        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $store = Store::query()->where('tenant_id', $tenant->id)->firstOrFail();

        // Create a referenced catalog product + tax class + store_item pointing to it
        $tax = CatalogTaxClass::query()->create([
            'name' => 'GST 5%',
            'hsn' => '1006',
            'gst_bps' => 500,
            'cess_bps' => 0,
            'effective_from' => now()->toDateString(),
        ]);
        $master = CatalogProduct::query()->create([
            'kind' => 'simple',
            'name' => 'Licensed Export Master Item',
            'tax_class_id' => $tax->id,
            'status' => 'published',
        ]);

        app(TenantContext::class)->withoutTenantScope(function () use ($tenant, $store, $master): void {
            StoreItem::query()->create([
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'master_product_id' => $master->id,
                'sku' => 'EXP-MASTER-001',
                'name_override' => 'Licensed Export Master Item',
                'status' => 'active',
            ]);
        });

        $exportPath = sys_get_temp_dir().'/batch3-export-'.uniqid().'.json';
        try {
            $exit = Artisan::call('tenant:export-licensed', [
                'tenant' => 'staging-mart',
                '--output' => $exportPath,
            ]);
            $this->assertSame(0, $exit);

            $archive = json_decode((string) file_get_contents($exportPath), true);
            $this->assertArrayHasKey('model_has_roles', $archive['data']);
            $this->assertArrayHasKey('sale_payments', $archive['data']);
            $this->assertArrayHasKey('tenant_categories', $archive['data']);
            $this->assertArrayNotHasKey('role_permissions', $archive['data']);

            $catProductTable = (new CatalogProduct)->getTable();
            $catTaxTable = (new CatalogTaxClass)->getTable();
            $this->assertArrayHasKey($catProductTable, $archive['data']);
            $this->assertArrayHasKey($catTaxTable, $archive['data']);
            $exportedMasterIds = array_column($archive['data'][$catProductTable], 'id');
            $this->assertContains((string) $master->id, $exportedMasterIds);
        } finally {
            @unlink($exportPath);
        }
    }

    public function test_canonical_health_controller_and_public_asset_error_envelope(): void
    {
        $this->getJson('/')->assertOk()->assertJsonPath('error', null);
        $this->getJson('/health/live')->assertOk()->assertJsonPath('data.status', 'ok');
        $this->getJson('/api/v1/health')->assertOk()->assertJsonPath('status', 'healthy');

        $this->getJson('/api/v1/public/asset/media/does-not-exist-batch3.png')
            ->assertStatus(404)
            ->assertJsonPath('error.code', 'resource.not_found');
    }

    public function test_single_quotation_lookup_raw_stock_activity_and_bin_capacity_enforcement(): void
    {
        $this->seed(StagingSeeder::class);

        $owner = User::query()->where('email', 'owner@staging-mart.test')->firstOrFail();
        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $store = Store::query()->where('tenant_id', $tenant->id)->firstOrFail();

        $supplierId = (string) DB::table('suppliers')->where('tenant_id', $tenant->id)->value('id');
        $item = app(TenantContext::class)->withoutTenantScope(
            fn () => StoreItem::query()->where('tenant_id', $tenant->id)->where('store_id', $store->id)->firstOrFail()
        );

        // 1. Single quotation lookup (SUP-14)
        $quoteId = (string) Str::uuid7();
        DB::table('supplier_quotations')->insert([
            'id' => $quoteId,
            'tenant_id' => $tenant->id,
            'supplier_id' => $supplierId,
            'quote_number' => 'QT-BATCH3-001',
            'status' => 'sent',
            'tax_bps' => 0,
            'tax_paise' => 0,
            'discount_paise' => 0,
            'shipping_paise' => 0,
            'total_paise' => 50000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('supplier_quotation_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'quotation_id' => $quoteId,
            'store_item_id' => $item->id,
            'item_name' => 'Test Quote Item',
            'qty' => 5,
            'unit_cost_paise' => 10000,
            'tax_paise' => 0,
            'discount_paise' => 0,
            'line_total_paise' => 50000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->getJson("/api/v1/supplier-workspace/quotations/{$quoteId}")
            ->assertOk()
            ->assertJsonPath('data.quotation.quote_number', 'QT-BATCH3-001')
            ->assertJsonCount(1, 'data.quotation.lines');

        // 2. Raw unclamped stock balances in itemActivity (INV-22)
        DB::table('stock_balances')
            ->where('store_id', $store->id)
            ->where('store_item_id', $item->id)
            ->update(['on_hand' => 10, 'reserved' => 3]);

        $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->getJson("/api/v1/stores/{$store->id}/items/{$item->id}/activity")
            ->assertOk()
            ->assertJsonPath('data.on_hand', 10)
            ->assertJsonPath('data.reserved', 3)
            ->assertJsonPath('data.available', 7);

        // 3. WarehouseLocation creation mirrors to warehouse_bins + put-away enforces max_capacity_units (INV-18)
        $locRes = $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->postJson("/api/v1/stores/{$store->id}/locations", [
                'zone' => 'Z1',
                'aisle' => 'A1',
                'rack' => 'R1',
                'bin' => 'B1',
                'code' => 'Z1-A1-R1-B1',
                'location_type' => 'pick_face',
                'max_capacity_units' => 5,
            ])
            ->assertStatus(201);

        $mirroredBin = DB::table('warehouse_bins')
            ->where('store_id', $store->id)
            ->where('bin_code', 'Z1-A1-R1-B1')
            ->first();
        $this->assertNotNull($mirroredBin);

        // Exceeding max_capacity_units (8 > 5) must be rejected with 422 bin.capacity_exceeded
        $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->postJson("/api/v1/stores/{$store->id}/putaways", [
                'client_uuid' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'bin_id' => $mirroredBin->id,
                'qty' => 8,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'bin.capacity_exceeded');

        // Within capacity (4 <= 5) succeeds
        $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->postJson("/api/v1/stores/{$store->id}/putaways", [
                'client_uuid' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'bin_id' => $mirroredBin->id,
                'qty' => 4,
            ])
            ->assertStatus(201);
    }

    public function test_item_ledger_fallback_excludes_voided_sales(): void
    {
        $this->seed(StagingSeeder::class);

        $owner = User::query()->where('email', 'owner@staging-mart.test')->firstOrFail();
        $tenant = Tenant::query()->where('slug', 'staging-mart')->firstOrFail();
        $store = Store::query()->where('tenant_id', $tenant->id)->firstOrFail();
        // Use a fresh store item with zero stock_ledger_entries so itemLedger exercises the sale_lines fallback
        // (avoids DELETE on append-only stock_ledger_entries which is blocked by PostgreSQL immutability trigger).
        $item = app(TenantContext::class)->actingAsTenant((string) $tenant->id, fn () => StoreItem::query()->create([
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'sku' => 'VOID-FALLBACK-B3',
            'name_override' => 'Voided Fallback Item',
            'track_stock' => true,
            'status' => 'active',
        ]));

        $voidSaleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $voidSaleId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => (string) Str::uuid7(),
            'shift_id' => (string) Str::uuid7(),
            'number' => 'POS-VOID-B3',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'voided',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 10000,
            'discount_paise' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'round_off_paise' => 0,
            'total_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $voidSaleId,
            'store_item_id' => $item->id,
            'description_snapshot' => 'Voided Item',
            'qty' => 2,
            'unit_price_paise' => 5000,
            'discount_paise' => 0,
            'taxable_paise' => 10000,
            'gst_bps' => 0,
            'cess_bps' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'line_total_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $res = $this->actingAs($owner)
            ->withSession(['tenant_id' => (string) $tenant->id])
            ->getJson("/api/v1/reports/item-ledger?store_item_id={$item->id}&store_id={$store->id}")
            ->assertOk();

        $rows = $res->json('data.entries') ?? $res->json('data.ledger') ?? $res->json('data') ?? [];
        $serialized = json_encode($rows);
        $this->assertStringNotContainsString('POS-VOID-B3', (string) $serialized);
    }
}
