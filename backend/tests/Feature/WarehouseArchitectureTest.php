<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class WarehouseArchitectureTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeSlug;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantResponse = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aarav Mehta',
            'email' => 'aarav@warehousemart.test',
            'password' => 'first-pass-1',
            'business_name' => 'Warehouse Mart',
            'slug' => 'warehousemart',
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->tenantId = (string) $tenantResponse->json('data.id');
        $store = Store::query()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->storeSlug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'aarav@warehousemart.test',
            'password' => 'first-pass-1',
            'slug' => 'warehousemart',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();
    }

    public function test_default_warehouse_department_is_provisioned_for_tenant_and_new_branch(): void
    {
        $res = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")
            ->assertOk();

        $this->assertCount(1, $res->json('data.departments'));
        $this->assertEquals('Main Warehouse', $res->json('data.departments.0.name'));
        $this->assertEquals('Main Dispatch', $res->json('data.departments.0.counter_name'));
        $this->assertEquals('WH1', $res->json('data.departments.0.code'));
        $this->assertTrue($res->json('data.departments.0.is_default'));
        $this->assertTrue($res->json('data.departments.0.is_active'));

        // Creating a second branch auto-provisions its own default Main Warehouse
        $branchRes = $this->postJson('/api/v1/stores', [
            'name' => 'North Hub',
            'code' => 'NORTH',
            'city' => 'Bengaluru',
        ])->assertCreated();

        $secondStoreId = (string) $branchRes->json('data.id');
        $secondDepts = $this->getJson("/api/v1/stores/{$secondStoreId}/warehouse/departments")
            ->assertOk();

        $this->assertCount(1, $secondDepts->json('data.departments'));
        $this->assertEquals('Main Warehouse', $secondDepts->json('data.departments.0.name'));
        $this->assertTrue($secondDepts->json('data.departments.0.is_default'));
    }

    public function test_department_crud_default_exclusivity_and_promotion_on_delete(): void
    {
        $initial = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertOk();
        $mainId = (string) $initial->json('data.departments.0.id');

        // Add Cold Storage as new default
        $coldRes = $this->postJson("/api/v1/stores/{$this->storeId}/warehouse/departments", [
            'name' => 'Cold Storage',
            'counter_name' => 'Cold Dispatch',
            'zone' => 'Freezer Bay B',
            'sort_order' => 1,
            'is_active' => true,
            'is_default' => true,
            'accepts_pos' => true,
            'accepts_online' => true,
        ])->assertCreated();

        $coldId = (string) $coldRes->json('data.id');
        $this->assertTrue($coldRes->json('data.is_default'));
        $this->assertEquals('WH2', $coldRes->json('data.code'));

        // Verify previous Main Warehouse lost is_default
        $list = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertOk();
        $byId = collect($list->json('data.departments'))->keyBy('id');
        $this->assertFalse($byId[$mainId]['is_default']);
        $this->assertTrue($byId[$coldId]['is_default']);

        // Update Cold Storage counter name
        $this->putJson("/api/v1/stores/{$this->storeId}/warehouse/departments/{$coldId}", [
            'counter_name' => 'Cold Room Express',
            'zone' => 'Bay B-2',
        ])->assertOk()
            ->assertJsonPath('data.counter_name', 'Cold Room Express')
            ->assertJsonPath('data.zone', 'Bay B-2');

        // Delete Cold Storage -> Main Warehouse should automatically be promoted back to default
        $del = $this->deleteJson("/api/v1/stores/{$this->storeId}/warehouse/departments/{$coldId}")
            ->assertOk();
        $this->assertEquals($mainId, $del->json('data.promoted_default_id'));

        $afterDel = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertOk();
        $this->assertCount(1, $afterDel->json('data.departments'));
        $this->assertTrue($afterDel->json('data.departments.0.is_default'));
    }

    public function test_category_routing_and_product_override_precedence_and_stats(): void
    {
        $catProduce = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Fresh Produce',
            'code' => 'PRODUCE',
        ])->assertCreated()->json('data.id');

        $catDairy = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Dairy & Cold',
            'code' => 'DAIRY',
        ])->assertCreated()->json('data.id');

        $prodApple = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Organic Apples 1kg',
            'sku' => 'APL-001',
            'selling_price_paise' => 15000,
            'opening_qty' => 25,
            'category_id' => $catProduce,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $prodMilk = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'A2 Fresh Milk 1L',
            'sku' => 'MLK-001',
            'selling_price_paise' => 9000,
            'opening_qty' => 40,
            'category_id' => $catDairy,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $prodChilledJuice = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Cold Pressed Orange Juice',
            'sku' => 'JUC-001',
            'selling_price_paise' => 12000,
            'opening_qty' => 20,
            'category_id' => $catProduce,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $depts = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertOk();
        $mainId = (string) $depts->json('data.departments.0.id');

        $coldId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/warehouse/departments", [
            'name' => 'Cold Storage',
            'counter_name' => 'Cold Bay',
            'sort_order' => 1,
        ])->assertCreated()->json('data.id');

        // Route Fresh Produce -> Main Warehouse
        $this->putJson("/api/v1/stores/{$this->storeId}/warehouse/departments/{$mainId}/routing", [
            'category_ids' => [$catProduce],
            'product_ids' => [],
        ])->assertOk();

        // Route Dairy -> Cold Storage, and override Cold Pressed Orange Juice (in Produce) -> Cold Storage
        $this->putJson("/api/v1/stores/{$this->storeId}/warehouse/departments/{$coldId}/routing", [
            'category_ids' => [$catDairy],
            'product_ids' => [$prodChilledJuice],
        ])->assertOk();

        $routing = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/routing")->assertOk();
        $products = collect($routing->json('data.products'))->keyBy('id');

        $this->assertEquals($mainId, $products[$prodApple]['effective_department_id']);
        $this->assertFalse($products[$prodApple]['is_override']);

        $this->assertEquals($coldId, $products[$prodMilk]['effective_department_id']);
        $this->assertFalse($products[$prodMilk]['is_override']);

        // Override wins over category default
        $this->assertEquals($coldId, $products[$prodChilledJuice]['effective_department_id']);
        $this->assertTrue($products[$prodChilledJuice]['is_override']);

        // Stats must not double-count overridden product under Main Warehouse
        $deptRows = collect($routing->json('data.departments'))->keyBy('id');
        $this->assertEquals(1, $deptRows[$mainId]['categories_count']);
        $this->assertEquals(0, $deptRows[$mainId]['product_overrides_count']);
        $this->assertEquals(1, $deptRows[$mainId]['routed_products_count']);

        $this->assertEquals(1, $deptRows[$coldId]['categories_count']);
        $this->assertEquals(1, $deptRows[$coldId]['product_overrides_count']);
        $this->assertEquals(2, $deptRows[$coldId]['routed_products_count']);

        // Bulk reassignment moves Fresh Produce category atomically to Cold Storage
        $this->putJson("/api/v1/stores/{$this->storeId}/warehouse/routing/bulk", [
            'category_routes' => [
                ['category_id' => $catProduce, 'department_id' => $coldId],
            ],
            'product_overrides' => [
                ['product_id' => $prodChilledJuice, 'department_id' => null],
            ],
        ])->assertOk();

        $afterBulk = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/routing")->assertOk();
        $productsAfter = collect($afterBulk->json('data.products'))->keyBy('id');
        $this->assertEquals($coldId, $productsAfter[$prodApple]['effective_department_id']);
        $this->assertFalse($productsAfter[$prodChilledJuice]['is_override']);
        $this->assertEquals($coldId, $productsAfter[$prodChilledJuice]['effective_department_id']);
    }

    public function test_printer_atomic_assignments_ack_timestamp_and_clean_delete(): void
    {
        $depts = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertOk();
        $mainDeptId = (string) $depts->json('data.departments.0.id');
        $coldDeptId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/warehouse/departments", [
            'name' => 'Cold Storage',
            'counter_name' => 'Cold Bay',
        ])->assertCreated()->json('data.id');

        $terms = $this->getJson("/api/v1/stores/{$this->storeId}/terminals?kind=pos")->assertOk();
        $terminalId = (string) $terms->json('data.pos_terminals.0.id');

        // Create printer linked atomically to both warehouse department & POS terminal
        $printerRes = $this->postJson('/api/v1/printers', [
            'store_id' => $this->storeId,
            'name' => 'Dispatch LAN 80mm',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'department_ids' => [$mainDeptId],
            'terminal_ids' => [$terminalId],
            'connection_params' => ['ip' => '192.168.1.88', 'port' => '9100'],
        ])->assertCreated();

        $printerId = (string) $printerRes->json('data.id');
        $this->assertCount(1, $printerRes->json('data.assigned_departments'));
        $this->assertCount(1, $printerRes->json('data.assigned_terminals'));
        $this->assertEquals($mainDeptId, $printerRes->json('data.assigned_departments.0.id'));
        $this->assertEquals($terminalId, $printerRes->json('data.assigned_terminals.0.id'));

        // Reassign printer to Cold Storage instead of Main Warehouse
        $this->putJson("/api/v1/printers/{$printerId}", [
            'department_ids' => [$coldDeptId],
            'terminal_ids' => [$terminalId],
        ])->assertOk();

        $deptList = collect(
            $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertOk()->json('data.departments')
        )->keyBy('id');
        $this->assertNull($deptList[$mainDeptId]['printer_id']);
        $this->assertEquals($printerId, $deptList[$coldDeptId]['printer_id']);

        // Test print + ack updates last_printed_at
        $jobId = (string) $this->postJson("/api/v1/printers/{$printerId}/test-print")
            ->assertCreated()
            ->json('data.job_id');
        $this->postJson("/api/v1/print-jobs/{$jobId}/ack", ['status' => 'printed'])->assertOk();

        $printersAfterAck = $this->getJson("/api/v1/printers?store_id={$this->storeId}")->assertOk();
        $this->assertNotNull($printersAfterAck->json('data.0.last_printed_at'));

        // Delete printer -> detaches both department.printer_id and counter.receipt_printer_id
        $this->deleteJson("/api/v1/printers/{$printerId}")->assertOk();

        $this->assertDatabaseHas('warehouse_departments', [
            'id' => $coldDeptId,
            'printer_id' => null,
        ]);
        $this->assertDatabaseHas('counters', [
            'id' => $terminalId,
            'receipt_printer_id' => null,
        ]);
    }

    public function test_multi_department_receipt_dispatch_for_pos_sales_and_online_orders_and_sds_filtering(): void
    {
        // 1. Setup Categories, Products, 2 Active Departments + 1 Inactive Department
        $catDry = $this->postJson('/api/v1/catalog/own/categories', ['name' => 'Dry Grocery', 'code' => 'DRY'])
            ->assertCreated()->json('data.id');
        $catCold = $this->postJson('/api/v1/catalog/own/categories', ['name' => 'Frozen & Cold', 'code' => 'COLD'])
            ->assertCreated()->json('data.id');

        $itemRice = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Basmati Rice 5kg',
            'sku' => 'RICE-5K',
            'selling_price_paise' => 45000,
            'opening_qty' => 20,
            'category_id' => $catDry,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $itemIceCream = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Vanilla Tub 1L',
            'sku' => 'ICE-1L',
            'selling_price_paise' => 25000,
            'opening_qty' => 20,
            'category_id' => $catCold,
            'online_visible' => true,
        ])->assertCreated()->json('data.id');

        $depts = $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertOk();
        $dryDeptId = (string) $depts->json('data.departments.0.id');

        $coldDeptId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/warehouse/departments", [
            'name' => 'Cold Storage',
            'counter_name' => 'Cold Dispatch',
            'sort_order' => 2,
            'is_active' => true,
        ])->assertCreated()->json('data.id');

        $inactiveDeptId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/warehouse/departments", [
            'name' => 'Seasonal Bay',
            'counter_name' => 'Seasonal',
            'sort_order' => 3,
            'is_active' => false,
        ])->assertCreated()->json('data.id');

        $terms = $this->getJson("/api/v1/stores/{$this->storeId}/terminals?kind=pos")->assertOk();
        $terminalId = (string) $terms->json('data.pos_terminals.0.id');

        // 2. Setup 3 Printers: POS Counter Receipt Printer, Dry Bay Printer, Cold Bay Printer
        $posPrinterId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $this->storeId,
            'name' => 'POS Counter 1 Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'terminal_ids' => [$terminalId],
            'connection_params' => ['ip' => '192.168.1.10', 'port' => '9100'],
        ])->assertCreated()->json('data.id');

        $dryPrinterId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $this->storeId,
            'name' => 'Dry Bay Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_pos_receipt' => false,
            'department_ids' => [$dryDeptId],
            'connection_params' => ['ip' => '192.168.1.20', 'port' => '9101'],
        ])->assertCreated()->json('data.id');

        $coldPrinterId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $this->storeId,
            'name' => 'Cold Bay Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_pos_receipt' => false,
            'department_ids' => [$coldDeptId],
            'connection_params' => ['ip' => '192.168.1.30', 'port' => '9102'],
        ])->assertCreated()->json('data.id');

        // 3. Route Dry -> Main Warehouse, Cold -> Cold Storage (also test inactive dept route falls back safely)
        $this->putJson("/api/v1/stores/{$this->storeId}/warehouse/routing/bulk", [
            'category_routes' => [
                ['category_id' => $catDry, 'department_id' => $dryDeptId],
                ['category_id' => $catCold, 'department_id' => $coldDeptId],
            ],
        ])->assertOk();

        // 4. Open Shift & Complete POS Sale containing items from BOTH departments
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $saleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 70000,
            'terminal_id' => $terminalId,
            'lines' => [
                ['store_item_id' => $itemRice, 'qty' => 1],
                ['store_item_id' => $itemIceCream, 'qty' => 1],
            ],
        ])->assertCreated();

        $saleId = (string) $saleRes->json('data.id');
        $jobs = DB::table('print_jobs')->where('sale_id', $saleId)->get();

        // Expect 3 jobs: 1 customer_receipt (on POS printer) + 2 store_copy department tickets (Dry & Cold)
        $this->assertCount(3, $jobs);

        $customerJobs = $jobs->where('purpose', 'customer_receipt');
        $this->assertCount(1, $customerJobs);
        $custPlan = json_decode((string) $customerJobs->first()->command_plan, true);
        $this->assertEquals($posPrinterId, $custPlan['printer_id']);
        $this->assertEquals('192.168.1.10', $custPlan['metadata']['printer_ip'] ?? null);

        $deptJobs = $jobs->where('purpose', 'store_copy')->values();
        $this->assertCount(2, $deptJobs);
        $plansByDept = $deptJobs->map(fn ($j) => json_decode((string) $j->command_plan, true))->keyBy('department_id');

        $this->assertArrayHasKey($dryDeptId, $plansByDept->all());
        $this->assertArrayHasKey($coldDeptId, $plansByDept->all());
        $this->assertArrayNotHasKey($inactiveDeptId, $plansByDept->all());

        $this->assertEquals($dryPrinterId, $plansByDept[$dryDeptId]['printer_id']);
        $this->assertEquals('192.168.1.20', $plansByDept[$dryDeptId]['metadata']['printer_ip'] ?? null);
        $this->assertEquals('9101', $plansByDept[$dryDeptId]['metadata']['printer_port'] ?? null);

        $this->assertEquals($coldPrinterId, $plansByDept[$coldDeptId]['printer_id']);
        $this->assertEquals('192.168.1.30', $plansByDept[$coldDeptId]['metadata']['printer_ip'] ?? null);
        $this->assertEquals('9102', $plansByDept[$coldDeptId]['metadata']['printer_port'] ?? null);

        // 5. Place Online Order across BOTH departments & verify ReceiptDispatch + SDS ?department_id= filtering
        $onlineOrderRes = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Riya Verma',
            'customer_phone' => '9876500112',
            'fulfillment' => 'delivery',
            'lines' => [
                ['store_item_id' => $itemRice, 'qty' => 2],
                ['store_item_id' => $itemIceCream, 'qty' => 1],
            ],
        ])->assertCreated();
        $orderId = (string) $onlineOrderRes->json('data.id');

        $orderJobs = DB::table('print_jobs')
            ->where('store_id', $this->storeId)
            ->whereNull('sale_id')
            ->get()
            ->filter(fn ($j) => (json_decode((string) $j->command_plan, true)['order_id'] ?? null) === $orderId);

        $this->assertCount(3, $orderJobs);

        // Verify GET /api/v1/orders enrichment and ?department_id filtering
        $allOrders = $this->getJson('/api/v1/orders')->assertOk();
        $firstOrder = collect($allOrders->json('data'))->firstWhere('id', $orderId);
        $this->assertNotNull($firstOrder);
        $this->assertCount(2, $firstOrder['departments']);

        $coldFiltered = $this->getJson("/api/v1/orders?department_id={$coldDeptId}")->assertOk();
        $this->assertTrue(collect($coldFiltered->json('data'))->contains('id', $orderId));

        // Verify GET /api/v1/orders/{id} line department badges
        $detail = $this->getJson("/api/v1/orders/{$orderId}")->assertOk();
        $detailLines = collect($detail->json('data.lines'));
        $this->assertTrue($detailLines->contains('department_id', $dryDeptId));
        $this->assertTrue($detailLines->contains('department_id', $coldDeptId));

        // Verify GET /api/v1/pick-list enrichment
        $this->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'accepted'])->assertOk();
        $pickList = $this->getJson("/api/v1/pick-list?department_id={$coldDeptId}")->assertOk();
        $this->assertCount(1, $pickList->json('data'));
    }

    public function test_terminal_update_only_manages_identity_and_cross_tenant_warehouse_access_is_blocked(): void
    {
        $terms = $this->getJson("/api/v1/stores/{$this->storeId}/terminals?kind=pos")->assertOk();
        $terminalId = (string) $terms->json('data.pos_terminals.0.id');

        // Legacy routing field is not returned in presentTerminal
        $this->putJson("/api/v1/stores/{$this->storeId}/terminals/{$terminalId}", [
            'name' => 'Front Desk Register',
            'code' => 'REG1',
            'routing' => [
                'printer_id' => 'ignored-legacy',
                'category_ids' => ['ignored-cat'],
            ],
        ])->assertOk();

        $updatedTerms = $this->getJson("/api/v1/stores/{$this->storeId}/terminals?kind=pos")->assertOk();
        $term = collect($updatedTerms->json('data.pos_terminals'))->firstWhere('id', $terminalId);
        $this->assertEquals('Front Desk Register', $term['name']);
        $this->assertEquals('REG1', $term['code']);
        $this->assertArrayNotHasKey('category_ids', $term);
        $this->assertArrayNotHasKey('printer_id', $term);
        $this->assertArrayHasKey('receipt_printer_id', $term);

        // Tenant isolation: another tenant cannot read or write this store's warehouse
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $otherTenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Other Owner',
            'email' => 'other@otherstore.test',
            'password' => 'first-pass-1',
            'business_name' => 'Other Store',
            'slug' => 'otherstore',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'other@otherstore.test',
            'password' => 'first-pass-1',
            'slug' => 'otherstore',
        ])->assertOk();
        $this->changeRequiredPassword();

        $this->getJson("/api/v1/stores/{$this->storeId}/warehouse/departments")->assertNotFound();
        $this->postJson("/api/v1/stores/{$this->storeId}/warehouse/departments", [
            'name' => 'Rogue Dept',
            'counter_name' => 'Rogue',
        ])->assertNotFound();
        $this->putJson("/api/v1/stores/{$this->storeId}/warehouse/routing/bulk", [
            'category_routes' => [],
        ])->assertNotFound();
    }
}
