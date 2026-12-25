<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Models\User;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\SimpleXlsx;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;
use ZipArchive;

class WaveP1InventoryLoyaltyPromoTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $warehouseId = '';

    private string $slug = 'wavep1mart';

    private User $owner;

    /**
     * Boot a tenant with a retail store, central warehouse, and authenticated owner session.
     */
    private function bootWorkspace(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Kavya Rao',
            'email' => 'owner@wavep1.store',
            'password' => 'first-pass-1',
            'business_name' => 'Wave P1 Retail',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $store = Store::query()->where('public_slug', $this->slug)->firstOrFail();
        $store->update(['timezone' => 'Asia/Kolkata']);
        $this->tenantId = (string) $store->tenant_id;
        $this->storeId = (string) $store->id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@wavep1.store',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();

        $this->owner = User::query()->where('email', 'owner@wavep1.store')->firstOrFail();

        $whRes = $this->postJson('/api/v1/stores', [
            'name' => 'Central Hub Warehouse',
            'code' => 'WH-P1',
            'location_role' => 'warehouse',
            'timezone' => 'Asia/Kolkata',
        ])->assertCreated();
        $this->warehouseId = (string) $whRes->json('data.id');
    }

    private function createSupplier(string $name = 'Bharat Wholesale'): string
    {
        $res = $this->postJson('/api/v1/suppliers', [
            'name' => $name,
            'phone' => '9876501122',
            'email' => Str::slug($name).'@vendor.test',
            'create_portal_login' => false,
        ])->assertCreated();

        $supplierId = (string) $res->json('data.id');
        DB::table('suppliers')->where('id', $supplierId)->update([
            'portal_password_hash' => Hash::make('TopSecret!123'),
            'portal_token' => 'secret-portal-tok-'.Str::random(16),
        ]);

        return $supplierId;
    }

    private function createWarehouseItem(string $sku, string $name, int $costPaise = 10000, int $sellPaise = 15000, float $openingStock = 50): string
    {
        $res = $this->postJson("/api/v1/stores/{$this->warehouseId}/items/warehouse-assign", [
            'name' => $name,
            'sku' => $sku,
            'cost_paise' => $costPaise,
            'selling_price_paise' => $sellPaise,
            'opening_stock' => $openingStock,
            'reorder_point' => 5,
        ])->assertCreated();

        return (string) $res->json('data.id');
    }

    public function test_crit16_transfer_short_qty_bounded_and_restock_source_cannot_mint_stock(): void
    {
        $this->bootWorkspace();
        $whItemId = $this->createWarehouseItem('TRF-MINT-1', 'Basmati Rice 5kg', 25000, 32000, 20);

        $trRes = $this->postJson("/api/v1/stores/{$this->warehouseId}/transfers", [
            'to_store_id' => $this->storeId,
            'lines' => [
                ['store_item_id' => $whItemId, 'qty' => 10],
            ],
        ])->assertCreated();
        $transferId = (string) $trRes->json('data.id');
        $lineId = (string) DB::table('stock_transfer_lines')->where('transfer_id', $transferId)->value('id');

        // POST /transfers dispatches directly into in_transit; source warehouse now has 10 on hand (20 - 10 dispatched)
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $whItemId)->value('on_hand'), 0.001);

        // Exploit attempt 1: pass unbounded short_qty = 1000000 on receive -> MUST reject 422!
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$transferId}/receive", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [[
                'line_id' => $lineId,
                'received_qty' => 9,
                'short_qty' => 1000000,
            ]],
        ])->assertStatus(422);

        // Legitimate short receipt (9 of 10 received -> short_qty = 1)
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$transferId}/receive", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [[
                'line_id' => $lineId,
                'received_qty' => 9,
            ]],
        ])->assertOk();

        $this->assertEqualsWithDelta(1.0, (float) DB::table('stock_transfer_lines')->where('id', $lineId)->value('short_qty'), 0.001);

        // Exploit attempt 2: even if DB short_qty were corrupted to 999999, restock_source strictly caps at (dispatched - received - damaged) = 1!
        DB::table('stock_transfer_lines')->where('id', $lineId)->update(['short_qty' => 999999]);

        $this->postJson("/api/v1/stores/{$this->warehouseId}/transfers/{$transferId}/resolve-discrepancy", [
            'resolution' => 'restock_source',
            'notes' => '1 bag stayed on dock',
        ])->assertOk();

        // Warehouse stock MUST be 11 (10 + 1), NEVER 1,000,009!
        $this->assertEqualsWithDelta(11.0, (float) DB::table('stock_balances')->where('store_item_id', $whItemId)->value('on_hand'), 0.001);

        // Re-running resolve-discrepancy returns 409 (no open discrepancy)
        $this->postJson("/api/v1/stores/{$this->warehouseId}/transfers/{$transferId}/resolve-discrepancy", [
            'resolution' => 'restock_source',
        ])->assertStatus(409);
    }

    public function test_crit16_warehouse_assign_requires_manual_receive_and_blocks_live_sku_remint_plus_d5_cess(): void
    {
        $this->bootWorkspace();

        // Create a staff clerk with inventory.adjust + catalog.manage ONLY (NO inventory.manual_receive!)
        $clerkUser = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Warehouse Clerk',
            'email' => 'clerk@wavep1.store',
            'password' => Hash::make('ClerkPass#123'),
            'kind' => 'staff',
            'must_change_password' => false,
        ]);
        $clerkRoleId = (string) $this->postJson('/api/v1/roles', [
            'name' => 'limited_clerk',
            'permissions' => ['inventory.view', 'inventory.adjust', 'catalog.manage'],
        ])->assertCreated()->json('data.id');

        DB::table('staff_profiles')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'user_id' => $clerkUser->id,
            'display_name' => 'Warehouse Clerk',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $clerkRoleId,
            'model_type' => User::class,
            'model_id' => $clerkUser->id,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->warehouseId,
        ]);

        // Clerk attempting direct stock creation via warehouse-assign -> MUST be denied 403!
        $this->actingAs($clerkUser)
            ->withSession(['tenant_id' => $this->tenantId, 'store_id' => $this->warehouseId])
            ->postJson("/api/v1/stores/{$this->warehouseId}/items/warehouse-assign", [
                'name' => 'Unauthorized Mint Product',
                'sku' => 'MINT-DENY-1',
                'cost_paise' => 5000,
                'opening_stock' => 9999,
            ])->assertStatus(403)
            ->assertJsonPath('error.code', 'permission.denied');

        // Owner with inventory.manual_receive creates SKU with opening stock & Decision D5 cess_bps = 1200 (12%)
        $okRes = $this->actingAs($this->owner)
            ->withSession(['tenant_id' => $this->tenantId, 'store_id' => $this->warehouseId])
            ->postJson("/api/v1/stores/{$this->warehouseId}/items/warehouse-assign", [
                'name' => 'Aerated Cola 1L',
                'sku' => 'COLA-CESS-1',
                'cost_paise' => 4000,
                'selling_price_paise' => 6000,
                'cess_bps' => 1200,
                'opening_stock' => 25,
            ])->assertCreated();
        $okRes->assertJsonPath('data.cess_bps', 1200);
        $itemId = (string) $okRes->json('data.id');
        $this->assertSame(1200, (int) DB::table('store_items')->where('id', $itemId)->value('cess_bps'));

        // Attempting to re-mint opening_stock onto that same live SKU -> 409 conflict.opening_stock_exists!
        $this->actingAs($this->owner)
            ->withSession(['tenant_id' => $this->tenantId, 'store_id' => $this->warehouseId])
            ->postJson("/api/v1/stores/{$this->warehouseId}/items/warehouse-assign", [
                'source_store_item_id' => $itemId,
                'opening_stock' => 500,
            ])->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.opening_stock_exists');

        // CSV product import also accepts optional cess_bps / cess_rate (Decision D5)
        $csvRes = $this->actingAs($this->owner)
            ->withSession(['tenant_id' => $this->tenantId, 'store_id' => $this->storeId])
            ->postJson('/api/v1/catalog/own/products/import', [
                'csv' => "name,sku,selling_price,mrp,gst_rate,cess_rate\nSparkling Soda,SODA-CESS-2,80,85,28,12\n",
            ])->assertOk();
        $csvRes->assertJsonPath('data.added', 1);
        $this->assertSame(1200, (int) DB::table('store_items')->where('sku', 'SODA-CESS-2')->value('cess_bps'));
    }

    public function test_crit16_internal_spoilage_no_double_recovery_and_duplicate_damage_claim_blocked(): void
    {
        $this->bootWorkspace();
        $supplierId = $this->createSupplier('Fresh Farms');
        $whItemId = $this->createWarehouseItem('MILK-SPOIL-1', 'Organic Milk 1L', 6000, 8000, 20);

        // 1. Record internal_spoilage for 3 units
        $spoilRes = $this->postJson('/api/v1/procurement/return-replacements', [
            'store_id' => $this->warehouseId,
            'supplier_id' => null,
            'store_item_id' => $whItemId,
            'request_type' => 'internal_spoilage',
            'qty' => 3,
            'unit_cost_paise' => 6000,
            'reason' => 'Freezer tripped overnight',
            'segregate_from_sellable' => true,
        ])->assertCreated();
        $spoilId = (string) $spoilRes->json('data.id');
        $this->assertSame('written_off', (string) $spoilRes->json('data.status'));

        // Stock deducted 20 -> 17, write_off bucket = 3, claimable 'damaged' bucket MUST be 0!
        $this->assertEqualsWithDelta(17.0, (float) DB::table('stock_balances')->where('store_item_id', $whItemId)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(3.0, (float) DB::table('stock_condition_buckets')->where('store_item_id', $whItemId)->where('condition', 'write_off')->sum('qty'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_condition_buckets')->where('store_item_id', $whItemId)->where('condition', 'damaged')->sum('qty'), 0.001);

        // 2. Attacker tries to claim supplier replacement against the spoiled units (segregate=false) -> 422!
        $this->postJson('/api/v1/procurement/return-replacements', [
            'store_id' => $this->warehouseId,
            'supplier_id' => $supplierId,
            'store_item_id' => $whItemId,
            'request_type' => 'replacement',
            'qty' => 3,
            'unit_cost_paise' => 6000,
            'reason' => 'Double recovery attempt',
            'segregate_from_sellable' => false,
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_damaged_stock');

        // 3. Attacker tries to transition terminal written_off claim to replacement_received -> 409!
        $this->postJson("/api/v1/procurement/return-replacements/{$spoilId}/status", [
            'status' => 'replacement_received',
        ])->assertStatus(409);

        // 4. Legitimate supplier claim for 2 segregated units succeeds, while a duplicate claim against the same 2 damaged units (without fresh segregation) is rejected 422!
        $claim1 = $this->postJson('/api/v1/procurement/return-replacements', [
            'store_id' => $this->warehouseId,
            'supplier_id' => $supplierId,
            'store_item_id' => $whItemId,
            'request_type' => 'return',
            'qty' => 2,
            'unit_cost_paise' => 6000,
            'reason' => 'Broken seals on 2 bottles',
            'segregate_from_sellable' => true,
        ])->assertCreated();

        $this->postJson('/api/v1/procurement/return-replacements', [
            'store_id' => $this->warehouseId,
            'supplier_id' => $supplierId,
            'store_item_id' => $whItemId,
            'request_type' => 'return',
            'qty' => 2,
            'unit_cost_paise' => 6000,
            'reason' => 'Duplicate claim on same 2 damaged units',
            'segregate_from_sellable' => false,
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.insufficient_damaged_stock');

        // Resolving claim1 once via debit_note_issued succeeds; repeating debit_note_issued fails 409
        $claim1Id = (string) $claim1->json('data.id');
        $this->postJson("/api/v1/procurement/return-replacements/{$claim1Id}/status", [
            'status' => 'debit_note_issued',
        ])->assertOk();
        $this->postJson("/api/v1/procurement/return-replacements/{$claim1Id}/status", [
            'status' => 'debit_note_issued',
        ])->assertStatus(409);
    }

    public function test_crit16_high12_three_way_match_grn_required_overpayment_capped_and_grn_by_qr_hardened(): void
    {
        $this->bootWorkspace();
        $supplierId = $this->createSupplier('Deccan Provisions');
        $whItemId = $this->createWarehouseItem('ATT-3WAY-1', 'Whole Wheat Atta 10kg', 30000, 38000, 0);

        $poId = (string) Str::uuid7();
        $qrToken = 'GRN-TEST-'.strtoupper(Str::random(16));
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->warehouseId,
            'supplier_id' => $supplierId,
            'number' => 'PO-3WAY-001',
            'status' => 'sent',
            'lifecycle_stage' => 'order_delivered',
            'total_paise' => 300000,
            'paid_paise' => 0,
            'due_paise' => 0,
            'good_received_paise' => 0,
            'delivery_qr_token' => $qrToken,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('purchase_order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'purchase_order_id' => $poId,
            'store_item_id' => $whItemId,
            'qty' => 10,
            'cost_paise' => 30000,
            'subtotal_paise' => 300000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. 3-Way Match with ZERO GRN received_qty MUST NOT mark 'matched' (even when billed == PO total!)
        $zeroGrnInv = $this->postJson("/api/v1/purchases/{$poId}/invoices", [
            'invoice_number' => 'INV-NO-GRN-1',
            'invoice_date' => now()->toDateString(),
            'billed_subtotal_paise' => 300000,
            'billed_tax_paise' => 0,
            'billed_total_paise' => 300000,
        ])->assertCreated();
        $this->assertSame('variance_flagged', (string) $zeroGrnInv->json('data.three_way_match.match_status'));
        $this->assertEquals(0.0, (float) $zeroGrnInv->json('data.three_way_match.grn_received_qty'));
        DB::table('supplier_invoices')->where('id', $zeroGrnInv->json('data.invoice.id'))->delete();

        // 2. Post PARTIAL GRN (4 of 10 units = ₹1,200 = 120000 paise)
        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [
                ['store_item_id' => $whItemId, 'received_qty' => 4],
            ],
        ])->assertCreated();

        $this->assertSame('partially_received', DB::table('purchase_orders')->where('id', $poId)->value('status'));

        // 3. GET grn-by-qr MUST be strictly read-only, strip portal_password_hash & portal_token, and expose received_qty/remaining_qty!
        $qrRes = $this->getJson("/api/v1/purchases/grn-by-qr/{$qrToken}")->assertOk();
        $this->assertNull(DB::table('purchase_orders')->where('id', $poId)->value('delivery_qr_scanned_at'));
        $supplierData = $qrRes->json('data.supplier');
        $this->assertArrayNotHasKey('portal_password_hash', $supplierData);
        $this->assertArrayNotHasKey('portal_token', $supplierData);
        $this->assertEqualsWithDelta(4.0, (float) $qrRes->json('data.lines.0.received_qty'), 0.001);
        $this->assertEqualsWithDelta(6.0, (float) $qrRes->json('data.lines.0.remaining_qty'), 0.001);

        // 4. Record matched supplier invoice for the partial GRN (₹1,200) -> 'matched'
        $inv1 = $this->postJson("/api/v1/purchases/{$poId}/invoices", [
            'invoice_number' => 'INV-PART-1',
            'invoice_date' => now()->toDateString(),
            'billed_subtotal_paise' => 120000,
            'billed_tax_paise' => 0,
            'billed_total_paise' => 120000,
        ])->assertCreated();
        $inv1Id = (string) $inv1->json('data.invoice.id');
        $this->assertSame('matched', (string) $inv1->json('data.three_way_match.match_status'));

        // 5. Duplicate invoice against the SAME partial GRN -> MUST be variance_flagged (remaining unbilled = 0!)
        $invDup = $this->postJson("/api/v1/purchases/{$poId}/invoices", [
            'invoice_number' => 'INV-PART-DUP-2',
            'invoice_date' => now()->toDateString(),
            'billed_subtotal_paise' => 120000,
            'billed_tax_paise' => 0,
            'billed_total_paise' => 120000,
        ])->assertCreated();
        $invDupId = (string) $invDup->json('data.invoice.id');
        $this->assertSame('variance_flagged', (string) $invDup->json('data.three_way_match.match_status'));

        // 6. Pay inv1 -> succeeds & sets due_paise = 0 (does NOT inflate to full PO 300000!)
        $this->postJson("/api/v1/purchases/{$poId}/invoices/{$inv1Id}/pay", [
            'payment_mode' => 'bank_transfer',
            'payment_reference' => 'UTR-PART-01',
        ])->assertOk()->assertJsonPath('data.payment_status', 'paid');
        $this->assertSame(0, (int) DB::table('purchase_orders')->where('id', $poId)->value('due_paise'));

        // 7. Attempting to overpay via invDup (even with override_reason!) -> MUST fail 422 validation.overpayment!
        $this->postJson("/api/v1/purchases/{$poId}/invoices/{$invDupId}/pay", [
            'override_reason' => 'Trying to overpay supplier',
            'payment_mode' => 'bank_transfer',
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.overpayment');

        // 8. Complete remaining 6 units -> PO becomes fully_received & delivery_qr_token invalidated (no QR replay!)
        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [
                ['store_item_id' => $whItemId, 'received_qty' => 6],
            ],
        ])->assertCreated();
        $this->assertSame('fully_received', DB::table('purchase_orders')->where('id', $poId)->value('status'));
        $this->getJson("/api/v1/purchases/grn-by-qr/{$qrToken}")->assertStatus(404);
    }

    public function test_crit24_shared_catalog_show_price_list_preservation_csv_validation_and_xlsx_dos(): void
    {
        $this->bootWorkspace();

        // 1. Seed a shared catalog product and adopt it into the store
        $catId = (string) DB::table(DB::getDriverName() === 'pgsql' ? 'catalog.categories' : 'catalog_categories')->value('id');
        $taxId = (string) DB::table(DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes')->value('id');
        $master = Product::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Master Darjeeling Tea 250g',
            'category_id' => $catId,
            'tax_class_id' => $taxId,
            'reference_mrp_paise' => 25000,
            'description' => 'First flush Darjeeling loose leaf tea',
            'status' => 'published',
        ]);

        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $master->id, 'opening_qty' => 15]],
        ])->assertOk();

        $itemRow = DB::table('store_items')->where('store_id', $this->storeId)->where('master_product_id', $master->id)->first();
        $this->assertNotNull($itemRow);

        // showProduct() MUST return 200 (not 500 Undefined table: products!)
        $this->getJson("/api/v1/catalog/own/products/{$itemRow->id}")
            ->assertOk()
            ->assertJsonPath('data.product.id', $itemRow->id)
            ->assertJsonPath('data.product.name', 'Master Darjeeling Tea 250g');

        // 2. Create custom Wholesale Price List & assign ₹210 (21000 paise) tier
        $wsListId = (string) $this->postJson('/api/v1/price-lists', [
            'name' => 'Wholesale B2B',
            'channel' => 'wholesale',
            'priority' => 5,
            'is_active' => true,
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/price-lists/{$wsListId}/items", [
            'items' => [[
                'store_item_id' => $itemRow->id,
                'min_qty' => 5,
                'selling_price_paise' => 21000,
                'mrp_paise' => 25000,
            ]],
        ])->assertOk()->assertJsonPath('data.applied', 1);

        // Update base retail price via PUT /catalog/own/products/{id} -> MUST NOT wipe Wholesale price list!
        $this->putJson("/api/v1/catalog/own/products/{$itemRow->id}", [
            'name' => 'Master Darjeeling Tea 250g',
            'selling_price_paise' => 24000,
            'mrp_paise' => 25000,
            'effective_from' => now()->toIso8601String(),
        ])->assertOk();

        $wsRow = DB::table('store_item_prices')
            ->where('store_item_id', $itemRow->id)
            ->where('price_list_id', $wsListId)
            ->first();
        $this->assertNotNull($wsRow);
        $this->assertNull($wsRow->ends_at, 'Base price edit MUST NOT expire custom Wholesale price list rows!');
        $this->assertSame(21000, (int) ActiveItemPrice::forItem((string) $itemRow->id, null, $wsListId, 5)->selling_price_paise);

        // 3. Price List CSV import with malformed ("abc") or negative ("-50") prices -> MUST reject 422, NEVER coerce to ₹0!
        $badCsvRes = $this->postJson("/api/v1/price-lists/{$wsListId}/items", [
            'store_id' => $this->storeId,
            'csv_text' => "sku,min_qty,selling_price_rupees,mrp_rupees\n{$itemRow->sku},1,abc,250\n{$itemRow->sku},2,-50,250",
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_price');
        $this->assertCount(2, $badCsvRes->json('error.details.errors'));
        $this->assertSame(
            0,
            DB::table('store_item_prices')->where('store_item_id', $itemRow->id)->where('selling_price_paise', 0)->count()
        );

        // 4. Bulk price update endpoint rejects non-numeric/negative prices with 422
        $this->postJson('/api/v1/catalog/own/products/prices', [
            'csv' => "sku,price,mrp,effective_from\n{$itemRow->sku},-10,250,".now()->toIso8601String(),
        ])->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_price');

        // 5. SimpleXlsx sparse-column DoS (<c r="ZZZZZ1">) MUST throw RuntimeException cleanly instead of OOM!
        $tmpXlsx = tempnam(sys_get_temp_dir(), 'dos_xlsx_');
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($tmpXlsx, ZipArchive::CREATE | ZipArchive::OVERWRITE) === true);
        $zip->addFromString('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8"?>'
            .'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            .'<row r="1"><c r="A1" t="inlineStr"><is><t>name</t></is></c><c r="ZZZZZ1"><v>1</v></c></row>'
            .'</sheetData></worksheet>');
        $zip->close();

        try {
            $this->expectException(RuntimeException::class);
            $this->expectExceptionMessage('256 columns');
            SimpleXlsx::parseFile($tmpXlsx, 'xlsx');
        } finally {
            @unlink($tmpXlsx);
        }
    }

    public function test_crit23_loyalty_safe_defaults_never_grant_100_percent_cashback(): void
    {
        $this->bootWorkspace();
        $store = Store::query()->findOrFail($this->storeId);
        $loyalty = app(LoyaltyProgramService::class);

        // Unconfigured store defaults: disabled, 1 pt per ₹100 @ ₹1/pt (1% reward, NOT 100% cashback!)
        $defaults = $loyalty->programForStore($store);
        $this->assertFalse($defaults['enabled']);
        $this->assertFalse($defaults['posEnabled']);
        $this->assertFalse($defaults['onlineEnabled']);
        $this->assertSame(100, $defaults['earnRupeesPerPoint']);
        $this->assertSame(100, $defaults['redeemPaisePerPoint']);
        $this->assertSame(25, $defaults['maxRedeemPercent']);
        $this->assertSame(10, $defaults['minRedeemPoints']);
        $this->assertFalse($loyalty->allowsChannel($this->tenantId, $defaults, 'pos'));
        $this->assertFalse($loyalty->allowsChannel($this->tenantId, $defaults, 'online'));

        // Unconfigured POS sale MUST award 0 points (not 100% cashback!)
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $custId = (string) $this->postJson('/api/v1/customers', [
            'name' => 'Default Safe Shopper',
            'phone' => '9876540001',
        ])->assertCreated()->json('data.id');
        $prodId = (string) $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Ghee 1L',
            'sku' => 'GHEE-SAFE-1',
            'selling_price_paise' => 50000,
            'mrp_paise' => 50000,
            'opening_qty' => 10,
        ])->assertCreated()->json('data.id');

        $saleDefault = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'customer_id' => $custId,
            'lines' => [['store_item_id' => $prodId, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame(0, (int) $saleDefault->json('data.points_earned'));

        // Once merchant explicitly configures & enables loyalty, 1 pt per ₹100 works cleanly (5 pts on ₹500)
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['loyalty'] = [
            'enabled' => true,
            'earnRupeesPerPoint' => 100,
            'redeemPaisePerPoint' => 100,
        ];
        $store->update(['settings' => $settings]);
        $configured = $loyalty->programForStore($store->fresh());
        $this->assertTrue($configured['enabled']);
        $this->assertTrue($configured['posEnabled']);
        $this->assertTrue($configured['onlineEnabled']);

        $saleConfigured = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 50000,
            'customer_id' => $custId,
            'lines' => [['store_item_id' => $prodId, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame(5, (int) $saleConfigured->json('data.points_earned'));
    }

    public function test_crit23_high14_promotions_atomic_caps_release_timezone_expiry_exploits_and_private_codes(): void
    {
        $this->bootWorkspace();
        $engine = app(PromotionEngineService::class);

        $itemCheap = $this->createWarehouseItem('PRO-CH-1', 'Candy ₹10', 500, 1000, 50);
        $itemMid = $this->createWarehouseItem('PRO-MD-1', 'Biscuits ₹100', 7000, 10000, 50);
        $itemLux = $this->createWarehouseItem('PRO-LX-1', 'Mixer ₹5000', 350000, 500000, 10);

        // 1. Atomic redemption cap + per-customer limit + releaseRedemptions on cancel/void
        $capRes = $this->postJson('/api/v1/promotions', [
            'name' => 'Secret VIP ₹50 Off',
            'code' => 'VIPSECRET50',
            'promo_type' => 'discount',
            'status' => 'active',
            'discount_type' => 'fixed',
            'discount_amount_paise' => 5000,
            'channels' => ['all'],
            'max_redemptions' => 1,
            'per_customer_limit' => 1,
        ])->assertCreated();
        $capPromoId = (string) $capRes->json('data.id');

        // Public auto-applied promo (no code)
        $pubAutoRes = $this->postJson('/api/v1/promotions', [
            'name' => 'Public Storefront 10% Off',
            'promo_type' => 'discount',
            'status' => 'active',
            'discount_type' => 'percent',
            'get_discount_bps' => 1000,
            'channels' => ['online'],
        ])->assertCreated();
        $pubAutoId = (string) $pubAutoRes->json('data.id');

        // Public unauthenticated listing MUST include auto-applied promo and EXCLUDE private/code-gated VIPSECRET50!
        $pubList = collect($this->getJson("/api/v1/public/stores/{$this->slug}/promotions")->assertOk()->json('data.promotions'));
        $this->assertTrue($pubList->contains('id', $pubAutoId));
        $this->assertFalse($pubList->contains('id', $capPromoId));
        $this->assertFalse($pubList->contains('code', 'VIPSECRET50'));

        // Pause public auto-applied promo before verifying per_customer_limit guest block on VIPSECRET50
        DB::table('promotions')->where('id', $pubAutoId)->update(['is_active' => false, 'status' => 'paused']);

        // Anonymous guest cannot redeem per_customer_limit promo
        $cart = [['store_item_id' => $itemMid, 'qty' => 2, 'unit_price_paise' => 10000, 'line_total_paise' => 20000]];
        $guestEval = $engine->evaluate($this->tenantId, $this->storeId, 'online', $cart, 'VIPSECRET50', null);
        $this->assertSame(0, $guestEval['promo_discount_paise']);

        $custId = (string) Str::uuid7();
        $orderId = (string) Str::uuid7();
        $eval1 = $engine->evaluate($this->tenantId, $this->storeId, 'online', $cart, 'VIPSECRET50', $custId);
        $this->assertSame(5000, $eval1['promo_discount_paise']);

        // Record redemption #1 -> count = 1
        $engine->recordRedemptions($eval1['applied_promotions'], $this->tenantId, $custId, $orderId, null);
        $this->assertSame(1, (int) DB::table('promotions')->where('id', $capPromoId)->value('redemption_count'));

        // Concurrent/duplicate redemption #2 against max_redemptions = 1 -> MUST throw promotion.limit_reached!
        $threwCap = false;
        try {
            $engine->recordRedemptions($eval1['applied_promotions'], $this->tenantId, (string) Str::uuid7(), (string) Str::uuid7(), null);
        } catch (RuntimeException $e) {
            $threwCap = $e->getMessage() === 'promotion.limit_reached';
        }
        $this->assertTrue($threwCap, 'Exceeding max_redemptions must throw promotion.limit_reached under lock.');

        // Cancel order -> releaseRedemptions restores global count to 0 and frees per-customer allowance!
        $released = $engine->releaseRedemptions($this->tenantId, $orderId, null);
        $this->assertSame(1, $released);
        $this->assertSame(0, (int) DB::table('promotions')->where('id', $capPromoId)->value('redemption_count'));
        $this->assertSame(0, (int) DB::table('promotion_redemptions')->where('promotion_id', $capPromoId)->count());

        // Disable prior promos so each exploit test evaluates in isolation
        DB::table('promotions')->where('tenant_id', $this->tenantId)->update(['is_active' => false, 'status' => 'paused']);

        // 2. Date-only ends_at stays active at 23:30 IST (18:00 UTC) instead of expiring at 05:30 IST!
        $this->postJson('/api/v1/promotions', [
            'name' => 'One-Day Diwali Flash',
            'promo_type' => 'discount',
            'status' => 'active',
            'discount_type' => 'percent',
            'get_discount_bps' => 1500,
            'channels' => ['all'],
            'starts_at' => '2026-12-25',
            'ends_at' => '2026-12-25',
        ])->assertCreated();

        $at2330Ist = Carbon::create(2026, 12, 25, 23, 30, 0, 'Asia/Kolkata')->utc();
        $atNextDayIst = Carbon::create(2026, 12, 26, 0, 5, 0, 'Asia/Kolkata')->utc();
        $this->assertSame(3000, $engine->evaluate($this->tenantId, $this->storeId, 'online', $cart, null, null, $at2330Ist)['promo_discount_paise']);
        $this->assertSame(0, $engine->evaluate($this->tenantId, $this->storeId, 'online', $cart, null, null, $atNextDayIst)['promo_discount_paise']);

        DB::table('promotions')->where('tenant_id', $this->tenantId)->update(['is_active' => false, 'status' => 'paused']);

        // 3. Cross-scope buy_x_get_y 1-unit overlap exploit -> 1 unit of overlapping Item X yields ₹0; 2 units yields 1 free!
        $this->postJson('/api/v1/promotions', [
            'name' => 'Buy Any 1 Get Biscuits Free',
            'promo_type' => 'buy_x_get_y',
            'status' => 'active',
            'buy_scope' => 'any',
            'buy_qty' => 1,
            'get_scope' => 'item',
            'get_target_ids' => [$itemMid],
            'get_qty' => 1,
            'get_discount_bps' => 10000,
            'channels' => ['all'],
        ])->assertCreated();

        $oneUnitCart = [['store_item_id' => $itemMid, 'qty' => 1, 'unit_price_paise' => 10000, 'line_total_paise' => 10000]];
        $twoUnitCart = [['store_item_id' => $itemMid, 'qty' => 2, 'unit_price_paise' => 10000, 'line_total_paise' => 20000]];
        $this->assertSame(0, $engine->evaluate($this->tenantId, $this->storeId, 'online', $oneUnitCart)['promo_discount_paise']);
        $this->assertSame(10000, $engine->evaluate($this->tenantId, $this->storeId, 'online', $twoUnitCart)['promo_discount_paise']);

        DB::table('promotions')->where('tenant_id', $this->tenantId)->update(['is_active' => false, 'status' => 'paused']);

        // 4. bundle_price rsort exploit ("Any 3 for ₹199")
        $this->postJson('/api/v1/promotions', [
            'name' => 'Any 3 for Rs 199',
            'promo_type' => 'bundle_price',
            'status' => 'active',
            'buy_scope' => 'any',
            'buy_qty' => 3,
            'slab_tiers_json' => ['bundle_price_paise' => 19900],
            'channels' => ['all'],
        ])->assertCreated();

        // 2× ₹10 filler + 1× ₹5,000 mixer -> MUST yield ₹0 (never bundle ₹5,000 item into ₹199!)
        $fillerExploitCart = [
            ['store_item_id' => $itemCheap, 'qty' => 2, 'unit_price_paise' => 1000, 'line_total_paise' => 2000],
            ['store_item_id' => $itemLux, 'qty' => 1, 'unit_price_paise' => 500000, 'line_total_paise' => 500000],
        ];
        $this->assertSame(0, $engine->evaluate($this->tenantId, $this->storeId, 'online', $fillerExploitCart)['promo_discount_paise']);

        // 3× ₹100 + 1× ₹5,000 -> bundles the 3× ₹100 items (30000 - 19900 = 10100 paise) and allocates line_discounts!
        $legitBundleCart = [
            ['store_item_id' => $itemMid, 'qty' => 3, 'unit_price_paise' => 10000, 'line_total_paise' => 30000],
            ['store_item_id' => $itemLux, 'qty' => 1, 'unit_price_paise' => 500000, 'line_total_paise' => 500000],
        ];
        $bundleEval = $engine->evaluate($this->tenantId, $this->storeId, 'online', $legitBundleCart);
        $this->assertSame(10100, $bundleEval['promo_discount_paise']);
        $this->assertSame(10100, array_sum($bundleEval['line_discounts']));
    }

    public function test_high14_gdpr_deletion_dto_alignment_and_reject_cannot_overwrite_completed(): void
    {
        $this->bootWorkspace();

        $custId = $this->postJson('/api/v1/customers', [
            'name' => 'GDPR Test Shopper',
            'phone' => '9876512345',
            'email' => 'gdpr@shopper.test',
        ])->assertCreated()->json('data.id');

        // Insert an open order so live blockers report open_orders_count = 1, can_delete = false
        DB::table('orders')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'customer_id' => $custId,
            'number' => 'ORD-GDPR-1',
            'channel' => 'online',
            'status' => 'packing',
            'fulfillment' => 'delivery',
            'customer_name' => 'GDPR Test Shopper',
            'customer_phone' => '+919876512345',
            'subtotal_paise' => 5000,
            'delivery_fee_paise' => 0,
            'total_paise' => 5000,
            'payment_status' => 'paid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $pendingReqId = (string) Str::uuid7();
        DB::table('customer_deletion_requests')->insert([
            'id' => $pendingReqId,
            'tenant_id' => $this->tenantId,
            'customer_id' => $custId,
            'requested_via' => 'storefront',
            'reason' => 'Delete my data',
            'status' => 'pending',
            'blockers_snapshot' => json_encode(['open_orders_count' => 0, 'open_returns_count' => 0, 'can_delete' => true]),
            'requested_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $completedReqId = (string) Str::uuid7();
        DB::table('customer_deletion_requests')->insert([
            'id' => $completedReqId,
            'tenant_id' => $this->tenantId,
            'customer_id' => $custId,
            'requested_via' => 'customer_portal',
            'reason' => 'Already completed',
            'status' => 'completed',
            'requested_at' => now()->subDay(),
            'completed_at' => now()->subHours(2),
            'created_at' => now()->subDay(),
            'updated_at' => now()->subHours(2),
        ]);

        // Index returns BOTH counts & stats + live_blockers & blockers reflecting live open_orders_count = 1!
        $indexRes = $this->getJson('/api/v1/customers/deletion-requests?status=all')->assertOk();
        $indexRes->assertJsonPath('data.counts.pending', 1)
            ->assertJsonPath('data.counts.completed', 1)
            ->assertJsonPath('data.stats.pending', 1)
            ->assertJsonPath('data.stats.completed', 1);

        $pendingRow = collect($indexRes->json('data.requests'))->firstWhere('id', $pendingReqId);
        $this->assertNotNull($pendingRow);
        $this->assertSame(1, (int) $pendingRow['live_blockers']['open_orders_count']);
        $this->assertSame(1, (int) $pendingRow['blockers']['open_orders_count']);
        $this->assertFalse((bool) $pendingRow['live_blockers']['can_delete']);
        $this->assertFalse((bool) $pendingRow['can_delete']);

        // Rejecting an already-completed request MUST return 409 and never overwrite status!
        $this->postJson("/api/v1/customers/deletion-requests/{$completedReqId}/reject", [
            'review_notes' => 'Late race reject',
        ])->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.invalid_status');
        $this->assertSame('completed', DB::table('customer_deletion_requests')->where('id', $completedReqId)->value('status'));
    }
}
