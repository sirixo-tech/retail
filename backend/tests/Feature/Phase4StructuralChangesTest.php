<?php

namespace Tests\Feature;

use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Warehouse\Models\WarehouseDepartment;
use App\Support\SimpleXlsx;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase4StructuralChangesTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $storeSlug = '';

    private function bootTenant(string $planCode = 'starter'): void
    {
        $this->seed();

        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Phase4 Retail Co',
            'owner_name' => 'Kiran Verma',
            'email' => 'kiran@phase4retail.in',
            'phone' => '9876543219',
            'password' => 'first-pass-1',
            'plan_code' => $planCode,
        ])->assertCreated();

        $this->tenantId = (string) $reg->json('data.store_id');
        $this->storeId = (string) $reg->json('data.branch_id');
        $this->storeSlug = (string) DB::table('stores')->where('id', $this->storeId)->value('public_slug');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'kiran@phase4retail.in',
            'password' => 'first-pass-1',
            'store_id' => $this->tenantId,
            'branch_id' => $this->storeId,
        ])->assertOk();

        $this->changeRequiredPassword();
        $this->enableStorefront();
    }

    public function test_w4_1_opening_stock_excel_preview_commit_and_compensating_reversal(): void
    {
        $this->bootTenant();

        $prod = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Organic Basmati Rice 5kg',
            'sku' => 'RICE-5KG',
            'selling_price_paise' => 65000,
            'cost_paise' => 48000,
            'opening_qty' => 0,
        ])->assertCreated();
        $itemId = (string) $prod->json('data.id');

        // Download example XLSX works
        $example = $this->get('/api/v1/opening-stock/imports/example?mode=single');
        $example->assertOk();
        $this->assertStringContainsString('spreadsheetml', (string) $example->headers->get('Content-Type'));

        // Build XLSX with 1 valid row and 1 invalid SKU row
        $xlsxBytes = SimpleXlsx::buildXlsx(
            'OpeningStock',
            ['product_code', 'qty', 'cost_price'],
            [
                ['RICE-5KG', 25, 480],
                ['NON-EXISTENT-SKU', 10, 100],
            ]
        );
        $file = UploadedFile::fake()->createWithContent('opening.xlsx', $xlsxBytes);

        // Preview flags the bad SKU and shows 1 valid / 1 invalid
        $preview = $this->post('/api/v1/opening-stock/imports/preview', [
            'store_id' => $this->storeId,
            'import_type' => 'single',
            'file' => $file,
        ], ['Accept' => 'application/json'])->assertCreated();

        $importId = (string) $preview->json('data.import_id');
        $this->assertSame(1, (int) $preview->json('data.valid_rows'), json_encode($preview->json()));
        $this->assertSame(1, (int) $preview->json('data.failed_rows'));

        // Strict all_or_nothing rejects commit while invalid rows exist (Q3 Option A)
        $this->postJson("/api/v1/opening-stock/imports/{$importId}/commit", [
            'policy' => 'all_or_nothing',
        ])->assertStatus(422);

        // Error report XLSX download works
        $this->get("/api/v1/opening-stock/imports/{$importId}/errors.xlsx")->assertOk();

        // Commit with skip_invalid posts the 1 valid row atomically
        $commit = $this->postJson("/api/v1/opening-stock/imports/{$importId}/commit", [
            'policy' => 'skip_invalid',
        ])->assertOk();
        $this->assertSame(1, (int) $commit->json('data.imported_rows'));

        $onHand = (float) DB::table('stock_balances')
            ->where('store_item_id', $itemId)
            ->where('store_id', $this->storeId)
            ->value('on_hand');
        $this->assertSame(25.0, $onHand);

        // Re-uploading the same product without override is flagged as already having opening stock (Q3)
        $xlsxDup = SimpleXlsx::buildXlsx('OpeningStock', ['product_code', 'qty'], [['RICE-5KG', 5]]);
        $dupFile = UploadedFile::fake()->createWithContent('dup.xlsx', $xlsxDup);
        $dupPreview = $this->post('/api/v1/opening-stock/imports/preview', [
            'store_id' => $this->storeId,
            'import_type' => 'single',
            'file' => $dupFile,
        ], ['Accept' => 'application/json'])->assertCreated();
        $this->assertSame(1, (int) $dupPreview->json('data.failed_rows'));

        // Reversing the committed import writes compensating -25 opening_reversal ledger entry
        $this->postJson("/api/v1/opening-stock/imports/{$importId}/reverse", [
            'reason' => 'Entered wrong initial count',
        ])->assertOk()->assertJsonPath('data.status', 'reversed');

        $onHandAfterReverse = (float) DB::table('stock_balances')
            ->where('store_item_id', $itemId)
            ->where('store_id', $this->storeId)
            ->value('on_hand');
        $this->assertSame(0.0, $onHandAfterReverse);

        $ledgerSum = (float) DB::table('stock_ledger_entries')
            ->where('store_item_id', $itemId)
            ->where('store_id', $this->storeId)
            ->sum('qty_delta');
        $this->assertSame(0.0, $ledgerSum);
    }

    public function test_w4_2_master_data_delete_protection_returns_409_when_in_use(): void
    {
        $this->bootTenant();

        $cat = $this->postJson('/api/v1/catalog/own/categories', ['name' => 'Dairy'])->assertCreated();
        $catId = (string) $cat->json('data.id');

        $brand = $this->postJson('/api/v1/catalog/own/brands', ['name' => 'Amulya'])->assertCreated();
        $brandId = (string) $brand->json('data.id');

        $unit = $this->postJson('/api/v1/catalog/own/units', ['name' => 'Litre', 'short_name' => 'L'])->assertCreated();
        $unitId = (string) $unit->json('data.id');

        $sg = $this->postJson('/api/v1/catalog/own/size-guides', [
            'name' => 'Mens Tees',
            'columns' => ['Size', 'Chest'],
            'rows' => [['M', '40']],
        ])->assertCreated();
        $sgId = (string) $sg->json('data.id');

        $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Fresh Milk 1L',
            'sku' => 'MILK-1L',
            'category_id' => $catId,
            'brand_id' => $brandId,
            'unit_id' => $unitId,
            'selling_price_paise' => 6500,
            'details' => ['size_guide_id' => $sgId],
        ])->assertCreated();

        $this->deleteJson("/api/v1/catalog/own/categories/{$catId}")->assertStatus(409);
        $this->deleteJson("/api/v1/catalog/own/brands/{$brandId}")->assertStatus(409);
        $this->deleteJson("/api/v1/catalog/own/units/{$unitId}")->assertStatus(409);
        $this->deleteJson("/api/v1/catalog/own/size-guides/{$sgId}")->assertStatus(409);
    }

    public function test_w4_3_delivery_time_slots_enforce_capacity_holiday_and_cancellation_release(): void
    {
        $this->travelTo(Carbon::now('Asia/Kolkata')->setTime(12, 0));
        $this->bootTenant();

        DB::table('delivery_zones')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'pincode' => '560001',
            'charge_paise' => 2500,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $prod = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Whole Wheat Atta',
            'sku' => 'ATTA-10',
            'selling_price_paise' => 45000,
            'opening_qty' => 50,
            'online_visible' => true,
        ])->assertCreated();
        $itemId = (string) $prod->json('data.id');

        $tomorrow = now()->addDay()->toDateString();

        $slotRes = $this->postJson('/api/v1/delivery-time-slots', [
            'store_id' => $this->storeId,
            'fulfillment_type' => 'delivery',
            'label' => 'Morning Express',
            'start_time' => '09:00',
            'end_time' => '11:00',
            'max_orders' => 1,
            'cutoff_minutes' => 30,
            'min_lead_minutes' => 30,
        ])->assertCreated();
        $slotId = (string) $slotRes->json('data.id');

        // Public available slots shows remaining_capacity = 1
        $avail = $this->getJson("/api/v1/public/stores/{$this->storeSlug}/delivery-slots?date={$tomorrow}&fulfillment=delivery")
            ->assertOk();
        $this->assertSame(1, (int) $avail->json('data.slots.0.remaining_capacity'));

        // Order #1 books the slot
        $ord1 = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Ananya',
            'customer_phone' => '9876543211',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 MG Road',
            'pincode' => '560001',
            'delivery_slot_id' => $slotId,
            'delivery_slot_date' => $tomorrow,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ]);
        $this->assertSame(201, $ord1->getStatusCode(), $ord1->getContent());
        $order1Id = (string) $ord1->json('data.id');

        // Order #2 exceeds max_orders=1 -> 409 slot.full
        $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Rohan',
            'customer_phone' => '9876543212',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '14 MG Road',
            'pincode' => '560001',
            'delivery_slot_id' => $slotId,
            'delivery_slot_date' => $tomorrow,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertStatus(409)->assertJsonPath('error.code', 'slot.full');

        // Cancelling order #1 frees capacity immediately
        DB::table('orders')->where('id', $order1Id)->update(['status' => 'cancelled']);
        $availAfterCancel = $this->getJson("/api/v1/public/stores/{$this->storeSlug}/delivery-slots?date={$tomorrow}&fulfillment=delivery")
            ->assertOk();
        $this->assertSame(1, (int) $availAfterCancel->json('data.slots.0.remaining_capacity'));

        // Adding a holiday closure hides slots on that date
        $this->postJson('/api/v1/delivery-time-slots/exceptions', [
            'store_id' => $this->storeId,
            'exception_date' => $tomorrow,
            'action' => 'close',
            'reason' => 'National Holiday',
        ])->assertCreated();

        $availHoliday = $this->getJson("/api/v1/public/stores/{$this->storeSlug}/delivery-slots?date={$tomorrow}&fulfillment=delivery")
            ->assertOk();
        $this->assertTrue((bool) $availHoliday->json('data.closed_for_date'));
        $this->assertCount(0, $availHoliday->json('data.slots'));
    }

    public function test_w4_4_warehouse_types_branches_filter_locations_crud_and_offline_printer_failover(): void
    {
        $this->bootTenant();

        // Create in-store hub warehouse -> canonical warehouse_type = in_store_hub
        $hub = $this->postJson('/api/v1/stores', [
            'name' => 'Main Store Hub',
            'location_role' => 'warehouse',
            'warehouse_type' => 'in_store_hub',
            'linked_store_ids' => [$this->storeId],
        ])->assertCreated();
        $hubId = (string) $hub->json('data.id');
        $this->assertSame('in_store_hub', (string) $hub->json('data.warehouse_type'));

        // Create standalone warehouse -> canonical warehouse_type = warehouse
        $standalone = $this->postJson('/api/v1/stores', [
            'name' => 'Central Distribution WH',
            'location_role' => 'warehouse',
        ])->assertCreated();
        $whId = (string) $standalone->json('data.id');
        $this->assertSame('warehouse', (string) $standalone->json('data.warehouse_type'));

        // GET /stores?location_role=store returns ONLY retail stores (0 warehouses)
        $branchesOnly = $this->getJson('/api/v1/stores?location_role=store')->assertOk();
        $branchRows = $branchesOnly->json('data.stores') ?? $branchesOnly->json('data');
        $this->assertNotEmpty($branchRows);
        foreach ($branchRows as $row) {
            $this->assertSame('store', $row['location_role']);
        }

        // Warehouse Locations CRUD + Code128 label generation
        $loc = $this->postJson("/api/v1/stores/{$whId}/locations", [
            'zone' => 'AMBIENT',
            'aisle' => 'A01',
            'rack' => 'R02',
            'shelf' => 'S03',
            'bin' => 'B04',
            'location_type' => 'pick_face',
            'max_capacity_units' => 250,
            'is_default_pick' => true,
        ])->assertCreated();
        $locId = (string) $loc->json('data.id');
        $this->assertSame('A01-R02-S03-B04', (string) $loc->json('data.code'));

        $this->getJson("/api/v1/stores/{$whId}/locations/{$locId}/label")
            ->assertOk()
            ->assertJsonPath('data.symbology', 'CODE128')
            ->assertJsonPath('data.code', 'A01-R02-S03-B04');

        // Deactivate blocker when stock exists on warehouse -> 409
        $prod = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $whId,
            'name' => 'Warehouse Box Item',
            'sku' => 'WH-BOX-1',
            'selling_price_paise' => 10000,
            'opening_qty' => 10,
        ])->assertCreated();
        $whItemId = (string) $prod->json('data.id');

        $this->putJson("/api/v1/stores/{$whId}", ['status' => 'inactive'])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'location.deactivate_blocked');

        // Offline department printer failover -> routes PrintJob to backup_printer_id + flags sds_alert
        $offlinePrinter = Printer::query()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $whId,
            'name' => 'Cold Room Printer (Offline)',
            'transport' => 'network',
            'driver' => 'escpos',
            'status' => 'offline',
            'is_active' => true,
        ]);
        $backupPrinter = Printer::query()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $whId,
            'name' => 'Dispatch Backup Printer',
            'transport' => 'network',
            'driver' => 'escpos',
            'status' => 'online',
            'is_active' => true,
            'last_heartbeat_at' => now(),
        ]);

        $dept = WarehouseDepartment::query()->where('store_id', $whId)->first();
        if (! $dept) {
            $dept = WarehouseDepartment::query()->create([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'store_id' => $whId,
                'name' => 'Main Dispatch',
                'counter_name' => 'Dispatch',
                'code' => 'DISP',
                'printer_id' => $offlinePrinter->id,
                'backup_printer_id' => $backupPrinter->id,
                'is_active' => true,
                'is_default' => true,
                'accepts_pos' => true,
                'accepts_online' => true,
            ]);
        } else {
            $dept->update([
                'printer_id' => $offlinePrinter->id,
                'backup_printer_id' => $backupPrinter->id,
            ]);
        }

        // Seed a minimal order on $whId and invoke ReceiptDispatch::forOrder
        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $whId,
            'number' => 'ORD-FAILOVER-1',
            'channel' => 'online',
            'fulfillment' => 'delivery',
            'status' => 'placed',
            'payment_status' => 'paid',
            'payment_method' => 'cod',
            'customer_name' => 'Test Buyer',
            'customer_phone' => '9999999999',
            'subtotal_paise' => 10000,
            'discount_paise' => 0,
            'total_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'order_id' => $orderId,
            'store_item_id' => $whItemId,
            'name_snapshot' => 'Warehouse Box Item',
            'qty' => 1,
            'unit_price_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $whStoreModel = Store::query()->findOrFail($whId);
        $jobs = app(ReceiptDispatch::class)->forOrderCopy($whStoreModel, $orderId, 'online', 'all', true);
        $storeCopy = collect($jobs)->firstWhere('purpose', 'store_copy');
        $this->assertNotNull($storeCopy);
        $plan = is_array($storeCopy->command_plan) ? $storeCopy->command_plan : [];
        $this->assertSame($backupPrinter->id, $plan['printer_id'] ?? null);
        $this->assertSame($offlinePrinter->id, $plan['metadata']['failover_from_printer_id'] ?? null);
        $this->assertNotEmpty($plan['metadata']['sds_alert'] ?? '');
    }

    public function test_w4_5_kiosk_pwa_removed_and_kiosk_app_unpair_revokes_sanctum_token(): void
    {
        $this->bootTenant('professional');

        // Legacy Kiosk PWA endpoints return 404
        $this->getJson('/api/v1/public/kiosk/bootstrap')->assertStatus(404);
        $this->postJson('/api/v1/public/kiosk/orders', [])->assertStatus(404);

        // Unauthenticated Kiosk App API returns 401
        $this->getJson('/api/v1/kiosk/bootstrap')->assertStatus(401);

        // Create + pair Kiosk App terminal
        $kiosk = $this->postJson("/api/v1/stores/{$this->storeId}/terminals", [
            'name' => 'Self-Checkout #1',
            'code' => 'KSK1',
            'kind' => 'kiosk',
            'pin' => '1357',
        ])->assertCreated();
        $kioskId = (string) $kiosk->json('data.id');

        $pair = $this->postJson("/api/v1/stores/{$this->storeId}/terminals/{$kioskId}/pair", [])->assertOk();
        $claim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pair->json('data.raw_code'),
            'device_name' => 'Flutter Kiosk Tablet',
        ])->assertCreated();
        $token = (string) $claim->json('data.token');

        // Paired Kiosk App accesses bootstrap cleanly
        $this->withHeader('Authorization', 'Bearer '.$token)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $this->flushHeaders();

        // Admin unpairs terminal -> token is revoked in DB immediately (401)
        $this->postJson("/api/v1/stores/{$this->storeId}/terminals/{$kioskId}/unpair")->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$token)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertStatus(401);
        $this->flushHeaders();
    }
}
