<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Identity\Models\User;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\GSTRReportService;
use App\Services\TallyPrimeXmlService;
use App\Support\IndianStates;
use App\Support\Tenancy\TenantScope;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;
use ZipArchive;

class WaveP1TaxGstAndReportsTest extends TestCase
{
    use RefreshDatabase;

    private function catalog(string $table): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$table : 'catalog_'.$table;
    }

    /**
     * Provision a tenant workspace with owner, default store, counter, and open shift.
     *
     * @return array{tenant: Tenant, store: Store, owner: User, counter_id: string, shift_id: string}
     */
    private function createWorkspace(string $slug, array $storeAttrs = []): array
    {
        $this->seed(DatabaseSeeder::class);

        $email = "owner+{$slug}@selfx.test";
        $tenant = app(CreateTenant::class)->handle([
            'business_name' => Str::title(str_replace('-', ' ', $slug)),
            'legal_name' => Str::title(str_replace('-', ' ', $slug)),
            'slug' => $slug,
            'owner_name' => 'Owner '.$slug,
            'email' => $email,
            'password' => 'SecretPass@123',
            'plan_code' => 'business',
            'kind' => 'single_store',
        ], null);

        $tenant = $tenant->fresh();
        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $store = Store::withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenant->id)
            ->firstOrFail();

        $store->update(array_merge([
            'state' => 'Karnataka',
            'gstin' => '29AABCS1429B1Z5',
            'default_gst_bps' => 0,
            'is_composition_dealer' => false,
        ], $storeAttrs));

        $counterId = (string) DB::table('counters')
            ->where('store_id', $store->id)
            ->value('id');
        if ($counterId === '') {
            $counterId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'name' => 'Counter 1',
                'code' => 'POS-1',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => $counterId,
            'user_id' => $owner->id,
            'status' => 'open',
            'opening_cash_paise' => 10000,
            'opened_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'owner' => $owner,
            'counter_id' => $counterId,
            'shift_id' => $shiftId,
        ];
    }

    private function actAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])->withSession([
            'tenant_id' => (string) $ws['tenant']->id,
            'active_store_id' => (string) $ws['store']->id,
            'store_id' => (string) $ws['store']->id,
        ]);
    }

    private function createStoreItem(array $ws, array $overrides = []): string
    {
        $itemId = (string) Str::uuid7();
        $sku = (string) ($overrides['sku'] ?? 'SKU-'.Str::upper(Str::random(6)));
        DB::table('store_items')->insert(array_merge([
            'id' => $itemId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'sku' => $sku,
            'name_override' => $overrides['name'] ?? 'Test Item '.$sku,
            'cost_paise' => 5000,
            'hsn_code' => '100630',
            'gst_bps' => 500,
            'cess_bps' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ], collect($overrides)->except(['name'])->all()));

        return $itemId;
    }

    // =========================================================================
    // 1. Canonical IndianStates Registry (All 36 States/UTs + 97 Other Territory)
    // =========================================================================

    public function test_indian_states_canonical_registry_covers_all_36_states_and_uts_plus_97_and_prevents_ut_igst_misclassification(): void
    {
        $all = IndianStates::all();
        $this->assertCount(37, $all, 'IndianStates must contain all 36 Indian States/UTs plus 97 Other Territory.');

        // Previously missing 5 UTs + J&K + Delhi + Puducherry + Other Territory
        $mustExist = [
            '01' => 'Jammu and Kashmir',
            '04' => 'Chandigarh',
            '07' => 'Delhi',
            '26' => 'Dadra and Nagar Haveli and Daman and Diu',
            '31' => 'Lakshadweep',
            '34' => 'Puducherry',
            '35' => 'Andaman and Nicobar Islands',
            '38' => 'Ladakh',
            '97' => 'Other Territory',
        ];
        foreach ($mustExist as $code => $expectedName) {
            $codeStr = str_pad((string) $code, 2, '0', STR_PAD_LEFT);
            $this->assertTrue(IndianStates::isValidCode($codeStr), "State code {$codeStr} must be valid.");
            $this->assertSame($expectedName, IndianStates::nameForCode($codeStr));
        }

        // Alias & legacy code normalization + GSTIN extraction
        $this->assertSame('01', IndianStates::normalizeCode('Jammu & Kashmir'));
        $this->assertSame('04', IndianStates::normalizeCode('Chandigarh'));
        $this->assertSame('26', IndianStates::normalizeCode('Daman and Diu'));
        $this->assertSame('25', IndianStates::normalizeCode('25'));
        $this->assertSame('31', IndianStates::normalizeCode('Lakshadweep'));
        $this->assertSame('34', IndianStates::normalizeCode('Pondicherry'));
        $this->assertSame('35', IndianStates::normalizeCode('Andaman & Nicobar'));
        $this->assertSame('38', IndianStates::normalizeCode('Ladakh'));
        $this->assertSame('21', IndianStates::normalizeCode('Orissa'));
        $this->assertSame('04', IndianStates::fromGstin('04AABCC1234F1Z5'));
        $this->assertSame('38 - Ladakh', IndianStates::formatPlaceOfSupply('38'));

        // Intra-state UT (Chandigarh 04 → Chandigarh 04) MUST NOT be misclassified as IGST!
        $ws = $this->createWorkspace('chandigarh-ut', [
            'state' => 'Chandigarh',
            'gstin' => '04AABCC1234F1Z5',
        ]);
        $itemId = $this->createStoreItem($ws, ['sku' => 'UT-01', 'gst_bps' => 1800, 'cess_bps' => 0]);
        $itemObj = DB::table('store_items')->where('id', $itemId)->first();

        $calc = app(OrderTaxCalculator::class)->calculate(
            $ws['store'],
            [['item' => $itemObj, 'qty' => 1, 'unit_price_paise' => 10000]],
            addressSnapshot: ['is_tax_inclusive' => false],
            buyerState: 'Chandigarh',
            buyerGstin: '04AABCC9999F1Z1',
        );

        $this->assertFalse($calc['is_interstate']);
        $this->assertSame('04', $calc['dispatch_state']);
        $this->assertSame('04', $calc['buyer_state']);
        $this->assertSame(0, $calc['igst_paise']);
        $this->assertSame(900, $calc['cgst_paise']);
        $this->assertSame(900, $calc['sgst_paise']);
    }

    // =========================================================================
    // 2. Store::$fillable Statutory Fields
    // =========================================================================

    public function test_store_fillable_allows_mass_assignment_of_all_statutory_fields(): void
    {
        $ws = $this->createWorkspace('statutory-fillable');
        $store = $ws['store'];

        $store->update([
            'fssai_number' => '11223344556677',
            'drug_license_number' => 'DL-KA-2026-9911',
            'cin_number' => 'U52100KA2026PTC123456',
            'pan_number' => 'AABCS1429B',
            'default_gst_bps' => 1200,
            'is_composition_dealer' => true,
            'reverse_charge_default' => true,
            'eway_bill_threshold_paise' => 10000000,
            'enable_einvoice' => true,
        ]);

        $fresh = $store->fresh();
        $this->assertSame('11223344556677', $fresh->fssai_number);
        $this->assertSame('DL-KA-2026-9911', $fresh->drug_license_number);
        $this->assertSame('U52100KA2026PTC123456', $fresh->cin_number);
        $this->assertSame('AABCS1429B', $fresh->pan_number);
        $this->assertSame(1200, (int) $fresh->default_gst_bps);
        $this->assertTrue((bool) $fresh->is_composition_dealer);
        $this->assertTrue((bool) $fresh->reverse_charge_default);
        $this->assertSame(10000000, (int) $fresh->eway_bill_threshold_paise);
        $this->assertTrue((bool) $fresh->enable_einvoice);
    }

    // =========================================================================
    // 3. OrderTaxCalculator Precedence, default_gst_bps & Decision D5 Symmetric Rounding
    // =========================================================================

    public function test_order_tax_calculator_precedence_default_gst_bps_and_decision_d5_symmetric_rounding(): void
    {
        $ws = $this->createWorkspace('tax-precedence', [
            'state' => 'Karnataka',
            'gstin' => '29AABCS1429B1Z5',
            'default_gst_bps' => 1800,
        ]);

        $taxClass18Id = (string) Str::uuid7();
        DB::table($this->catalog('tax_classes'))->insert([
            'id' => $taxClass18Id,
            'name' => 'GST 18% Standard',
            'hsn' => '8504',
            'gst_bps' => 1800,
            'cess_bps' => 0,
            'effective_from' => '2020-01-01',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $taxClass12Id = (string) Str::uuid7();
        DB::table($this->catalog('tax_classes'))->insert([
            'id' => $taxClass12Id,
            'name' => 'GST 12% Processed',
            'hsn' => '2106',
            'gst_bps' => 1200,
            'cess_bps' => 0,
            'effective_from' => '2020-01-01',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $catId = (string) DB::table($this->catalog('categories'))->value('id');

        $mp18Id = (string) Str::uuid7();
        DB::table($this->catalog('products'))->insert([
            'id' => $mp18Id,
            'name' => 'Catalog 18% Product',
            'category_id' => $catId,
            'tax_class_id' => $taxClass18Id,
            'reference_mrp_paise' => 10000,
            'status' => 'published',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $mp12Id = (string) Str::uuid7();
        DB::table($this->catalog('products'))->insert([
            'id' => $mp12Id,
            'name' => 'Catalog 12% Product',
            'category_id' => $catId,
            'tax_class_id' => $taxClass12Id,
            'reference_mrp_paise' => 10000,
            'status' => 'published',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Item A: store_items.gst_bps = 500 overrides catalog tax_class 1800
        $itemOverride5 = $this->createStoreItem($ws, [
            'sku' => 'PREC-5',
            'gst_bps' => 500,
            'master_product_id' => $mp18Id,
            'hsn_code' => '0901',
        ]);
        // Item B: store_items.gst_bps = 0 (explicit exempt) beats catalog tax_class 1800 & store default 1800
        $itemExplicitZero = $this->createStoreItem($ws, [
            'sku' => 'PREC-0',
            'gst_bps' => 0,
            'master_product_id' => $mp18Id,
            'hsn_code' => '0401',
        ]);

        $itemsMap = DB::table('store_items')
            ->whereIn('id', [$itemOverride5, $itemExplicitZero])
            ->get()
            ->keyBy('id');

        // Item C: gst_bps = null falls back to catalog tax_class 1200
        $itemNullWithClass = (object) [
            'id' => (string) Str::uuid7(),
            'gst_bps' => null,
            'cess_bps' => null,
            'master_product_id' => $mp12Id,
            'hsn_code' => null,
        ];
        // Item D: gst_bps = null and no master_product falls back to stores.default_gst_bps = 1800
        $itemNullStoreDefault = (object) [
            'id' => (string) Str::uuid7(),
            'gst_bps' => null,
            'cess_bps' => null,
            'master_product_id' => null,
            'hsn_code' => '9999',
        ];

        $calc = app(OrderTaxCalculator::class)->calculate(
            $ws['store'],
            [
                ['item' => $itemsMap->get($itemOverride5), 'qty' => 1, 'unit_price_paise' => 10000],
                ['item' => $itemsMap->get($itemExplicitZero), 'qty' => 1, 'unit_price_paise' => 10000],
                ['item' => $itemNullWithClass, 'qty' => 1, 'unit_price_paise' => 10000],
                ['item' => $itemNullStoreDefault, 'qty' => 1, 'unit_price_paise' => 10000],
            ],
            addressSnapshot: ['is_tax_inclusive' => false],
            buyerState: 'Karnataka',
        );

        $this->assertSame(500, $calc['lines'][0]['gst_bps']);
        $this->assertSame(250, $calc['lines'][0]['cgst_paise']);
        $this->assertSame(250, $calc['lines'][0]['sgst_paise']);

        $this->assertSame(0, $calc['lines'][1]['gst_bps']);
        $this->assertSame(0, $calc['lines'][1]['cgst_paise']);
        $this->assertSame(0, $calc['lines'][1]['sgst_paise']);

        $this->assertSame(1200, $calc['lines'][2]['gst_bps']);
        $this->assertSame('2106', $calc['lines'][2]['hsn']);
        $this->assertSame(600, $calc['lines'][2]['cgst_paise']);

        $this->assertSame(1800, $calc['lines'][3]['gst_bps'], 'stores.default_gst_bps must apply when item and tax_class are null.');
        $this->assertSame(900, $calc['lines'][3]['cgst_paise']);
        $this->assertSame(900, $calc['lines'][3]['sgst_paise']);

        // Decision D5 Symmetric Intra-State Rounding (Exclusive odd-paise: ₹99.00 @ 5% = 495p)
        $oddExcl = app(OrderTaxCalculator::class)->calculate(
            $ws['store'],
            [['item' => $itemsMap->get($itemOverride5), 'qty' => 1, 'unit_price_paise' => 9900]],
            addressSnapshot: ['is_tax_inclusive' => false],
            buyerState: 'Karnataka',
        );
        $this->assertSame(9900, $oddExcl['taxable_subtotal_paise']);
        $this->assertSame($oddExcl['cgst_paise'], $oddExcl['sgst_paise'], 'Decision D5: CGST must strictly equal SGST.');
        $this->assertSame(248, $oddExcl['cgst_paise']);
        $this->assertSame(248, $oddExcl['sgst_paise']);
        $this->assertSame(-1, $oddExcl['round_off_paise']);
        $this->assertSame(
            $oddExcl['grand_total_paise'],
            $oddExcl['taxable_subtotal_paise'] + $oddExcl['cgst_paise'] + $oddExcl['sgst_paise'] + $oddExcl['cess_paise'] + $oddExcl['round_off_paise'],
        );

        // Decision D5 Symmetric Intra-State Rounding (Inclusive MRP preserved: ₹50.00 @ 5%)
        $oddIncl = app(OrderTaxCalculator::class)->calculate(
            $ws['store'],
            [['item' => $itemsMap->get($itemOverride5), 'qty' => 1, 'unit_price_paise' => 5000]],
            addressSnapshot: ['is_tax_inclusive' => true],
            buyerState: 'Karnataka',
        );
        $this->assertSame($oddIncl['cgst_paise'], $oddIncl['sgst_paise']);
        $this->assertSame(0, $oddIncl['round_off_paise']);
        $this->assertSame(5000, $oddIncl['grand_total_paise']);
        $this->assertSame(
            5000,
            $oddIncl['taxable_subtotal_paise'] + $oddIncl['cgst_paise'] + $oddIncl['sgst_paise'] + $oddIncl['cess_paise'],
        );
    }

    // =========================================================================
    // 4. CRIT-17: Kiosk UPI QR Invoicing & Tip Excluded from Sale Lines / GSTR
    // =========================================================================

    public function test_kiosk_upi_qr_order_invoices_to_sales_with_kiosk_channel_and_excludes_tip_from_sale_lines_and_gstr(): void
    {
        $ws = $this->createWorkspace('kiosk-invoicing');
        $itemId = $this->createStoreItem($ws, ['sku' => 'KSK-1', 'name' => 'Filter Coffee', 'gst_bps' => 500]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $ws['store']->id,
            'store_item_id' => $itemId,
            'on_hand' => 10,
            'reserved' => 0,
            'updated_at' => now(),
        ]);

        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'number' => 'KSK-2026-0001',
            'channel' => 'kiosk',
            'status' => 'accepted',
            'fulfillment' => 'pickup',
            'payment_method' => 'upi_qr',
            'payment_status' => 'paid',
            'subtotal_paise' => 10000,
            'discount_paise' => 0,
            'delivery_fee_paise' => 0,
            'tip_paise' => 5000,
            'total_paise' => 15000,
            'customer_name' => 'Kiosk Guest',
            'customer_phone' => '+919900112233',
            'address_snapshot' => json_encode(['state' => 'Karnataka', 'is_tax_inclusive' => true, 'tax_paise' => 476]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $orderId,
            'store_item_id' => $itemId,
            'name_snapshot' => 'Filter Coffee',
            'qty' => 1,
            'unit_price_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $order = Order::withoutGlobalScope(TenantScope::class)->findOrFail($orderId);
        $this->assertTrue(app(InvoiceOrder::class)->applies($order, 'accepted'));

        $saleId = app(InvoiceOrder::class)->create($order);
        $this->assertNotNull($saleId, 'Paid upi_qr kiosk order MUST invoice to sales.');

        $sale = DB::table('sales')->where('id', $saleId)->first();
        $this->assertNotNull($sale);
        $this->assertSame('kiosk', $sale->channel);
        $this->assertSame(15000, (int) $sale->total_paise);

        // Rider tip MUST NOT be written into sale_lines taxable turnover!
        $saleLines = DB::table('sale_lines')->where('sale_id', $saleId)->get();
        $this->assertCount(1, $saleLines);
        $this->assertStringNotContainsString('Tip', (string) $saleLines[0]->description_snapshot);
        $this->assertSame(10000, (int) $saleLines[0]->line_total_paise);
        $this->assertLessThanOrEqual(10000, (int) $sale->subtotal_paise);

        // Kiosk sale MUST appear in GSTR-1 with taxable turnover excluding ₹50 tip!
        $gstr1 = app(GSTRReportService::class)->generateGSTR1((string) $ws['tenant']->id, now()->format('Y-m'));
        $b2csTaxable = array_sum(array_column($gstr1['b2cs'], 'txval'));
        $this->assertGreaterThan(90.0, $b2csTaxable);
        $this->assertLessThan(100.0, $b2csTaxable, 'Rider tip must be excluded from GSTR-1 taxable turnover.');
    }

    // =========================================================================
    // 5. CRIT-19 & HIGH-09: Credit Note PDF Non-Zero, A4 Buyer POS/Cess/Safe Logo & Thermal Receipt
    // =========================================================================

    public function test_credit_note_pdf_prints_nonzero_for_pos_and_online_returns_and_a4_pdf_uses_buyer_pos_shipping_cess_and_safe_logo(): void
    {
        $ws = $this->createWorkspace('credit-note-and-a4', [
            'state' => 'Karnataka',
            'gstin' => '29AABCS1429B1Z5',
            'logo_url' => '../../.env', // Path traversal attempt!
        ]);
        $itemId = $this->createStoreItem($ws, [
            'sku' => 'CESS-1',
            'name' => 'Aerated Cola',
            'hsn_code' => '220210',
            'gst_bps' => 2800,
            'cess_bps' => 1200,
        ]);

        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $ws['tenant']->id,
            'name' => 'Mumbai Buyers Pvt Ltd',
            'phone_e164' => '+919820012345',
            'gstin' => '27AABCM1234F1Z2',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Inter-state POS sale with Cess, Shipping, Post-Tax Loyalty (in discount_paise per CompleteCashSale)
        $saleId = (string) Str::uuid7();
        $saleLineId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'counter_id' => $ws['counter_id'],
            'shift_id' => $ws['shift_id'],
            'customer_id' => $customerId,
            'number' => 'INV-A4-001',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 10000,
            'discount_paise' => 2000,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 2800,
            'cess_paise' => 1200,
            'shipping_paise' => 5000,
            'round_off_paise' => 0,
            'total_paise' => 17000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => $saleLineId,
            'tenant_id' => $ws['tenant']->id,
            'sale_id' => $saleId,
            'store_item_id' => $itemId,
            'description_snapshot' => 'Aerated Cola',
            'hsn_snapshot' => '220210',
            'qty' => 1,
            'unit_price_paise' => 10000,
            'discount_paise' => 0,
            'taxable_paise' => 10000,
            'gst_bps' => 2800,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 2800,
            'cess_paise' => 1200,
            'line_total_paise' => 14000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. A4 Tax Invoice PDF succeeds (and logo traversal is safely ignored)
        // Spy on DocumentPdfService::renderHtml to verify exact A4 HTML rendered by InvoicePdfController!
        $capturedHtml = '';
        $this->app->bind(DocumentPdfService::class, function () use (&$capturedHtml): DocumentPdfService {
            return new class($capturedHtml) extends DocumentPdfService
            {
                private string $ref;

                public function __construct(string &$captured)
                {
                    $this->ref = &$captured;
                }

                public function renderHtml(string $html, string $paper = 'A4', string $orientation = 'portrait'): string
                {
                    $this->ref = $html;

                    return parent::renderHtml($html, $paper, $orientation);
                }
            };
        });

        $a4Pdf = $this->actAsOwner($ws)->get("/api/v1/sales/{$saleId}/invoice-pdf")->assertOk();
        $this->assertStringContainsString('application/pdf', (string) $a4Pdf->headers->get('Content-Type'));
        $this->assertStringStartsWith('%PDF-', (string) $a4Pdf->getContent());
        $this->assertStringContainsString('27 - Maharashtra', $capturedHtml, 'A4 Tax Invoice must display Buyer Place of Supply (27 - Maharashtra), NOT seller state.');
        $this->assertStringContainsString('Cess', $capturedHtml);
        $this->assertStringContainsString('12.00', $capturedHtml);
        $this->assertStringContainsString('50.00', $capturedHtml);
        $this->assertStringContainsString('170.00', $capturedHtml);
        $this->assertStringNotContainsString('../../.env', $capturedHtml);

        // 2. POS Sale Credit Note print prints NON-ZERO refund & tax breakdown
        $cnId = (string) Str::uuid7();
        DB::table('sale_credit_notes')->insert([
            'id' => $cnId,
            'tenant_id' => $ws['tenant']->id,
            'sale_id' => $saleId,
            'number' => 'CN-2026-0001',
            'reason' => 'Damaged bottle',
            'subtotal_paise' => 10000,
            'taxable_paise' => 10000,
            'tax_paise' => 4000,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 2800,
            'cess_paise' => 1200,
            'gst_bps' => 2800,
            'total_paise' => 14000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $cnRes = $this->actAsOwner($ws)
            ->postJson("/api/v1/stores/{$ws['store']->id}/returns/{$cnId}/print")
            ->assertCreated();
        $cnJobId = (string) $cnRes->json('data.job_id');
        $cnPlan = json_decode((string) DB::table('print_jobs')->where('id', $cnJobId)->value('command_plan'), true);
        $cnEscPos = (string) base64_decode((string) ($cnPlan['data'] ?? ''), true);
        $this->assertStringContainsString('140.00', $cnEscPos);
        $this->assertStringContainsString('28.00', $cnEscPos);
        $this->assertStringContainsString('12.00', $cnEscPos);

        // 3. Online Order Return print reads real refund_amount_paise & order_return_lines (never ₹0.00!)
        $orderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'number' => 'ORD-RET-001',
            'channel' => 'online',
            'status' => 'delivered',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'payment_status' => 'paid',
            'subtotal_paise' => 5000,
            'total_paise' => 5900,
            'customer_name' => 'Online Buyer',
            'customer_phone' => '+919900112244',
            'address_snapshot' => json_encode([
                'state' => 'Maharashtra',
                'is_tax_inclusive' => false,
                'igst_paise' => 900,
                'cess_paise' => 100,
                'tax_paise' => 1000,
            ]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $orderLineId = (string) Str::uuid7();
        DB::table('order_lines')->insert([
            'id' => $orderLineId,
            'order_id' => $orderId,
            'store_item_id' => $itemId,
            'name_snapshot' => 'Aerated Cola',
            'qty' => 1,
            'unit_price_paise' => 5000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $retId = (string) Str::uuid7();
        DB::table('order_returns')->insert([
            'id' => $retId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'order_id' => $orderId,
            'rma_number' => 'RMA-2026-0001',
            'requester_name' => 'Online Buyer',
            'requester_phone' => '+919900112244',
            'status' => 'refunded',
            'reason_code' => 'damaged',
            'refund_amount_paise' => 5900,
            'subtotal_paise' => 5000,
            'taxable_paise' => 5000,
            'tax_paise' => 900,
            'igst_paise' => 900,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_return_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant']->id,
            'order_return_id' => $retId,
            'order_line_id' => $orderLineId,
            'store_item_id' => $itemId,
            'name_snapshot' => 'Aerated Cola',
            'qty_requested' => 1,
            'qty_approved' => 1,
            'line_refund_paise' => 5900,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $retRes = $this->actAsOwner($ws)
            ->postJson("/api/v1/stores/{$ws['store']->id}/returns/{$retId}/print")
            ->assertCreated();
        $retJobId = (string) $retRes->json('data.job_id');
        $retPlan = json_decode((string) DB::table('print_jobs')->where('id', $retJobId)->value('command_plan'), true);
        $retEscPos = (string) base64_decode((string) ($retPlan['data'] ?? ''), true);
        $this->assertStringContainsString('59.00', $retEscPos);
        $this->assertStringContainsString('RMA-2026-0001', $retEscPos);

        // 4. ReceiptDispatch for uninvoiced inter-state order renders IGST + Cess (never ₹0!)
        $orderPrintJobs = app(ReceiptDispatch::class)->forOrderCopy(
            $ws['store'],
            $orderId,
            'online',
            'customer_receipt',
            force: true,
        );
        $this->assertNotEmpty($orderPrintJobs);
        $orderPrintJob = $orderPrintJobs[0];
        $orderPlan = is_array($orderPrintJob->command_plan)
            ? $orderPrintJob->command_plan
            : (json_decode((string) $orderPrintJob->command_plan, true) ?: []);
        $thermalText = (string) base64_decode((string) ($orderPlan['data'] ?? ''), true);
        $this->assertStringContainsString('IGST', $thermalText);
        $this->assertStringContainsString('9.00', $thermalText);
        $this->assertStringContainsString('Cess', $thermalText);
        $this->assertStringContainsString('1.00', $thermalText);
    }

    // =========================================================================
    // 6. CRIT-18 & HIGH-11: GST Audit Pack Real ITC (0% on Exempt GRN!) & CSV Injection Guard
    // =========================================================================

    public function test_gst_audit_pack_never_fabricates_18pct_itc_on_exempt_grn_computes_real_line_itc_and_neutralizes_csv_injection(): void
    {
        $ws = $this->createWorkspace('audit-pack-itc');
        $itemExempt = $this->createStoreItem($ws, ['sku' => 'EXEMPT-0', 'name' => 'Fresh Milk', 'gst_bps' => 0]);
        $itemTax12 = $this->createStoreItem($ws, ['sku' => 'TAX-12', 'name' => 'Ghee Pack', 'gst_bps' => 1200]);

        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $ws['tenant']->id,
            'name' => '=SUM(A1:A5) Agro',
            'gstin' => '29AABCA7777F1Z2',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // GRN 1: 0% Exempt (₹10,000, order_tax_paise = 0, line tax_bps = 0)
        $poExemptId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poExemptId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'supplier_id' => $supplierId,
            'number' => 'PO-EXEMPT-01',
            'status' => 'fully_received',
            'order_tax_paise' => 0,
            'total_paise' => 1000000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('purchase_order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'purchase_order_id' => $poExemptId,
            'store_item_id' => $itemExempt,
            'qty' => 100,
            'cost_paise' => 10000,
            'tax_bps' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $grnExemptId = (string) Str::uuid7();
        DB::table('goods_receipts')->insert([
            'id' => $grnExemptId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'purchase_order_id' => $poExemptId,
            'grn_number' => 'GRN-EXEMPT-01',
            'good_total_paise' => 1000000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('goods_receipt_lines')->insert([
            'id' => (string) Str::uuid7(),
            'goods_receipt_id' => $grnExemptId,
            'store_item_id' => $itemExempt,
            'qty' => 100,
            'cost_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // GRN 2: Line-taxed 12% PO (₹5,000 base + ₹600 GST = ₹5,600, order_tax_paise = 0!)
        $poTaxId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poTaxId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'supplier_id' => $supplierId,
            'number' => 'PO-TAX12-01',
            'status' => 'fully_received',
            'order_tax_paise' => 0,
            'total_paise' => 560000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('purchase_order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'purchase_order_id' => $poTaxId,
            'store_item_id' => $itemTax12,
            'qty' => 10,
            'cost_paise' => 50000,
            'tax_bps' => 1200,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $grnTaxId = (string) Str::uuid7();
        DB::table('goods_receipts')->insert([
            'id' => $grnTaxId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'purchase_order_id' => $poTaxId,
            'grn_number' => 'GRN-TAX12-01',
            'good_total_paise' => 560000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('goods_receipt_lines')->insert([
            'id' => (string) Str::uuid7(),
            'goods_receipt_id' => $grnTaxId,
            'store_item_id' => $itemTax12,
            'qty' => 10,
            'cost_paise' => 50000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Formula-injection customer sale
        $malCustomerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $malCustomerId,
            'tenant_id' => $ws['tenant']->id,
            'name' => "=CMD|' /C calc'!A0",
            'phone_e164' => '+919988776655',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sales')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'counter_id' => $ws['counter_id'],
            'shift_id' => $ws['shift_id'],
            'customer_id' => $malCustomerId,
            'number' => '+INV-INJ-01',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 10000,
            'cgst_paise' => 900,
            'sgst_paise' => 900,
            'total_paise' => 11800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $today = now()->toDateString();
        $zipRes = $this->actAsOwner($ws)
            ->get("/api/v1/reports/gst-audit-pack?from={$today}&to={$today}")
            ->assertOk();

        $zip = new ZipArchive;
        $this->assertTrue($zip->open($zipRes->getFile()->getPathname()) === true);
        $itcCsv = (string) $zip->getFromName('3_Purchase_ITC_Register.csv');
        $gstr1Csv = (string) $zip->getFromName('1_GSTR1_Outward_Supplies.csv');
        $zip->close();

        // Parse 3_Purchase_ITC_Register.csv
        $itcLines = array_values(array_filter(array_map('str_getcsv', explode("\n", trim($itcCsv)))));
        $rowsByGrn = [];
        foreach (array_slice($itcLines, 1) as $row) {
            $rowsByGrn[$row[0]] = $row;
        }

        // Exempt GRN MUST have 0 CGST, 0 SGST, 0 IGST, 0 Claimable ITC!
        $this->assertArrayHasKey('GRN-EXEMPT-01', $rowsByGrn);
        $this->assertEquals(10000.0, (float) $rowsByGrn['GRN-EXEMPT-01'][4]);
        $this->assertEquals(0.0, (float) $rowsByGrn['GRN-EXEMPT-01'][5]);
        $this->assertEquals(0.0, (float) $rowsByGrn['GRN-EXEMPT-01'][6]);
        $this->assertEquals(0.0, (float) $rowsByGrn['GRN-EXEMPT-01'][7]);
        $this->assertEquals(0.0, (float) $rowsByGrn['GRN-EXEMPT-01'][8], 'Exempt GRN must have 0 ITC, never fabricated 18%!');
        $this->assertSame('Exempt / Zero-Rated', $rowsByGrn['GRN-EXEMPT-01'][9]);

        // Line-taxed 12% GRN MUST have exact ₹300 CGST + ₹300 SGST = ₹600 claimable ITC (NOT ₹5,600 invoice total!)
        $this->assertArrayHasKey('GRN-TAX12-01', $rowsByGrn);
        $this->assertEquals(5000.0, (float) $rowsByGrn['GRN-TAX12-01'][4]);
        $this->assertEquals(300.0, (float) $rowsByGrn['GRN-TAX12-01'][5]);
        $this->assertEquals(300.0, (float) $rowsByGrn['GRN-TAX12-01'][6]);
        $this->assertEquals(600.0, (float) $rowsByGrn['GRN-TAX12-01'][8]);
        $this->assertSame('Eligible', $rowsByGrn['GRN-TAX12-01'][9]);

        // Formula injection neutralized with leading apostrophe in BOTH CSVs + /reports/sales?format=csv
        $this->assertStringContainsString("'=SUM(A1:A5) Agro", $itcCsv);
        $this->assertStringContainsString("'=CMD|", $gstr1Csv);
        $this->assertStringContainsString("'+INV-INJ-01", $gstr1Csv);

        $salesCsv = (string) $this->actAsOwner($ws)
            ->get("/api/v1/reports/sales?format=csv&from={$today}&to={$today}")
            ->assertOk()
            ->getContent();
        $this->assertStringContainsString("'+INV-INJ-01", $salesCsv);
    }

    // =========================================================================
    // 7. CRIT-18: Multi-GSTIN / Store-Scoped GSTR-1 & GSTR-3B Line-Level PO ITC
    // =========================================================================

    public function test_gstr1_and_gstr3b_support_multi_gstin_store_scoping_and_line_level_po_itc(): void
    {
        $ws = $this->createWorkspace('multi-gstin', [
            'state' => 'Karnataka',
            'gstin' => '29AABCM1111A1Z5',
        ]);
        $storeA = $ws['store'];

        $storeB = Store::withoutGlobalScope(TenantScope::class)->create([
            'tenant_id' => $ws['tenant']->id,
            'name' => 'Mumbai Branch',
            'code' => 'MUM-01',
            'public_slug' => 'multi-gstin-mumbai',
            'state' => 'Maharashtra',
            'gstin' => '27AABCM2222B1Z9',
            'status' => 'active',
        ]);

        // Sale in Store A (Karnataka): ₹1,000 + ₹180 GST
        $saleAId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleAId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $storeA->id,
            'counter_id' => $ws['counter_id'],
            'shift_id' => $ws['shift_id'],
            'number' => 'INV-KA-01',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 100000,
            'cgst_paise' => 9000,
            'sgst_paise' => 9000,
            'total_paise' => 118000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant']->id,
            'sale_id' => $saleAId,
            'description_snapshot' => 'KA Item',
            'hsn_snapshot' => '8504',
            'qty' => 1,
            'unit_price_paise' => 100000,
            'taxable_paise' => 100000,
            'gst_bps' => 1800,
            'cgst_paise' => 9000,
            'sgst_paise' => 9000,
            'line_total_paise' => 118000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Sale in Store B (Maharashtra): ₹2,000 + ₹240 GST
        $saleBId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleBId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $storeB->id,
            'counter_id' => $ws['counter_id'],
            'shift_id' => $ws['shift_id'],
            'number' => 'INV-MH-01',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 200000,
            'cgst_paise' => 12000,
            'sgst_paise' => 12000,
            'total_paise' => 224000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant']->id,
            'sale_id' => $saleBId,
            'description_snapshot' => 'MH Item',
            'hsn_snapshot' => '2106',
            'qty' => 1,
            'unit_price_paise' => 200000,
            'taxable_paise' => 200000,
            'gst_bps' => 1200,
            'cgst_paise' => 12000,
            'sgst_paise' => 12000,
            'line_total_paise' => 224000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Line-taxed PO/GRN for Store B (order_tax_paise = 0, line tax_bps = 1800 on ₹1,000 = ₹180 ITC!)
        $itemB = $this->createStoreItem($ws, ['store_id' => $storeB->id, 'sku' => 'MH-PUR-1', 'gst_bps' => 1800]);
        $mhSupplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $mhSupplierId,
            'tenant_id' => $ws['tenant']->id,
            'name' => 'Pune Distributors',
            'gstin' => '27AABCP8888F1Z1',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $poBId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poBId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $storeB->id,
            'supplier_id' => $mhSupplierId,
            'number' => 'PO-MH-01',
            'status' => 'fully_received',
            'order_tax_paise' => 0,
            'total_paise' => 118000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('purchase_order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'purchase_order_id' => $poBId,
            'store_item_id' => $itemB,
            'qty' => 10,
            'cost_paise' => 10000,
            'tax_bps' => 1800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $grnBId = (string) Str::uuid7();
        DB::table('goods_receipts')->insert([
            'id' => $grnBId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $storeB->id,
            'purchase_order_id' => $poBId,
            'grn_number' => 'GRN-MH-01',
            'good_total_paise' => 118000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('goods_receipt_lines')->insert([
            'id' => (string) Str::uuid7(),
            'goods_receipt_id' => $grnBId,
            'store_item_id' => $itemB,
            'qty' => 10,
            'cost_paise' => 10000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $month = now()->format('Y-m');
        $service = app(GSTRReportService::class);

        // Store A scoped GSTR-1 contains ONLY Karnataka GSTIN & ₹1,000 taxable
        $gstr1A = $service->generateGSTR1((string) $ws['tenant']->id, $month, (string) $storeA->id);
        $this->assertSame('29AABCM1111A1Z5', $gstr1A['gstin']);
        $this->assertEquals(1000.0, array_sum(array_column($gstr1A['b2cs'], 'txval')));

        // GSTIN-scoped GSTR-3B for Maharashtra contains ONLY Store B's ₹2,000 outward & ₹180 line-level PO ITC!
        $gstr3bB = $service->generateGSTR3B((string) $ws['tenant']->id, $month, null, '27AABCM2222B1Z9');
        $this->assertSame('27AABCM2222B1Z9', $gstr3bB['gstin']);
        $this->assertSame(200000, $gstr3bB['outward_supplies']['3_1_a']['taxable_paise']);
        $this->assertSame(18000, $gstr3bB['eligible_itc']['4_a']['total_paise'], 'GSTR-3B 4A must sum line-level PO/GRN ITC.');
        $this->assertSame(9000, $gstr3bB['eligible_itc']['4_a']['cgst_paise']);
        $this->assertSame(9000, $gstr3bB['eligible_itc']['4_a']['sgst_paise']);
        $this->assertSame(6000, $gstr3bB['net_tax_payable']['total_payable_paise']);
    }

    // =========================================================================
    // 8. CRIT-18: TallyPrime XML Strict Dr == Cr Balance & SalesReport Delegation
    // =========================================================================

    public function test_tally_prime_xml_balances_debits_and_credits_strictly_with_shipping_loyalty_cess_tip_and_sales_format_tally_delegates(): void
    {
        $ws = $this->createWorkspace('tally-balanced');
        $itemId = $this->createStoreItem($ws, ['sku' => 'TLY-1', 'gst_bps' => 1800, 'cess_bps' => 1200]);

        // Sale linked to order with Shipping + Post-Tax Loyalty Redemption + GST Cess + Rider Tip
        // Goods Taxable: 1000.00 + CGST 90.00 + SGST 90.00 + Cess 12.00 + Shipping 50.00 + Tip 10.00 - Loyalty 25.00 = 1227.00
        $linkedOrderId = (string) Str::uuid7();
        DB::table('orders')->insert([
            'id' => $linkedOrderId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'number' => 'ORD-TLY-001',
            'channel' => 'online',
            'status' => 'delivered',
            'fulfillment' => 'delivery',
            'payment_method' => 'upi_qr',
            'payment_status' => 'paid',
            'customer_name' => 'Tally Buyer',
            'customer_phone' => '+919911223344',
            'subtotal_paise' => 100000,
            'delivery_fee_paise' => 5000,
            'tip_paise' => 1000,
            'total_paise' => 122700,
            'address_snapshot' => json_encode(['loyalty_discount_paise' => 2500, 'tip_paise' => 1000, 'tax_paise' => 19200]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'counter_id' => $ws['counter_id'],
            'shift_id' => $ws['shift_id'],
            'order_id' => $linkedOrderId,
            'number' => 'INV-TLY-001',
            'client_uuid' => (string) Str::uuid7(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 100000,
            'discount_paise' => 2500,
            'cgst_paise' => 9000,
            'sgst_paise' => 9000,
            'igst_paise' => 0,
            'cess_paise' => 1200,
            'shipping_paise' => 5000,
            'round_off_paise' => 0,
            'total_paise' => 122700,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant']->id,
            'sale_id' => $saleId,
            'store_item_id' => $itemId,
            'description_snapshot' => 'Tally Goods',
            'hsn_snapshot' => '220210',
            'qty' => 1,
            'unit_price_paise' => 100000,
            'discount_paise' => 0,
            'taxable_paise' => 100000,
            'gst_bps' => 1800,
            'cgst_paise' => 9000,
            'sgst_paise' => 9000,
            'igst_paise' => 0,
            'cess_paise' => 1200,
            'line_total_paise' => 119200,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleId,
            'method' => 'upi_qr',
            'amount_paise' => 122700,
            'change_paise' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Credit Note with Cess
        DB::table('sale_credit_notes')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant']->id,
            'sale_id' => $saleId,
            'number' => 'CN-TLY-001',
            'reason' => 'Partial return',
            'subtotal_paise' => 10000,
            'taxable_paise' => 10000,
            'tax_paise' => 3000,
            'cgst_paise' => 900,
            'sgst_paise' => 900,
            'igst_paise' => 0,
            'cess_paise' => 1200,
            'total_paise' => 13000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Line-taxed Purchase GRN
        $supId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supId,
            'tenant_id' => $ws['tenant']->id,
            'name' => 'Tally Supplier',
            'gstin' => '29AABCT1234F1Z2',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $poId = (string) Str::uuid7();
        DB::table('purchase_orders')->insert([
            'id' => $poId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'supplier_id' => $supId,
            'number' => 'PO-TLY-01',
            'status' => 'fully_received',
            'order_tax_paise' => 0,
            'total_paise' => 59000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('purchase_order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'purchase_order_id' => $poId,
            'store_item_id' => $itemId,
            'qty' => 10,
            'cost_paise' => 5000,
            'tax_bps' => 1800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $grnId = (string) Str::uuid7();
        DB::table('goods_receipts')->insert([
            'id' => $grnId,
            'tenant_id' => $ws['tenant']->id,
            'store_id' => $ws['store']->id,
            'purchase_order_id' => $poId,
            'grn_number' => 'GRN-TLY-01',
            'good_total_paise' => 59000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('goods_receipt_lines')->insert([
            'id' => (string) Str::uuid7(),
            'goods_receipt_id' => $grnId,
            'store_item_id' => $itemId,
            'qty' => 10,
            'cost_paise' => 5000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $today = now()->toDateString();
        $xmlService = app(TallyPrimeXmlService::class)->generateVouchersXml((string) $ws['tenant']->id, $today, $today);
        $this->assertStringContainsString('Shipping Income', $xmlService);
        $this->assertStringContainsString('Loyalty Redemption', $xmlService);
        $this->assertStringContainsString('Output GST Cess', $xmlService);
        $this->assertStringContainsString('Rider Tip Payable', $xmlService);

        // Verify EVERY voucher across Sales, Purchase, Credit Note, Receipt strictly satisfies Dr === Cr!
        $parsed = simplexml_load_string($xmlService);
        $this->assertNotFalse($parsed);
        $vouchers = $parsed->xpath('//VOUCHER');
        $this->assertGreaterThanOrEqual(4, count($vouchers));

        foreach ($vouchers as $v) {
            $vNum = (string) $v->VOUCHERNUMBER;
            $sumPaise = 0;
            foreach ($v->xpath('.//ALLLEDGERENTRIES.LIST/AMOUNT') as $amtNode) {
                $sumPaise += (int) round(((float) (string) $amtNode) * 100);
            }
            $this->assertSame(0, $sumPaise, "Tally voucher {$vNum} MUST satisfy Total Debits === Total Credits (Dr == Cr).");
        }

        // Verify GET /api/v1/reports/sales?format=tally delegates directly to canonical TallyPrimeXmlService
        $delegatedXml = (string) $this->actAsOwner($ws)
            ->get("/api/v1/reports/sales?format=tally&from={$today}&to={$today}")
            ->assertOk()
            ->getContent();
        $this->assertStringContainsString('<TALLYREQUEST>Import Data</TALLYREQUEST>', $delegatedXml);
        $this->assertStringContainsString('Shipping Income', $delegatedXml);
        $this->assertStringContainsString('Loyalty Redemption', $delegatedXml);
        $this->assertStringContainsString('Output GST Cess', $delegatedXml);
    }

    // =========================================================================
    // 9. CRIT-25 & HIGH-11: Org Reports Voided Filter, Dashboard awaiting_payment & FIFO Ordering
    // =========================================================================

    public function test_org_reports_exclude_voided_dashboard_excludes_awaiting_payment_and_fifo_uses_oldest_first_valuation(): void
    {
        $ws = $this->createWorkspace('org-dashboard-fifo');

        // 1. Dashboard MUST exclude 'awaiting_payment' orders (and voided sales)
        DB::table('orders')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ws['tenant']->id,
                'store_id' => $ws['store']->id,
                'number' => 'ORD-UNPAID-01',
                'channel' => 'online',
                'status' => 'awaiting_payment',
                'fulfillment' => 'delivery',
                'payment_method' => 'razorpay',
                'payment_status' => 'unpaid',
                'customer_name' => 'Unpaid Buyer',
                'customer_phone' => '+919900000001',
                'subtotal_paise' => 500000,
                'total_paise' => 500000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ws['tenant']->id,
                'store_id' => $ws['store']->id,
                'number' => 'ORD-PAID-01',
                'channel' => 'online',
                'status' => 'accepted',
                'fulfillment' => 'delivery',
                'payment_method' => 'razorpay',
                'payment_status' => 'captured',
                'customer_name' => 'Paid Buyer',
                'customer_phone' => '+919900000002',
                'subtotal_paise' => 100000,
                'total_paise' => 100000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $dash = $this->actAsOwner($ws)->getJson('/api/v1/reports/dashboard')->assertOk();
        $this->assertSame(100000, (int) $dash->json('data.sales_paise'), 'Dashboard must strictly exclude awaiting_payment orders.');
        $this->assertSame(1, (int) $dash->json('data.bills'));

        // 2. FIFO valuation (ASC oldest-first consumption):
        // Batch 1 (10 @ ₹100) + Batch 2 (10 @ ₹150), 12 sold → 8 remaining MUST value at ₹1,200 (120000p), NOT ₹800 LIFO!
        $fifoItem = $this->createStoreItem($ws, ['sku' => 'FIFO-01', 'name' => 'FIFO Coffee', 'cost_paise' => 12500]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $ws['store']->id,
            'store_item_id' => $fifoItem,
            'on_hand' => 8,
            'reserved' => 0,
            'updated_at' => now(),
        ]);
        DB::table('stock_batches')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ws['tenant']->id,
                'store_item_id' => $fifoItem,
                'batch_number' => 'B-OLD',
                'qty_purchased' => 10,
                'qty_remaining' => 10,
                'cost_paise' => 10000,
                'status' => 'active',
                'created_at' => now()->subDays(10),
                'updated_at' => now()->subDays(10),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ws['tenant']->id,
                'store_item_id' => $fifoItem,
                'batch_number' => 'B-NEW',
                'qty_purchased' => 10,
                'qty_remaining' => 10,
                'cost_paise' => 15000,
                'status' => 'active',
                'created_at' => now()->subDays(2),
                'updated_at' => now()->subDays(2),
            ],
        ]);

        $stockFifo = $this->actAsOwner($ws)->getJson('/api/v1/reports/stock?valuation=fifo')->assertOk();
        $this->assertSame('fifo', $stockFifo->json('data.valuation_method'));
        $this->assertSame(120000, (int) $stockFifo->json('data.total_paise'), 'FIFO must consume oldest batch first so 8 remaining units value at ₹1,200.');

        // 3. Organization reports & overview MUST exclude 'voided' sales
        $org = app(CreateTenant::class)->handle([
            'business_name' => 'Metro Mall Org',
            'legal_name' => 'Metro Mall Org Pvt Ltd',
            'slug' => 'metro-mall-org',
            'owner_name' => 'Org Admin',
            'email' => 'orgadmin@selfx.test',
            'password' => 'SecretPass@123',
            'plan_code' => 'org-starter',
            'kind' => 'organization',
        ], null)->fresh();
        $orgOwner = User::query()->where('email', 'orgadmin@selfx.test')->firstOrFail();
        $orgOwner->update(['must_change_password' => false]);

        // Attach $ws['tenant'] as member of $org
        DB::table('tenants')->where('id', $ws['tenant']->id)->update(['organization_id' => $org->id]);

        // Insert 1 completed sale (₹1,000) + 1 'voided' sale (₹9,999) for member tenant
        DB::table('sales')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ws['tenant']->id,
                'store_id' => $ws['store']->id,
                'counter_id' => $ws['counter_id'],
                'shift_id' => $ws['shift_id'],
                'number' => 'ORG-OK-01',
                'client_uuid' => (string) Str::uuid7(),
                'status' => 'completed',
                'gst_pricing_mode' => 'exclusive',
                'subtotal_paise' => 100000,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'total_paise' => 100000,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $ws['tenant']->id,
                'store_id' => $ws['store']->id,
                'counter_id' => $ws['counter_id'],
                'shift_id' => $ws['shift_id'],
                'number' => 'ORG-VOIDED-01',
                'client_uuid' => (string) Str::uuid7(),
                'status' => 'voided',
                'gst_pricing_mode' => 'exclusive',
                'subtotal_paise' => 999900,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'total_paise' => 999900,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $orgSession = $this->actingAs($orgOwner)->withSession(['tenant_id' => (string) $org->id]);

        $orgOverviewReport = $orgSession->getJson('/api/v1/organization/reports/overview')->assertOk();
        $this->assertSame(100000, (int) $orgOverviewReport->json('data.kpis.gross_revenue_paise'), 'Org overview report must exclude voided sales.');
        $this->assertSame(1, (int) $orgOverviewReport->json('data.kpis.total_orders'));

        $orgTaxReport = $orgSession->getJson('/api/v1/organization/reports/tax-billing')->assertOk();
        $this->assertSame(100000, (int) $orgTaxReport->json('data.totals.total_paise'));

        $orgOverview = $orgSession->getJson('/api/v1/organization/overview')->assertOk();
        $this->assertSame(100000, (int) $orgOverview->json('data.kpis.today_revenue_paise'), 'TenantController::organizationOverview must exclude voided sales.');
        $this->assertSame(1, (int) $orgOverview->json('data.kpis.today_orders'));
    }

    // =========================================================================
    // 10. CRIT-25: AiUsageMeter Atomic Credit Limit Enforcement & Unlimited Plan
    // =========================================================================

    public function test_ai_usage_meter_atomic_credit_enforcement_prevents_toctou_bypass_and_handles_unlimited_plan(): void
    {
        $ws = $this->createWorkspace('ai-atomic-quota');
        $tenantId = (string) $ws['tenant']->id;

        // Clear any plan-level override/sub so credits_per_store = 5 applies deterministically
        DB::table('subscriptions')->where('tenant_id', $tenantId)->delete();

        AiConfigStore::update([
            'ai_enabled' => true,
            'credits_per_store' => 5,
            'per_tenant_daily_limit' => 50,
        ]);

        $this->assertSame(5, AiUsageMeter::creditsRemaining($tenantId));

        // Simulate 10 concurrent in-flight quota checks requesting 5 credits BEFORE any record() runs
        $allowedCount = 0;
        $blockedCount = 0;
        $winningReservationId = null;

        for ($i = 0; $i < 10; $i++) {
            $res = AiUsageMeter::checkTenantQuota($tenantId, 'ai_assistant', 5);
            if (! empty($res['allowed'])) {
                $allowedCount++;
                $winningReservationId = $res['reservation_id'] ?? null;
            } else {
                $blockedCount++;
                $this->assertSame('ai.credits_exhausted', $res['code'] ?? null);
            }
        }

        $this->assertSame(1, $allowedCount, 'Atomic reservation MUST allow strictly 1 request when remaining credits === requested credits.');
        $this->assertSame(9, $blockedCount, 'Remaining 9 concurrent requests MUST be blocked with ai.credits_exhausted.');
        $this->assertNotNull($winningReservationId);
        $this->assertSame(0, AiUsageMeter::creditsRemaining($tenantId));

        // Finalize the winning reservation via record() -> promotes in-place without double-charging
        AiUsageMeter::record([
            'tenant_id' => $tenantId,
            'feature' => 'ai_assistant',
            'provider' => 'gemini',
            'model' => 'gemini-2.0-flash',
            'input_tokens' => 100,
            'output_tokens' => 50,
            'credits_charged' => 5,
            'status' => 'ok',
            'reservation_id' => $winningReservationId,
        ]);

        $this->assertSame(0, AiUsageMeter::creditsRemaining($tenantId));
        $summary = AiUsageMeter::platformSummary(30);
        $this->assertSame(1, $summary['total_requests']);
        $this->assertSame(5, $summary['total_credits']);

        // Unlimited plan (-1) must report 999999 remaining credits (never 0!)
        AiConfigStore::update([
            'ai_enabled' => true,
            'credits_per_store' => -1,
        ]);
        $this->assertSame(999999, AiUsageMeter::creditsRemaining($tenantId));
    }
}
