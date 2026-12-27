<?php

namespace Tests\Feature;

use App\Modules\Printing\Models\Printer;
use App\Modules\Tenancy\Models\Store;
use Database\Seeders\PrintingTemplateSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class PosAppUnifiedPrintingApiTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $storeSlug = '';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->seed(PrintingTemplateSeeder::class);
    }

    private function bootRetailTenant(string $slug = 'unifiedpos', string $businessName = 'Unified POS Retail'): void
    {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Unified Owner',
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'business_name' => $businessName,
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->tenantId = (string) $res->json('data.id');
        $store = Store::query()->withoutGlobalScopes()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->storeSlug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();
        $this->changeRequiredPassword();

        $store = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $store->gstin = '29AABCU1234F1Z5';
        $store->address_line = '42 Brigade Road, Bengaluru';
        $store->city = 'Bengaluru';
        $store->state_code = '29';
        $storeSettings = is_array($store->settings) ? $store->settings : [];
        $storeSettings['contact_phone'] = '9845099887';
        $store->settings = $storeSettings;
        $store->save();

        DB::table('tenants')->where('id', $this->tenantId)->update([
            'settings' => json_encode([
                'ecommerce_enabled' => true,
                'online_fulfillment_source' => 'stores',
            ]),
        ]);
    }

    private function createProduct(string $name, string $sku, int $sellPaise, int $qty = 50): string
    {
        $res = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $this->storeId,
            'name' => $name,
            'sku' => $sku,
            'barcode' => $sku,
            'selling_price_paise' => $sellPaise,
            'mrp_paise' => $sellPaise,
            'cost_paise' => (int) round($sellPaise * 0.6),
            'gst_bps' => 500,
            'opening_qty' => $qty,
            'online_visible' => true,
        ])->assertCreated();

        $id = (string) $res->json('data.id');
        DB::table('store_items')->where('id', $id)->update(['online_visible' => true, 'status' => 'active']);

        return $id;
    }

    private function openShift(int $openingPaise = 100000): string
    {
        $res = $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => $openingPaise,
        ])->assertSuccessful();

        return (string) $res->json('data.id');
    }

    private function assertValidEscposBase64(mixed $b64, string $label = 'ESC/POS payload'): string
    {
        $this->assertIsString($b64, "{$label} must be a base64 string");
        $this->assertNotSame('', trim($b64), "{$label} must not be empty");
        $raw = base64_decode($b64, true);
        $this->assertIsString($raw, "{$label} must decode cleanly from base64");
        $this->assertNotSame('', $raw, "{$label} decoded bytes must not be empty");
        $this->assertStringStartsWith("\x1B\x40", $raw, "{$label} must start with ESC @");

        return $raw;
    }

    public function test_pos_sale_direct_local_returns_all_copies_claimed_without_printers_row_and_blocks_agent_double_print(): void
    {
        $this->bootRetailTenant('directlocal1', 'Direct Local Mart');
        $itemId = $this->createProduct('Organic Basmati Rice 1kg', 'RICE-1KG', 18000);
        $this->openShift(50000);

        // Ensure ZERO printers exist in DB for this store
        DB::table('printers')->where('store_id', $this->storeId)->delete();
        $this->assertSame(0, DB::table('printers')->where('store_id', $this->storeId)->count());

        $saleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 20000,
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 1],
            ],
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-android-01',
            'paper_width_mm' => 58,
        ])->assertCreated();

        $printJobs = $saleRes->json('data.print_jobs');
        $this->assertIsArray($printJobs);
        $this->assertCount(2, $printJobs, 'Default POS channel must return Customer Receipt + Store Copy even with 0 printers in DB');

        $purposes = array_column($printJobs, 'purpose');
        $this->assertSame(['customer_receipt', 'store_copy'], $purposes);
        $this->assertSame([1, 2], array_column($printJobs, 'sequence'));

        foreach ($printJobs as $job) {
            $this->assertSame('claimed', $job['status']);
            $this->assertNull($job['printer_id']);
            $this->assertSame('escpos', $job['command_plan']['format'] ?? null);
            $this->assertSame(58, $job['command_plan']['metadata']['paper_width_mm'] ?? null);
            $this->assertSame('direct_local', $job['command_plan']['metadata']['client_print_mode'] ?? null);
            $this->assertValidEscposBase64($job['command_plan']['data'] ?? null, "POS {$job['purpose']}");
        }

        // Verify DB claimed columns
        $firstJobId = (string) $printJobs[0]['id'];
        $secondJobId = (string) $printJobs[1]['id'];
        $dbRow = DB::table('print_jobs')->where('id', $firstJobId)->first();
        $this->assertNotNull($dbRow);
        $this->assertSame('claimed', $dbRow->status);
        $this->assertSame('pos-app-android-01', $dbRow->claimed_by_agent);
        $this->assertNotNull($dbRow->claimed_at);

        // Pair an autonomous Go Print Agent printer for this store and poll: MUST return 0 jobs (no double-print!)
        $rawDeviceToken = 'dev-tok-'.Str::random(32);
        Printer::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name' => 'Store Hub Thermal',
            'transport' => 'agent',
            'driver' => 'escpos',
            'connection_params' => ['is_hub' => true, 'paper_width' => '80mm'],
            'device_token_hash' => hash('sha256', $rawDeviceToken),
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'last_heartbeat_at' => now(),
        ]);

        $pollRes = $this->withHeaders([
            'X-Device-Token' => $rawDeviceToken,
            'X-Agent-Id' => 'go-agent-hub-01',
            'X-Agent-Scope' => 'store',
        ])->postJson('/api/v1/agent/print-jobs/poll', [
            'agent_id' => 'go-agent-hub-01',
        ])->assertOk();
        $this->assertCount(0, $pollRes->json('data.jobs'), 'Autonomous Go Print Agent must NEVER claim direct_local jobs');

        // Even if >30s pass before pos_app ACKs, Go Print Agent must STILL never reclaim direct_local jobs!
        DB::table('print_jobs')
            ->whereIn('id', [$firstJobId, $secondJobId])
            ->update(['claimed_at' => now()->subMinutes(2)]);

        $pollAfterStale = $this->withHeaders([
            'X-Device-Token' => $rawDeviceToken,
            'X-Agent-Id' => 'go-agent-hub-01',
            'X-Agent-Scope' => 'store',
        ])->postJson('/api/v1/agent/print-jobs/poll', [
            'agent_id' => 'go-agent-hub-01',
        ])->assertOk();
        $this->assertCount(0, $pollAfterStale->json('data.jobs'), 'Go Print Agent must never steal stale direct_local claims');

        // Authenticated staff ACKs job #1 as printed and job #2 as failed
        $this->postJson("/api/v1/print-jobs/{$firstJobId}/ack", [
            'status' => 'printed',
        ])->assertOk()
            ->assertJsonPath('data.status', 'printed');

        $ackedRow = DB::table('print_jobs')->where('id', $firstJobId)->first();
        $this->assertSame('printed', $ackedRow->status);
        $this->assertNotNull($ackedRow->acknowledged_at);

        $this->postJson("/api/v1/print-jobs/{$secondJobId}/ack", [
            'status' => 'failed',
            'failure_reason' => 'USB printer offline',
        ])->assertOk()
            ->assertJsonPath('data.status', 'failed');

        $failedRow = DB::table('print_jobs')->where('id', $secondJobId)->first();
        $this->assertSame('failed', $failedRow->status, 'Failed direct_local job must remain failed, not re-queued for cloud agent');
        $this->assertSame('USB printer offline', $failedRow->failure_reason);
    }

    public function test_print_jobs_store_compiles_reprints_test_reports_estimate_and_shift_reports(): void
    {
        $this->bootRetailTenant('directlocal2', 'Unified Compile Store');
        $itemId = $this->createProduct('Filter Coffee 250g', 'COF-250', 22000);
        $shiftId = $this->openShift(50000);

        DB::table('printers')->where('store_id', $this->storeId)->delete();

        // Create a POS sale for reprint tests
        $saleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 25000,
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 1],
            ],
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
        ])->assertCreated();
        $saleId = (string) $saleRes->json('data.id');

        // 1. Sale reprint (`sale_id`, `copy_type: 'all'`)
        $saleReprintRes = $this->postJson('/api/v1/print-jobs', [
            'store_id' => $this->storeId,
            'sale_id' => $saleId,
            'kind' => 'receipt',
            'purpose' => 'reprint',
            'copy_type' => 'all',
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 80,
        ])->assertCreated();
        $saleReprintJobs = $saleReprintRes->json('data.print_jobs');
        $this->assertCount(2, $saleReprintJobs);
        $this->assertCount(2, $saleReprintRes->json('data.jobs'));
        $reprintRaw = $this->assertValidEscposBase64($saleReprintJobs[0]['command_plan']['data'] ?? null, 'Sale reprint');
        $this->assertStringContainsString('DUPLICATE REPRINT', $reprintRaw);

        // Create an Online order for order_id reprint tests
        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-20261227-001',
            'channel' => 'online',
            'fulfillment' => 'delivery',
            'customer_name' => 'Asha Rao',
            'customer_phone' => '9876543210',
            'payment_method' => 'cod',
            'payment_status' => 'unpaid',
            'status' => 'accepted',
            'subtotal_paise' => 22000,
            'discount_paise' => 0,
            'delivery_fee_paise' => 0,
            'total_paise' => 22000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $orderId,
            'store_item_id' => $itemId,
            'name_snapshot' => 'Filter Coffee 250g',
            'qty' => 1,
            'unit_price_paise' => 22000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 2. Order reprint (`all`, `store_copy`, `customer_receipt`)
        foreach (['all' => 2, 'store_copy' => 1, 'customer_receipt' => 1] as $copyType => $expectedCount) {
            $orderRes = $this->postJson('/api/v1/print-jobs', [
                'store_id' => $this->storeId,
                'order_id' => $orderId,
                'kind' => 'receipt',
                'purpose' => 'reprint',
                'copy_type' => $copyType,
                'client_print_mode' => 'direct_local',
                'agent_id' => 'pos-app-direct',
                'paper_width_mm' => 80,
            ])->assertCreated();
            $oJobs = $orderRes->json('data.print_jobs');
            $this->assertCount($expectedCount, $oJobs, "Order copy_type={$copyType} should return {$expectedCount} job(s)");
            $this->assertValidEscposBase64($oJobs[0]['command_plan']['data'] ?? null, "Order {$copyType}");
            $this->assertSame('claimed', $oJobs[0]['status']);
        }

        // 3. Test print (`purpose: 'test'`, `printer_id: null` in `direct_local`)
        $testRes = $this->postJson('/api/v1/print-jobs', [
            'store_id' => $this->storeId,
            'kind' => 'receipt',
            'purpose' => 'test',
            'printer_id' => null,
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 58,
        ])->assertCreated();
        $testJobs = $testRes->json('data.print_jobs');
        $this->assertCount(1, $testJobs);
        $this->assertSame('claimed', $testJobs[0]['status']);
        $testRaw = $this->assertValidEscposBase64($testJobs[0]['command_plan']['data'] ?? null, 'Test print');
        $this->assertStringContainsString('TEST PRINT', $testRaw);

        // 4. POS Report (`purpose: 'report'`)
        $reportRes = $this->postJson('/api/v1/print-jobs', [
            'store_id' => $this->storeId,
            'kind' => 'receipt',
            'purpose' => 'report',
            'payload' => [
                'report_type' => 'sales-summary',
                'title' => 'Sales summary',
                'period_label' => 'Today (27 Dec 2026)',
                'data' => [
                    'bills_count' => 12,
                    'items_sold_qty' => 28,
                    'subtotal_paise' => 450000,
                    'discount_paise' => 15000,
                    'tax_paise' => 21750,
                    'gross_sales_paise' => 456750,
                    'returns_paise' => 5000,
                    'net_sales_paise' => 451750,
                    'avg_ticket_paise' => 38063,
                ],
            ],
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 80,
        ])->assertCreated();
        $reportJobs = $reportRes->json('data.print_jobs');
        $this->assertCount(1, $reportJobs);
        $this->assertSame('claimed', $reportJobs[0]['status']);
        $reportRaw = $this->assertValidEscposBase64($reportJobs[0]['command_plan']['data'] ?? null, 'POS report');
        $this->assertStringContainsString('SALES SUMMARY', $reportRaw);
        $this->assertStringContainsString('Rs.4,517.50', $reportRaw);

        // 5. Estimate / Proforma Slip (`purpose: 'estimate'`)
        $estimateRes = $this->postJson('/api/v1/print-jobs', [
            'store_id' => $this->storeId,
            'kind' => 'receipt',
            'purpose' => 'estimate',
            'payload' => [
                'reference' => 'EST-2026-009',
                'customer_name' => 'Vikram Nair',
                'customer_phone' => '9988776655',
                'notes' => 'Bulk wedding quote',
                'valid_until' => '31 Dec 2026',
                'items' => [
                    [
                        'name' => 'Filter Coffee 250g',
                        'qty' => 5,
                        'unit_price_paise' => 22000,
                        'line_total_paise' => 110000,
                    ],
                ],
                'subtotal_paise' => 110000,
                'discount_paise' => 10000,
                'tax_paise' => 5000,
                'total_paise' => 105000,
            ],
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 80,
        ])->assertCreated();
        $estJobs = $estimateRes->json('data.print_jobs');
        $this->assertCount(1, $estJobs);
        $estRaw = $this->assertValidEscposBase64($estJobs[0]['command_plan']['data'] ?? null, 'Estimate slip');
        $this->assertStringContainsString('ESTIMATE / PROFORMA SLIP', $estRaw);
        $this->assertStringContainsString('NOT A TAX INVOICE', $estRaw);
        $this->assertStringContainsString('EST-2026-009', $estRaw);

        // 6. Shift X-Report and Z-Report (`purpose: 'shift_report'`)
        $xRes = $this->postJson('/api/v1/print-jobs', [
            'store_id' => $this->storeId,
            'kind' => 'receipt',
            'purpose' => 'shift_report',
            'payload' => [
                'shift_id' => $shiftId,
                'report_kind' => 'X',
            ],
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 80,
        ])->assertCreated();
        $xJobs = $xRes->json('data.print_jobs');
        $this->assertCount(1, $xJobs);
        $xRaw = $this->assertValidEscposBase64($xJobs[0]['command_plan']['data'] ?? null, 'Shift X-report');
        $this->assertStringContainsString('SHIFT X-REPORT', $xRaw);

        $zRes = $this->postJson('/api/v1/print-jobs', [
            'store_id' => $this->storeId,
            'kind' => 'receipt',
            'purpose' => 'shift_report',
            'payload' => [
                'shift_id' => $shiftId,
                'report_kind' => 'Z',
                'actual_cash_paise' => 72000,
                'difference_paise' => 0,
            ],
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 80,
        ])->assertCreated();
        $zJobs = $zRes->json('data.print_jobs');
        $this->assertCount(1, $zJobs);
        $zRaw = $this->assertValidEscposBase64($zJobs[0]['command_plan']['data'] ?? null, 'Shift Z-report');
        $this->assertStringContainsString('SHIFT CLOSE Z-REPORT', $zRaw);
        $this->assertStringContainsString('Counted Cash:', $zRaw);
    }

    public function test_returns_void_shift_close_and_kiosk_validate_qr_return_direct_local_print_jobs(): void
    {
        $this->bootRetailTenant('directlocal3', 'Lifecycle Print Store');
        $itemId = $this->createProduct('Cold Pressed Oil 1L', 'OIL-1L', 35000);
        $this->openShift(50000);

        DB::table('printers')->where('store_id', $this->storeId)->delete();

        // Create two sales: one for Return, one for Void
        $saleForReturn = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 40000,
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 1],
            ],
            'client_print_mode' => 'direct_local',
        ])->assertCreated();
        $returnSaleId = (string) $saleForReturn->json('data.id');
        $returnSaleLineId = (string) DB::table('sale_lines')->where('sale_id', $returnSaleId)->value('id');

        $saleForVoid = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 40000,
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 1],
            ],
            'client_print_mode' => 'direct_local',
        ])->assertCreated();
        $voidSaleId = (string) $saleForVoid->json('data.id');

        // 1. Return Credit Note
        $retRes = $this->withHeaders(['Idempotency-Key' => 'ret-'.Str::uuid7()])
            ->postJson("/api/v1/sales/{$returnSaleId}/returns", [
                'reason' => 'Damaged seal',
                'lines' => [
                    ['sale_line_id' => $returnSaleLineId, 'qty' => 1, 'condition' => 'saleable'],
                ],
                'client_print_mode' => 'direct_local',
                'agent_id' => 'pos-app-direct',
                'paper_width_mm' => 58,
            ])->assertCreated();
        $retJobs = $retRes->json('data.print_jobs');
        $this->assertCount(1, $retJobs);
        $this->assertSame('credit_note', $retJobs[0]['purpose']);
        $this->assertSame('claimed', $retJobs[0]['status']);
        $retRaw = $this->assertValidEscposBase64($retJobs[0]['command_plan']['data'] ?? null, 'Return credit note');
        $this->assertStringContainsString('CREDIT NOTE / REFUND', $retRaw);

        // 2. Void Receipt
        $voidRes = $this->withHeaders(['Idempotency-Key' => 'void-'.Str::uuid7()])
            ->postJson("/api/v1/sales/{$voidSaleId}/void", [
                'reason' => 'Duplicate entry',
                'client_print_mode' => 'direct_local',
                'agent_id' => 'pos-app-direct',
                'paper_width_mm' => 80,
            ])->assertOk();
        $voidJobs = $voidRes->json('data.print_jobs');
        $this->assertCount(1, $voidJobs);
        $this->assertSame('void_slip', $voidJobs[0]['purpose']);
        $this->assertSame('claimed', $voidJobs[0]['status']);
        $voidRaw = $this->assertValidEscposBase64($voidJobs[0]['command_plan']['data'] ?? null, 'Void slip');
        $this->assertStringContainsString('VOID RECEIPT', $voidRaw);

        // 3. Shift Close Z-Report
        $closeRes = $this->postJson("/api/v1/stores/{$this->storeId}/shifts/close", [
            'actual_cash_paise' => 50000,
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 80,
        ])->assertOk();
        $closeJobs = $closeRes->json('data.print_jobs');
        $this->assertCount(1, $closeJobs);
        $this->assertSame('shift_report', $closeJobs[0]['purpose']);
        $this->assertSame('claimed', $closeJobs[0]['status']);
        $closeRaw = $this->assertValidEscposBase64($closeJobs[0]['command_plan']['data'] ?? null, 'Shift close Z-report');
        $this->assertStringContainsString('SHIFT CLOSE Z-REPORT', $closeRaw);

        // 4. Kiosk Validate QR Counter Handover Slip
        $kioskOrderId = (string) Str::uuid7();
        $kioskQr = 'KSK-TEST01-ABCDEF';
        DB::table('orders')->insert([
            'id' => $kioskOrderId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'KSK-20261227-001',
            'channel' => 'kiosk',
            'fulfillment' => 'pickup',
            'pickup_qr' => $kioskQr,
            'token_number' => 7,
            'customer_name' => 'Kiosk Guest',
            'customer_phone' => '9000011111',
            'payment_method' => 'upi_qr',
            'payment_status' => 'captured',
            'status' => 'accepted',
            'subtotal_paise' => 35000,
            'discount_paise' => 0,
            'delivery_fee_paise' => 0,
            'total_paise' => 35000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $kioskOrderId,
            'store_item_id' => $itemId,
            'name_snapshot' => 'Cold Pressed Oil 1L',
            'qty' => 1,
            'unit_price_paise' => 35000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $qrRes = $this->postJson('/api/v1/kiosk/validate-qr', [
            'code' => $kioskQr,
            'store_id' => $this->storeId,
            'local_print_handled' => true,
            'client_print_mode' => 'direct_local',
            'agent_id' => 'pos-app-direct',
            'paper_width_mm' => 80,
        ])->assertOk();
        $qrJobs = $qrRes->json('data.print_jobs');
        $this->assertCount(1, $qrJobs);
        $this->assertSame('store_copy', $qrJobs[0]['purpose']);
        $this->assertSame('claimed', $qrJobs[0]['status']);
        $qrRaw = $this->assertValidEscposBase64($qrJobs[0]['command_plan']['data'] ?? null, 'Kiosk handover slip');
        $this->assertStringContainsString('QR VERIFIED AT COUNTER', $qrRaw);
    }

    public function test_compile_weight_label_returns_valid_escpos_base64(): void
    {
        $this->bootRetailTenant('directlocal4', 'Fresh Produce Weigh Store');

        // Also test via stateless Sanctum Bearer token (just like pos_app)
        $loginRes = $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => 'owner@directlocal4.test',
            'password' => 'NewPass-2026!',
            'device_name' => 'SelfX Android POS',
            'store_id' => $this->storeId,
        ]);

        $req = $loginRes->isSuccessful() && $loginRes->json('data.token')
            ? $this->withToken((string) $loginRes->json('data.token'))
            : $this;

        $res = $req->postJson("/api/v1/stores/{$this->storeId}/labels/compile", [
            'name' => 'Fresh Alphonso Mangoes',
            'sku' => 'MANGO-ALP',
            'barcode' => '2000123012505',
            'plu' => '00123',
            'weight_kg' => 1.25,
            'rate_per_kg_paise' => 12000,
            'selling_price_paise' => 12000,
            'total_paise' => 15000,
            'paper_width_mm' => 58,
            'copies' => 1,
        ])->assertOk();

        $escposB64 = $res->json('data.escpos_base64');
        $this->assertSame($escposB64, $res->json('data.command_plan.data'));
        $this->assertSame('escpos', $res->json('data.command_plan.format'));

        $raw = $this->assertValidEscposBase64($escposB64, 'Weight label ESC/POS');
        $this->assertStringContainsString('Fresh Alphonso Mangoes', $raw);
        $this->assertStringContainsString('WT: 1.250 kg', $raw);
        $this->assertStringContainsString('Rs.150.00', $raw);
        $this->assertStringContainsString("\x1D\x56\x42\x03", $raw, 'Label must end with GS V 66 3 partial cut');
    }
}
