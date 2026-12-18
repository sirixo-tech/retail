<?php

namespace Tests\Feature;

use App\Modules\Catalog\Support\Gtin;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Models\PrintJob;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase5RetailDomainAndLicenseKeysTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private function bootTenant(): void
    {
        $this->seed();
        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Phase5 Supermart',
            'owner_name' => 'Rohan Deshmukh',
            'email' => 'rohan@phase5mart.in',
            'phone' => '9876541230',
            'password' => 'first-pass-1',
        ])->assertCreated();

        $this->tenantId = (string) $reg->json('data.store_id');
        $this->storeId = (string) $reg->json('data.branch_id');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'rohan@phase5mart.in',
            'password' => 'first-pass-1',
            'store_id' => $this->tenantId,
            'branch_id' => $this->storeId,
        ])->assertOk();
        $this->changeRequiredPassword();
    }

    public function test_w5_1_barcodes_25_to_29_plu_scale_resolve_mrp_guard_cess_and_destroy_block(): void
    {
        $this->bootTenant();

        // 1. Server-side internal barcode generator produces strictly GS1 25-29 prefixes and rejects 890 (Q0b)
        $this->postJson('/api/v1/catalog/barcodes/generate', ['symbology' => 'EAN13', 'prefix' => '890'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.invalid_prefix');

        $gen = $this->postJson('/api/v1/catalog/barcodes/generate', ['symbology' => 'EAN13', 'count' => 5])
            ->assertOk();
        foreach ($gen->json('data.codes') as $code) {
            $this->assertTrue(Gtin::valid($code));
            $this->assertContains(substr($code, 0, 2), Gtin::INTERNAL_PREFIXES);
        }

        // 2. Invalid EAN-13 check digit -> 422
        $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Bad Checksum Juice',
            'sku' => 'BAD-EAN',
            'barcode' => '8901058000299', // invalid check digit
            'barcode_symbology' => 'EAN13',
            'selling_price_paise' => 5000,
        ])->assertStatus(422)->assertJsonPath('error.code', 'validation.invalid_barcode');

        // 3. MRP below selling price -> 422
        $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Overpriced Biscuit',
            'sku' => 'BAD-MRP',
            'selling_price_paise' => 10000,
            'mrp_paise' => 8000,
        ])->assertStatus(422)->assertJsonPath('error.code', 'validation.mrp_below_selling');

        // 4. Weighed item with PLU 00105 + duplicate PLU rejected + scale barcode resolution
        $rice = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Loose Basmati Rice',
            'sku' => 'LOOSE-RICE',
            'plu_code' => '00105',
            'hsn_code' => '100630',
            'cess_bps' => 500, // 5% cess
            'selling_price_paise' => 12000, // Rs 120/kg
            'mrp_paise' => 14000,
            'opening_qty' => 25,
        ])->assertCreated();
        $riceId = (string) $rice->json('data.id');

        $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Duplicate PLU Wheat',
            'sku' => 'LOOSE-WHEAT',
            'plu_code' => '00105',
            'selling_price_paise' => 6000,
        ])->assertStatus(422)->assertJsonPath('error.code', 'validation.duplicate_plu');

        // Build valid GS1 weight-embedded barcode: prefix 20 + PLU 00105 + weight 00750g + check digit
        $scaleBody = '200010500750';
        $scaleBarcode = $scaleBody.Gtin::computeCheckDigit($scaleBody);

        $resolved = $this->postJson("/api/v1/stores/{$this->storeId}/pos/scale-resolve", [
            'barcode' => $scaleBarcode,
        ])->assertOk();
        $this->assertSame($riceId, (string) $resolved->json('data.item.id'));
        $this->assertEquals(0.75, (float) $resolved->json('data.qty'));

        // 5. Destroy product with on_hand = 25 -> 409 conflict.in_use
        $this->deleteJson("/api/v1/catalog/own/products/{$riceId}")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.in_use');

        // 6. Cess calculated on POS sale (500 bps)
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $sale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 20000,
            'lines' => [['store_item_id' => $riceId, 'qty' => 1]],
        ])->assertCreated();
        $this->assertGreaterThan(0, (int) $sale->json('data.cess_paise'));
    }

    public function test_w5_2_negative_stock_policy_batch_recall_and_cancel_in_transit_transfer(): void
    {
        $this->bootTenant();

        // Enable strict negative stock block policy
        $this->putJson("/api/v1/stores/{$this->storeId}/pos-settings", [
            'allow_negative_stock' => 'block',
        ])->assertOk()->assertJsonPath('data.allow_negative_stock', 'block');

        $prod = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Batch Yogurt Pack',
            'sku' => 'YOG-01',
            'selling_price_paise' => 5000,
            'opening_qty' => 5,
        ])->assertCreated();
        $itemId = (string) $prod->json('data.id');
        DB::table('store_items')->where('id', $itemId)->update(['enable_batch_tracking' => true]);

        // Negative stock adjustment beyond on_hand=5 is blocked (409)
        $this->postJson("/api/v1/stores/{$this->storeId}/adjustments", [
            'store_item_id' => $itemId,
            'qty_delta' => -10,
            'adjustment_type' => 'waste',
            'reason_code' => 'damaged',
            'reason' => 'Damaged pack',
        ])->assertStatus(409)->assertJsonPath('error.code', 'conflict.insufficient_stock');

        // Batch Recall blocks POS sale with 422 batch.recalled
        $batch = $this->postJson("/api/v1/inventory/items/{$itemId}/batches", [
            'batch_number' => 'LOT-RECALL-01',
            'qty' => 5,
            'expiry_date' => now()->addMonths(2)->toDateString(),
        ])->assertCreated();
        $batchId = (string) $batch->json('data.id');

        $this->postJson("/api/v1/inventory/batches/{$batchId}/recall", [
            'reason' => 'Cold chain temperature breach',
        ])->assertOk()->assertJsonPath('data.batch.status', 'recalled');

        // Set pick_rule in tenants.settings.profile so POS attempts batch allocation
        DB::table('tenants')->where('id', $this->tenantId)->update([
            'settings' => json_encode(['profile' => ['pick_rule' => 'FEFO']]),
        ]);
        Cache::flush();
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 10000,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'batch.recalled');

        // Cancel in-transit transfer restores exact source on_hand
        $wh = $this->postJson('/api/v1/stores', [
            'name' => 'Transfer Dest WH',
            'location_role' => 'warehouse',
        ])->assertCreated();
        $destId = (string) $wh->json('data.id');

        $tr = $this->postJson("/api/v1/stores/{$this->storeId}/transfers", [
            'to_store_id' => $destId,
            'store_item_id' => $itemId,
            'qty' => 3,
            'auto_receive' => false,
        ])->assertCreated();
        $trId = (string) $tr->json('data.id');

        // After dispatch, source on_hand dropped from 5 -> 2
        $afterDispatch = (float) DB::table('stock_balances')->where('store_item_id', $itemId)->where('store_id', $this->storeId)->value('on_hand');
        $this->assertSame(2.0, $afterDispatch);

        // Cancel in-transit restores source on_hand back to 5.0
        $this->postJson("/api/v1/stores/{$this->storeId}/transfers/{$trId}/cancel", [
            'reason' => 'Vehicle breakdown returned to hub',
        ])->assertOk()->assertJsonPath('data.status', 'cancelled');

        $afterCancel = (float) DB::table('stock_balances')->where('store_item_id', $itemId)->where('store_id', $this->storeId)->value('on_hand');
        $this->assertSame(5.0, $afterCancel);
    }

    public function test_w5_3_procurement_po_price_lock_three_way_match_and_reorder_suggestions(): void
    {
        $this->bootTenant();

        $prod = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Coffee Beans 1kg',
            'sku' => 'COF-1KG',
            'selling_price_paise' => 90000,
            'cost_paise' => 50000,
            'reorder_point' => 10,
            'opening_qty' => 2,
        ])->assertCreated();
        $itemId = (string) $prod->json('data.id');

        // Reorder suggestions flags low-stock item
        $reorder = $this->getJson("/api/v1/purchases/reorder-suggestions?store_id={$this->storeId}")->assertOk();
        $this->assertSame(1, (int) $reorder->json('data.count'));
        $this->assertSame('COF-1KG', (string) $reorder->json('data.suggestions.0.sku'));

        // Create supplier + PO + lock price
        $sup = $this->postJson('/api/v1/suppliers', [
            'name' => 'Coorg Roasters Pvt Ltd',
            'phone' => '9876540011',
            'email' => 'sales@coorgroasters.in',
        ])->assertCreated();
        $supId = (string) $sup->json('data.id');

        $poId = (string) Str::uuid7();
        $lineId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'supplier_id' => $supId,
            'number' => 'PO-LOCK-001',
            'status' => 'approved',
            'total_paise' => 500000,
            'price_locked_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('purchase_order_lines')->insert([
            'id' => $lineId,
            'purchase_order_id' => $poId,
            'store_item_id' => $itemId,
            'qty' => 10,
            'cost_paise' => 50000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Editing unit cost on price-locked PO without amendment_reason -> 409 conflict.po_price_locked
        $this->putJson("/api/v1/purchases/{$poId}/lines/{$lineId}", [
            'unit_cost_paise' => 62000,
        ])->assertStatus(409)->assertJsonPath('error.code', 'conflict.po_price_locked');

        // Record Supplier Invoice with +₹1,000 overcharge (600000 vs 500000 expected) -> variance_flagged
        $inv = $this->postJson("/api/v1/purchases/{$poId}/invoices", [
            'invoice_number' => 'GST-INV-99',
            'invoice_date' => now()->toDateString(),
            'billed_subtotal_paise' => 600000,
            'billed_tax_paise' => 0,
            'billed_total_paise' => 600000,
        ])->assertCreated();
        $invId = (string) $inv->json('data.invoice.id');
        $this->assertSame('variance_flagged', (string) $inv->json('data.three_way_match.match_status'));

        // Attempting to pay variance-flagged invoice without override_reason -> 409 conflict.invoice_variance
        $this->postJson("/api/v1/purchases/{$poId}/invoices/{$invId}/pay", [])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.invoice_variance');

        // Paying with Owner override_reason succeeds & marks paid
        $this->postJson("/api/v1/purchases/{$poId}/invoices/{$invId}/pay", [
            'override_reason' => 'Approved freight surcharge per vendor credit memo',
        ])->assertOk()->assertJsonPath('data.payment_status', 'paid');
    }

    public function test_w5_4_autonomous_print_agent_v2_poll_ack_cash_drawer_and_zpl_tspl(): void
    {
        $this->bootTenant();

        $rawDeviceToken = 'prn_secret_'.Str::random(32);
        $printer = Printer::query()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name' => 'Counter Thermal Printer',
            'transport' => 'network',
            'driver' => 'escpos',
            'device_token_hash' => hash('sha256', $rawDeviceToken),
            'status' => 'offline',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
        ]);

        // Cash drawer kick enqueues a real PrintJob(drawer: true)
        $kick = $this->postJson("/api/v1/stores/{$this->storeId}/cash-drawer/kick")
            ->assertCreated()
            ->assertJsonPath('data.drawer', true);
        $jobId = (string) $kick->json('data.job_id');

        // Autonomous Print Agent v2 polls with hashed device token -> claims job & marks printer online
        $poll = $this->withHeader('X-Device-Token', $rawDeviceToken)
            ->postJson('/api/v1/agent/print-jobs/poll', ['agent_id' => 'win-svc-01'])
            ->assertOk();
        $this->assertSame($jobId, (string) $poll->json('data.jobs.0.id'));
        $this->assertSame('claimed', (string) $poll->json('data.jobs.0.status'));

        // Agent acks printed -> job transitions claimed -> printed
        $this->withHeader('X-Device-Token', $rawDeviceToken)
            ->postJson("/api/v1/agent/print-jobs/{$jobId}/ack", ['status' => 'printed'])
            ->assertOk()
            ->assertJsonPath('data.status', 'printed');
        $this->flushHeaders();

        $this->assertSame('online', DB::table('printers')->where('id', $printer->id)->value('status'));

        // ZPL & TSPL label drivers compile valid commands
        $lbl = $this->postJson("/api/v1/stores/{$this->storeId}/labels/compile", [
            'name' => 'Organic Honey 500g',
            'barcode' => Gtin::generateInternalEan13(),
            'mrp_paise' => 35000,
            'selling_price_paise' => 32000,
            'driver' => 'both',
        ])->assertOk();
        $this->assertStringContainsString('^XA', (string) $lbl->json('data.zpl'));
        $this->assertStringContainsString('BARCODE', (string) $lbl->json('data.tspl'));
    }

    public function test_w5_6_tenant_digital_license_keys_endpoints_are_removed(): void
    {
        $this->bootTenant();

        $this->getJson('/api/v1/license-keys')->assertStatus(404);
        $this->postJson('/api/v1/license-keys/import', [])->assertStatus(404);
    }
}
