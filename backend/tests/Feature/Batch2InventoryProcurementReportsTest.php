<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Models\Category;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\TaxClass;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Services\BatchManagementService;
use App\Services\FinancialReportService;
use App\Services\InventoryReportService;
use App\Support\TenantSettings;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

/**
 * Batch 2 Track B regression tests covering:
 * R2-M04, R2-M05 (+ auto_approve_transfers), R2-M06, R2-M08, R2-M09,
 * R2-M10, R2-L01, R2-L02, R2-L03.
 */
class Batch2InventoryProcurementReportsTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    /**
     * @return array{tenant_id: string, store_id: string, store: Store, owner: User, session: array<string, mixed>}
     */
    private function createMerchant(string $slug, string $planCode = 'enterprise'): array
    {
        if (! DB::table('features')->where('key', 'module.loyalty')->exists()) {
            $this->seed();
        }
        $email = "owner@{$slug}.test";
        $password = 'StrongPass!123';
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Owner '.ucfirst($slug),
            'email' => $email,
            'password' => $password,
            'business_name' => 'Store '.ucfirst($slug),
            'legal_name' => 'Store '.ucfirst($slug),
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => $planCode,
            'cycle' => 'monthly',
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);
        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();

        return [
            'tenant_id' => (string) $tenant->id,
            'store_id' => (string) $store->id,
            'store' => $store,
            'owner' => $owner->fresh(),
            'session' => [
                'tenant_id' => (string) $tenant->id,
                'active_store_id' => (string) $store->id,
            ],
        ];
    }

    private function createBranch(string $tenantId, string $name, string $code, string $slug, string $role = 'store', array $extra = []): Store
    {
        $id = (string) Str::uuid7();
        DB::table('stores')->insert(array_merge([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $name,
            'code' => $code,
            'public_slug' => $slug,
            'state_code' => 'KA',
            'status' => 'active',
            'is_default' => false,
            'location_role' => $role,
            'created_at' => now(),
            'updated_at' => now(),
        ], $extra));

        return Store::withoutTenancy()->findOrFail($id);
    }

    /**
     * @param  list<string|null>  $assignedStoreIds
     */
    private function createStaffUser(string $tenantId, string $email, string $roleName, array $assignedStoreIds): User
    {
        $userId = (string) Str::uuid7();
        $user = new User;
        $user->id = $userId;
        $user->name = 'Staff '.$email;
        $user->email = $email;
        $user->password = Hash::make('StrongPass!123');
        $user->kind = 'staff';
        $user->status = 'active';
        $user->must_change_password = false;
        $user->save();

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $userId,
            'display_name' => 'Staff '.$email,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $roleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', $roleName)->value('id');
        if (! $roleId) {
            $roleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $roleId,
                'tenant_id' => $tenantId,
                'name' => $roleName,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        foreach ($assignedStoreIds as $sid) {
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $roleId,
                'model_type' => User::class,
                'model_id' => $userId,
                'tenant_id' => $tenantId,
                'store_id' => $sid,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $user->fresh();
    }

    private function createItem(string $tenantId, string $storeId, string $sku, array $attrs = [], float $onHand = 0.0, float $reserved = 0.0): StoreItem
    {
        $item = StoreItem::query()->create(array_merge([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $attrs['name_override'] ?? ('Item '.$sku),
            'track_stock' => true,
            'cost_paise' => 1000,
            'status' => 'active',
        ], $attrs));

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $storeId,
            'store_item_id' => $item->id,
            'on_hand' => $onHand,
            'reserved' => $reserved,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $item;
    }

    // -------------------------------------------------------------------------
    // 1. R2-M04: BatchManagementService recallBatch & allocateBatch
    // -------------------------------------------------------------------------

    public function test_r2_m04_recall_already_expired_or_depleted_batch_never_double_deducts_stock(): void
    {
        $m = $this->createMerchant('r2m04-recall');
        $item = $this->createItem($m['tenant_id'], $m['store_id'], 'B-MED-01', [
            'enable_batch_tracking' => true,
        ], onHand: 25.0);

        $svc = app(BatchManagementService::class);
        $expiredBatchId = $svc->createBatch($item, [
            'batch_number' => 'LOT-EXP-1',
            'expiry_date' => now()->subDays(2)->toDateString(),
            'qty' => 10.0,
            'cost_paise' => 1000,
        ]);
        $freshBatchId = $svc->createBatch($item, [
            'batch_number' => 'LOT-FRESH-1',
            'expiry_date' => now()->addDays(60)->toDateString(),
            'qty' => 15.0,
            'cost_paise' => 1000,
        ]);

        // Step 1: Mark batch expired -> deducts 10 from stock_balances (25 -> 15)
        $svc->expireSingleBatch($m['tenant_id'], $expiredBatchId, (string) $m['owner']->id);
        $afterExpire = (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');
        $this->assertEqualsWithDelta(15.0, $afterExpire, 0.001);

        // Step 2: Now recall that ALREADY-EXPIRED batch -> must NOT deduct 10 again!
        $svc->recallBatch($m['tenant_id'], $expiredBatchId, 'Supplier recall notice', (string) $m['owner']->id);
        $afterRecall = (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');
        $this->assertEqualsWithDelta(15.0, $afterRecall, 0.001, 'Recalling an already-expired batch must NOT double-deduct stock_balances.');
        $this->assertSame('recalled', DB::table('stock_batches')->where('id', $expiredBatchId)->value('status'));

        // Step 3: Recall an active batch once -> deducts 15 (15 -> 0); recalling a second time does not deduct further
        $svc->recallBatch($m['tenant_id'], $freshBatchId, 'Safety recall', (string) $m['owner']->id);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);
        $svc->recallBatch($m['tenant_id'], $freshBatchId, 'Duplicate recall', (string) $m['owner']->id);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);
    }

    public function test_r2_m04_allocate_batch_blocks_expired_only_and_depletes_exhausted_batch(): void
    {
        $m = $this->createMerchant('r2m04-alloc');
        $item = $this->createItem($m['tenant_id'], $m['store_id'], 'B-MILK-01', [
            'enable_batch_tracking' => true,
        ], onHand: 10.0);

        $svc = app(BatchManagementService::class);
        $expId = $svc->createBatch($item, [
            'batch_number' => 'EXP-ONLY-1',
            'expiry_date' => now()->subDay()->toDateString(),
            'qty' => 5.0,
        ]);

        // Only expired batch exists & store does not allow selling expired stock -> throws conflict.expired_batch_only
        try {
            $svc->allocateBatch($item, 1.0, 'FEFO');
            $this->fail('Expected RuntimeException(conflict.expired_batch_only) when only expired batches exist.');
        } catch (RuntimeException $e) {
            $this->assertSame('conflict.expired_batch_only', $e->getMessage());
        }

        // Now add a valid active batch of qty 5 and allocate all 5 -> status transitions to 'depleted'
        $validId = $svc->createBatch($item, [
            'batch_number' => 'GOOD-1',
            'expiry_date' => now()->addDays(20)->toDateString(),
            'qty' => 5.0,
        ]);
        $alloc = $svc->allocateBatch($item, 5.0, 'FEFO');
        $this->assertCount(1, $alloc);
        $this->assertSame($validId, $alloc[0]['batch_id']);
        $this->assertSame('depleted', DB::table('stock_batches')->where('id', $validId)->value('status'));
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_batches')->where('id', $validId)->value('qty_remaining'), 0.0001);

        // Recalling that depleted batch must NOT touch stock_balances
        $beforeRecallDepleted = (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');
        $svc->recallBatch($m['tenant_id'], $validId, 'Late recall of depleted lot');
        $this->assertEqualsWithDelta($beforeRecallDepleted, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // When store explicitly allows selling expired stock, allocateBatch does not throw conflict.expired_batch_only
        DB::table('stores')->where('id', $m['store_id'])->update([
            'settings' => json_encode(['allow_expired_sale' => true]),
        ]);
        $this->assertSame([], $svc->allocateBatch($item, 1.0, 'FEFO'));
        $this->assertNotNull($expId);
    }

    // -------------------------------------------------------------------------
    // 2. R2-M05 + auto_approve_transfers: ReceivePurchase
    // -------------------------------------------------------------------------

    public function test_r2_m05_create_purchase_received_upserts_stock_batches_and_partial_grn_keeps_stage(): void
    {
        $m = $this->createMerchant('r2m05-po');
        TenantSettings::merge($m['tenant_id'], ['direct_store_purchasing' => true]);
        $store = $m['store'];
        $itemA = $this->createItem($m['tenant_id'], $m['store_id'], 'PO-BATCH-A', ['enable_batch_tracking' => true], onHand: 0.0);
        $itemB = $this->createItem($m['tenant_id'], $m['store_id'], 'PO-BATCH-B', [], onHand: 0.0);

        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $m['tenant_id'],
            'name' => 'Batch Supplier Co',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $svc = app(ReceivePurchase::class);

        // Part 1: Direct createPurchase with status='received' (aliased to fully_received) inserts stock_batches
        $expiry = now()->addDays(45)->toDateString();
        $directPo = $svc->createPurchase($store, [
            'supplier_id' => $supplierId,
            'status' => 'received',
            'lines' => [
                [
                    'store_item_id' => $itemA->id,
                    'qty' => 12,
                    'cost_paise' => 500,
                    'batch_number' => 'DIRECT-LOT-01',
                    'expires_on' => $expiry,
                ],
            ],
        ]);
        $batch = DB::table('stock_batches')
            ->where('tenant_id', $m['tenant_id'])
            ->where('store_item_id', $itemA->id)
            ->where('batch_number', 'DIRECT-LOT-01')
            ->first();
        $this->assertNotNull($batch, 'Direct received PO must create stock_batches row for FEFO & expiry alerts.');
        $this->assertEqualsWithDelta(12.0, (float) $batch->qty_remaining, 0.001);
        $this->assertSame($expiry, substr((string) $batch->expiry_date, 0, 10));
        $this->assertSame($directPo['id'], $batch->purchase_id);

        // Part 2: postGoodsReceipt keeps lifecycle_stage='partially_received' until ALL lines complete
        $po = $svc->createPurchase($store, [
            'supplier_id' => $supplierId,
            'status' => 'approved',
            'lines' => [
                ['store_item_id' => $itemA->id, 'qty' => 10, 'cost_paise' => 500],
                ['store_item_id' => $itemB->id, 'qty' => 10, 'cost_paise' => 600],
            ],
        ]);
        DB::table('purchase_orders')->where('id', $po['id'])->update(['lifecycle_stage' => 'order_delivered']);

        // Receive only 4 of itemA (incomplete)
        $svc->postGoodsReceipt($store, $po['id'], (string) Str::uuid7(), [
            ['store_item_id' => $itemA->id, 'received_qty' => 4],
        ]);
        $poRowAfterPartial = DB::table('purchase_orders')->where('id', $po['id'])->first();
        $this->assertSame('partially_received', $poRowAfterPartial->status);
        $this->assertSame('partially_received', $poRowAfterPartial->lifecycle_stage, 'Partial GRN must keep lifecycle_stage=partially_received.');

        // Receive remaining 6 of itemA and 10 of itemB -> now advances to payment_clearance
        $svc->postGoodsReceipt($store, $po['id'], (string) Str::uuid7(), [
            ['store_item_id' => $itemA->id, 'received_qty' => 6],
            ['store_item_id' => $itemB->id, 'received_qty' => 10],
        ]);
        $poRowAfterFull = DB::table('purchase_orders')->where('id', $po['id'])->first();
        $this->assertSame('fully_received', $poRowAfterFull->status);
        $this->assertSame('payment_clearance', $poRowAfterFull->lifecycle_stage, 'Complete GRN must advance lifecycle_stage to payment_clearance.');
    }

    public function test_r2_m05_generate_auto_po_bulk_query_and_reserved_stock_and_warehouse_auto_approve_transfer(): void
    {
        $m = $this->createMerchant('r2m05-autopo');
        $store = $m['store'];

        // Item 1: on_hand=15, reserved=12 => available=3 <= reorder_point=5 (MUST appear in auto PO!)
        $itemLowAvail = $this->createItem($m['tenant_id'], $m['store_id'], 'AUTO-LOW-1', ['reorder_point' => 5], onHand: 15.0, reserved: 12.0);
        // Item 2: on_hand=20, reserved=0 => available=20 > reorder_point=5 (must NOT appear)
        $this->createItem($m['tenant_id'], $m['store_id'], 'AUTO-OK-2', ['reorder_point' => 5], onHand: 20.0, reserved: 0.0);
        // Item 3: on_hand=2, reserved=5 => available=0 (floored) <= reorder_point=3 (MUST appear with on_hand=0)
        $itemFloored = $this->createItem($m['tenant_id'], $m['store_id'], 'AUTO-FLOOR-3', ['reorder_point' => 3], onHand: 2.0, reserved: 5.0);

        $svc = app(ReceivePurchase::class);
        DB::enableQueryLog();
        DB::flushQueryLog();
        $autoPo = $svc->generateAutoPo($store);
        $queries = DB::getQueryLog();
        DB::disableQueryLog();

        $stockBalQueries = array_filter($queries, static fn (array $q): bool => str_contains(strtolower($q['query']), 'stock_balances'));
        $this->assertCount(1, $stockBalQueries, 'generateAutoPo must execute exactly 1 bulk query on stock_balances (no N+1).');

        $linesBySku = collect($autoPo['lines'])->keyBy('sku');
        $this->assertTrue($linesBySku->has('AUTO-LOW-1'));
        $this->assertFalse($linesBySku->has('AUTO-OK-2'));
        $this->assertTrue($linesBySku->has('AUTO-FLOOR-3'));
        $this->assertEqualsWithDelta(3.0, (float) $linesBySku['AUTO-LOW-1']['on_hand'], 0.001);
        $this->assertEqualsWithDelta(0.0, (float) $linesBySku['AUTO-FLOOR-3']['on_hand'], 0.001);
        $this->assertNotNull($itemLowAvail->id);
        $this->assertNotNull($itemFloored->id);

        // Wire auto_approve_transfers toggle on destination warehouse via settings['warehouse']['auto_approve_transfers']
        $destWhAuto = $this->createBranch($m['tenant_id'], 'Auto Dest WH', 'ADWH', 'adwh-'.Str::lower(Str::random(4)), 'warehouse', [
            'settings' => json_encode(['warehouse' => ['auto_approve_transfers' => true]]),
        ]);
        $destWhManual = $this->createBranch($m['tenant_id'], 'Manual Dest WH', 'MDWH', 'mdwh-'.Str::lower(Str::random(4)), 'warehouse', [
            'settings' => json_encode(['warehouse' => ['auto_approve_transfers' => false]]),
        ]);

        $srcItem = $this->createItem($m['tenant_id'], $m['store_id'], 'TRF-AUTO-1', [], onHand: 30.0);

        $trAuto = $svc->transfer($store, $destWhAuto->id, $srcItem->id, 5.0, false);
        $this->assertTrue($trAuto['auto_approved']);
        $this->assertNotNull(DB::table('stock_transfers')->where('id', $trAuto['id'])->value('approved_at'));

        $trManual = $svc->transfer($store, $destWhManual->id, $srcItem->id, 5.0, false);
        $this->assertFalse($trManual['auto_approved']);
        $this->assertNull(DB::table('stock_transfers')->where('id', $trManual['id'])->value('approved_at'));

        // Also verify transfer-requests endpoint honors settings['warehouse']['auto_approve_transfers'] === true
        $trReq = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$store->id}/transfer-requests", [
                'to_store_id' => $destWhAuto->id,
                'lines' => [['store_item_id' => $srcItem->id, 'requested_qty' => 2]],
            ])->assertCreated();
        $this->assertSame('approved', DB::table('stock_transfers')->where('id', $trReq->json('data.id'))->value('status'));
        $this->assertNotNull(DB::table('stock_transfers')->where('id', $trReq->json('data.id'))->value('approved_at'));
    }

    // -------------------------------------------------------------------------
    // 3. R2-M06 & R2-M09: TenantCatalogController PLU & Carbon::parse
    // -------------------------------------------------------------------------

    public function test_r2_m06_duplicate_clears_plu_update_validates_plu_uniqueness_and_invalid_date_returns_422(): void
    {
        $m = $this->createMerchant('r2m06-plu');

        $item1 = $this->createItem($m['tenant_id'], $m['store_id'], 'PLU-APPLE', ['name_override' => 'Red Apples']);
        DB::table('store_items')->where('id', $item1->id)->update(['plu_code' => '4012']);
        $item2 = $this->createItem($m['tenant_id'], $m['store_id'], 'PLU-BANANA', ['name_override' => 'Bananas']);
        DB::table('store_items')->where('id', $item2->id)->update(['plu_code' => '4011']);

        // Soft-deleted item with PLU 4099 should NOT block reuse
        $deletedItem = $this->createItem($m['tenant_id'], $m['store_id'], 'PLU-OLD', ['name_override' => 'Old Pear']);
        DB::table('store_items')->where('id', $deletedItem->id)->update(['plu_code' => '4099', 'deleted_at' => now()]);

        // 1) Duplicate item1 -> cloned item must have plu_code = null
        $dup = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/catalog/own/products/{$item1->id}/duplicate")
            ->assertCreated();
        $cloneId = (string) $dup->json('data.id');
        $this->assertNull(DB::table('store_items')->where('id', $cloneId)->value('plu_code'));

        // 2) Updating item2 with item1's active PLU 4012 -> 422 duplicate_plu
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->putJson("/api/v1/catalog/own/products/{$item2->id}", [
                'name' => 'Bananas Updated',
                'plu_code' => '4012',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.duplicate_plu');

        // 3) Updating item2 with its OWN PLU 4011 or soft-deleted PLU 4099 -> 200 OK
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->putJson("/api/v1/catalog/own/products/{$item2->id}", [
                'name' => 'Bananas Updated',
                'plu_code' => '4099',
            ])
            ->assertOk();
        $this->assertSame('4099', DB::table('store_items')->where('id', $item2->id)->value('plu_code'));

        // 4) Malformed effective_from date on updateProduct -> 422 (NOT 500)
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->putJson("/api/v1/catalog/own/products/{$item2->id}", [
                'selling_price_paise' => 5500,
                'mrp_paise' => 6000,
                'effective_from' => 'not-a-valid-date-xyz',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');
    }

    // -------------------------------------------------------------------------
    // 4. R2-M08: FinancialReportService, InventoryReportService, PurchaseController
    // -------------------------------------------------------------------------

    public function test_r2_m08_reports_exclude_soft_deleted_items_cashflow_uses_paid_at_and_supplier_lifetime_sql(): void
    {
        $m = $this->createMerchant('r2m08-rep');
        $otherStore = $this->createBranch($m['tenant_id'], 'Branch 2', 'BR2', 'br2-'.Str::lower(Str::random(4)));

        // Active item: 10 units @ ₹100 (10000 paise) => 100000 paise
        $activeItem = $this->createItem($m['tenant_id'], $m['store_id'], 'ACT-1', [
            'cost_paise' => 10000,
            'reorder_point' => 20,
        ], onHand: 10.0);

        // Soft-deleted item with positive stock: 50 units @ ₹100 => must be EXCLUDED from balanceSheet, stockAging, alerts
        $deletedItem = $this->createItem($m['tenant_id'], $m['store_id'], 'DEL-1', [
            'cost_paise' => 10000,
            'reorder_point' => 100,
        ], onHand: 50.0);
        DB::table('store_items')->where('id', $deletedItem->id)->update(['deleted_at' => now()]);

        // Cross-store mismatched stock_balances row for activeItem on otherStore -> must NOT double-count in stockAgingReport
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $otherStore->id,
            'store_item_id' => $activeItem->id,
            'on_hand' => 99,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Payroll paid in January, but updated_at touched in March -> cashFlow for January MUST include it, March MUST NOT!
        $empId = (string) Str::uuid7();
        DB::table('hrm_employees')->insert([
            'id' => $empId,
            'tenant_id' => $m['tenant_id'],
            'user_id' => $m['owner']->id,
            'employee_code' => 'EMP-001',
            'first_name' => 'Asha',
            'last_name' => 'K',
            'email' => 'asha@r2m08.test',
            'date_of_birth' => '1995-04-10',
            'base_salary_paise' => 2500000,
            'portal_password_hash' => Hash::make('EmpPass!123'),
            'status' => 'active',
            'created_at' => Carbon::parse('2026-01-01'),
            'updated_at' => Carbon::parse('2026-01-01'),
        ]);
        DB::table('hrm_payrolls')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $m['tenant_id'],
            'employee_id' => $empId,
            'user_id' => $m['owner']->id,
            'pay_month' => '2026-01',
            'working_days' => 26,
            'present_days' => 26,
            'leave_days' => 0,
            'unpaid_leave_days' => 0,
            'base_salary_paise' => 2500000,
            'allowances_paise' => 0,
            'bonus_paise' => 0,
            'deductions_paise' => 0,
            'unpaid_leave_deduction_paise' => 0,
            'net_pay_paise' => 2500000,
            'status' => 'paid',
            'paid_at' => Carbon::parse('2026-01-31 12:00:00'),
            'created_at' => Carbon::parse('2026-01-28 10:00:00'),
            'updated_at' => Carbon::parse('2026-03-15 10:00:00'),
        ]);

        $fin = app(FinancialReportService::class);
        $bs = $fin->balanceSheet($m['tenant_id'], now());
        // activeItem on store_id (10*10000) + mismatched row if present = 1090000 vs deletedItem (500000) excluded:
        // Wait: remove cross-store row check separately or verify deletedItem (500000) is NOT in balanceSheet!
        // Remove mismatched row after testing stockAging, or check exact math:
        $invSvc = app(InventoryReportService::class);
        $aging = $invSvc->stockAgingReport($m['tenant_id']);
        $this->assertSame(1, $aging['total_items'], 'stockAgingReport must exclude soft-deleted items and mismatched store_id balances.');
        $this->assertSame(100000, $aging['total_value_paise']);

        // Clean mismatched row and assert exact balanceSheet inventory value (excludes deletedItem 500000!)
        DB::table('stock_balances')->where('store_id', $otherStore->id)->delete();
        $bsClean = $fin->balanceSheet($m['tenant_id'], now());
        $this->assertSame(100000, $bsClean['assets']['inventory_value_paise'], 'balanceSheet must exclude soft-deleted store_items.');

        // Cash flow payroll date check: Jan includes 2500000, Mar has 0 (even though updated_at is in Mar)
        $cfJan = $fin->cashFlow($m['tenant_id'], Carbon::parse('2026-01-01')->startOfDay(), Carbon::parse('2026-01-31')->endOfDay());
        $cfMar = $fin->cashFlow($m['tenant_id'], Carbon::parse('2026-03-01')->startOfDay(), Carbon::parse('2026-03-31')->endOfDay());
        $this->assertSame(2500000, $cfJan['outflows']['staff_salaries_paise']);
        $this->assertSame(0, $cfMar['outflows']['staff_salaries_paise']);

        // PurchaseController::alerts() excludes soft-deleted items
        $alertsRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/stores/{$m['store_id']}/stock/alerts")
            ->assertOk();
        $alertSkus = collect($alertsRes->json('data'))->pluck('sku')->all();
        $this->assertContains('ACT-1', $alertSkus);
        $this->assertNotContains('DEL-1', $alertSkus);

        // PurchaseController::showSupplier() computes lifetime totals across > 50 rows (not truncated limit(50)!)
        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $m['tenant_id'],
            'name' => 'High Volume Vendor',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $poId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $m['tenant_id'],
            'supplier_id' => $supplierId,
            'store_id' => $m['store_id'],
            'number' => 'PO-HV-0001',
            'status' => 'fully_received',
            'total_paise' => 1000000,
            'paid_paise' => 55000,
            'due_paise' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Insert 55 GRNs, 55 supplier_payments (1000 paise each => 55000), 55 purchase_returns (200 paise each => 11000)
        $grnRows = [];
        $payRows = [];
        $retRows = [];
        for ($i = 0; $i < 55; $i++) {
            $grnRows[] = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $m['tenant_id'],
                'purchase_order_id' => $poId,
                'store_id' => $m['store_id'],
                'status' => 'posted',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            $payRows[] = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $m['tenant_id'],
                'supplier_id' => $supplierId,
                'amount_paise' => 1000,
                'note' => "Pay #{$i}",
                'created_at' => now(),
            ];
            $retRows[] = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $m['tenant_id'],
                'store_id' => $m['store_id'],
                'supplier_id' => $supplierId,
                'store_item_id' => $activeItem->id,
                'qty' => 1,
                'cost_paise' => 200,
                'amount_paise' => 200,
                'created_at' => now(),
                'updated_at' => now(),
            ];
        }
        DB::table('goods_receipts')->insert($grnRows);
        DB::table('supplier_payments')->insert($payRows);
        DB::table('purchase_returns')->insert($retRows);

        $supRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/suppliers/{$supplierId}")
            ->assertOk();

        $this->assertSame(55, (int) $supRes->json('data.summary.grns_count'));
        $this->assertSame(55, (int) $supRes->json('data.summary.returns_count'));
        $this->assertSame(11000, (int) $supRes->json('data.summary.debit_notes_paise'));
        $this->assertSame(55000, (int) $supRes->json('data.summary.paid_paise'));
        $this->assertCount(50, $supRes->json('data.payments'));
    }

    // -------------------------------------------------------------------------
    // 5. R2-M09: Procurement Branch AuthZ, N+1 Elimination, Carbon Guards, Payroll Idempotency
    // -------------------------------------------------------------------------

    public function test_r2_m09_procurement_branch_authz_enforced_on_reorder_invoices_and_quotations(): void
    {
        $m = $this->createMerchant('r2m09-authz');
        $storeA = $m['store'];
        $storeB = $this->createBranch($m['tenant_id'], 'Branch B', 'BR-B', 'brb-'.Str::lower(Str::random(4)));

        $this->createItem($m['tenant_id'], $storeA->id, 'REORD-A', ['reorder_point' => 10], onHand: 2.0);
        $this->createItem($m['tenant_id'], $storeB->id, 'REORD-B', ['reorder_point' => 10], onHand: 2.0);

        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $m['tenant_id'],
            'name' => 'Branch Vendor',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $poBId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poBId,
            'tenant_id' => $m['tenant_id'],
            'supplier_id' => $supplierId,
            'store_id' => $storeB->id,
            'number' => 'PO-BRB-01',
            'status' => 'approved',
            'total_paise' => 50000,
            'paid_paise' => 0,
            'due_paise' => 50000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Manager assigned ONLY to storeA
        $managerA = $this->createStaffUser($m['tenant_id'], 'mgr-a@r2m09.test', 'manager', [$storeA->id]);
        $sessA = ['tenant_id' => $m['tenant_id'], 'active_store_id' => $storeA->id];

        // 1) reorderSuggestions explicitly requesting storeB -> 403 permission.branch_denied
        $this->actingAs($managerA)->withSession($sessA)
            ->getJson("/api/v1/purchases/reorder-suggestions?store_id={$storeB->id}")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // 2) reorderSuggestions with explicit store_id=all -> 403 permission.branch_denied (CRIT-08)
        $this->actingAs($managerA)->withSession(['tenant_id' => $m['tenant_id']])
            ->getJson('/api/v1/purchases/reorder-suggestions?store_id=all')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // 2b) reorderSuggestions with omitted store_id -> intersected to ONLY storeA
        $allRes = $this->actingAs($managerA)->withSession(['tenant_id' => $m['tenant_id']])
            ->getJson('/api/v1/purchases/reorder-suggestions')
            ->assertOk();
        $skus = collect($allRes->json('data.suggestions'))->pluck('sku')->all();
        $this->assertContains('REORD-A', $skus);
        $this->assertNotContains('REORD-B', $skus);

        // 3) listInvoices on storeB PO -> 403 permission.branch_denied
        $this->actingAs($managerA)->withSession($sessA)
            ->getJson("/api/v1/purchases/{$poBId}/invoices")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');

        // 4) compareQuotations on storeB PO -> 403 permission.branch_denied
        $this->actingAs($managerA)->withSession($sessA)
            ->getJson("/api/v1/purchases/{$poBId}/quotations/compare")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.branch_denied');
    }

    public function test_r2_m09_n_plus_one_eliminated_in_order_returns_accounting_export_and_bulk_publish(): void
    {
        $m = $this->createMerchant('r2m09-n1');
        $storeB = $this->createBranch($m['tenant_id'], 'Branch N1', 'BN1', 'bn1-'.Str::lower(Str::random(4)));

        // A) OrderReturnController::index() batch-loads store_items once
        $items = [];
        for ($i = 1; $i <= 5; $i++) {
            $it = $this->createItem($m['tenant_id'], $m['store_id'], "RET-SKU-{$i}", ['return_window_days' => 5 + $i], onHand: 20.0);
            $items[] = $it;
            $orderId = (string) Str::uuid7();
            DB::table('orders')->insert([
                'id' => $orderId,
                'tenant_id' => $m['tenant_id'],
                'store_id' => $m['store_id'],
                'number' => "ORD-N1-{$i}",
                'status' => 'delivered',
                'fulfillment' => 'delivery',
                'customer_name' => "Customer {$i}",
                'customer_phone' => "+91980000000{$i}",
                'subtotal_paise' => 1000,
                'delivery_fee_paise' => 0,
                'total_paise' => 1000,
                'payment_status' => 'paid',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $retId = (string) Str::uuid7();
            DB::table('order_returns')->insert([
                'id' => $retId,
                'tenant_id' => $m['tenant_id'],
                'store_id' => $m['store_id'],
                'order_id' => $orderId,
                'rma_number' => "RMA-0000{$i}",
                'requester_name' => "Customer {$i}",
                'requester_phone' => "+91980000000{$i}",
                'status' => 'requested',
                'reason_code' => 'damaged',
                'refund_method' => 'original_gateway',
                'refund_status' => 'pending',
                'refund_amount_paise' => 1000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('order_return_lines')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $m['tenant_id'],
                'order_return_id' => $retId,
                'store_item_id' => $it->id,
                'name_snapshot' => "Item {$i}",
                'qty_requested' => 1,
                'unit_price_paise' => 1000,
                'line_refund_paise' => 1000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        DB::enableQueryLog();
        DB::flushQueryLog();
        $retRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/order-returns')
            ->assertOk();
        $retQueries = DB::getQueryLog();
        DB::disableQueryLog();

        $this->assertCount(5, $retRes->json('data.returns'));
        $storeItemSelects = array_filter($retQueries, static fn (array $q): bool => str_contains(strtolower($q['query']), 'from "store_items"') || str_contains(strtolower($q['query']), 'from `store_items`'));
        $this->assertLessThanOrEqual(1, count($storeItemSelects), 'OrderReturnController::index must batch-load store_items in a single query.');

        // B) ProjectOpsController::accountingExport() batch-loads stock_transfer_lines once
        for ($i = 1; $i <= 5; $i++) {
            $trId = (string) Str::uuid7();
            DB::table('stock_transfers')->insert([
                'id' => $trId,
                'tenant_id' => $m['tenant_id'],
                'from_store_id' => $m['store_id'],
                'to_store_id' => $storeB->id,
                'transfer_number' => "TR-N1-00{$i}",
                'status' => 'in_transit',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('stock_transfer_lines')->insert([
                'id' => (string) Str::uuid7(),
                'transfer_id' => $trId,
                'store_item_id' => $items[$i - 1]->id,
                'qty' => 2,
                'received_qty' => 0,
                'variance_qty' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        DB::enableQueryLog();
        DB::flushQueryLog();
        $expRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/reports/accounting-export?format=json')
            ->assertOk();
        $expQueries = DB::getQueryLog();
        DB::disableQueryLog();

        $transferEntries = collect($expRes->json('data.entries'))->where('ledger_family', 'INTERNAL_TRANSFER');
        $this->assertCount(5, $transferEntries);
        $trLineQueries = array_filter($expQueries, static fn (array $q): bool => str_contains(strtolower($q['query']), 'stock_transfer_lines'));
        $this->assertCount(1, $trLineQueries, 'ProjectOpsController::accountingExport must batch-load stock_transfer_lines in a single query.');

        // C) CatalogController::bulkPublish() bulk-loads Product with whereIn
        $platformAdmin = User::query()->where('email', 'admin@selfx.test')->firstOrFail();
        $catId = Category::query()->value('id') ?: (string) Str::uuid7();
        if (! Category::query()->where('id', $catId)->exists()) {
            Category::query()->create(['id' => $catId, 'name' => 'General', 'slug' => 'general-n1', 'path' => 'general-n1']);
        }
        $taxId = TaxClass::query()->value('id') ?: (string) Str::uuid7();
        if (! TaxClass::query()->where('id', $taxId)->exists()) {
            TaxClass::query()->create(['id' => $taxId, 'name' => 'GST 5%', 'gst_bps' => 500]);
        }

        $prodIds = [];
        for ($i = 1; $i <= 4; $i++) {
            $p = Product::query()->create([
                'id' => (string) Str::uuid7(),
                'name' => "Bulk Product {$i}",
                'status' => 'draft',
                'category_id' => $catId,
                'tax_class_id' => $taxId,
            ]);
            $p->identifiers()->create([
                'type' => 'ean13',
                'value_raw' => '890123456789'.$i,
                'value_normalised' => '890123456789'.$i,
                'is_primary' => true,
            ]);
            $prodIds[] = (string) $p->id;
        }

        DB::enableQueryLog();
        DB::flushQueryLog();
        $bpRes = $this->actingAs($platformAdmin)
            ->postJson('/api/v1/platform/catalog/products/bulk-publish', [
                'product_ids' => $prodIds,
            ])
            ->assertOk();
        $bpQueries = DB::getQueryLog();
        DB::disableQueryLog();

        $this->assertSame(4, (int) $bpRes->json('data.published_count'));
        $productPointSelects = array_filter($bpQueries, static function (array $q): bool {
            $sql = strtolower($q['query']);

            return str_contains($sql, 'from "master_products"') && str_contains($sql, '"id" = ?');
        });
        $this->assertCount(0, $productPointSelects, 'CatalogController::bulkPublish must not run per-ID Product::find() queries.');
    }

    public function test_r2_m09_hrm_and_marketing_date_guards_cap_range_and_payroll_mark_paid_idempotency(): void
    {
        $m = $this->createMerchant('r2m09-hrm');
        $empId = (string) Str::uuid7();
        DB::table('hrm_employees')->insert([
            'id' => $empId,
            'tenant_id' => $m['tenant_id'],
            'user_id' => $m['owner']->id,
            'employee_code' => 'EMP-HRM-1',
            'first_name' => 'Raju',
            'last_name' => 'Staff',
            'email' => 'raju@r2m09.test',
            'date_of_birth' => '1994-06-15',
            'base_salary_paise' => 1500000,
            'portal_password_hash' => Hash::make('EmpPass!123'),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1) HrmController::attendance() malformed from_date / to_date -> 422
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/hrm/attendance?from_date=not-a-date')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/hrm/attendance?to_date=bad-to-date')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');

        // 2) HrmController::storeAttendance() malformed time -> 422
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/hrm/attendance', [
                'employee_id' => $empId,
                'work_date' => '2026-05-01',
                'status' => 'present',
                'punched_in_time' => '99:99',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');

        // Valid punch so we can test updateAttendance malformed punched_out_time -> 422
        $punch = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/hrm/attendance', [
                'employee_id' => $empId,
                'work_date' => '2026-05-01',
                'status' => 'present',
                'punched_in_time' => '09:00',
            ])
            ->assertCreated();
        $punchId = (string) $punch->json('data.id');
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->putJson("/api/v1/hrm/attendance/{$punchId}", [
                'punched_out_time' => 'xx:yy',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');

        // 3) HrmController::markPayrollPaid() row-locked idempotency -> 409 conflict.already_paid without mutating paid_at
        $payrollId = (string) Str::uuid7();
        DB::table('hrm_payrolls')->insert([
            'id' => $payrollId,
            'tenant_id' => $m['tenant_id'],
            'employee_id' => $empId,
            'user_id' => $m['owner']->id,
            'pay_month' => '2026-05',
            'working_days' => 26,
            'present_days' => 26,
            'leave_days' => 0,
            'unpaid_leave_days' => 0,
            'base_salary_paise' => 1500000,
            'allowances_paise' => 0,
            'bonus_paise' => 0,
            'deductions_paise' => 0,
            'unpaid_leave_deduction_paise' => 0,
            'net_pay_paise' => 1500000,
            'status' => 'approved',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        Carbon::setTestNow(Carbon::parse('2026-05-31 10:00:00'));
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/hrm/payrolls/{$payrollId}/mark-paid", [
                'payment_method' => 'bank_transfer',
                'payment_reference' => 'UTR-FIRST',
            ])
            ->assertOk()
            ->assertJsonPath('data.status', 'paid');
        $originalPaidAt = DB::table('hrm_payrolls')->where('id', $payrollId)->value('paid_at');

        Carbon::setTestNow(Carbon::parse('2026-06-05 15:00:00'));
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/hrm/payrolls/{$payrollId}/mark-paid", [
                'payment_method' => 'cash',
                'payment_reference' => 'UTR-SECOND',
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.already_paid');

        $afterRow = DB::table('hrm_payrolls')->where('id', $payrollId)->first();
        $this->assertSame($originalPaidAt, $afterRow->paid_at);
        $this->assertSame('UTR-FIRST', $afterRow->payment_reference);
        Carbon::setTestNow();

        // 4) MarketingController::analytics() guards invalid date -> 422 & caps malicious from=1900-01-01 to <= 366 days
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/marketing/analytics?from=invalid-date')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');

        $capped = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/marketing/analytics?from=1900-01-01&to=2026-12-17')
            ->assertOk();
        $this->assertLessThanOrEqual(366, count($capped->json('data.trend')));
    }

    // -------------------------------------------------------------------------
    // 6. R2-L01 & R2-M09: LoyaltyController
    // -------------------------------------------------------------------------

    public function test_r2_l01_loyalty_reports_include_adjust_credit_and_adjust_debit_and_guard_dates(): void
    {
        $m = $this->createMerchant('r2l01-loy');
        $custId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $custId,
            'tenant_id' => $m['tenant_id'],
            'name' => 'Loyal Member',
            'phone_e164' => '+919876543210',
            'loyalty_points' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Manual credit (adjust_credit) +120 and manual deduct (adjust_debit) -30
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/loyalty/adjust', [
                'customer_id' => $custId,
                'action' => 'credit',
                'points' => 120,
                'reason' => 'Service recovery credit',
            ])
            ->assertOk();

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/loyalty/adjust', [
                'customer_id' => $custId,
                'action' => 'deduct',
                'points' => 30,
                'reason' => 'Correction debit',
            ])
            ->assertOk();

        $rep = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/loyalty/reports')
            ->assertOk();

        $this->assertSame(120, (int) $rep->json('data.summary.points_issued'));
        $this->assertSame(120, (int) $rep->json('data.summary.bonus_points_issued'));
        $this->assertSame(30, (int) $rep->json('data.summary.points_redeemed'));

        $manualChannel = collect($rep->json('data.channel_split'))->firstWhere('key', 'manual');
        $this->assertNotNull($manualChannel);
        $this->assertSame(120, (int) $manualChannel['issued']);
        $this->assertSame(30, (int) $manualChannel['redeemed']);

        $trendIssued = collect($rep->json('data.trend'))->sum('issued');
        $trendRedeemed = collect($rep->json('data.trend'))->sum('redeemed');
        $this->assertSame(120, (int) $trendIssued);
        $this->assertSame(30, (int) $trendRedeemed);

        // Guard malformed dates on ledger & reports -> 422
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/loyalty/ledger?from=not-a-date')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/loyalty/reports?to=not-a-date')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');
    }

    // -------------------------------------------------------------------------
    // 7. R2-L03 & R2-M09: StoreItemController
    // -------------------------------------------------------------------------

    public function test_r2_l03_store_item_count_audit_delta_case_insensitive_search_and_movement_date_guard(): void
    {
        $m = $this->createMerchant('r2l03-items');
        $item = $this->createItem($m['tenant_id'], $m['store_id'], 'SKU-MiXeD-99', [
            'name_override' => 'Organic Basmati Rice',
        ], onHand: 10.0);

        // 1) Case-insensitive search on index()
        $searchRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/stores/{$m['store_id']}/items?q=mixed-99")
            ->assertOk();
        $foundSkus = collect($searchRes->json('data'))->pluck('sku')->all();
        $this->assertContains('SKU-MiXeD-99', $foundSkus);

        $searchNameRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/stores/{$m['store_id']}/items?q=BASMATI")
            ->assertOk();
        $this->assertContains('SKU-MiXeD-99', collect($searchNameRes->json('data'))->pluck('sku')->all());

        // 2) Count adjustment: mock PostStock::setExactQty returning actual locked delta (-4.0 instead of stale pre-check -3.0)
        //    to verify the closure RETURNS the actual computed $delta for AuditLog::write()!
        $realPostStock = app(PostStock::class);
        $this->app->bind(PostStock::class, function () use ($realPostStock) {
            return new class($realPostStock) extends PostStock
            {
                public function __construct(private PostStock $inner) {}

                public function setExactQty(
                    StoreItem $item,
                    float $targetOnHand,
                    string $reason = 'adjustment',
                    ?int $unitCostPaise = null,
                    ?string $referenceType = null,
                    ?string $referenceId = null,
                    ?string $actorId = null,
                    ?string $warehouseHubId = null,
                    ?string $reasonCode = null,
                    ?string $notes = null,
                ): float {
                    // Simulate a concurrent stock movement just before the locked count runs (10 -> 11),
                    // so setting exact qty 7 yields actual delta = -4.0 instead of outer pre-tx delta -3.0.
                    DB::table('stock_balances')
                        ->where('store_item_id', $item->id)
                        ->where('store_id', $item->store_id)
                        ->update(['on_hand' => 11.0]);

                    return $this->inner->setExactQty(
                        $item,
                        $targetOnHand,
                        $reason,
                        $unitCostPaise,
                        $referenceType,
                        $referenceId,
                        $actorId,
                        $warehouseHubId,
                        $reasonCode,
                        $notes,
                    );
                }
            };
        });

        if (! Schema::hasColumn('audit_logs', 'payload')) {
            Schema::table('audit_logs', function ($table): void {
                $table->text('payload')->nullable();
            });
        }

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$m['store_id']}/adjustments", [
                'store_item_id' => $item->id,
                'adjustment_type' => 'count',
                'counted_qty' => 7,
                'reason' => 'Cycle count reconciliation',
            ])
            ->assertOk();

        $audit = DB::table('audit_logs')
            ->where('tenant_id', $m['tenant_id'])
            ->where('action', 'inventory.stock_adjusted')
            ->orderByDesc('created_at')
            ->first();
        $this->assertNotNull($audit);
        $meta = is_string($audit->payload) ? json_decode($audit->payload, true) : (array) ($audit->payload ?? []);
        $this->assertEqualsWithDelta(-4.0, (float) ($meta['qty_delta'] ?? 0), 0.001, 'AuditLog must record the actual computed delta returned from DB::transaction().');

        // 3) Malformed from_date / to_date on movements & allMovements -> 422
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/stores/{$m['store_id']}/stock/movements?from_date=bad-date")
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/inventory/movements?to_date=bad-date')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_date');
    }

    // -------------------------------------------------------------------------
    // 8. R2-M10: PlatformOrderController Kiosk channel & POS customer lookup
    // -------------------------------------------------------------------------

    public function test_r2_m10_platform_orders_detects_kiosk_via_channel_and_shows_real_pos_customer(): void
    {
        $m = $this->createMerchant('r2m10-plat');
        $platformAdmin = User::query()->where('email', 'admin@selfx.test')->firstOrFail();

        // Kiosk order with channel='kiosk' and fulfillment='pickup' (NOT fulfillment='kiosk')
        $kioskOrderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $kioskOrderId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'number' => 'KSK-1001',
            'status' => 'completed',
            'fulfillment' => 'pickup',
            'channel' => 'kiosk',
            'customer_name' => 'Priya Nair',
            'customer_phone' => '+919988776655',
            'subtotal_paise' => 2500,
            'delivery_fee_paise' => 0,
            'total_paise' => 2500,
            'payment_status' => 'paid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Standalone POS sale linked to a real Customer
        $custId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $custId,
            'tenant_id' => $m['tenant_id'],
            'name' => 'Vikram Sharma',
            'phone_e164' => '+919123456789',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $counterId = (string) (DB::table('counters')->where('store_id', $m['store_id'])->value('id') ?: Str::uuid7());
        if (! DB::table('counters')->where('id', $counterId)->exists()) {
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $m['tenant_id'],
                'store_id' => $m['store_id'],
                'name' => 'Main Counter',
                'code' => 'C1',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'counter_id' => $counterId,
            'user_id' => $m['owner']->id,
            'opening_cash_paise' => 0,
            'status' => 'open',
            'opened_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $m['tenant_id'],
            'store_id' => $m['store_id'],
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
            'client_uuid' => (string) Str::uuid7(),
            'order_id' => null,
            'customer_id' => $custId,
            'number' => 'POS-2001',
            'status' => 'completed',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 5000,
            'discount_paise' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'total_paise' => 5000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1) Index detects Kiosk via channel
        $indexRes = $this->actingAs($platformAdmin)
            ->getJson("/api/v1/platform/orders?tenant_id={$m['tenant_id']}")
            ->assertOk();
        $kioskRow = collect($indexRes->json('data.items'))->firstWhere('id', $kioskOrderId);
        $this->assertNotNull($kioskRow);
        $this->assertSame('Kiosk', $kioskRow['source']);

        // 2) Detail for Kiosk order detects source='Kiosk'
        $this->actingAs($platformAdmin)
            ->getJson("/api/v1/platform/orders/order/{$kioskOrderId}")
            ->assertOk()
            ->assertJsonPath('data.source', 'Kiosk');

        // 3) Detail for POS sale shows real masked customer (not 'Walk-in'), and revealPii returns unmasked customer
        $saleDetail = $this->actingAs($platformAdmin)
            ->getJson("/api/v1/platform/orders/sale/{$saleId}")
            ->assertOk();
        $this->assertNotSame('Walk-in', $saleDetail->json('data.customer_name'));
        $this->assertStringStartsWith('V', (string) $saleDetail->json('data.customer_name'));
        $this->assertStringEndsWith('6789', (string) $saleDetail->json('data.customer_phone'));
        $this->assertTrue((bool) $saleDetail->json('data.pii_masked'));

        $this->actingAs($platformAdmin)
            ->postJson("/api/v1/platform/orders/sale/{$saleId}/reveal-pii")
            ->assertOk()
            ->assertJsonPath('data.customer_name', 'Vikram Sharma')
            ->assertJsonPath('data.customer_phone', '+919123456789')
            ->assertJsonPath('data.pii_masked', false);
    }

    // -------------------------------------------------------------------------
    // 9. R2-L02: PlanController::updateFeature() upsert
    // -------------------------------------------------------------------------

    public function test_r2_l02_plan_update_feature_upserts_unseeded_plan_feature_pair(): void
    {
        $this->seed();
        $platformAdmin = User::query()->where('email', 'admin@selfx.test')->firstOrFail();

        $plan = DB::table('plans')->first();
        $this->assertNotNull($plan);

        // Insert a brand-new feature that has NO plan_features pivot row for this plan
        $featureId = (string) Str::uuid7();
        $featureKey = 'module.custom_unseeded_flag';
        DB::table('features')->insert([
            'id' => $featureId,
            'key' => $featureKey,
            'name' => 'Custom Unseeded Flag',
            'value_type' => 'boolean',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->assertFalse(
            DB::table('plan_features')->where('plan_id', $plan->id)->where('feature_id', $featureId)->exists()
        );

        // Must upsert (200 OK) instead of returning 404!
        $this->actingAs($platformAdmin)
            ->putJson("/api/v1/platform/plans/{$plan->code}/features", [
                'key' => $featureKey,
                'value' => 1,
            ])
            ->assertOk()
            ->assertJsonPath('data.value', 1);

        $this->assertSame(
            1,
            (int) DB::table('plan_features')->where('plan_id', $plan->id)->where('feature_id', $featureId)->value('value')
        );

        // Updating it again updates cleanly
        $this->actingAs($platformAdmin)
            ->putJson("/api/v1/platform/plans/{$plan->code}/features", [
                'key' => $featureKey,
                'value' => 0,
            ])
            ->assertOk()
            ->assertJsonPath('data.value', 0);

        $this->assertSame(
            0,
            (int) DB::table('plan_features')->where('plan_id', $plan->id)->where('feature_id', $featureId)->value('value')
        );
    }
}
