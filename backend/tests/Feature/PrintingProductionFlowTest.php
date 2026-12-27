<?php

namespace Tests\Feature;

use App\Modules\Notifications\Services\SaleNotificationDispatcher;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Printing\Events\PrintJobFailedPermanently;
use App\Modules\Printing\Http\Controllers\InvoicePdfController;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Models\PrintJob;
use App\Modules\Printing\Services\PrintJobFailureHandler;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Database\Seeders\PrintingTemplateSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Str;
use Tests\TestCase;

class PrintingProductionFlowTest extends TestCase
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

    private function bootRetailTenant(string $slug = 'rajamart', string $businessName = 'Raja Fresh Mart'): void
    {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Raja Owner',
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

        // Enable online store & set GSTIN
        $store = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $store->gstin = '29AABCR1234F1Z5';
        $store->address_line = '100 MG Road, Indiranagar';
        $store->city = 'Bengaluru';
        $store->state_code = '29';
        $storeSettings = is_array($store->settings) ? $store->settings : [];
        $storeSettings['contact_phone'] = '9845011223';
        $store->settings = $storeSettings;
        $store->save();

        DB::table('tenants')->where('id', $this->tenantId)->update([
            'settings' => json_encode([
                'ecommerce_enabled' => true,
                'online_fulfillment_source' => 'stores',
            ]),
        ]);
    }

    private function createProduct(string $storeId, string $name, string $sku, int $sellPaise, int $mrpPaise = 0, int $qty = 50, int $gstBps = 500, ?string $categoryId = null): string
    {
        $payload = [
            'store_id' => $storeId,
            'name' => $name,
            'sku' => $sku,
            'barcode' => $sku,
            'selling_price_paise' => $sellPaise,
            'mrp_paise' => $mrpPaise > 0 ? $mrpPaise : $sellPaise,
            'cost_paise' => (int) round($sellPaise * 0.6),
            'gst_bps' => $gstBps,
            'opening_qty' => $qty,
            'online_visible' => true,
        ];
        if ($categoryId) {
            $payload['category_id'] = $categoryId;
        }
        $res = $this->postJson('/api/v1/catalog/own/products', $payload)->assertCreated();
        $id = (string) $res->json('data.id');
        DB::table('store_items')->where('id', $id)->update(['online_visible' => true, 'status' => 'active']);

        return $id;
    }

    /**
     * Scenario 1: POS customer-first ESC/POS (58mm, all 21 blocks, logo GS v 0 raster, header overrides),
     * cash-only drawer, skip_cloud_customer_receipt, Return Credit Note, Void Slip, Shift Close Z-Report,
     * real Product Label compilation, and PosAppController::bootstrap() real printers columns.
     */
    public function test_scenario_1_pos_customer_first_escpos_drawer_skip_cloud_and_retail_slips(): void
    {
        $this->bootRetailTenant('posmart', 'PosMart Retail');

        // 1x1 black PNG data URI for logo rasterization test
        $pngImg = imagecreatetruecolor(16, 16);
        $black = imagecolorallocate($pngImg, 0, 0, 0);
        imagefilledrectangle($pngImg, 0, 0, 15, 15, $black);
        ob_start();
        imagepng($pngImg);
        $pngBytes = (string) ob_get_clean();
        imagedestroy($pngImg);
        $logoDataUri = 'data:image/png;base64,'.base64_encode($pngBytes);

        // Register 58mm LAN thermal printer
        $printerId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $this->storeId,
            'name' => 'Counter 58mm Thermal',
            'transport' => 'network',
            'driver' => 'escpos',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'connection_params' => [
                'ip' => '192.168.10.50',
                'port' => '9100',
                'paper_width' => '58mm',
            ],
        ])->assertCreated()->json('data.id');

        // Configure /printer-setup overrides + all 21 customer blocks + copies=2 + cash-only drawer
        $allBlocks = [
            ['id' => 'store_logo', 'enabled' => true],
            ['id' => 'store_identity', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'store_contact', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
            ['id' => 'tax_licences', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
            ['id' => 'invoice_banner', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'M'],
            ['id' => 'invoice_meta', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'register_cashier', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'customer_info', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'line_items', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'item_hsn_sku', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'item_mrp_savings', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'subtotal_discounts', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'gst_breakup', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'grand_total', 'enabled' => true, 'align' => 'right', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'items_qty_summary', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'savings_highlight', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'S'],
            ['id' => 'payment_tender', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'loyalty_khata', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'upi_qr_code', 'enabled' => true, 'align' => 'center'],
            ['id' => 'invoice_barcode', 'enabled' => true, 'align' => 'center'],
            ['id' => 'footer_policy', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
            ['id' => 'validation_qr', 'enabled' => true, 'align' => 'center'],
        ];

        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'receipt_footer' => 'Visit PosMart again!',
            'printer_settings' => [
                'headerLogoUrl' => $logoDataUri,
                'headerStoreName' => 'POSMART SUPERSTORE',
                'headerTagline' => 'Fresh Every Morning',
                'headerFssai' => '11223344556677',
                'headerGstin' => '29AABCP9999K1Z1',
                'invoiceTitle' => 'RETAIL TAX INVOICE',
                'upiVpa' => 'posmart@okicici',
                'returnPolicyText' => '7-day exchange with bill',
                'footerThankYou' => 'Thank you for shopping at PosMart!',
                'blocks' => $allBlocks,
                'channels' => [
                    'pos' => [
                        'enabled' => true,
                        'auto_print' => true,
                        'customer_receipt' => true,
                        'store_copy' => true,
                        'copies' => 2,
                        'counter_copies' => 1,
                        'open_drawer' => true,
                        'open_drawer_on' => 'cash',
                        'cut_between' => true,
                        'cut_style' => 'partial_then_full',
                    ],
                ],
            ],
        ])->assertOk();

        // Verify PosAppController::bootstrap() reads real printer columns without SQL error
        $boot = $this->getJson("/api/v1/stores/{$this->storeId}/pos-bootstrap")->assertOk();
        $bootPrinter = collect($boot->json('data.printers'))->firstWhere('id', $printerId);
        $this->assertNotNull($bootPrinter);
        $this->assertSame('192.168.10.50', $bootPrinter['ip']);
        $this->assertSame(9100, $bootPrinter['port']);
        $this->assertSame(58, $bootPrinter['paper_mm']);
        $this->assertSame('POSMART SUPERSTORE', $boot->json('data.store.printer_settings.headerStoreName'));

        $itemId = $this->createProduct($this->storeId, 'Artisan Basmati Rice 1kg', 'RICE-1KG', 18000, 22000, 50, 500);
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 50000])->assertCreated();

        // 1A. UPI-only POS Sale -> ESC/POS 58mm, atomically batched (2 customer copies + 1 store copy) into 1 job on same printer, drawer=FALSE!
        $upiSale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 0,
            'payments' => [['method' => 'upi', 'amount_paise' => 18000]],
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $upiSaleId = (string) $upiSale->json('data.id');

        $upiJobs = PrintJob::withoutGlobalScopes()->where('sale_id', $upiSaleId)->orderBy('sequence')->get();
        // B1-06: 3 copies with raster logo exceed the 3,800B USB RAM buffer guard, so they split into 3 safe sequential jobs
        $this->assertCount(3, $upiJobs);
        $this->assertSame(['customer_receipt', 'customer_receipt', 'store_copy'], $upiJobs->pluck('purpose')->all());
        $this->assertSame([1, 2, 3], $upiJobs->pluck('sequence')->all());
        $this->assertTrue((bool) ($upiJobs[0]->command_plan['metadata']['split_raster_batch'] ?? false));

        // UPI sale MUST NOT kick cash drawer on ANY copy!
        foreach ($upiJobs as $job) {
            $this->assertFalse($job->drawer);
        }

        $plan = $upiJobs[0]->command_plan;
        $this->assertSame('escpos', $plan['format']);
        $this->assertSame(58, $plan['metadata']['paper_width_mm']);
        $this->assertSame($printerId, $upiJobs[0]->printer_id);

        $rawEscpos = base64_decode((string) $plan['data']);
        // 58mm double-width (16 cols) cleanly word-wraps at word boundaries ("POSMART\nSUPERSTORE")
        $normalizedText = preg_replace('/\s+/', ' ', $rawEscpos) ?? $rawEscpos;
        $this->assertStringContainsString('POSMART SUPERSTORE', $normalizedText);
        $this->assertStringContainsString('Fresh Every Morning', $normalizedText);
        $this->assertStringContainsString('11223344556677', $rawEscpos);
        $this->assertStringContainsString('29AABCP9999K1Z1', $rawEscpos);
        $this->assertStringContainsString('RETAIL TAX INVOICE', $rawEscpos);
        $this->assertStringContainsString('GST 5.0%', $rawEscpos);
        $this->assertStringContainsString('SKU:RICE-1KG', $rawEscpos);
        $this->assertStringContainsString('You Saved Rs.40.00', $rawEscpos);
        $this->assertStringContainsString('7-day exchange with bill', $rawEscpos);
        // 58mm rule width = 32 dashes in Font A (NEVER 48 dashes!)
        $this->assertStringContainsString(str_repeat('-', 32)."\n", $rawEscpos);
        $this->assertStringNotContainsString(str_repeat('-', 48), $rawEscpos);
        // Default thermal logo uses safe GS v 0 compact raster (<= 1,536B, 16-row bands) + real GS V cut command
        $this->assertStringContainsString("\x1D\x76\x30\x00", $rawEscpos);
        $this->assertStringNotContainsString("\x1B\x2A", $rawEscpos);
        $this->assertStringContainsString("\x1D\x56", $rawEscpos);

        // 1B. Cash POS Sale -> Split jobs kick cash drawer ONCE (first job only)!
        $cashSale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 20000,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $cashSaleId = (string) $cashSale->json('data.id');

        $cashJobs = PrintJob::withoutGlobalScopes()->where('sale_id', $cashSaleId)->orderBy('sequence')->get();
        $this->assertCount(3, $cashJobs);
        $this->assertSame(['customer_receipt', 'customer_receipt', 'store_copy'], $cashJobs->pluck('purpose')->all());
        $this->assertTrue($cashJobs[0]->drawer);
        $this->assertFalse($cashJobs[1]->drawer);
        $this->assertFalse($cashJobs[2]->drawer);

        // 1C. Flutter POS direct-print sale (`skip_cloud_customer_receipt: true`) -> skips customer_receipt, queues ONLY store_copy!
        $directSale = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 18000,
            'skip_cloud_customer_receipt' => true,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $directSaleId = (string) $directSale->json('data.id');
        $directJobs = PrintJob::withoutGlobalScopes()->where('sale_id', $directSaleId)->get();
        $this->assertCount(1, $directJobs);
        $this->assertSame('store_copy', $directJobs[0]->purpose);

        // 1D. POS Return -> Credit Note auto-prints ON by default + manual reprint endpoint works
        $saleLineId = (string) DB::table('sale_lines')->where('sale_id', $cashSaleId)->value('id');
        $retRes = $this->postJson("/api/v1/sales/{$cashSaleId}/returns", [
            'reason' => 'Damaged seal',
            'lines' => [['sale_line_id' => $saleLineId, 'qty' => 1]],
        ])->assertCreated();
        $creditNoteId = (string) $retRes->json('data.id');
        $this->assertNotEmpty($retRes->json('data.print_job_ids'));
        $this->assertDatabaseHas('print_jobs', [
            'store_id' => $this->storeId,
            'sale_id' => $cashSaleId,
            'purpose' => 'credit_note',
        ]);

        // Manual reprint via POST /api/v1/stores/{store}/returns/{return}/print
        $this->postJson("/api/v1/stores/{$this->storeId}/returns/{$creditNoteId}/print")
            ->assertCreated()
            ->assertJsonPath('data.status', 'queued');

        // 1E. POS Void -> OFF by default, ON when auto_print_void=true
        $this->postJson("/api/v1/sales/{$upiSaleId}/void", ['reason' => 'Duplicate entry'])->assertOk();
        $this->assertFalse(
            PrintJob::withoutGlobalScopes()->where('sale_id', $upiSaleId)->where('purpose', 'void_slip')->exists()
        );

        // Enable auto_print_void and void directSale -> void_slip queues!
        $store = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $s = $store->settings;
        $s['printer']['channels']['pos']['auto_print_void'] = true;
        $store->settings = $s;
        $store->save();

        $this->postJson("/api/v1/sales/{$directSaleId}/void", ['reason' => 'Wrong item'])->assertOk();
        $this->assertTrue(
            PrintJob::withoutGlobalScopes()->where('sale_id', $directSaleId)->where('purpose', 'void_slip')->exists()
        );

        // 1F. Shift Close -> Shift Close Z-Report auto-prints ON by default!
        $closeRes = $this->postJson("/api/v1/stores/{$this->storeId}/shifts/close", [
            'actual_cash_paise' => 50000,
        ])->assertOk();
        $this->assertNotEmpty($closeRes->json('data.print_job_ids'));
        $this->assertDatabaseHas('print_jobs', [
            'store_id' => $this->storeId,
            'purpose' => 'shift_report',
            'trigger_source' => 'shift_close',
        ]);

        // 1G. Real Product Label via POST /api/v1/print-jobs (kind: label, store_item_id) — NOT "Tata Tea Gold 500g"!
        $lblRes = $this->postJson('/api/v1/print-jobs', [
            'store_id' => $this->storeId,
            'kind' => 'label',
            'store_item_id' => $itemId,
        ])->assertCreated();
        $lblJob = PrintJob::withoutGlobalScopes()->findOrFail((string) $lblRes->json('data.id'));
        $lblBytes = base64_decode((string) $lblJob->command_plan['data']);
        $this->assertStringContainsString('Artisan Basmati Rice', $lblBytes);
        $this->assertStringNotContainsString('Tata Tea Gold', $lblBytes);
    }

    /**
     * Scenario 2: Online COD & Prepaid (`orderAutoConfirm=false`) routed to Multi-Department Warehouse
     * with brandStore customer identity, paper_out primary->backup failover, Warehouse SDS reprint,
     * and zero LIMIT 15 starvation across 20 jobs.
     */
    public function test_scenario_2_online_cod_and_prepaid_warehouse_routing_failover_and_zero_starvation(): void
    {
        $this->bootRetailTenant('whmart', 'FreshBasket Retail');

        // Create Multi-Department Warehouse linked to Retail Store
        $whRes = $this->postJson('/api/v1/stores', [
            'name' => 'Central Hub WH',
            'location_role' => 'warehouse',
            'linked_store_ids' => [$this->storeId],
        ])->assertCreated();
        $whId = (string) $whRes->json('data.id');
        DB::table('stores')->where('id', $whId)->update([
            'accepts_online_orders' => true,
        ]);

        // Switch tenant online fulfillment to warehouses via canonical TenantProfile API + orderAutoConfirm = false
        $this->patchJson('/api/v1/tenant/operating-profile', [
            'online_fulfillment_source' => 'warehouses',
        ])->assertOk();
        $retailStore = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $retailSettings = is_array($retailStore->settings) ? $retailStore->settings : [];
        $retailSettings['online_store']['basics']['orderAutoConfirm'] = false;
        $retailStore->settings = $retailSettings;
        $retailStore->save();

        // Setup Razorpay test gateway on retail store
        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'provider' => 'razorpay',
            'mode' => 'test',
            'status' => 'active',
            'credentials_ciphertext' => Crypt::encryptString(json_encode([
                'key_id' => 'rzp_test_wh',
                'key_secret' => 'rzp_secret_wh',
                'config' => [],
            ])),
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Register 4 Warehouse Printers (Dispatch default with is_pos_receipt=false, Grocery, Cold Primary, Cold Backup)
        $dispatchPrinterId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $whId,
            'name' => 'WH Dispatch Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => false,
            'connection_params' => ['ip' => '10.0.1.10', 'port' => '9100'],
        ])->assertCreated()->json('data.id');

        $tokenGrocery = 'prn_groc_'.Str::random(24);
        $groceryPrinterId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $whId,
            'name' => 'Grocery Zone Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_pos_receipt' => false,
            'connection_params' => ['ip' => '10.0.1.11', 'port' => '9100'],
        ])->assertCreated()->json('data.id');
        DB::table('printers')->where('id', $groceryPrinterId)->update([
            'device_token_hash' => hash('sha256', $tokenGrocery),
            'status' => 'online',
            'last_heartbeat_at' => now(),
        ]);

        $coldPrimaryId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $whId,
            'name' => 'Cold Primary Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_pos_receipt' => false,
            'connection_params' => ['ip' => '10.0.1.12', 'port' => '9100'],
        ])->assertCreated()->json('data.id');
        DB::table('printers')->where('id', $coldPrimaryId)->update(['status' => 'online', 'last_heartbeat_at' => now()]);

        $tokenColdBackup = 'prn_coldb_'.Str::random(24);
        $coldBackupId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $whId,
            'name' => 'Cold Backup Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_pos_receipt' => false,
            'connection_params' => ['ip' => '10.0.1.13', 'port' => '9100'],
        ])->assertCreated()->json('data.id');
        DB::table('printers')->where('id', $coldBackupId)->update([
            'device_token_hash' => hash('sha256', $tokenColdBackup),
            'status' => 'online',
            'last_heartbeat_at' => now(),
        ]);

        // Cross-branch backup_printer_id validation on WarehouseController -> 422!
        $retailPrinterId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $this->storeId,
            'name' => 'Retail Counter Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/stores/{$whId}/warehouse/departments", [
            'name' => 'Invalid Dept',
            'counter_name' => 'Invalid',
            'printer_id' => $groceryPrinterId,
            'backup_printer_id' => $retailPrinterId,
        ])->assertStatus(422);

        // Create 2 Warehouse Departments (Grocery & Cold with backup_printer_id)
        $grocDeptId = (string) $this->postJson("/api/v1/stores/{$whId}/warehouse/departments", [
            'name' => 'Grocery Zone',
            'counter_name' => 'Grocery Bay',
            'printer_id' => $groceryPrinterId,
            'is_default' => true,
        ])->assertCreated()->json('data.id');

        $coldDeptId = (string) $this->postJson("/api/v1/stores/{$whId}/warehouse/departments", [
            'name' => 'Cold Storage',
            'counter_name' => 'Cold Bay',
            'printer_id' => $coldPrimaryId,
            'backup_printer_id' => $coldBackupId,
        ])->assertCreated()->json('data.id');

        // Categories + products on BOTH retail store and warehouse (mixed-case SKU to test case-insensitive match!)
        $catGroc = (string) $this->postJson('/api/v1/catalog/own/categories', ['name' => 'Staples'])->assertCreated()->json('data.id');
        $catCold = (string) $this->postJson('/api/v1/catalog/own/categories', ['name' => 'Frozen'])->assertCreated()->json('data.id');

        $this->putJson("/api/v1/stores/{$whId}/warehouse/routing/bulk", [
            'category_routes' => [
                ['category_id' => $catGroc, 'department_id' => $grocDeptId],
                ['category_id' => $catCold, 'department_id' => $coldDeptId],
            ],
        ])->assertOk();

        $retailAtta = $this->createProduct($this->storeId, 'Whole Wheat Atta 5kg', 'ATTA-5KG', 25000, 28000, 10, 500, $catGroc);
        $retailMilk = $this->createProduct($this->storeId, 'Fresh Paneer 200g', 'PANEER-200', 11000, 12000, 10, 500, $catCold);
        $this->createProduct($whId, 'Whole Wheat Atta 5kg', 'atta-5kg', 25000, 28000, 50, 500, $catGroc);
        $this->createProduct($whId, 'Fresh Paneer 200g', 'paneer-200', 11000, 12000, 50, 500, $catCold);

        // 2A. COD Online Order -> routed to WH, auto-prints Customer Receipt #1 (Retail Store branding!) + 2 Dept Slips
        $codRes = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Ananya Rao',
            'customer_phone' => '9876501122',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 Koramangala',
            'lines' => [
                ['store_item_id' => $retailAtta, 'qty' => 1],
                ['store_item_id' => $retailMilk, 'qty' => 2],
            ],
        ])->assertCreated();
        $codOrderId = (string) $codRes->json('data.id');
        $this->assertSame($whId, (string) DB::table('orders')->where('id', $codOrderId)->value('allocated_store_id'));

        $codJobs = PrintJob::withoutGlobalScopes()->where('order_id', $codOrderId)->orderBy('sequence')->get();
        $this->assertCount(3, $codJobs);
        $this->assertSame($whId, $codJobs[0]->store_id);
        $this->assertSame('customer_receipt', $codJobs[0]->purpose);
        $this->assertSame(1, $codJobs[0]->sequence);
        $this->assertSame('escpos', $codJobs[0]->command_plan['format']);
        $custBytes = base64_decode((string) $codJobs[0]->command_plan['data']);
        // Customer Receipt #1 MUST carry customer-facing Retail Store name & GSTIN!
        $this->assertStringContainsString('FreshBasket Retail', $custBytes);
        $this->assertStringContainsString('29AABCR1234F1Z5', $custBytes);

        // Department Packing Slips (#2 and #3) carry "Dispatched from: Central Hub WH"
        $storeCopies = $codJobs->where('purpose', 'store_copy')->values();
        $this->assertCount(2, $storeCopies);
        $this->assertStringContainsString('Dispatched from: Central Hub WH', base64_decode((string) $storeCopies[0]->command_plan['data']));

        // 2B. Prepaid Online Order with `orderAutoConfirm = false` + Cold Primary Printer `paper_out` failover!
        DB::table('printers')->where('id', $coldPrimaryId)->update(['status' => 'paper_out', 'last_heartbeat_at' => now()]);

        $prepaidRes = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Vikram Prepaid',
            'customer_phone' => '9876509988',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '44 HSR Layout',
            'lines' => [
                ['store_item_id' => $retailAtta, 'qty' => 1],
                ['store_item_id' => $retailMilk, 'qty' => 1],
            ],
        ])->assertCreated();
        $prepaidOrderId = (string) $prepaidRes->json('data.id');

        // Unpaid awaiting_payment MUST NOT print yet!
        $this->assertSame(0, PrintJob::withoutGlobalScopes()->where('order_id', $prepaidOrderId)->count());

        // Capture prepaid payment -> transitions to 'placed' (orderAutoConfirm=false) AND immediately auto-prints at WH!
        $this->postJson('/api/v1/public/payments/'.$prepaidRes->json('data.payment.id').'/capture', [
            'token' => (string) $prepaidRes->json('data.payment.capture_token'),
        ])->assertOk();

        $this->assertSame('placed', DB::table('orders')->where('id', $prepaidOrderId)->value('status'));

        $prepaidJobs = PrintJob::withoutGlobalScopes()->where('order_id', $prepaidOrderId)->orderBy('sequence')->get();
        $this->assertCount(3, $prepaidJobs);
        $this->assertSame($whId, $prepaidJobs[0]->store_id);
        $this->assertSame('customer_receipt', $prepaidJobs[0]->purpose);
        $this->assertStringContainsString('FreshBasket Retail', base64_decode((string) $prepaidJobs[0]->command_plan['data']));

        $coldJob = $prepaidJobs->firstWhere('department_id', $coldDeptId);
        $this->assertNotNull($coldJob);
        // Failover from paper_out Cold Primary -> Cold Backup!
        $this->assertSame($coldBackupId, $coldJob->printer_id);
        $this->assertSame('primary_printer_paper_out', $coldJob->command_plan['metadata']['failover_reason'] ?? null);
        $this->assertStringContainsString('FAILOVER FROM COLD PRIMARY PRINTER', base64_decode((string) $coldJob->command_plan['data']));

        // 2C. Manual Warehouse SDS Reprint via POST /api/v1/print-jobs with store_id = WH_ID -> 201 Created (NO 404!)
        $this->postJson('/api/v1/print-jobs', [
            'store_id' => $whId,
            'order_id' => $prepaidOrderId,
            'kind' => 'receipt',
            'copy_type' => 'store_copy',
            'department_id' => $grocDeptId,
        ])->assertCreated();

        // 2D. Zero LIMIT 15 Starvation: 20 queued jobs for Grocery Printer must NEVER starve Cold Backup Printer!
        DB::table('print_jobs')->where('store_id', $whId)->update(['status' => 'printed']);
        for ($i = 0; $i < 20; $i++) {
            DB::table('print_jobs')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'store_id' => $whId,
                'printer_id' => $groceryPrinterId,
                'kind' => 'receipt',
                'purpose' => 'store_copy',
                'status' => 'queued',
                'sequence' => 1,
                'command_plan' => json_encode(['format' => 'escpos', 'data' => base64_encode("GROC-{$i}"), 'printer_id' => $groceryPrinterId]),
                'cut' => 'partial',
                'drawer' => false,
                'retry_count' => 0,
                'created_at' => now()->subMinutes(10)->addSeconds($i),
                'updated_at' => now(),
            ]);
        }
        $coldTargetJobId = (string) Str::uuid7();
        DB::table('print_jobs')->insert([
            'id' => $coldTargetJobId,
            'tenant_id' => $this->tenantId,
            'store_id' => $whId,
            'printer_id' => $coldBackupId,
            'kind' => 'receipt',
            'purpose' => 'store_copy',
            'status' => 'queued',
            'sequence' => 1,
            'command_plan' => json_encode(['format' => 'escpos', 'data' => base64_encode('COLD-URGENT'), 'printer_id' => $coldBackupId]),
            'cut' => 'partial',
            'drawer' => false,
            'retry_count' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $pollCold = $this->withHeader('X-Device-Token', $tokenColdBackup)
            ->postJson('/api/v1/agent/print-jobs/poll', ['agent_id' => 'cold-agent'])
            ->assertOk();
        $this->flushHeaders();

        $this->assertCount(1, $pollCold->json('data.jobs'));
        $this->assertSame($coldTargetJobId, (string) $pollCold->json('data.jobs.0.id'));
    }

    /**
     * Scenario 3: Organization Central Warehouse direct online fulfillment with zero TenantContext leakage
     * and clean cross-tenant invoicing & print dispatch.
     */
    public function test_scenario_3_org_central_warehouse_direct_fulfillment_zero_tenant_leakage(): void
    {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $orgId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $orgId,
            'name' => 'Central Supply Org',
            'slug' => 'centralorg',
            'email' => 'chief@centralorg.test',
            'kind' => 'organization',
            'status' => 'active',
            'gstin' => '29AABCM7777M1Z2',
            'settings' => json_encode(['central_supply_enabled' => true]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Give the org tenant an active enterprise subscription (Entitlement checks org limits)
        $planPrice = DB::table('plan_prices')
            ->join('plans', 'plans.id', '=', 'plan_prices.plan_id')
            ->orderByDesc('plan_prices.amount_paise')
            ->first(['plan_prices.id', 'plan_prices.plan_id']);
        if ($planPrice) {
            $ordFeatId = DB::table('features')->where('key', 'limit.orders_per_month')->value('id');
            if ($ordFeatId) {
                DB::table('plan_features')->updateOrInsert(
                    ['plan_id' => $planPrice->plan_id, 'feature_id' => $ordFeatId],
                    ['value' => '-1', 'created_at' => now(), 'updated_at' => now()],
                );
            }
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $orgId,
                'plan_id' => $planPrice->plan_id,
                'plan_price_id' => $planPrice->id,
                'status' => 'active',
                'current_period_start' => now()->subDay(),
                'current_period_end' => now()->addMonth(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $memberRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Member Owner',
            'email' => 'owner@memberstore.test',
            'password' => 'first-pass-1',
            'business_name' => 'Member Brand Retail',
            'slug' => 'memberstore',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();
        $memberTenantId = (string) $memberRes->json('data.id');
        $memberStore = Store::query()->withoutGlobalScopes()->where('tenant_id', $memberTenantId)->firstOrFail();
        $memberStore->gstin = '29AABCM7777M1Z2';
        $memberStore->state_code = 'KA';
        $memberStore->save();
        DB::table('tenants')->where('id', $memberTenantId)->update([
            'organization_id' => $orgId,
            'gstin' => '29AABCM7777M1Z2',
            'settings' => json_encode(['ecommerce_enabled' => true, 'online_fulfillment_source' => 'stores']),
        ]);

        // Create Org Central Warehouse & thermal printer on Org Tenant
        $orgWhId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $orgWhId,
            'tenant_id' => $orgId,
            'code' => 'ORG-WH1',
            'name' => 'Org National Central WH',
            'public_slug' => 'org-national-wh',
            'state_code' => 'KA',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'is_default' => false,
            'accepts_online_orders' => true,
            'status' => 'active',
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $orgPriceListId = (string) Str::uuid7();
        DB::table('price_lists')->insert([
            'id' => $orgPriceListId,
            'tenant_id' => $orgId,
            'name' => 'Org WH Retail',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $orgPrinterId = (string) Str::uuid7();
        DB::table('printers')->insert([
            'id' => $orgPrinterId,
            'tenant_id' => $orgId,
            'store_id' => $orgWhId,
            'name' => 'Org WH Dispatch Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => false,
            'last_heartbeat_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Create Org WH item & Member Store item + Enrollment for direct online fulfillment
        $orgItemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $orgItemId,
            'tenant_id' => $orgId,
            'store_id' => $orgWhId,
            'sku' => 'ORG-TEA-500',
            'name_override' => 'Royal Assam Tea 500g',
            'status' => 'active',
            'online_visible' => true,
            'track_stock' => true,
            'gst_bps' => 500,
            'cost_paise' => 15000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $orgItemId,
            'price_list_id' => $orgPriceListId,
            'mrp_paise' => 30000,
            'selling_price_paise' => 28000,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $orgWhId,
            'store_item_id' => $orgItemId,
            'on_hand' => 100,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $memberPriceListId = (string) DB::table('price_lists')->where('tenant_id', $memberTenantId)->value('id');
        if ($memberPriceListId === '') {
            $memberPriceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $memberPriceListId,
                'tenant_id' => $memberTenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $memberItemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $memberItemId,
            'tenant_id' => $memberTenantId,
            'store_id' => $memberStore->id,
            'sku' => 'ORG-TEA-500',
            'name_override' => 'Royal Assam Tea 500g',
            'status' => 'active',
            'online_visible' => true,
            'track_stock' => true,
            'gst_bps' => 500,
            'cost_paise' => 15000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $memberItemId,
            'price_list_id' => $memberPriceListId,
            'mrp_paise' => 30000,
            'selling_price_paise' => 28000,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $memberStore->id,
            'store_item_id' => $memberItemId,
            'on_hand' => 0,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('org_catalog_items')->insert([
            'id' => (string) Str::uuid7(),
            'organization_id' => $orgId,
            'org_warehouse_id' => $orgWhId,
            'org_store_item_id' => $orgItemId,
            'canonical_sku' => 'ORG-TEA-500',
            'name' => 'Royal Assam Tea 500g',
            'gst_bps' => 500,
            'cost_paise' => 15000,
            'wholesale_price_paise' => 20000,
            'mrp_paise' => 30000,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('org_warehouse_enrollments')->insert([
            'id' => (string) Str::uuid7(),
            'organization_id' => $orgId,
            'member_tenant_id' => $memberTenantId,
            'member_store_id' => $memberStore->id,
            'org_warehouse_id' => $orgWhId,
            'enrollment_mode' => 'both',
            'pricing_mode' => 'at_cost',
            'markup_bps' => 0,
            'auto_approve_indents' => true,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        // Place COD online order on Member Storefront -> direct fulfilled by Org Central WH!
        $ctx = app(TenantContext::class);

        $orderRes = $this->postJson("/api/v1/public/stores/{$memberStore->public_slug}/checkout", [
            'customer_name' => 'Org Buyer',
            'customer_phone' => '9880011223',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '77 Whitefield',
            'lines' => [['store_item_id' => $memberItemId, 'qty' => 2]],
        ])->assertCreated();

        // CRITICAL: TenantContext MUST NOT have been polluted to $orgId!
        $this->assertNotSame($orgId, $ctx->id());

        $orderId = (string) $orderRes->json('data.id');
        $orderRow = DB::table('orders')->where('id', $orderId)->first();
        $this->assertSame($orgWhId, (string) $orderRow->allocated_store_id);

        // Org Central WH received print jobs (atomically batched on single printer) with Member Brand identity on Customer Receipt #1!
        $orgJobs = PrintJob::withoutGlobalScopes()->where('order_id', $orderId)->orderBy('sequence')->get();
        $this->assertGreaterThanOrEqual(1, $orgJobs->count());
        $this->assertSame($orgId, (string) $orgJobs[0]->tenant_id);
        $this->assertSame($orgWhId, (string) $orgJobs[0]->store_id);
        $batched = $orgJobs[0]->command_plan['metadata']['batched_copies'] ?? [$orgJobs[0]->purpose];
        $this->assertGreaterThanOrEqual(2, count($batched));
        $this->assertStringContainsString('Member Brand Retail', base64_decode((string) $orgJobs[0]->command_plan['data']));
        $this->assertStringContainsString('29AABCM7777M1Z2', base64_decode((string) $orgJobs[0]->command_plan['data']));

        // Direct cross-tenant ReceiptDispatch MUST restore caller's TenantContext cleanly (zero leakage!)
        $ctx->setTenantId($memberTenantId);
        $orgWhStore = Store::query()->withoutGlobalScopes()->findOrFail($orgWhId);
        app(ReceiptDispatch::class)->forOrderCopy(
            $orgWhStore,
            $orderId,
            'online',
            'customer_receipt',
            force: true,
            brandStore: $memberStore,
        );
        $this->assertSame($memberTenantId, $ctx->id());

        // Cross-tenant InvoiceOrder::create() succeeds cleanly using StoreItem::withoutGlobalScopes()!
        $saleId = $ctx->actingAsTenant($memberTenantId, fn () => app(InvoiceOrder::class)->create($orderRow));
        $this->assertNotEmpty($saleId);
        $this->assertDatabaseHas('sales', ['id' => $saleId, 'order_id' => $orderId, 'tenant_id' => $memberTenantId]);
    }

    /**
     * Scenario 4: Strict 2-Stage Kiosk QR Flow (NO premature store_copy on order placement;
     * Branch match enforcement; Single-use lock; Atomic stock conversion + GST invoice creation +
     * order_status_events + Store Copy handover dispatch on QR scan) + Canonical Settings Sync +
     * Complete /order-board removal.
     */
    public function test_scenario_4_strict_two_stage_kiosk_qr_flow_and_order_board_removed(): void
    {
        $this->bootRetailTenant('kioskmart', 'KioskMart Cafe');

        // Verify /order-board endpoints are completely removed (404)
        $this->getJson('/api/v1/order-board')->assertStatus(404);
        $this->getJson("/api/v1/public/stores/{$this->storeSlug}/order-board")->assertStatus(404);

        // Create second branch B to verify cross-branch QR rejection
        $branchBRes = $this->postJson('/api/v1/stores', [
            'name' => 'KioskMart Koramangala',
            'location_role' => 'store',
        ])->assertCreated();
        $branchBId = (string) $branchBRes->json('data.id');

        // Register Counter Printer on Branch A
        $counterPrinterId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $this->storeId,
            'name' => 'Counter Handover Thermal',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'connection_params' => ['ip' => '192.168.5.20', 'port' => '9100'],
        ])->assertCreated()->json('data.id');

        // Create Kiosk terminal on Branch A
        $kioskId = (string) $this->postJson("/api/v1/stores/{$this->storeId}/terminals", [
            'name' => 'Front Kiosk 1',
            'kind' => 'kiosk',
        ])->assertCreated()->json('data.id');

        // Update /kiosks Section 4 printing settings -> verify canonical sync into printer.kiosk_printing & channels.kiosk!
        $this->putJson("/api/v1/stores/{$this->storeId}/kiosk-settings", [
            'kiosk_settings' => [
                'printing' => [
                    'auto_print_kiosk_slip' => true,
                    'auto_print_counter_handover_receipt' => true,
                    'counter_receipt_copies' => 2,
                    'print_serving_checklist' => true,
                    'single_use_qr_redemption' => true,
                    'counter_stamp_text' => 'VERIFIED AT COUNTER #1',
                ],
            ],
        ])->assertOk();

        $freshStore = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $this->assertSame('VERIFIED AT COUNTER #1', $freshStore->settings['printer']['kiosk_printing']['counter_stamp_text'] ?? null);
        $this->assertSame(false, $freshStore->settings['printer']['channels']['kiosk']['auto_counter_on_order'] ?? null);
        $this->assertSame(true, $freshStore->settings['printer']['channels']['kiosk']['validation_receipt_on_scan'] ?? null);

        $coffeeId = $this->createProduct($this->storeId, 'Cold Brew Coffee', 'CB-01', 15000, 15000, 20, 500);

        // STAGE 1: Customer places & pays Kiosk order
        $orderRes = $this->postJson('/api/v1/pos/kiosk-orders', [
            'branch_id' => $this->storeId,
            'terminal_id' => $kioskId,
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
        ])->assertCreated();

        $orderId = (string) $orderRes->json('data.order.id');
        $qrCode = (string) $orderRes->json('data.qr_code');
        $this->assertStringStartsWith('KSK-', $qrCode);

        // CRITICAL Stage 1 check: ZERO premature `store_copy` print jobs at order placement!
        $this->assertSame(
            0,
            PrintJob::withoutGlobalScopes()->where('order_id', $orderId)->where('purpose', 'store_copy')->count()
        );
        // Stock is reserved (not yet deducted from on_hand)
        $balBefore = DB::table('stock_balances')->where('store_id', $this->storeId)->where('store_item_id', $coffeeId)->first();
        $this->assertSame(20.0, (float) $balBefore->on_hand);
        $this->assertSame(2.0, (float) $balBefore->reserved);

        // STAGE 2A: Wrong Branch scan MUST fail with 422 branch mismatch!
        $this->postJson('/api/v1/kiosk/validate-qr', [
            'qr_code' => $qrCode,
            'store_id' => $branchBId,
        ])->assertStatus(422)->assertJsonPath('error.code', 'conflict.branch_mismatch');

        // STAGE 2B: Valid Cashier scan at Branch A -> converts stock, creates GST invoice, logs status event, queues 2 Store Copies!
        $scanRes = $this->postJson('/api/v1/kiosk/validate-qr', [
            'qr_code' => $qrCode,
            'store_id' => $this->storeId,
        ])->assertOk();

        $scanRes->assertJsonPath('data.branch_matched', true)
            ->assertJsonPath('data.validations.branch_matched', true)
            ->assertJsonPath('data.receipt.stamp_text', 'VERIFIED AT COUNTER #1');

        $saleId = (string) $scanRes->json('data.sale_id');
        $this->assertNotEmpty($saleId);
        $this->assertNotEmpty($scanRes->json('data.invoice_number'));
        $this->assertCount(1, $scanRes->json('data.print_job_ids')); // 2 store copies atomically batched onto counterPrinterId

        // Verify atomic stock reservation conversion & GST sale creation & status audit event
        $this->assertDatabaseHas('sales', ['id' => $saleId, 'order_id' => $orderId, 'status' => 'completed']);
        $this->assertDatabaseHas('stock_reservations', ['order_id' => $orderId, 'status' => 'converted']);
        $this->assertDatabaseHas('order_status_events', ['order_id' => $orderId, 'to_status' => 'picked_up']);
        $balAfter = DB::table('stock_balances')->where('store_id', $this->storeId)->where('store_item_id', $coffeeId)->first();
        $this->assertSame(18.0, (float) $balAfter->on_hand);
        $this->assertSame(0.0, (float) $balAfter->reserved);

        // Verify queued Store Copy ESC/POS carries stamp text + serving `[ ]` checklist (2 batched copies)
        $handoverJobs = PrintJob::withoutGlobalScopes()
            ->where('order_id', $orderId)
            ->whereIn('purpose', ['store_copy', 'receipt_batch'])
            ->orderBy('sequence')
            ->get();
        $this->assertCount(1, $handoverJobs);
        $this->assertSame(['store_copy', 'store_copy'], $handoverJobs[0]->command_plan['metadata']['batched_copies'] ?? []);
        $this->assertSame('qr_scan', $handoverJobs[0]->trigger_source);
        $this->assertSame($counterPrinterId, $handoverJobs[0]->printer_id);
        $handoverEscpos = base64_decode((string) $handoverJobs[0]->command_plan['data']);
        $this->assertStringContainsString('VERIFIED AT COUNTER #1', $handoverEscpos);
        $this->assertStringContainsString('[ ] 2 x Cold Brew Coffee', $handoverEscpos);

        // STAGE 2C: Duplicate scan blocked by single-use lock (409)
        $this->postJson('/api/v1/kiosk/validate-qr', [
            'qr_code' => $qrCode,
            'store_id' => $this->storeId,
        ])->assertStatus(409)->assertJsonPath('error.code', 'conflict.qr_already_redeemed');

        // STAGE 2D: Explicit reprint with `local_print_handled: true` succeeds & does NOT queue extra cloud jobs
        $beforeCount = PrintJob::withoutGlobalScopes()->where('order_id', $orderId)->count();
        $this->postJson('/api/v1/kiosk/validate-qr', [
            'qr_code' => $qrCode,
            'store_id' => $this->storeId,
            'reprint' => true,
            'local_print_handled' => true,
        ])->assertOk()->assertJsonPath('data.print_job_ids', []);
        $this->assertSame($beforeCount, PrintJob::withoutGlobalScopes()->where('order_id', $orderId)->count());
    }

    /**
     * Scenario 5: Storefront Customer GST Invoice PDF (200 application/pdf %PDF-, strict auth isolation)
     * + Staff Sale Invoice PDF + SaleNotificationDispatcher clean render with zero column bugs.
     */
    public function test_scenario_5_storefront_and_staff_gst_invoice_pdf_and_notification_dispatcher(): void
    {
        $this->bootRetailTenant('pdfmart', 'PdfMart Grocers');

        $itemId = $this->createProduct($this->storeId, 'Organic Tur Dal 1kg', 'DAL-1KG', 16500, 19000, 40, 500);

        // Place an online COD order (not yet invoiced -> builds GST PDF directly from orders + order_lines)
        $orderRes = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Meera Nair',
            'customer_phone' => '9876511111',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '99 Jayanagar',
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertCreated();
        $orderId = (string) $orderRes->json('data.id');
        $orderNumber = (string) $orderRes->json('data.number');

        // 5A. Auth isolation checks
        $this->get("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderId}/invoice-pdf")->assertStatus(401);
        $this->get("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderId}/invoice-pdf?phone=9999900000")->assertStatus(403);
        $this->get("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderId}/invoice-pdf?token=wrong-token")->assertStatus(403);

        // 5B. Valid customer phone -> 200 application/pdf with real %PDF- header
        $pdfByPhone = $this->get("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderId}/invoice-pdf?phone=9876511111")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/pdf');
        $this->assertStringStartsWith('%PDF-', $pdfByPhone->getContent());

        // 5C. Valid signed tracking token -> 200 application/pdf
        $hmacToken = InvoicePdfController::trackingTokenForOrder($orderId, $orderNumber);
        $pdfByToken = $this->get("/api/v1/public/stores/{$this->storeSlug}/orders/{$orderId}/invoice-pdf?token={$hmacToken}")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/pdf');
        $this->assertStringStartsWith('%PDF-', $pdfByToken->getContent());

        // 5D. Complete POS sale with customer (`phone_e164`) -> Staff PDF + SaleNotificationDispatcher clean render
        $custRes = $this->postJson('/api/v1/customers', [
            'name' => 'Arjun Customer',
            'phone' => '+919876522222',
            'email' => 'arjun@example.com',
        ])->assertCreated();
        $customerId = (string) $custRes->json('data.id');

        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $saleRes = $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 20000,
            'customer_id' => $customerId,
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $saleId = (string) $saleRes->json('data.id');

        $staffPdf = $this->get("/api/v1/sales/{$saleId}/invoice-pdf")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/pdf');
        $this->assertStringStartsWith('%PDF-', $staffPdf->getContent());

        // Enable WhatsApp & Email receipts and invoke SaleNotificationDispatcher directly -> zero column exceptions!
        $store = Store::query()->withoutGlobalScopes()->findOrFail($this->storeId);
        $st = is_array($store->settings) ? $store->settings : [];
        $st['tenant']['whatsappEnabled'] = true;
        $st['tenant']['emailReceiptsEnabled'] = true;
        $store->settings = $st;
        $store->save();

        $dispatchResult = app(SaleNotificationDispatcher::class)->dispatchForSale($saleId, 'POS');
        $this->assertNotNull($dispatchResult['whatsapp']);
        $this->assertNotNull($dispatchResult['email']);
    }

    /**
     * Scenario 6: Go Print Agent Store/Warehouse Hub Poll + Batch Heartbeat + Ack
     * (failure_reason, acknowledged_at, exponential next_retry_at backoff, dead_letter + PrintJobFailedPermanently)
     * + Single-Pulse Cash Drawer Kick.
     */
    public function test_scenario_6_agent_hub_poll_batch_heartbeat_ack_backoff_dead_letter_and_drawer_kick(): void
    {
        $this->bootRetailTenant('hubmart', 'HubMart Warehouse');

        $hubToken = 'hub_secret_'.Str::random(24);
        $hubPrinter = Printer::query()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name' => 'Hub Primary Printer',
            'transport' => 'agent',
            'driver' => 'escpos',
            'connection_params' => ['ip' => '192.168.1.50', 'port' => '9100', 'is_hub' => true],
            'device_token_hash' => hash('sha256', $hubToken),
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'last_heartbeat_at' => now(),
        ]);

        $lanPrinter = Printer::query()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name' => 'Secondary LAN Printer',
            'transport' => 'network',
            'driver' => 'escpos',
            'connection_params' => ['ip' => '192.168.1.51', 'port' => '9100'],
            'status' => 'online',
            'is_active' => true,
            'last_heartbeat_at' => now(),
        ]);

        $offlinePrinter = Printer::query()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name' => 'Offline Printer',
            'transport' => 'network',
            'driver' => 'escpos',
            'connection_params' => ['ip' => '192.168.1.52', 'port' => '9100'],
            'status' => 'offline',
            'is_active' => true,
            'last_heartbeat_at' => now()->subMinutes(10),
        ]);

        // 6A. Cash Drawer Kick -> single pulse (data === '', drawer === true, full metadata)
        $kickRes = $this->postJson("/api/v1/stores/{$this->storeId}/cash-drawer/kick", [
            'printer_id' => $hubPrinter->id,
        ])->assertCreated();
        $kickJobId = (string) $kickRes->json('data.job_id');
        $kickJob = PrintJob::withoutGlobalScopes()->findOrFail($kickJobId);
        $this->assertTrue($kickJob->drawer);
        $this->assertSame('', $kickJob->command_plan['data']);
        $this->assertSame('192.168.1.50', $kickJob->command_plan['metadata']['printer_ip'] ?? null);
        $this->assertSame($hubPrinter->id, $kickJob->printer_id);

        // Queue jobs on LAN printer & Offline printer
        $lanJobId = (string) Str::uuid7();
        DB::table('print_jobs')->insert([
            'id' => $lanJobId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'printer_id' => $lanPrinter->id,
            'kind' => 'receipt',
            'purpose' => 'store_copy',
            'status' => 'queued',
            'sequence' => 2,
            'command_plan' => json_encode(['format' => 'escpos', 'data' => base64_encode('LAN-JOB'), 'printer_id' => $lanPrinter->id]),
            'cut' => 'full',
            'drawer' => false,
            'retry_count' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $offlineJobId = (string) Str::uuid7();
        DB::table('print_jobs')->insert([
            'id' => $offlineJobId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'printer_id' => $offlinePrinter->id,
            'kind' => 'receipt',
            'purpose' => 'store_copy',
            'status' => 'queued',
            'sequence' => 3,
            'command_plan' => json_encode(['format' => 'escpos', 'data' => base64_encode('OFFLINE-JOB'), 'printer_id' => $offlinePrinter->id]),
            'cut' => 'full',
            'drawer' => false,
            'retry_count' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 6B. Store Hub Poll -> claims BOTH Hub Printer + LAN Printer jobs, skips Offline Printer!
        $hubPoll = $this->withHeader('X-Device-Token', $hubToken)
            ->withHeader('X-Agent-Scope', 'store')
            ->postJson('/api/v1/agent/print-jobs/poll', ['agent_id' => 'hub-pc-1'])
            ->assertOk();
        $this->assertSame('store', $hubPoll->json('data.scope'));
        $claimedIds = collect($hubPoll->json('data.jobs'))->pluck('id')->all();
        $this->assertContains($kickJobId, $claimedIds);
        $this->assertContains($lanJobId, $claimedIds);
        $this->assertNotContains($offlineJobId, $claimedIds);

        // 6C. Batch Heartbeat updates offline printer -> paper_out
        $this->withHeader('X-Device-Token', $hubToken)
            ->postJson('/api/v1/agent/heartbeat', [
                'status' => 'online',
                'printers' => [
                    ['printer_id' => $lanPrinter->id, 'status' => 'online'],
                    ['printer_id' => $offlinePrinter->id, 'status' => 'paper_out'],
                ],
            ])->assertOk()->assertJsonPath('data.updated_printers', 2);
        $this->assertSame('paper_out', DB::table('printers')->where('id', $offlinePrinter->id)->value('status'));

        // 6D. Ack Printed -> sets acknowledged_at and clears failure_reason
        $this->withHeader('X-Device-Token', $hubToken)
            ->postJson("/api/v1/agent/print-jobs/{$kickJobId}/ack", ['status' => 'printed'])
            ->assertOk()
            ->assertJsonPath('data.status', 'printed');
        $kickAfter = DB::table('print_jobs')->where('id', $kickJobId)->first();
        $this->assertNotNull($kickAfter->acknowledged_at);
        $this->assertNull($kickAfter->failure_reason);

        // 6E. Ack Failed 3x -> failure_reason saved, next_retry_at respected, 3rd failure -> dead_letter + PrintJobFailedPermanently + notification_log!
        $this->withHeader('X-Device-Token', $hubToken)
            ->postJson("/api/v1/agent/print-jobs/{$lanJobId}/ack", [
                'status' => 'failed',
                'error_message' => 'TCP 192.168.1.51:9100 connection refused',
            ])->assertOk()->assertJsonPath('data.status', 'queued');

        $lanRow1 = DB::table('print_jobs')->where('id', $lanJobId)->first();
        $this->assertSame('TCP 192.168.1.51:9100 connection refused', $lanRow1->failure_reason);
        $this->assertNotNull($lanRow1->next_retry_at);

        // Immediate poll MUST NOT return job while in backoff window!
        $pollDuringBackoff = $this->withHeader('X-Device-Token', $hubToken)
            ->withHeader('X-Agent-Scope', 'store')
            ->postJson('/api/v1/agent/print-jobs/poll', ['agent_id' => 'hub-pc-1'])
            ->assertOk();
        $this->assertNotContains($lanJobId, collect($pollDuringBackoff->json('data.jobs'))->pluck('id')->all());

        // Attempts 2..MAX_RETRIES (8) -> dead_letter + notification_logs alert (offline reconnect resilience)
        $maxRetries = PrintJobFailureHandler::MAX_RETRIES;
        for ($attempt = 2; $attempt < $maxRetries; $attempt++) {
            DB::table('print_jobs')->where('id', $lanJobId)->update(['next_retry_at' => now()->subSecond()]);
            $this->withHeader('X-Device-Token', $hubToken)
                ->postJson("/api/v1/agent/print-jobs/{$lanJobId}/ack", [
                    'status' => 'failed',
                    'error_message' => "Printer timeout attempt {$attempt}",
                ])->assertOk()->assertJsonPath('data.status', 'queued');
        }

        DB::table('print_jobs')->where('id', $lanJobId)->update(['next_retry_at' => now()->subSecond()]);
        $this->withHeader('X-Device-Token', $hubToken)
            ->postJson("/api/v1/agent/print-jobs/{$lanJobId}/ack", [
                'status' => 'failed',
                'error_message' => 'Printer offline permanent failure',
            ])->assertOk()->assertJsonPath('data.status', 'dead_letter');
        $this->flushHeaders();

        $this->assertDatabaseHas('print_jobs', [
            'id' => $lanJobId,
            'status' => 'dead_letter',
            'retry_count' => $maxRetries,
            'failure_reason' => 'Printer offline permanent failure',
        ]);
        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'system',
            'template' => 'print_job.dead_letter',
            'reference_id' => $lanJobId,
        ]);
    }
}
