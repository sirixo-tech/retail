<?php

namespace App\Modules\Printing\Services;

use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Printing\Drivers\EscposDriver;
use App\Modules\Printing\Enums\DocumentKind;
use App\Modules\Printing\Enums\PrintJobStatus;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Models\PrintJob;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Warehouse\Services\WarehouseRoutingService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Throwable;

/**
 * Unified Receipt & Packing Slip Dispatch Engine across POS, Online Store/Warehouse, and Kiosk channels.
 * Supports multi-width ESC/POS tables (56/58/80/112mm + A4), per-channel paper width & template styles,
 * same-printer atomic multi-copy batching, warehouse policy inheritance, and instant wake signals.
 */
class ReceiptDispatch
{
    public const MAX_COMBINED_RASTER_BATCH_BYTES = 3800;

    public const DEFAULT_JOB_TTL_MINUTES = 15;

    public const MAX_JOB_TTL_MINUTES = 1440;

    /**
     * Resolve the store's print job expiry TTL in minutes (`settings.printer.job_ttl_minutes`).
     * Defaults to 15 minutes; `0` disables expiry (never expires); clamped to `0..1440`.
     */
    public static function resolveJobTtlMinutes(?Store $store): int
    {
        if (! $store) {
            return self::DEFAULT_JOB_TTL_MINUTES;
        }
        $settings = is_array($store->settings) ? $store->settings : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
        if (
            ! array_key_exists('job_ttl_minutes', $printerCfg)
            || $printerCfg['job_ttl_minutes'] === null
            || $printerCfg['job_ttl_minutes'] === ''
        ) {
            return self::DEFAULT_JOB_TTL_MINUTES;
        }

        return max(0, min(self::MAX_JOB_TTL_MINUTES, (int) $printerCfg['job_ttl_minutes']));
    }

    /**
     * Compute the `expires_at` timestamp for a newly queued or reprinted PrintJob,
     * or `null` when `job_ttl_minutes === 0` (never expires).
     */
    public static function resolveJobExpiresAt(?Store $store, ?Carbon $from = null): ?Carbon
    {
        $ttlMinutes = self::resolveJobTtlMinutes($store);
        if ($ttlMinutes <= 0) {
            return null;
        }

        return ($from ? $from->copy() : now())->addMinutes($ttlMinutes);
    }

    public static function containsRasterLogo(string $rawEscposBytes): bool
    {
        return str_contains($rawEscposBytes, "\x1D\x76\x30")
            || str_contains($rawEscposBytes, "\x1B\x2A\x21");
    }

    public function __construct(
        private TemplateCompiler $compiler,
        private TenantContext $tenantContext,
        private WarehouseRoutingService $warehouseRouting,
        private ?UpiVpaResolver $upiVpaResolver = null,
    ) {}

    /**
     * Broadcast an instant wake timestamp so long-polling Print Agents wake in <150ms.
     */
    public static function notifyStoreQueue(string $storeId): void
    {
        if ($storeId === '') {
            return;
        }
        try {
            Cache::put("print_jobs_wake:{$storeId}", microtime(true), 60);
        } catch (Throwable) {
            // Cache failure must never interrupt print job persistence
        }
    }

    /**
     * Normalize a paper width setting (`56`, `58mm`, `80mm`, `112mm`, `A4`, `210`, `default`) into mm or null.
     */
    public static function parsePaperWidthMm(mixed $raw): ?int
    {
        if ($raw === null) {
            return null;
        }
        $str = strtolower(trim((string) $raw));
        if ($str === '' || $str === 'default' || $str === 'inherit' || $str === 'auto') {
            return null;
        }
        if (str_contains($str, 'a4') || $str === '210' || $str === '210mm') {
            return 210;
        }
        if (str_contains($str, '112')) {
            return 112;
        }
        if (str_contains($str, '56')) {
            return 56;
        }
        if (str_contains($str, '58')) {
            return 58;
        }
        if (str_contains($str, '80')) {
            return 80;
        }

        $digits = preg_replace('/[^0-9]/', '', $str) ?? '';
        if ($digits !== '' && is_numeric($digits)) {
            $n = (int) $digits;
            if ($n >= 200) {
                return 210;
            }
            if ($n >= 100) {
                return 112;
            }
            if ($n <= 56 && $n > 0) {
                return 56;
            }
            if ($n <= 60 && $n > 0) {
                return 58;
            }
            if ($n > 0) {
                return 80;
            }
        }

        return null;
    }

    public function forSale(string $saleId, string $storeId, bool $skipCustomerReceipt = false): void
    {
        $this->forSaleCopy($saleId, $storeId, 'all', false, null, $skipCustomerReceipt, 'pos_sale');
    }

    /**
     * @return list<PrintJob>
     */
    public function forSaleCopy(
        string $saleId,
        string $storeId,
        string $copyMode = 'store_copy',
        bool $force = false,
        ?string $departmentId = null,
        bool $skipCustomerReceipt = false,
        string $triggerSource = 'pos_sale',
        ?string $overridePrinterId = null,
        ?bool $overrideDrawer = null,
        ?string $overrideCut = null
    ): array {
        $store = Store::query()->withoutGlobalScopes()->find($storeId);
        if (! $store) {
            return [];
        }
        if (! $force && ! $this->hasPrintableSetup($store, 'pos')) {
            return [];
        }

        $sale = DB::table('sales')->where('id', $saleId)->where('store_id', $storeId)->first();
        if (! $sale) {
            return [];
        }
        $lines = DB::table('sale_lines')->where('sale_id', $saleId)->get();
        $context = $this->saleContext($sale, $lines, $store);

        if ($triggerSource === 'manual_reprint') {
            $context = $this->applyDuplicateWatermark($context);
        }

        return $this->queueCopies(
            store: $store,
            brandStore: $store,
            channel: 'pos',
            context: $context,
            saleId: $saleId,
            orderId: null,
            lines: $lines,
            copyMode: $copyMode,
            force: $force,
            counterId: $sale->counter_id ?? null,
            departmentId: $departmentId,
            skipCustomerReceipt: $skipCustomerReceipt,
            triggerSource: $triggerSource,
            handoverOptions: [],
            overridePrinterId: $overridePrinterId,
            overrideDrawer: $overrideDrawer,
            overrideCut: $overrideCut,
        );
    }

    public function forOrder(Store $store, string $orderId, string $channel, ?Store $brandStore = null): void
    {
        $this->forOrderCopy($store, $orderId, $channel, 'all', false, null, $brandStore, 'order_placed', []);
    }

    /**
     * @param  array<string, mixed>  $handoverOptions
     * @return list<PrintJob>
     */
    public function forOrderCopy(
        Store $store,
        string $orderId,
        string $channel = 'online',
        string $copyMode = 'store_copy',
        bool $force = false,
        ?string $departmentId = null,
        ?Store $brandStore = null,
        string $trigger = 'order_placed',
        array $handoverOptions = [],
        ?string $overridePrinterId = null,
        ?bool $overrideDrawer = null,
        ?string $overrideCut = null
    ): array {
        // Match orders where this location is EITHER the selling store OR the allocated fulfilling warehouse.
        $order = DB::table('orders')
            ->where('id', $orderId)
            ->where(function ($q) use ($store): void {
                $q->where('store_id', $store->id)
                    ->orWhere('allocated_store_id', $store->id);
            })
            ->first();
        if (! $order) {
            return [];
        }

        if (! $force && $channel === 'online' && in_array((string) $order->payment_method, ['razorpay', 'phonepe', 'paytm', 'stripe'], true) && ! in_array((string) $order->payment_status, ['paid', 'captured'], true)) {
            return [];
        }

        // Resolve customer-facing Retail Store branding when order is dispatched from a Warehouse.
        if (! $brandStore) {
            if ((string) $order->store_id !== (string) $store->id) {
                $brandStore = Store::query()->withoutGlobalScopes()->find($order->store_id) ?? $store;
            } else {
                $brandStore = $store;
            }
        }

        if (! $force && ! $this->hasPrintableSetup($store, $channel, $brandStore)) {
            return [];
        }

        $lines = DB::table('order_lines')->where('order_id', $orderId)->get();
        $context = $this->orderContext($order, $lines, $store, $brandStore, $channel);

        if ($trigger === 'manual_reprint') {
            $context = $this->applyDuplicateWatermark($context);
        }

        return $this->queueCopies(
            store: $store,
            brandStore: $brandStore,
            channel: $channel,
            context: $context,
            saleId: null,
            orderId: $orderId,
            lines: $lines,
            copyMode: $copyMode,
            force: $force,
            counterId: $order->terminal_id ?? null,
            departmentId: $departmentId,
            skipCustomerReceipt: false,
            triggerSource: $trigger,
            handoverOptions: $handoverOptions,
            overridePrinterId: $overridePrinterId,
            overrideDrawer: $overrideDrawer,
            overrideCut: $overrideCut,
        );
    }

    /**
     * Compile and queue a real test receipt using the store's live /printer-setup blocks,
     * logo, brand name, resolved paper width, barcode, UPI QR, and local store timezone.
     */
    public function forTestPrint(Printer $printer, Store $store): PrintJob
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
        $posChannel = is_array($printerCfg['channels']['pos'] ?? null) ? $printerCfg['channels']['pos'] : [];

        $blocks = is_array($printerCfg['blocks'] ?? null) && $printerCfg['blocks'] !== []
            ? $printerCfg['blocks']
            : $this->defaultCustomerBlocks();

        $sampleItems = [
            [
                'name' => 'Test Item - Fresh Bread',
                'qty' => '2',
                'unit_price_paise' => 4500,
                'rate' => $this->money(4500),
                'amount_paise' => 9000,
                'amount' => $this->money(9000),
                'sku' => 'TEST-1001',
                'hsn' => '1905',
            ],
            [
                'name' => 'Organic Whole Milk 1L',
                'qty' => '1',
                'unit_price_paise' => 6500,
                'rate' => $this->money(6500),
                'amount_paise' => 6500,
                'amount' => $this->money(6500),
                'sku' => 'TEST-1002',
                'hsn' => '0401',
            ],
        ];

        $testNumber = 'TEST-'.now(OrderNumberGenerator::resolveStoreTimezone($store))->format('Ymd').'-0001';
        $localWhen = OrderNumberGenerator::formatStoreTimestamp($store, now());

        $context = $this->baseContext(
            dispatchStore: $store,
            brandStore: $store,
            channel: 'POS',
            copyTitle: 'TEST PRINT RECEIPT',
            number: $testNumber,
            items: $sampleItems,
            total: 15500,
            subtotal: 14762,
            discount: 0,
            when: $localWhen,
            qr: $testNumber,
            token: '1',
            customer: 'Walk-in Test Customer',
            payment: 'Payment: CASH Rs.200.00 | Change: Rs.45.00',
            extra: [
                'register_cashier_line' => 'TEST PRINT | Printer: '.$printer->name,
                'gst_breakup_text' => 'GST 5.0%: Taxbl '.$this->money(14762).' CGST '.$this->money(369).' SGST '.$this->money(369),
                'items_qty_summary_line' => 'Items: 2 | Total Qty: 3',
                'savings_highlight_line' => '',
            ],
        );

        $planned = $this->compileSlip(
            store: $store,
            brandStore: $store,
            purpose: 'test',
            blocks: $blocks,
            context: $context,
            printerModel: $printer,
            cut: 'partial',
            channel: 'pos',
            channelConfig: $posChannel,
            isStoreCopy: false,
            extraMeta: [
                'test_print' => true,
            ],
        );

        return $this->persistPrintJob(
            store: $store,
            purpose: 'test',
            plan: $planned['plan'],
            printerId: (string) $printer->id,
            saleId: null,
            orderId: null,
            departmentId: null,
            drawer: false,
            cut: 'partial',
            sequence: 1,
            triggerSource: 'test_print',
        );
    }

    /**
     * Dispatch a Credit Note / Refund Slip on POS Counter Return or manual Return reprint.
     * Auto-print is ON by default (`channels.pos.auto_print_return ?? true`).
     *
     * @param  array<string, mixed>  $returnPayload
     * @return list<PrintJob>
     */
    public function forReturn(string $storeId, array $returnPayload, bool $force = false): array
    {
        $store = Store::query()->withoutGlobalScopes()->find($storeId);
        if (! $store) {
            return [];
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
        $posChannel = is_array($printerCfg['channels']['pos'] ?? null) ? $printerCfg['channels']['pos'] : [];

        $autoPrintReturn = array_key_exists('auto_print_return', $posChannel)
            ? (bool) $posChannel['auto_print_return']
            : true;
        if (! $force && ! $autoPrintReturn) {
            return [];
        }
        if (! $force && ! $this->hasPrintableSetup($store, 'pos')) {
            return [];
        }

        $items = [];
        foreach ((array) ($returnPayload['lines'] ?? []) as $line) {
            if (! is_array($line)) {
                continue;
            }
            $qtyNum = (float) ($line['qty'] ?? 1);
            $qty = $this->formatQty($qtyNum);
            $name = (string) ($line['name'] ?? 'Returned Item');
            $amtPaise = (int) ($line['total_paise'] ?? $line['refund_paise'] ?? 0);
            $unitPaise = $qtyNum > 0 ? (int) round($amtPaise / $qtyNum) : $amtPaise;
            $items[] = [
                'name' => $name,
                'qty' => $qty,
                'unit_price_paise' => $unitPaise,
                'rate' => $this->money($unitPaise),
                'amount_paise' => $amtPaise,
                'amount' => $this->money($amtPaise),
                'sku' => (string) ($line['sku'] ?? ''),
                'hsn' => (string) ($line['hsn'] ?? ''),
            ];
        }

        $totalPaise = (int) ($returnPayload['total_paise'] ?? $returnPayload['refund_paise'] ?? 0);
        $cnNumber = (string) ($returnPayload['credit_note_number'] ?? $returnPayload['number'] ?? $returnPayload['return_number'] ?? 'CN');
        $origNumber = (string) ($returnPayload['sale_number'] ?? $returnPayload['order_number'] ?? '');
        $reason = trim((string) ($returnPayload['reason'] ?? 'Customer return'));
        $refundMode = strtoupper(str_replace('_', ' ', (string) ($returnPayload['refund_mode'] ?? 'REFUND')));
        $customerLine = trim((string) ($returnPayload['customer_name'] ?? '').' '.(string) ($returnPayload['customer_phone'] ?? ''));
        $localWhen = OrderNumberGenerator::formatStoreTimestamp($store, $returnPayload['created_at'] ?? now());

        $retCgst = (int) ($returnPayload['cgst_paise'] ?? 0);
        $retSgst = (int) ($returnPayload['sgst_paise'] ?? 0);
        $retIgst = (int) ($returnPayload['igst_paise'] ?? 0);
        $retCess = (int) ($returnPayload['cess_paise'] ?? 0);
        $retTaxable = (int) ($returnPayload['taxable_paise'] ?? 0);
        $retTaxTotal = (int) ($returnPayload['tax_paise'] ?? ($retCgst + $retSgst + $retIgst + $retCess));
        $retGstParts = [];
        if ($retTaxable > 0 && ($retTaxTotal > 0 || $retCgst > 0 || $retSgst > 0 || $retIgst > 0 || $retCess > 0)) {
            $retGstParts[] = 'Taxbl '.$this->money($retTaxable);
        }
        if ($retIgst > 0) {
            $retGstParts[] = 'IGST '.$this->money($retIgst);
        } else {
            if ($retCgst > 0) {
                $retGstParts[] = 'CGST '.$this->money($retCgst);
            }
            if ($retSgst > 0) {
                $retGstParts[] = 'SGST '.$this->money($retSgst);
            }
        }
        if ($retCess > 0) {
            $retGstParts[] = 'Cess '.$this->money($retCess);
        }
        $retGstBreakup = $retGstParts !== []
            ? 'GST Reversal: '.implode(' | ', $retGstParts)
            : ($retTaxTotal > 0 ? 'GST Reversal: '.$this->money($retTaxTotal) : '');

        $context = $this->baseContext(
            dispatchStore: $store,
            brandStore: $store,
            channel: 'POS',
            copyTitle: '*** CREDIT NOTE / REFUND ***',
            number: $cnNumber,
            items: $items,
            total: $totalPaise,
            subtotal: $retTaxable > 0 ? $retTaxable : $totalPaise,
            discount: 0,
            when: $localWhen,
            qr: $cnNumber,
            token: $origNumber !== '' ? 'Ref '.$origNumber : '',
            customer: $customerLine,
            payment: 'Refund Mode: '.$refundMode,
            extra: [
                '_force_show_token_meta' => $origNumber !== '',
                'register_cashier_line' => trim('POS RETURN'.($origNumber !== '' ? ' | Orig Bill: '.$origNumber : '').(! empty($returnPayload['staff_name']) ? ' | By: '.$returnPayload['staff_name'] : '')),
                'subtotal_discounts_text' => 'Reason: '.$reason,
                'gst_breakup_text' => $retGstBreakup,
            ],
        );

        $blocks = [
            ['id' => 'store_identity', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'store_contact', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
            ['id' => 'tax_licences', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
            ['id' => 'invoice_banner', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'M'],
            ['id' => 'invoice_meta', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'register_cashier', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'customer_info', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'line_items', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'subtotal_discounts', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'gst_breakup', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'grand_total', 'enabled' => true, 'align' => 'right', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'payment_tender', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'footer_policy', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
        ];

        $defaultBranchPrinter = $this->defaultBranchPrinterId($store->id);
        $targetPrinter = $this->resolveCustomerReceiptPrinter(
            $store->id,
            $returnPayload['counter_id'] ?? null,
            $posChannel['customer_printer_id'] ?? null,
            $defaultBranchPrinter
        );
        $cut = (($posChannel['cut_style'] ?? 'partial_then_full') === 'partial') ? 'partial' : 'full';

        $job = $this->enqueueSingle(
            store: $store,
            brandStore: $store,
            purpose: 'credit_note',
            blocks: $blocks,
            context: $context,
            printerId: $targetPrinter,
            saleId: ! empty($returnPayload['sale_id']) ? (string) $returnPayload['sale_id'] : null,
            orderId: ! empty($returnPayload['order_id']) ? (string) $returnPayload['order_id'] : null,
            drawer: false,
            cut: $cut,
            force: true,
            departmentId: null,
            departmentName: null,
            extraMeta: [
                'credit_note_id' => $returnPayload['credit_note_id'] ?? $returnPayload['id'] ?? null,
                'credit_note_number' => $cnNumber,
                'reason' => $reason,
            ],
            sequence: 1,
            triggerSource: (string) ($returnPayload['trigger_source'] ?? 'pos_return'),
            allowDrawerOnStoreCopy: false,
            channel: 'pos',
            channelConfig: $posChannel,
            isStoreCopy: false,
        );

        return $job ? [$job] : [];
    }

    /**
     * Dispatch a Shift Close Z-Report thermal receipt.
     * Auto-print is ON by default (`channels.pos.auto_print_shift_z ?? true`).
     *
     * @param  array<string, mixed>  $shiftPayload
     * @return list<PrintJob>
     */
    public function forShiftClose(string $storeId, array $shiftPayload, bool $force = false): array
    {
        $store = Store::query()->withoutGlobalScopes()->find($storeId);
        if (! $store) {
            return [];
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
        $posChannel = is_array($printerCfg['channels']['pos'] ?? null) ? $printerCfg['channels']['pos'] : [];

        $autoPrintShiftZ = array_key_exists('auto_print_shift_z', $posChannel)
            ? (bool) $posChannel['auto_print_shift_z']
            : true;
        if (! $force && ! $autoPrintShiftZ) {
            return [];
        }
        if (! $force && ! $this->hasPrintableSetup($store, 'pos')) {
            return [];
        }

        $opening = (int) ($shiftPayload['opening_cash_paise'] ?? 0);
        $cashSales = (int) ($shiftPayload['cash_sales_paise'] ?? 0);
        $paidIn = (int) ($shiftPayload['paid_in_paise'] ?? 0);
        $paidOut = (int) ($shiftPayload['paid_out_paise'] ?? 0);
        $expected = (int) ($shiftPayload['expected_cash_paise'] ?? 0);
        $actual = (int) ($shiftPayload['actual_cash_paise'] ?? 0);
        $diff = (int) ($shiftPayload['difference_paise'] ?? ($actual - $expected));
        $totalSales = (int) ($shiftPayload['sales_this_shift_paise'] ?? $cashSales);

        $linesText = [
            'Opening Float:     '.$this->money($opening),
            'Cash Sales:        '.$this->money($cashSales),
            'Cash Paid In:      '.$this->money($paidIn),
            'Cash Paid Out:     '.$this->money($paidOut),
            'Expected Cash:     '.$this->money($expected),
            'Counted Cash:      '.$this->money($actual),
            'Variance:          '.($diff < 0 ? '-' : ($diff > 0 ? '+' : '')).$this->money(abs($diff)),
        ];

        $byMethod = is_array($shiftPayload['by_payment_method'] ?? null) ? $shiftPayload['by_payment_method'] : [];
        if ($byMethod !== []) {
            $linesText[] = '--- Payment Modes ---';
            foreach ($byMethod as $pm) {
                if (! is_array($pm)) {
                    continue;
                }
                $label = strtoupper((string) ($pm['label'] ?? $pm['method'] ?? 'OTHER'));
                $cnt = (int) ($pm['count'] ?? 0);
                $amt = (int) ($pm['amount_paise'] ?? 0);
                $linesText[] = "{$label} ({$cnt}): ".$this->money($amt);
            }
        }

        $shiftShortId = substr((string) ($shiftPayload['id'] ?? 'SHIFT'), 0, 8);
        $cashierName = (string) ($shiftPayload['cashier_name'] ?? $shiftPayload['opened_by_name'] ?? 'Staff');
        $closedWhen = OrderNumberGenerator::formatStoreTimestamp($store, $shiftPayload['closed_at'] ?? now());
        $openedWhen = ! empty($shiftPayload['opened_at'])
            ? OrderNumberGenerator::formatStoreTimestamp($store, $shiftPayload['opened_at'])
            : '-';

        $context = $this->baseContext(
            dispatchStore: $store,
            brandStore: $store,
            channel: 'POS',
            copyTitle: '*** SHIFT CLOSE Z-REPORT ***',
            number: 'Z-'.strtoupper($shiftShortId),
            items: [],
            total: $totalSales,
            subtotal: $totalSales,
            discount: (int) ($shiftPayload['discount_paise'] ?? 0),
            when: $closedWhen,
            qr: '',
            token: 'Orders: '.(int) ($shiftPayload['paid_orders_count'] ?? 0),
            customer: '',
            payment: 'Cashier: '.$cashierName,
            extra: [
                '_force_show_token_meta' => true,
                '_preserve_items_text' => true,
                'items_text' => implode("\n", $linesText),
                'register_cashier_line' => 'Shift: '.$shiftShortId.' | Opened: '.$openedWhen,
                'subtotal_discounts_text' => 'Refunds: '.(int) ($shiftPayload['refunds_count'] ?? 0).' ('.$this->money((int) ($shiftPayload['refunds_paise'] ?? 0)).')',
            ],
        );

        $blocks = [
            ['id' => 'store_identity', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'invoice_banner', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'M'],
            ['id' => 'invoice_meta', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'register_cashier', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'line_items', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'subtotal_discounts', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'grand_total', 'enabled' => true, 'align' => 'right', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'payment_tender', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
        ];

        $defaultBranchPrinter = $this->defaultBranchPrinterId($store->id);
        $targetPrinter = $this->resolveCustomerReceiptPrinter(
            $store->id,
            $shiftPayload['counter_id'] ?? null,
            $posChannel['customer_printer_id'] ?? null,
            $defaultBranchPrinter
        );
        $cut = (($posChannel['cut_style'] ?? 'partial_then_full') === 'partial') ? 'partial' : 'full';

        $job = $this->enqueueSingle(
            store: $store,
            brandStore: $store,
            purpose: 'shift_report',
            blocks: $blocks,
            context: $context,
            printerId: $targetPrinter,
            saleId: null,
            orderId: null,
            drawer: false,
            cut: $cut,
            force: true,
            departmentId: null,
            departmentName: null,
            extraMeta: [
                'shift_id' => $shiftPayload['id'] ?? null,
                'report_type' => 'z_report',
            ],
            sequence: 1,
            triggerSource: 'shift_close',
            allowDrawerOnStoreCopy: false,
            channel: 'pos',
            channelConfig: $posChannel,
            isStoreCopy: false,
        );

        return $job ? [$job] : [];
    }

    /**
     * Dispatch a Void Confirmation Slip.
     * Auto-print is OFF by default (`channels.pos.auto_print_void ?? false`).
     *
     * @param  array<string, mixed>  $voidPayload
     * @return list<PrintJob>
     */
    public function forVoid(string $storeId, array $voidPayload, bool $force = false): array
    {
        $store = Store::query()->withoutGlobalScopes()->find($storeId);
        if (! $store) {
            return [];
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
        $posChannel = is_array($printerCfg['channels']['pos'] ?? null) ? $printerCfg['channels']['pos'] : [];

        $autoPrintVoid = array_key_exists('auto_print_void', $posChannel)
            ? (bool) $posChannel['auto_print_void']
            : false;
        if (! $force && ! $autoPrintVoid) {
            return [];
        }
        if (! $force && ! $this->hasPrintableSetup($store, 'pos')) {
            return [];
        }

        $saleNumber = (string) ($voidPayload['sale_number'] ?? $voidPayload['number'] ?? 'BILL');
        $reason = trim((string) ($voidPayload['reason'] ?? 'Voided at POS'));
        $staff = (string) ($voidPayload['staff_name'] ?? 'Supervisor');
        $totalPaise = (int) ($voidPayload['total_paise'] ?? 0);
        $localWhen = OrderNumberGenerator::formatStoreTimestamp($store, $voidPayload['voided_at'] ?? now());

        $context = $this->baseContext(
            dispatchStore: $store,
            brandStore: $store,
            channel: 'POS',
            copyTitle: '*** VOID RECEIPT ***',
            number: $saleNumber,
            items: [],
            total: $totalPaise,
            subtotal: $totalPaise,
            discount: 0,
            when: $localWhen,
            qr: '',
            token: 'VOIDED',
            customer: '',
            payment: 'Approved By: '.$staff,
            extra: [
                '_force_show_token_meta' => true,
                '_preserve_items_text' => true,
                'items_text' => "Original Bill: {$saleNumber}\nAmount Reversed: ".$this->money($totalPaise)."\nReason: {$reason}",
                'register_cashier_line' => 'POS VOID AUDIT SLIP',
            ],
        );

        $blocks = [
            ['id' => 'store_identity', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'invoice_banner', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'M'],
            ['id' => 'invoice_meta', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'register_cashier', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'line_items', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'grand_total', 'enabled' => true, 'align' => 'right', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'payment_tender', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
        ];

        $defaultBranchPrinter = $this->defaultBranchPrinterId($store->id);
        $targetPrinter = $this->resolveCustomerReceiptPrinter(
            $store->id,
            $voidPayload['counter_id'] ?? null,
            $posChannel['customer_printer_id'] ?? null,
            $defaultBranchPrinter
        );
        $cut = (($posChannel['cut_style'] ?? 'partial_then_full') === 'partial') ? 'partial' : 'full';

        $job = $this->enqueueSingle(
            store: $store,
            brandStore: $store,
            purpose: 'void_slip',
            blocks: $blocks,
            context: $context,
            printerId: $targetPrinter,
            saleId: ! empty($voidPayload['sale_id']) ? (string) $voidPayload['sale_id'] : null,
            orderId: null,
            drawer: false,
            cut: $cut,
            force: true,
            departmentId: null,
            departmentName: null,
            extraMeta: [
                'void_reason' => $reason,
                'approved_by' => $staff,
            ],
            sequence: 1,
            triggerSource: 'pos_void',
            allowDrawerOnStoreCopy: false,
            channel: 'pos',
            channelConfig: $posChannel,
            isStoreCopy: false,
        );

        return $job ? [$job] : [];
    }

    /**
     * Collect all planned slips for a dispatch, compile each with its resolved hardware/channel settings,
     * and atomically batch multiple ESC/POS copies targeting the EXACT SAME printer into ONE `print_jobs` row
     * while keeping different printers as separate rows for parallel execution.
     *
     * @param  Collection<int, object>  $lines
     * @param  array<string, mixed>  $context
     * @param  array<string, mixed>  $handoverOptions
     * @return list<PrintJob>
     */
    private function queueCopies(
        Store $store,
        Store $brandStore,
        string $channel,
        array $context,
        ?string $saleId,
        ?string $orderId,
        $lines,
        string $copyMode = 'all',
        bool $force = false,
        ?string $counterId = null,
        ?string $departmentId = null,
        bool $skipCustomerReceipt = false,
        string $triggerSource = 'order_placed',
        array $handoverOptions = [],
        ?string $overridePrinterId = null,
        ?bool $overrideDrawer = null,
        ?string $overrideCut = null
    ): array {
        $settings = is_array($store->settings) ? $store->settings : [];
        $printer = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
        $brandSettings = is_array($brandStore->settings) ? $brandStore->settings : [];
        $brandPrinter = is_array($brandSettings['printer'] ?? null) ? $brandSettings['printer'] : [];

        // Warehouse B inherits Store A's `channels.online` policy when Warehouse B hasn't customized `channels.online`
        // (stripping Store A's printer IDs so routing stays strictly on Warehouse B's printers & departments!).
        $rawChannelCfg = is_array($printer['channels'][$channel] ?? null) ? $printer['channels'][$channel] : [];
        $isWarehouseDispatch = (string) $brandStore->id !== (string) $store->id;
        if ($isWarehouseDispatch && $channel === 'online' && $rawChannelCfg === [] && is_array($brandPrinter['channels']['online'] ?? null) && $brandPrinter['channels']['online'] !== []) {
            $inherited = $brandPrinter['channels']['online'];
            unset($inherited['customer_printer_id'], $inherited['counter_printer_id']);
            $channelConfig = $inherited;
        } else {
            $channelConfig = $rawChannelCfg;
        }

        if (! $force && array_key_exists('enabled', $channelConfig) && $channelConfig['enabled'] === false) {
            return [];
        }
        if (! $force && array_key_exists('auto_print', $channelConfig) && $channelConfig['auto_print'] !== null && ! (bool) $channelConfig['auto_print']) {
            return [];
        }

        // Strict Kiosk 2-Stage Rule:
        // Decouple `auto_counter_on_order` (default FALSE) from `validation_receipt_on_scan` (default TRUE).
        // NEVER OR `validation_receipt_on_scan` into `$storeOn` during order placement!
        if ($channel === 'kiosk') {
            $customerOn = array_key_exists('customer_receipt', $channelConfig)
                ? (bool) $channelConfig['customer_receipt']
                : true;
            $storeOn = (bool) ($channelConfig['auto_counter_on_order'] ?? false);
        } elseif ($channelConfig === []) {
            // Default production rule: Customer Receipt ALWAYS first, Store/Warehouse copy second.
            $customerOn = true;
            $storeOn = true;
        } else {
            $customerOn = (bool) ($channelConfig['customer_receipt'] ?? true);
            $storeOn = array_key_exists('store_copy', $channelConfig)
                ? (bool) $channelConfig['store_copy']
                : (bool) (($channelConfig['counter_receipt'] ?? false) || ($channelConfig['auto_counter_on_order'] ?? false));
        }

        if ($copyMode === 'store_copy') {
            $customerOn = false;
            $storeOn = true;
        } elseif ($copyMode === 'customer_receipt') {
            $customerOn = true;
            $storeOn = false;
        }

        if ($skipCustomerReceipt) {
            $customerOn = false;
        }

        // Kiosk Receipt #1 is printed locally by kiosk_app USB printer at order placement;
        // allow cloud `customer_receipt` on kiosk when `$force === true` (cloud reprint).
        if ($channel === 'kiosk' && ! $force) {
            $customerOn = false;
        }

        $customerBlocks = is_array($printer['blocks'] ?? null) && $printer['blocks'] !== []
            ? $printer['blocks']
            : (is_array($brandPrinter['blocks'] ?? null) && $brandPrinter['blocks'] !== [] ? $brandPrinter['blocks'] : $this->defaultCustomerBlocks());

        $storeBlocks = is_array($printer['store_blocks'] ?? null) && $printer['store_blocks'] !== []
            ? $printer['store_blocks']
            : (is_array($brandPrinter['store_blocks'] ?? null) && $brandPrinter['store_blocks'] !== []
                ? $brandPrinter['store_blocks']
                : $this->defaultStoreBlocks());

        $groups = $this->warehouseRouting->groupLinesByDepartment($store->id, $lines, $channel, $departmentId);
        $defaultBranchPrinter = $this->defaultBranchPrinterId($store->id);
        $validatedOverridePrinter = $overridePrinterId ? $this->activePrinterId($store->id, $overridePrinterId) : null;
        $customerPrinter = $validatedOverridePrinter ?: $this->resolveCustomerReceiptPrinter(
            $store->id,
            $counterId,
            $channelConfig['customer_printer_id'] ?? null,
            $defaultBranchPrinter
        );
        $cuts = $this->cuts($channelConfig, $storeOn);
        if ($overrideCut !== null && in_array($overrideCut, ['none', 'partial', 'full'], true)) {
            $cuts['customer'] = $overrideCut;
            $cuts['store'] = $overrideCut;
        }

        $customerCopies = max(1, min(3, (int) ($channelConfig['copies'] ?? 1)));
        $counterCopies = max(1, min(3, (int) ($handoverOptions['copies'] ?? $channelConfig['counter_copies'] ?? 1)));

        // Determine cash-drawer kick eligibility for POS customer receipt:
        // Kick ONLY on copy #1, ONLY for POS, ONLY when open_drawer is enabled AND payment includes cash (or open_drawer_on === 'all_payments'),
        // unless the caller explicitly specified `drawer` (e.g. POST /api/v1/print-jobs with `drawer: true`).
        $openDrawerOn = (string) ($channelConfig['open_drawer_on'] ?? '');
        if ($openDrawerOn === '' && $channel === 'pos') {
            $profileRule = DB::table('print_profiles')
                ->where('store_id', $store->id)
                ->where('document_kind', DocumentKind::RECEIPT->value)
                ->value('open_drawer_on');
            $openDrawerOn = is_string($profileRule) && $profileRule !== '' ? $profileRule : 'cash';
        }
        $hasCashPayment = (bool) ($context['_has_cash_payment'] ?? false);
        $canKickCustomerDrawer = $overrideDrawer !== null
            ? $overrideDrawer
            : ($channel === 'pos'
                && (bool) ($channelConfig['open_drawer'] ?? false)
                && $openDrawerOn !== 'never'
                && ($openDrawerOn === 'all_payments' || $hasCashPayment));
        $storeCopyExplicitDrawer = $overrideDrawer === true && ! $customerOn;

        // Build lookup map of full item metadata (sku, hsn, rate, bin, notes) to enrich department buckets
        $itemMetaByName = [];
        foreach ((array) ($context['line_items'] ?? []) as $li) {
            if (is_array($li) && ! empty($li['name'])) {
                $itemMetaByName[(string) $li['name']] = $li;
            }
        }

        $plannedSlips = [];

        // 1. Receipt #1 — Customer Receipt ALWAYS FIRST
        if ($customerOn) {
            if ($force || ! $this->isAlreadyQueued($store->id, 'customer_receipt', $saleId, $orderId, null)) {
                for ($copyIdx = 1; $copyIdx <= $customerCopies; $copyIdx++) {
                    $copyContext = $context;
                    $copyContext['dispatch_note_line'] = '';
                    $extraMeta = $customerCopies > 1
                        ? ['copy_index' => $copyIdx, 'total_copies' => $customerCopies]
                        : [];

                    $plannedSlips[] = [
                        'purpose' => 'customer_receipt',
                        'blocks' => $customerBlocks,
                        'context' => $copyContext,
                        'printer_id' => $customerPrinter,
                        'drawer' => $canKickCustomerDrawer && $copyIdx === 1,
                        'cut' => $cuts['customer'],
                        'department_id' => null,
                        'department_name' => null,
                        'extra_meta' => $extraMeta,
                        'allow_drawer_on_store_copy' => false,
                        'is_store_copy' => false,
                    ];
                }
            }
        }

        // 2. Store Copy / Packing Slips
        if ($storeOn) {
            $dispatchNoteLine = $isWarehouseDispatch ? "\nDispatched from: {$store->name}" : '';
            $isQrScanHandover = $triggerSource === 'qr_scan';
            $channelCounterStamp = trim((string) ($channelConfig['counter_stamp'] ?? ''));
            $servingChecklist = array_key_exists('print_serving_checklist', $handoverOptions)
                ? (bool) $handoverOptions['print_serving_checklist']
                : (array_key_exists('print_serving_checklist', $channelConfig)
                    ? (bool) $channelConfig['print_serving_checklist']
                    : true);

            // 2A. Department Packing Slips (for multi-department warehouses/stores)
            if ($groups !== [] && (! $isQrScanHandover || ($departmentId !== null && $departmentId !== ''))) {
                foreach ($groups as $group) {
                    if (! $force && $this->isAlreadyQueued($store->id, 'store_copy', $saleId, $orderId, (string) $group['department_id'])) {
                        continue;
                    }

                    $enrichedItems = [];
                    $groupTotalQty = 0.0;
                    foreach ($group['items'] as $gItem) {
                        $metaRow = $itemMetaByName[(string) ($gItem['name'] ?? '')] ?? [];
                        $groupTotalQty += (float) ($gItem['qty'] ?? 1);
                        $enrichedItems[] = array_merge($metaRow, $gItem);
                    }

                    $copy = $context;
                    $copy['line_items'] = $enrichedItems;
                    $copy['items_qty_summary_line'] = 'Items: '.count($enrichedItems).' | Total Qty: '.$this->formatQty($groupTotalQty);
                    $copy['department'] = $group['counter_name'];
                    $copy['department_name'] = $group['department_name'];
                    $copy['dispatch_note_line'] = $dispatchNoteLine;
                    $copy['_serving_checklist'] = $servingChecklist;
                    $deptBanner = $channelCounterStamp !== ''
                        ? strtoupper($group['counter_name']).' · '.strtoupper($channelCounterStamp)
                        : strtoupper($group['counter_name']).' · PACKING SLIP';
                    $copy['copy_title'] = '*** '.$deptBanner.' ***';
                    if ($triggerSource === 'manual_reprint') {
                        $copy['copy_title'] = "*** DUPLICATE REPRINT ***\n".$copy['copy_title'];
                    }

                    $primaryDeptPrinter = $group['printer_id'] ?? null;
                    $backupDeptPrinter = $group['backup_printer_id'] ?? null;
                    $primaryInfo = (is_string($primaryDeptPrinter) && $primaryDeptPrinter !== '')
                        ? $this->printerStatusInfo($primaryDeptPrinter, $store->id)
                        : null;
                    $primaryOffline = $primaryInfo !== null && $primaryInfo['unavailable'];

                    $deptPrinter = $validatedOverridePrinter ?: ($this->onlinePrinterId(
                        $store->id,
                        $primaryDeptPrinter,
                        $backupDeptPrinter,
                        $channelConfig['counter_printer_id'] ?? null,
                        $defaultBranchPrinter
                    ) ?? $this->activePrinterId(
                        $store->id,
                        $primaryDeptPrinter,
                        $backupDeptPrinter,
                        $channelConfig['counter_printer_id'] ?? null,
                        $defaultBranchPrinter
                    ));

                    $failoverMeta = [];
                    if ($primaryOffline && ! $validatedOverridePrinter) {
                        $rerouted = $deptPrinter && $deptPrinter !== $primaryDeptPrinter;
                        $primaryStatus = strtolower((string) ($primaryInfo['status'] ?? 'offline'));
                        $primaryName = strtoupper((string) ($primaryInfo['name'] ?? 'PRIMARY PRINTER'));
                        if ($rerouted) {
                            $copy['copy_title'] = "*** FAILOVER FROM {$primaryName} ***\n".$copy['copy_title'];
                        }
                        $failoverMeta = [
                            'failover_from_printer_id' => $primaryDeptPrinter,
                            'failover_from_printer_name' => $primaryInfo['name'] ?? null,
                            'failover_reason' => $primaryStatus === 'paper_out' ? 'primary_printer_paper_out' : 'primary_printer_offline',
                            'failover_to_printer_id' => $rerouted ? $deptPrinter : null,
                            'sds_alert' => $rerouted
                                ? ($primaryStatus === 'paper_out'
                                    ? 'Department printer out of paper — rerouted to backup printer'
                                    : 'Department printer offline — rerouted to backup printer')
                                : 'Printer offline — view pick slip on screen',
                        ];
                    }

                    for ($copyIdx = 1; $copyIdx <= $counterCopies; $copyIdx++) {
                        $meta = $failoverMeta;
                        if ($counterCopies > 1) {
                            $meta['copy_index'] = $copyIdx;
                            $meta['total_copies'] = $counterCopies;
                        }
                        $plannedSlips[] = [
                            'purpose' => 'store_copy',
                            'blocks' => $storeBlocks,
                            'context' => $copy,
                            'printer_id' => $deptPrinter,
                            'drawer' => $storeCopyExplicitDrawer && $copyIdx === 1,
                            'cut' => $cuts['store'],
                            'department_id' => (string) $group['department_id'],
                            'department_name' => (string) $group['counter_name'],
                            'extra_meta' => $meta,
                            'allow_drawer_on_store_copy' => $storeCopyExplicitDrawer,
                            'is_store_copy' => true,
                        ];
                    }
                }
            } elseif ($departmentId === null || $departmentId === '') {
                // 2B. Single Counter Store Copy / Kiosk QR Scan Stage 2 Handover
                if ($force || ! $this->isAlreadyQueued($store->id, 'store_copy', $saleId, $orderId, null)) {
                    $storeContext = $context;
                    $storeContext['dispatch_note_line'] = $dispatchNoteLine;
                    $storeContext['_serving_checklist'] = $servingChecklist;
                    $stampText = trim((string) ($handoverOptions['stamp_text'] ?? $channelCounterStamp));
                    if ($isQrScanHandover) {
                        $banner = $stampText !== '' ? $stampText : 'QR VERIFIED AT COUNTER — READY TO SERVE';
                        if (! empty($handoverOptions['is_duplicate'])) {
                            $banner = 'DUPLICATE REPRINT · '.$banner;
                        }
                        $storeContext['copy_title'] = '*** '.strtoupper($banner).' ***';
                        if (! empty($handoverOptions['validated_by'])) {
                            $storeContext['register_cashier_line'] = trim(
                                ($storeContext['register_cashier_line'] ?? 'KIOSK').' | Verified By: '.$handoverOptions['validated_by']
                            );
                        }
                    } else {
                        $baseBanner = $stampText !== '' ? strtoupper($stampText) : 'STORE COPY / PACKING SLIP';
                        $storeContext['copy_title'] = '*** '.$baseBanner.' ***';
                        if ($triggerSource === 'manual_reprint') {
                            $storeContext['copy_title'] = "*** DUPLICATE REPRINT ***\n".$storeContext['copy_title'];
                        }
                    }

                    $counterPrinter = $validatedOverridePrinter ?: ($this->onlinePrinterId(
                        $store->id,
                        $channelConfig['counter_printer_id'] ?? null,
                        $customerPrinter,
                        $defaultBranchPrinter
                    ) ?? $this->activePrinterId(
                        $store->id,
                        $channelConfig['counter_printer_id'] ?? null,
                        $customerPrinter,
                        $defaultBranchPrinter
                    ));

                    $handoverOpenDrawer = $overrideDrawer !== null
                        ? ($overrideDrawer && ! $customerOn)
                        : ($isQrScanHandover && ! empty($handoverOptions['open_drawer']));

                    for ($copyIdx = 1; $copyIdx <= $counterCopies; $copyIdx++) {
                        $meta = [];
                        if ($counterCopies > 1) {
                            $meta['copy_index'] = $copyIdx;
                            $meta['total_copies'] = $counterCopies;
                        }
                        if ($isQrScanHandover) {
                            $meta['handover_stage'] = 'qr_scan';
                            $meta['is_duplicate'] = ! empty($handoverOptions['is_duplicate']);
                        }
                        $plannedSlips[] = [
                            'purpose' => 'store_copy',
                            'blocks' => $storeBlocks,
                            'context' => $storeContext,
                            'printer_id' => $counterPrinter,
                            'drawer' => $handoverOpenDrawer && $copyIdx === 1,
                            'cut' => $cuts['store'],
                            'department_id' => null,
                            'department_name' => null,
                            'extra_meta' => $meta,
                            'allow_drawer_on_store_copy' => $handoverOpenDrawer,
                            'is_store_copy' => true,
                        ];
                    }
                }
            }
        }

        if ($plannedSlips === []) {
            return [];
        }

        // Resolve Printer models once for all referenced printer IDs
        $printerIds = array_values(array_unique(array_filter(array_column($plannedSlips, 'printer_id'))));
        $printersById = $printerIds !== []
            ? Printer::withoutGlobalScopes()
                ->where('store_id', $store->id)
                ->whereNull('deleted_at')
                ->whereIn('id', $printerIds)
                ->get()
                ->keyBy('id')
            : collect();

        // Compile every planned slip into its final command plan
        $compiledSlips = [];
        foreach ($plannedSlips as $slip) {
            $pid = $slip['printer_id'];
            $printerModel = $pid ? $printersById->get($pid) : null;
            $normalizedCut = in_array($slip['cut'], ['none', 'partial', 'full'], true) ? $slip['cut'] : 'partial';

            $compiled = $this->compileSlip(
                store: $store,
                brandStore: $brandStore,
                purpose: $slip['purpose'],
                blocks: $slip['blocks'],
                context: $slip['context'],
                printerModel: $printerModel,
                cut: $normalizedCut,
                channel: $channel,
                channelConfig: $channelConfig,
                isStoreCopy: $slip['is_store_copy'],
                extraMeta: $slip['extra_meta'],
                orderId: $orderId,
                departmentId: $slip['department_id'],
                departmentName: $slip['department_name'],
            );

            $effectiveDrawer = $slip['drawer'] && ($slip['purpose'] === 'customer_receipt' || ($slip['allow_drawer_on_store_copy'] && $slip['purpose'] === 'store_copy'));

            $compiledSlips[] = [
                'purpose' => $slip['purpose'],
                'printer_id' => $pid,
                'department_id' => $slip['department_id'],
                'department_name' => $slip['department_name'],
                'drawer' => $effectiveDrawer,
                'cut' => $normalizedCut,
                'plan' => $compiled['plan'],
                'format' => (string) ($compiled['plan']['format'] ?? 'escpos'),
            ];
        }

        // Same-Printer Atomic Multi-Copy Batching (Q1 = Option A):
        // Group consecutive/matching ESC/POS slips targeting the exact same non-null printer_id into ONE single print_job!
        // Slips targeting different printers stay separate rows so the Go Agent prints them in parallel.
        $groupedBuckets = [];
        $bucketIndexByPrinter = [];

        foreach ($compiledSlips as $entry) {
            $pid = $entry['printer_id'];
            $canBatch = $pid !== null && $pid !== '' && strtolower($entry['format']) === 'escpos';

            if ($canBatch && isset($bucketIndexByPrinter[$pid])) {
                $groupedBuckets[$bucketIndexByPrinter[$pid]][] = $entry;
            } else {
                $idx = count($groupedBuckets);
                $groupedBuckets[$idx] = [$entry];
                if ($canBatch) {
                    $bucketIndexByPrinter[$pid] = $idx;
                }
            }
        }

        $queuedJobs = [];
        $sequence = 1;

        foreach ($groupedBuckets as $bucket) {
            if (count($bucket) === 1) {
                $only = $bucket[0];
                $queuedJobs[] = $this->persistPrintJob(
                    store: $store,
                    purpose: $only['purpose'],
                    plan: $only['plan'],
                    printerId: $only['printer_id'],
                    saleId: $saleId,
                    orderId: $orderId,
                    departmentId: $only['department_id'],
                    drawer: $only['drawer'],
                    cut: $only['cut'],
                    sequence: $sequence,
                    triggerSource: $triggerSource,
                );
                $sequence++;

                continue;
            }

            // Atomic ESC/POS concatenation of 2+ slips targeting the exact same printer_id
            $combinedBytes = '';
            $batchedPurposes = [];
            $combinedMeta = [];
            $anyDrawer = false;
            $firstDeptId = null;
            $hasRasterLogo = false;

            foreach ($bucket as $item) {
                $decoded = base64_decode((string) ($item['plan']['data'] ?? ''), true);
                if ($decoded !== false) {
                    $combinedBytes .= $decoded;
                    if (! $hasRasterLogo && self::containsRasterLogo($decoded)) {
                        $hasRasterLogo = true;
                    }
                }
                $batchedPurposes[] = $item['purpose'];
                if ($item['drawer']) {
                    $anyDrawer = true;
                }
                if ($firstDeptId === null && $item['department_id'] !== null) {
                    $firstDeptId = $item['department_id'];
                }
                $itemMeta = is_array($item['plan']['metadata'] ?? null) ? $item['plan']['metadata'] : [];
                $combinedMeta = array_merge($combinedMeta, $itemMeta);
            }

            // Guard 4 KB USB thermal receive buffers (e.g., TVS RP 3200 LITE):
            // Never concatenate raster-bearing copies into a single >3,800-byte burst;
            // dispatch them as separate fast back-to-back jobs instead.
            if ($hasRasterLogo && strlen($combinedBytes) > self::MAX_COMBINED_RASTER_BATCH_BYTES) {
                foreach ($bucket as $item) {
                    $splitPlan = $item['plan'];
                    $splitMeta = is_array($splitPlan['metadata'] ?? null) ? $splitPlan['metadata'] : [];
                    $splitMeta['split_raster_batch'] = true;
                    $splitMeta['batch_split_reason'] = 'raster_buffer_guard';
                    $splitPlan['metadata'] = $splitMeta;

                    $queuedJobs[] = $this->persistPrintJob(
                        store: $store,
                        purpose: $item['purpose'],
                        plan: $splitPlan,
                        printerId: $item['printer_id'],
                        saleId: $saleId,
                        orderId: $orderId,
                        departmentId: $item['department_id'],
                        drawer: $item['drawer'],
                        cut: $item['cut'],
                        sequence: $sequence,
                        triggerSource: $triggerSource,
                    );
                    $sequence++;
                }

                continue;
            }

            $first = $bucket[0];
            $last = $bucket[count($bucket) - 1];
            $combinedMeta['batched_copies'] = $batchedPurposes;
            $combinedMeta['batch_count'] = count($bucket);

            $combinedPlan = $first['plan'];
            $combinedPlan['format'] = 'escpos';
            $combinedPlan['data'] = base64_encode($combinedBytes);
            $combinedPlan['copy'] = 'receipt_batch';
            $combinedPlan['metadata'] = $combinedMeta;

            $queuedJobs[] = $this->persistPrintJob(
                store: $store,
                purpose: 'receipt_batch',
                plan: $combinedPlan,
                printerId: $first['printer_id'],
                saleId: $saleId,
                orderId: $orderId,
                departmentId: $firstDeptId,
                drawer: $anyDrawer,
                cut: $last['cut'],
                sequence: $sequence,
                triggerSource: $triggerSource,
            );
            $sequence++;
        }

        return $queuedJobs;
    }

    /**
     * Check whether this (store_id, sale_id/order_id, purpose or receipt_batch, department_id) is already queued.
     */
    private function isAlreadyQueued(string $storeId, string $purpose, ?string $saleId, ?string $orderId, ?string $departmentId): bool
    {
        $dupQuery = PrintJob::withoutGlobalScopes()
            ->where('store_id', $storeId)
            ->whereIn('purpose', [$purpose, 'receipt_batch']);

        if ($saleId !== null) {
            $dupQuery->where('sale_id', $saleId);
        } elseif ($orderId !== null && Schema::hasColumn('print_jobs', 'order_id')) {
            $dupQuery->where('order_id', $orderId);
        } else {
            return false;
        }

        if (Schema::hasColumn('print_jobs', 'department_id')) {
            if ($departmentId !== null) {
                $dupQuery->where(function ($q) use ($departmentId): void {
                    $q->where('department_id', $departmentId)
                        ->orWhere('purpose', 'receipt_batch');
                });
            } else {
                $dupQuery->whereNull('department_id');
            }
        }

        return $dupQuery->exists();
    }

    /**
     * Enqueue a single standalone print job (used for credit_note, shift_report, void_slip).
     *
     * @param  list<array<string, mixed>>  $blocks
     * @param  array<string, mixed>  $context
     * @param  array<string, mixed>  $extraMeta
     * @param  array<string, mixed>  $channelConfig
     */
    private function enqueueSingle(
        Store $store,
        Store $brandStore,
        string $purpose,
        array $blocks,
        array $context,
        ?string $printerId,
        ?string $saleId,
        ?string $orderId,
        bool $drawer,
        string $cut = 'partial',
        bool $force = false,
        ?string $departmentId = null,
        ?string $departmentName = null,
        array $extraMeta = [],
        int $sequence = 1,
        string $triggerSource = 'order_placed',
        bool $allowDrawerOnStoreCopy = false,
        string $channel = 'pos',
        array $channelConfig = [],
        bool $isStoreCopy = false
    ): ?PrintJob {
        if (! $force && $this->isAlreadyQueued($store->id, $purpose, $saleId, $orderId, $departmentId)) {
            return null;
        }

        $printerModel = null;
        if ($printerId) {
            $printerModel = Printer::withoutGlobalScopes()
                ->where('id', $printerId)
                ->where('store_id', $store->id)
                ->whereNull('deleted_at')
                ->first();
        }

        $normalizedCut = in_array($cut, ['none', 'partial', 'full'], true) ? $cut : 'partial';
        $compiled = $this->compileSlip(
            store: $store,
            brandStore: $brandStore,
            purpose: $purpose,
            blocks: $blocks,
            context: $context,
            printerModel: $printerModel,
            cut: $normalizedCut,
            channel: $channel,
            channelConfig: $channelConfig,
            isStoreCopy: $isStoreCopy,
            extraMeta: $extraMeta,
            orderId: $orderId,
            departmentId: $departmentId,
            departmentName: $departmentName,
        );

        $effectiveDrawer = $drawer && ($purpose === 'customer_receipt' || ($allowDrawerOnStoreCopy && $purpose === 'store_copy'));

        return $this->persistPrintJob(
            store: $store,
            purpose: $purpose,
            plan: $compiled['plan'],
            printerId: $printerId,
            saleId: $saleId,
            orderId: $orderId,
            departmentId: $departmentId,
            drawer: $effectiveDrawer,
            cut: $normalizedCut,
            sequence: $sequence,
            triggerSource: $triggerSource,
        );
    }

    /**
     * Compile a single slip with its exact paper width, template style, channel flags, feedLines, and codepage.
     *
     * @param  list<array<string, mixed>>  $blocks
     * @param  array<string, mixed>  $context
     * @param  array<string, mixed>  $channelConfig
     * @param  array<string, mixed>  $extraMeta
     * @return array{plan: array<string, mixed>, paper_width_mm: int, template_style: string}
     */
    private function compileSlip(
        Store $store,
        Store $brandStore,
        string $purpose,
        array $blocks,
        array $context,
        ?Printer $printerModel,
        string $cut,
        string $channel,
        array $channelConfig,
        bool $isStoreCopy,
        array $extraMeta = [],
        ?string $orderId = null,
        ?string $departmentId = null,
        ?string $departmentName = null
    ): array {
        $paperWidthMm = $this->resolvePaperWidthMm($printerModel, $store, $brandStore, $channel, $isStoreCopy, $channelConfig);
        $templateStyle = $this->resolveTemplateStyle($store, $brandStore, $channel, $isStoreCopy, $channelConfig);
        $driverName = $this->resolveDriverName($printerModel, $paperWidthMm);
        $locale = (string) ($brandStore->default_locale ?? $store->default_locale ?? 'en');

        $storePrinterCfg = is_array($store->settings['printer'] ?? null) ? $store->settings['printer'] : [];
        $brandPrinterCfg = is_array($brandStore->settings['printer'] ?? null) ? $brandStore->settings['printer'] : [];

        // Wire feedLines (0-6), codepage, and thermal_logo_mode
        $feedLines = max(0, min(6, (int) ($storePrinterCfg['feedLines'] ?? $brandPrinterCfg['feedLines'] ?? 0)));
        $codepage = trim((string) ($storePrinterCfg['codepage'] ?? $brandPrinterCfg['codepage'] ?? ''));
        $thermalLogoMode = EscposDriver::normalizeThermalLogoMode(
            $storePrinterCfg['thermal_logo_mode']
                ?? $brandPrinterCfg['thermal_logo_mode']
                ?? null
        );

        // Build slip-specific context: invoice_meta_text, formatted item table, buyer GSTIN for detailed_b2b
        $slipContext = $this->prepareSlipContext(
            context: $context,
            blocks: $blocks,
            paperWidthMm: $paperWidthMm,
            templateStyle: $templateStyle,
            channel: $channel,
            channelConfig: $channelConfig,
            isStoreCopy: $isStoreCopy,
            codepage: $codepage,
            thermalLogoMode: $thermalLogoMode,
        );

        $compilerBlocks = $this->compilerBlocks(
            blocks: $blocks,
            context: $slipContext,
            channel: $channel,
            channelConfig: $channelConfig,
            isStoreCopy: $isStoreCopy,
            templateStyle: $templateStyle,
            thermalLogoMode: $thermalLogoMode,
        );

        if ($feedLines > 0) {
            $compilerBlocks[] = ['type' => 'feed', 'lines' => $feedLines];
        }
        if ($cut !== 'none') {
            $compilerBlocks[] = ['type' => 'cut', 'mode' => $cut];
        }

        $plan = $this->compileBlocks($store, $compilerBlocks, $paperWidthMm, $locale, $slipContext, $driverName, $cut, $feedLines);
        $plan['order_id'] = $orderId;
        $plan['printer_id'] = $printerModel ? (string) $printerModel->id : null;
        $plan['department_id'] = $departmentId;
        $plan['department_name'] = $departmentName;
        $plan['copy'] = $purpose;

        $meta = is_array($plan['metadata'] ?? null) ? $plan['metadata'] : [];
        $meta['paper_width_mm'] = $paperWidthMm;
        $meta['template_style'] = $templateStyle;
        $meta['thermal_logo_mode'] = $thermalLogoMode;
        if ($feedLines > 0) {
            $meta['feed_lines'] = $feedLines;
        }
        if ($codepage !== '') {
            $meta['codepage'] = $codepage;
        }

        if ($printerModel) {
            $params = is_array($printerModel->connection_params) ? $printerModel->connection_params : [];
            $meta['printer_id'] = (string) $printerModel->id;
            $meta['printer_name'] = $printerModel->name;
            $meta['printer_transport'] = $printerModel->transport;

            $ip = trim((string) ($params['ip'] ?? $params['host'] ?? ''));
            if ($ip !== '') {
                $meta['printer_ip'] = $ip;
                $meta['printer_port'] = (string) ($params['port'] ?? '9100');
            }
            $devicePath = trim((string) ($params['device_path'] ?? $params['usb_path'] ?? $params['serial_port'] ?? ''));
            if ($devicePath !== '') {
                $meta['device_path'] = $devicePath;
            }
            $spoolerName = trim((string) ($params['spooler_name'] ?? $params['queue_name'] ?? $params['os_printer'] ?? ''));
            if ($spoolerName !== '') {
                $meta['spooler_name'] = $spoolerName;
            }
        }

        if ($departmentName) {
            $meta['department_name'] = $departmentName;
        }
        if ($extraMeta !== []) {
            $meta = array_merge($meta, $extraMeta);
        }
        $plan['metadata'] = $meta;

        return [
            'plan' => $plan,
            'paper_width_mm' => $paperWidthMm,
            'template_style' => $templateStyle,
        ];
    }

    /**
     * @param  array<string, mixed>  $plan
     */
    private function persistPrintJob(
        Store $store,
        string $purpose,
        array $plan,
        ?string $printerId,
        ?string $saleId,
        ?string $orderId,
        ?string $departmentId,
        bool $drawer,
        string $cut,
        int $sequence,
        string $triggerSource
    ): PrintJob {
        $job = new PrintJob;
        $job->id = (string) Str::uuid7();
        $job->tenant_id = $store->tenant_id;
        $job->store_id = $store->id;
        $job->kind = DocumentKind::RECEIPT->value;
        $job->sale_id = $saleId;
        if (Schema::hasColumn('print_jobs', 'order_id')) {
            $job->order_id = $orderId;
        }
        if (Schema::hasColumn('print_jobs', 'department_id')) {
            $job->department_id = $departmentId;
        }
        if (Schema::hasColumn('print_jobs', 'printer_id')) {
            $job->printer_id = $printerId;
        }
        if (Schema::hasColumn('print_jobs', 'sequence')) {
            $job->sequence = $sequence;
        }
        if (Schema::hasColumn('print_jobs', 'trigger_source')) {
            $job->trigger_source = $triggerSource;
        }
        $job->command_plan = $plan;
        $job->cut = $cut;
        $job->drawer = $drawer;
        $job->status = PrintJobStatus::QUEUED->value;
        $job->purpose = $purpose;
        $job->retry_count = 0;
        if (Schema::hasColumn('print_jobs', 'expires_at')) {
            $job->expires_at = self::resolveJobExpiresAt($store);
        }
        $job->save();

        self::notifyStoreQueue((string) $store->id);

        return $job;
    }

    /**
     * @param  list<array<string, mixed>>  $compilerBlocks
     * @param  array<string, mixed>  $context
     * @return array<string, mixed>
     */
    private function compileBlocks(
        Store $store,
        array $compilerBlocks,
        int $paperWidthMm,
        string $locale,
        array $context,
        string $driverName,
        string $cut,
        int $feedLines = 0
    ): array {
        try {
            $plan = $this->tenantContext->actingAsTenant((string) $store->tenant_id, function () use ($paperWidthMm, $compilerBlocks, $locale, $context, $driverName) {
                return $this->compiler->compileCustom(
                    ['paper_width_mm' => $paperWidthMm, 'blocks' => $compilerBlocks],
                    $locale,
                    $context,
                    $driverName,
                );
            });

            return $plan->toArray();
        } catch (Throwable $e) {
            Log::warning('ReceiptDispatch compile failed; using safe fallback', [
                'store_id' => $store->id,
                'driver' => $driverName,
                'paper_width_mm' => $paperWidthMm,
                'error' => $e->getMessage(),
            ]);

            $text = implode("\n", array_filter([
                (string) ($context['store_name'] ?? ''),
                (string) ($context['copy_title'] ?? ''),
                (string) ($context['number'] ?? ''),
                (string) ($context['items_text'] ?? ''),
                'TOTAL '.(string) ($context['total'] ?? ''),
                (string) ($context['validation_qr'] ?? ''),
            ]));

            if ($driverName === 'escpos') {
                $clean = str_replace(['₹', '—', '–', '·', '×'], ['Rs.', '-', '-', '-', 'x'], $text);
                $feedStr = str_repeat("\n", max(1, $feedLines + 2));
                $cutSeq = $cut === 'full' ? "\x1D\x56\x41\x03" : ($cut === 'partial' ? "\x1D\x56\x42\x03" : '');
                $raw = "\x1B\x40".$clean.$feedStr.$cutSeq;

                return [
                    'format' => 'escpos',
                    'data' => base64_encode($raw),
                    'metadata' => ['fallback' => true, 'paper_width_mm' => $paperWidthMm],
                ];
            }

            return [
                'format' => 'html',
                'data' => base64_encode('<pre>'.e($text).'</pre>'),
                'metadata' => ['fallback' => true, 'paper_width_mm' => $paperWidthMm],
            ];
        }
    }

    /**
     * Resolve paper width (mm) with strict precedence:
     *   1. Explicit channel override (`channels.packing_slip.paper_width` for store copy -> `channels.{ch}.paper_width`)
     *   2. Store default (`printer.default_paper_width_mm` -> `printer.activeTemplateTab` -> brand fallback)
     *   3. Safe downward cap by physical printer max width (`printers.connection_params.paper_width`),
     *      so changing `/printer-setup` from 80mm to 56mm ALWAYS works while a 58mm roll never overflows!
     *
     * @param  array<string, mixed>  $channelConfig
     */
    private function resolvePaperWidthMm(
        ?Printer $printerModel,
        Store $store,
        Store $brandStore,
        string $channel,
        bool $isStoreCopy,
        array $channelConfig
    ): int {
        $storePrinter = is_array($store->settings['printer'] ?? null) ? $store->settings['printer'] : [];
        $brandPrinter = is_array($brandStore->settings['printer'] ?? null) ? $brandStore->settings['printer'] : [];

        $requested = null;
        if ($isStoreCopy) {
            $packingCfg = is_array($storePrinter['channels']['packing_slip'] ?? null)
                ? $storePrinter['channels']['packing_slip']
                : (is_array($brandPrinter['channels']['packing_slip'] ?? null) ? $brandPrinter['channels']['packing_slip'] : []);
            $requested = self::parsePaperWidthMm($packingCfg['paper_width'] ?? $packingCfg['paper_width_mm'] ?? null);
        }

        if ($requested === null) {
            $requested = self::parsePaperWidthMm($channelConfig['paper_width'] ?? $channelConfig['paper_width_mm'] ?? null);
        }

        if ($requested === null) {
            $requested = self::parsePaperWidthMm(
                $storePrinter['default_paper_width_mm']
                    ?? $storePrinter['activeTemplateTab']
                    ?? $brandPrinter['default_paper_width_mm']
                    ?? $brandPrinter['activeTemplateTab']
                    ?? null
            );
        }

        $physicalMax = null;
        if ($printerModel && is_array($printerModel->connection_params)) {
            $physicalMax = self::parsePaperWidthMm(
                $printerModel->connection_params['paper_width']
                    ?? $printerModel->connection_params['paper_mm']
                    ?? $printerModel->connection_params['paperWidth']
                    ?? null
            );
        }

        if ($requested !== null && $physicalMax !== null) {
            if ($requested >= 200) {
                return 210;
            }

            return min($requested, $physicalMax);
        }

        if ($requested !== null) {
            return $requested;
        }

        if ($physicalMax !== null) {
            return $physicalMax;
        }

        return 80;
    }

    /**
     * @param  array<string, mixed>  $channelConfig
     */
    private function resolveTemplateStyle(
        Store $store,
        Store $brandStore,
        string $channel,
        bool $isStoreCopy,
        array $channelConfig
    ): string {
        $valid = ['standard_gst', 'compact', 'detailed_b2b', 'lean_packing'];
        $storePrinter = is_array($store->settings['printer'] ?? null) ? $store->settings['printer'] : [];
        $brandPrinter = is_array($brandStore->settings['printer'] ?? null) ? $brandStore->settings['printer'] : [];

        $candidates = [];
        if ($isStoreCopy) {
            $packingCfg = is_array($storePrinter['channels']['packing_slip'] ?? null)
                ? $storePrinter['channels']['packing_slip']
                : (is_array($brandPrinter['channels']['packing_slip'] ?? null) ? $brandPrinter['channels']['packing_slip'] : []);
            $candidates[] = $packingCfg['template_style'] ?? null;
        }
        $candidates[] = $channelConfig['template_style'] ?? null;
        if (! $isStoreCopy) {
            $candidates[] = $storePrinter['default_template_style'] ?? null;
            $candidates[] = $brandPrinter['default_template_style'] ?? null;
        }

        foreach ($candidates as $cand) {
            $val = strtolower(trim((string) ($cand ?? '')));
            if ($val !== '' && $val !== 'default' && in_array($val, $valid, true)) {
                return $val;
            }
        }

        return $isStoreCopy ? 'lean_packing' : 'standard_gst';
    }

    private function resolveDriverName(?Printer $printerModel, int $paperWidthMm): string
    {
        if ($paperWidthMm >= 200) {
            return 'system';
        }
        if ($printerModel) {
            $transport = strtolower((string) ($printerModel->transport ?? 'agent'));
            $driver = strtolower((string) ($printerModel->driver ?? 'escpos'));
            if ($transport === 'browser_dialog' || $driver === 'system') {
                return 'system';
            }
        }

        return 'escpos';
    }

    /**
     * Prepare dynamic per-slip context (multi-width item table, inline SKU/HSN, token toggle, B2B buyer GSTIN, codepage).
     *
     * @param  array<string, mixed>  $context
     * @param  list<array<string, mixed>>  $blocks
     * @param  array<string, mixed>  $channelConfig
     * @return array<string, mixed>
     */
    private function prepareSlipContext(
        array $context,
        array $blocks,
        int $paperWidthMm,
        string $templateStyle,
        string $channel,
        array $channelConfig,
        bool $isStoreCopy,
        string $codepage,
        string $thermalLogoMode = EscposDriver::DEFAULT_THERMAL_LOGO_MODE
    ): array {
        if ($codepage !== '') {
            $context['_escpos_codepage'] = $codepage;
        }
        $context['_thermal_logo_mode'] = $thermalLogoMode;

        // Check whether item_hsn_sku is enabled in blocks (if so, inline beneath each item row!)
        $includeHsnSku = false;
        $lineItemsSize = $isStoreCopy ? 'md' : 'sm';
        foreach ($blocks as $b) {
            if (! is_array($b)) {
                continue;
            }
            $bid = (string) ($b['id'] ?? '');
            if ($bid === 'item_hsn_sku' && ($b['enabled'] ?? true) !== false) {
                $includeHsnSku = true;
            }
            if ($bid === 'line_items' && ! empty($b['fontSize'])) {
                $fs = strtoupper((string) $b['fontSize']);
                $lineItemsSize = $fs === 'L' ? 'lg' : ($fs === 'M' ? 'md' : 'sm');
            }
        }
        if ($templateStyle === 'detailed_b2b') {
            $includeHsnSku = true;
        }

        // Wire `channels.{pos,online,kiosk}.print_queue_token`: strictly omit Token line when false!
        $printQueueToken = array_key_exists('print_queue_token', $channelConfig)
            ? (bool) $channelConfig['print_queue_token']
            : in_array($channel, ['kiosk', 'online'], true);
        $forceShowTokenMeta = ! empty($context['_force_show_token_meta']);

        $metaLines = [];
        $docPrefix = in_array($channel, ['online', 'kiosk'], true) ? 'Order ' : 'Bill ';
        $docLabel = $docPrefix.(string) ($context['number'] ?? '');
        $whenLabel = trim((string) ($context['when'] ?? ''));
        $metaCols = EscposDriver::lineColumns($paperWidthMm, 'B');
        if ($whenLabel !== '' && $paperWidthMm > 60 && (mb_strlen($docLabel, 'UTF-8') + 2 + mb_strlen($whenLabel, 'UTF-8')) <= $metaCols) {
            $metaLines[] = $this->lrLine($docLabel, $whenLabel, $metaCols);
        } else {
            $metaLines[] = $docLabel;
            if ($whenLabel !== '') {
                $metaLines[] = $whenLabel;
            }
        }

        $rawToken = trim((string) ($context['token'] ?? ''));
        if ($rawToken !== '' && $rawToken !== '—' && $rawToken !== '-') {
            if ($forceShowTokenMeta) {
                $metaLines[] = $rawToken;
            } elseif ($printQueueToken) {
                $metaLines[] = 'TOKEN #'.$rawToken;
            }
        }

        if ($isStoreCopy && ! empty($context['channel_label'])) {
            $metaLines[] = 'Channel: '.strtoupper((string) $context['channel_label']);
        }
        if ($isStoreCopy && ! empty($context['delivery_address'])) {
            $metaLines[] = 'Deliver: '.(string) $context['delivery_address'];
        }
        if ($isStoreCopy && ! empty($context['delivery_instructions'])) {
            $metaLines[] = 'Note: '.(string) $context['delivery_instructions'];
        }
        if (! empty($context['dispatch_note_line'])) {
            $metaLines[] = trim((string) $context['dispatch_note_line']);
        }

        $context['invoice_meta_text'] = implode("\n", array_filter($metaLines, fn ($l) => trim($l) !== ''));

        // Detailed B2B: append Buyer GSTIN to customer_line if available
        if ($templateStyle === 'detailed_b2b' && ! empty($context['customer_gstin'])) {
            $buyerGstinLine = 'Buyer GSTIN: '.(string) $context['customer_gstin'];
            $existingCust = trim((string) ($context['customer_line'] ?? ''));
            if (! str_contains($existingCust, (string) $context['customer_gstin'])) {
                $context['customer_line'] = $existingCust !== ''
                    ? $existingCust."\n".$buyerGstinLine
                    : $buyerGstinLine;
            }
        }

        // Format multi-width aligned item table unless caller explicitly locked raw items_text (Z-report / Void slip)
        if (empty($context['_preserve_items_text'])) {
            $items = is_array($context['line_items'] ?? null) ? $context['line_items'] : [];
            $isChecklist = $isStoreCopy
                ? (array_key_exists('_serving_checklist', $context) ? (bool) $context['_serving_checklist'] : true)
                : false;
            $context['items_text'] = $this->formatItemTable(
                items: $items,
                paperWidthMm: $paperWidthMm,
                includeHsnSku: $includeHsnSku,
                isChecklist: $isChecklist,
                isStoreCopy: $isStoreCopy,
                templateStyle: $templateStyle,
                sizeKey: $lineItemsSize,
            );
        }

        return $context;
    }

    /**
     * Render a crisp width-aware thermal item table:
     *   - Store Copy / Lean Packing: pick checklist `[ ] 2 x Item` + inline SKU/Bin/Notes
     *   - 56mm / 58mm: clean 2-line `ITEM` / `  Qty x Rate   AMT` with headers
     *   - 80mm: column-aligned `ITEM | QTY | RATE | AMT` (plus `HSN` in detailed_b2b)
     *   - 112mm: column-aligned `ITEM | HSN | QTY | RATE | AMT`
     * Inline `  SKU:...  HSN:...` directly beneath each item row when enabled.
     *
     * @param  list<array<string, mixed>>  $items
     */
    private function formatItemTable(
        array $items,
        int $paperWidthMm,
        bool $includeHsnSku,
        bool $isChecklist,
        bool $isStoreCopy,
        string $templateStyle,
        string $sizeKey = 'sm'
    ): string {
        if ($items === []) {
            return '';
        }

        $font = $sizeKey === 'sm' ? 'B' : ($sizeKey === 'lg' ? 'LG' : 'A');
        $cols = EscposDriver::lineColumns($paperWidthMm, $font);

        // Lean packing / Store Copy pick checklist (no prices cluttering pickers)
        if ($isStoreCopy || $templateStyle === 'lean_packing') {
            $rows = [];
            foreach ($items as $item) {
                $qty = (string) ($item['qty'] ?? '1');
                $name = (string) ($item['name'] ?? 'Item');
                $prefix = $isChecklist ? '[ ] ' : '';
                $rows[] = $prefix.$qty.' x '.$name;

                $subBits = [];
                $sku = trim((string) ($item['sku'] ?? ''));
                $bin = trim((string) ($item['bin'] ?? ''));
                $notes = trim((string) ($item['notes'] ?? ''));
                if ($sku !== '') {
                    $subBits[] = 'SKU:'.$sku;
                }
                if ($bin !== '') {
                    $subBits[] = 'Bin:'.$bin;
                }
                if ($notes !== '') {
                    $subBits[] = 'Note:'.$notes;
                }
                if ($subBits !== []) {
                    $rows[] = '    '.implode('  ', $subBits);
                }
            }

            return implode("\n", $rows);
        }

        // Narrow 56mm / 58mm thermal layout: clean 2-line ITEM + Qty x Rate ... AMT
        if ($paperWidthMm <= 60) {
            $lines = [];
            $lines[] = $this->lrLine('ITEM', 'AMT', $cols);
            $lines[] = str_repeat('-', $cols);

            foreach ($items as $item) {
                $name = (string) ($item['name'] ?? 'Item');
                $qty = (string) ($item['qty'] ?? '1');
                $rate = $this->compactMoney((string) ($item['rate'] ?? ''));
                $amt = $this->compactMoney((string) ($item['amount'] ?? ''));

                $lines[] = $name;
                $leftMeta = $rate !== '' ? "  {$qty} x {$rate}" : "  Qty {$qty}";
                $lines[] = $this->lrLine($leftMeta, $amt, $cols);

                if ($includeHsnSku) {
                    $sub = $this->formatHsnSkuSubline($item);
                    if ($sub !== '') {
                        $lines[] = $sub;
                    }
                }
            }

            return implode("\n", $lines);
        }

        // Wide 112mm OR 80mm Detailed B2B (with Font B >= 60 cols): ITEM | HSN | QTY | RATE | AMT
        $showHsnCol = ($paperWidthMm >= 100) || ($templateStyle === 'detailed_b2b' && $cols >= 60);
        if ($showHsnCol) {
            $amtW = 11;
            $rateW = 10;
            $qtyW = 6;
            $hsnW = $paperWidthMm >= 100 ? 9 : 8;
            $itemW = max(12, $cols - $amtW - $rateW - $qtyW - $hsnW - 4);

            $lines = [];
            $lines[] = $this->padRight('ITEM', $itemW)
                .' '.$this->padRight('HSN', $hsnW)
                .' '.$this->padLeft('QTY', $qtyW)
                .' '.$this->padLeft('RATE', $rateW)
                .' '.$this->padLeft('AMT', $amtW);
            $lines[] = str_repeat('-', $cols);

            foreach ($items as $item) {
                $name = (string) ($item['name'] ?? 'Item');
                $hsn = trim((string) ($item['hsn'] ?? '')) ?: '-';
                $qty = (string) ($item['qty'] ?? '1');
                $rate = $this->compactMoney((string) ($item['rate'] ?? ''));
                $amt = $this->compactMoney((string) ($item['amount'] ?? ''));

                $nameChunks = $this->splitNameToWidth($name, $itemW);
                $lines[] = $this->padRight($nameChunks[0], $itemW)
                    .' '.$this->padRight(mb_substr($hsn, 0, $hsnW), $hsnW)
                    .' '.$this->padLeft(mb_substr($qty, 0, $qtyW), $qtyW)
                    .' '.$this->padLeft(mb_substr($rate, 0, $rateW), $rateW)
                    .' '.$this->padLeft(mb_substr($amt, 0, $amtW), $amtW);

                for ($i = 1; $i < count($nameChunks); $i++) {
                    $lines[] = '  '.$nameChunks[$i];
                }

                if ($includeHsnSku) {
                    $sub = $this->formatHsnSkuSubline($item, skipHsn: true);
                    if ($sub !== '') {
                        $lines[] = $sub;
                    }
                }
            }

            return implode("\n", $lines);
        }

        // Standard 80mm layout: ITEM | QTY | RATE | AMT
        $amtW = $cols >= 60 ? 11 : 10;
        $rateW = $cols >= 60 ? 10 : 9;
        $qtyW = $cols >= 60 ? 6 : 5;
        $itemW = max(14, $cols - $amtW - $rateW - $qtyW - 3);

        $lines = [];
        $lines[] = $this->padRight('ITEM', $itemW)
            .' '.$this->padLeft('QTY', $qtyW)
            .' '.$this->padLeft('RATE', $rateW)
            .' '.$this->padLeft('AMT', $amtW);
        $lines[] = str_repeat('-', $cols);

        foreach ($items as $item) {
            $name = (string) ($item['name'] ?? 'Item');
            $qty = (string) ($item['qty'] ?? '1');
            $rate = $this->compactMoney((string) ($item['rate'] ?? ''));
            $amt = $this->compactMoney((string) ($item['amount'] ?? ''));

            $nameChunks = $this->splitNameToWidth($name, $itemW);
            $lines[] = $this->padRight($nameChunks[0], $itemW)
                .' '.$this->padLeft(mb_substr($qty, 0, $qtyW), $qtyW)
                .' '.$this->padLeft(mb_substr($rate, 0, $rateW), $rateW)
                .' '.$this->padLeft(mb_substr($amt, 0, $amtW), $amtW);

            for ($i = 1; $i < count($nameChunks); $i++) {
                $lines[] = '  '.$nameChunks[$i];
            }

            if ($includeHsnSku) {
                $sub = $this->formatHsnSkuSubline($item);
                if ($sub !== '') {
                    $lines[] = $sub;
                }
            }
        }

        return implode("\n", $lines);
    }

    /**
     * @param  array<string, mixed>  $item
     */
    private function formatHsnSkuSubline(array $item, bool $skipHsn = false): string
    {
        $sku = trim((string) ($item['sku'] ?? ''));
        $hsn = $skipHsn ? '' : trim((string) ($item['hsn'] ?? ''));
        $parts = array_filter([
            $sku !== '' ? 'SKU:'.$sku : null,
            $hsn !== '' ? 'HSN:'.$hsn : null,
        ]);

        return $parts !== [] ? '  '.implode('  ', $parts) : '';
    }

    private function compactMoney(string $raw): string
    {
        return str_replace('₹', 'Rs.', $raw);
    }

    private function lrLine(string $left, string $right, int $cols): string
    {
        $rLen = mb_strlen($right, 'UTF-8');
        $maxLeft = max(1, $cols - $rLen - 1);
        $lTrim = mb_strlen($left, 'UTF-8') > $maxLeft ? mb_substr($left, 0, $maxLeft, 'UTF-8') : $left;
        $pad = max(1, $cols - mb_strlen($lTrim, 'UTF-8') - $rLen);

        return $lTrim.str_repeat(' ', $pad).$right;
    }

    private function padRight(string $text, int $width): string
    {
        $len = mb_strlen($text, 'UTF-8');
        if ($len >= $width) {
            return mb_substr($text, 0, $width, 'UTF-8');
        }

        return $text.str_repeat(' ', $width - $len);
    }

    private function padLeft(string $text, int $width): string
    {
        $len = mb_strlen($text, 'UTF-8');
        if ($len >= $width) {
            return mb_substr($text, 0, $width, 'UTF-8');
        }

        return str_repeat(' ', $width - $len).$text;
    }

    /**
     * @return list<string>
     */
    private function splitNameToWidth(string $name, int $width): array
    {
        if (mb_strlen($name, 'UTF-8') <= $width) {
            return [$name];
        }

        $words = preg_split('/\s+/u', trim($name)) ?: [$name];
        $chunks = [];
        $current = '';
        foreach ($words as $w) {
            $wLen = mb_strlen($w, 'UTF-8');
            if ($current === '') {
                $current = $wLen > $width ? mb_substr($w, 0, $width, 'UTF-8') : $w;
            } elseif (mb_strlen($current, 'UTF-8') + 1 + $wLen <= $width) {
                $current .= ' '.$w;
            } else {
                $chunks[] = $current;
                $current = $wLen > $width ? mb_substr($w, 0, $width, 'UTF-8') : $w;
            }
        }
        if ($current !== '') {
            $chunks[] = $current;
        }

        return $chunks !== [] ? $chunks : [mb_substr($name, 0, $width, 'UTF-8')];
    }

    /**
     * Map receipt blocks into driver blocks while honoring channel toggles, inline SKU/HSN,
     * QR size & instruction, and template styles (`compact`, `detailed_b2b`, `lean_packing`).
     *
     * @param  list<array<string, mixed>>  $blocks
     * @param  array<string, mixed>  $context
     * @param  array<string, mixed>  $channelConfig
     * @return list<array<string, mixed>>
     */
    private function compilerBlocks(
        array $blocks,
        array $context = [],
        string $channel = 'pos',
        array $channelConfig = [],
        bool $isStoreCopy = false,
        string $templateStyle = 'standard_gst',
        string $thermalLogoMode = EscposDriver::DEFAULT_THERMAL_LOGO_MODE
    ): array {
        $qrSize = EscposDriver::normalizeQrModuleSize($channelConfig['qr_size'] ?? 6);
        $qrInstruction = trim((string) ($channelConfig['qr_instruction'] ?? ''));

        $printValidationQr = array_key_exists('print_validation_qr', $channelConfig)
            ? (bool) $channelConfig['print_validation_qr']
            : ($isStoreCopy ? $channel === 'kiosk' : true);

        $printItemizedLines = array_key_exists('print_itemized_lines', $channelConfig)
            ? (bool) $channelConfig['print_itemized_lines']
            : true;

        $leanMonetaryBlocks = [
            'subtotal_discounts',
            'gst_breakup',
            'grand_total',
            'savings_highlight',
            'payment_tender',
            'upi_qr_code',
            'loyalty_khata',
            'item_mrp_savings',
        ];

        $logoBlockMap = [
            'type' => 'image',
            'src' => '{{store_logo_url}}',
            'align' => 'center',
            'thermal_logo_mode' => $thermalLogoMode,
        ];
        if ($thermalLogoMode !== 'nv_logo') {
            $logoBlockMap['_check'] = 'store_logo_url';
        }

        $map = [
            'store_logo' => $logoBlockMap,
            'store_identity' => ['type' => 'text', 'content' => '{{store_name}}{{store_tagline_line}}', 'align' => 'center', 'weight' => 'bold', 'size' => 'lg', '_check' => 'store_name'],
            'store_contact' => ['type' => 'text', 'content' => '{{store_contact_block}}', 'align' => 'center', 'size' => 'sm', '_check' => 'store_contact_block'],
            'tax_licences' => ['type' => 'text', 'content' => '{{tax_licences_line}}', 'align' => 'center', 'size' => 'sm', '_check' => 'tax_licences_line'],
            'invoice_banner' => ['type' => 'text', 'content' => '{{copy_title}}', 'align' => 'center', 'weight' => 'bold', 'size' => 'md', '_check' => 'copy_title'],
            'invoice_meta' => ['type' => 'text', 'content' => '{{invoice_meta_text}}', 'align' => 'left', 'size' => 'sm', '_check' => 'invoice_meta_text'],
            'register_cashier' => ['type' => 'text', 'content' => '{{register_cashier_line}}', 'align' => 'left', 'size' => 'sm', '_check' => 'register_cashier_line'],
            'customer_info' => ['type' => 'text', 'content' => '{{customer_line}}', 'align' => 'left', 'size' => 'sm', '_check' => 'customer_line'],
            'line_items' => ['type' => 'text', 'content' => '{{items_text}}', 'align' => 'left', 'size' => 'sm', '_check' => 'items_text'],
            'item_mrp_savings' => ['type' => 'text', 'content' => '{{items_mrp_savings_text}}', 'align' => 'left', 'size' => 'sm', '_check' => 'items_mrp_savings_text'],
            'subtotal_discounts' => ['type' => 'text', 'content' => '{{subtotal_discounts_text}}', 'align' => 'left', 'size' => 'sm', '_check' => 'subtotal_discounts_text'],
            'gst_breakup' => ['type' => 'text', 'content' => '{{gst_breakup_text}}', 'align' => 'left', 'size' => 'sm', '_check' => 'gst_breakup_text'],
            'grand_total' => ['type' => 'text', 'content' => 'TOTAL {{total}}', 'align' => 'right', 'weight' => 'bold', 'size' => 'lg'],
            'items_qty_summary' => ['type' => 'text', 'content' => '{{items_qty_summary_line}}', 'align' => 'left', 'size' => 'sm', '_check' => 'items_qty_summary_line'],
            'savings_highlight' => ['type' => 'text', 'content' => '{{savings_highlight_line}}', 'align' => 'center', 'weight' => 'bold', 'size' => 'sm', '_check' => 'savings_highlight_line'],
            'payment_tender' => ['type' => 'text', 'content' => '{{payment_line}}', 'align' => 'left', 'size' => 'sm', '_check' => 'payment_line'],
            'loyalty_khata' => ['type' => 'text', 'content' => '{{loyalty_khata_line}}', 'align' => 'left', 'size' => 'sm', '_check' => 'loyalty_khata_line'],
            'upi_qr_code' => ['type' => 'qr', 'data' => '{{upi_qr_payload}}', 'align' => 'center', 'size' => $qrSize, 'caption' => 'Scan & Pay via UPI', '_check' => 'upi_qr_payload'],
            'invoice_barcode' => ['type' => 'barcode', 'data' => '{{number}}', 'barcodeType' => 'CODE128', 'symbology' => 'CODE128', '_check' => 'number'],
            'footer_policy' => ['type' => 'text', 'content' => '{{footer_policy_text}}', 'align' => 'center', 'size' => 'sm', '_check' => 'footer_policy_text'],
            'store_copy_footer' => ['type' => 'text', 'content' => '{{store_copy_footer_text}}', 'align' => 'center', 'size' => 'sm', '_check' => 'store_copy_footer_text'],
            'validation_qr' => ['type' => 'qr', 'data' => '{{validation_qr}}', 'align' => 'center', 'size' => $qrSize, 'instruction' => $qrInstruction, '_check' => 'validation_qr'],
        ];

        // Compact style emits dividers only before major sections instead of between every single block
        $majorDividerSections = ['invoice_banner', 'line_items', 'subtotal_discounts', 'grand_total', 'payment_tender', 'footer_policy', 'store_copy_footer'];

        $out = [];
        foreach ($blocks as $block) {
            if (! is_array($block) || ($block['enabled'] ?? true) === false) {
                continue;
            }
            $id = (string) ($block['id'] ?? '');

            // Never emit a separate duplicate `item_hsn_sku` section — SKU & HSN are inlined beneath each item row!
            if ($id === 'item_hsn_sku') {
                continue;
            }
            if ($id === 'store_logo' && $thermalLogoMode === 'off') {
                continue;
            }
            if ($id === 'line_items' && ! $printItemizedLines) {
                continue;
            }
            if ($id === 'validation_qr' && ! $printValidationQr) {
                continue;
            }
            if ($templateStyle === 'lean_packing' && in_array($id, $leanMonetaryBlocks, true)) {
                continue;
            }
            if (! isset($map[$id])) {
                continue;
            }

            $row = $map[$id];
            $checkKey = $row['_check'] ?? null;
            unset($row['_check']);

            if ($checkKey !== null && $context !== [] && trim((string) ($context[$checkKey] ?? '')) === '') {
                continue;
            }

            if (isset($block['align']) && in_array($block['align'], ['left', 'center', 'right'], true)) {
                $row['align'] = $block['align'];
            }
            if (array_key_exists('bold', $block)) {
                $row['weight'] = $block['bold'] ? 'bold' : 'regular';
            }
            $size = strtoupper((string) ($block['fontSize'] ?? ''));
            if ($row['type'] === 'text') {
                if ($size === 'L') {
                    $row['size'] = 'lg';
                } elseif ($size === 'M') {
                    $row['size'] = 'md';
                } elseif ($size === 'S') {
                    $row['size'] = 'sm';
                }
            }

            if ($out !== []) {
                $shouldEmitRule = $templateStyle !== 'compact' || in_array($id, $majorDividerSections, true);
                if ($shouldEmitRule) {
                    $out[] = ['type' => 'rule'];
                }
            }
            $out[] = $row;
        }

        if ($out === []) {
            $out[] = ['type' => 'text', 'content' => "{{store_name}}\n{{copy_title}}\n{{number}}\n{{items_text}}\nTOTAL {{total}}", 'align' => 'left'];
        }

        return $out;
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function defaultCustomerBlocks(): array
    {
        return [
            ['id' => 'store_logo', 'enabled' => true],
            ['id' => 'store_identity', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'L'],
            ['id' => 'store_contact', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
            ['id' => 'tax_licences', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
            ['id' => 'invoice_banner', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'M'],
            ['id' => 'invoice_meta', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'register_cashier', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'customer_info', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'line_items', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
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
    }

    /**
     * Lean, purpose-built operational fulfillment Store Copy / Packing Slip blocks:
     * ZERO GST breakup, ZERO subtotal/grand total/cash tender, ZERO customer return policy.
     *
     * @return list<array<string, mixed>>
     */
    private function defaultStoreBlocks(): array
    {
        return [
            ['id' => 'invoice_banner', 'enabled' => true, 'align' => 'center', 'bold' => true, 'fontSize' => 'M'],
            ['id' => 'invoice_meta', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'register_cashier', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'customer_info', 'enabled' => true, 'align' => 'left', 'fontSize' => 'S'],
            ['id' => 'line_items', 'enabled' => true, 'align' => 'left', 'fontSize' => 'M'],
            ['id' => 'items_qty_summary', 'enabled' => true, 'align' => 'left', 'bold' => true, 'fontSize' => 'S'],
            ['id' => 'validation_qr', 'enabled' => true, 'align' => 'center'],
            ['id' => 'store_copy_footer', 'enabled' => true, 'align' => 'center', 'fontSize' => 'S'],
        ];
    }

    private function hasPrintableSetup(Store $store, string $channel, ?Store $brandStore = null): bool
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $printer = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
        if (is_array($printer['channels'][$channel] ?? null)) {
            return true;
        }

        if ($this->hasWarehouseOrTerminalPrinters($store->id)) {
            return true;
        }

        if (DB::table('printers')
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->exists()) {
            return true;
        }

        if (Schema::hasTable('print_profiles') && DB::table('print_profiles')
            ->where('store_id', $store->id)
            ->where('document_kind', DocumentKind::RECEIPT->value)
            ->exists()) {
            return true;
        }

        if ($brandStore && (string) $brandStore->id !== (string) $store->id) {
            $brandPrinter = is_array($brandStore->settings['printer'] ?? null) ? $brandStore->settings['printer'] : [];
            if (is_array($brandPrinter['channels'][$channel] ?? null)) {
                return true;
            }
        }

        return false;
    }

    private function hasWarehouseOrTerminalPrinters(string $storeId): bool
    {
        $hasDeptPrinter = DB::table('warehouse_departments')
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->whereNotNull('printer_id')
            ->exists();
        if ($hasDeptPrinter) {
            return true;
        }

        return DB::table('counters')
            ->where('store_id', $storeId)
            ->whereIn('kind', ['pos', 'kiosk'])
            ->whereNotNull('receipt_printer_id')
            ->exists();
    }

    private function resolveCustomerReceiptPrinter(string $storeId, ?string $counterId, mixed $channelFallback, ?string $branchDefault): ?string
    {
        if ($counterId) {
            $counterPrinterId = DB::table('counters')
                ->where('id', $counterId)
                ->where('store_id', $storeId)
                ->value('receipt_printer_id');
            if ($counterPrinterId) {
                $valid = DB::table('printers')
                    ->where('id', $counterPrinterId)
                    ->where('store_id', $storeId)
                    ->whereNull('deleted_at')
                    ->where('is_active', true)
                    ->exists();
                if ($valid) {
                    return (string) $counterPrinterId;
                }
            }
        }

        // Honor explicit channel customer_printer_id before generic POS receipt fallback
        $explicitChannelPrinter = $this->activePrinterId($storeId, $channelFallback);
        if ($explicitChannelPrinter) {
            return $explicitChannelPrinter;
        }

        // Honor explicit receipt print profile if configured
        if (Schema::hasTable('print_profiles')) {
            $profilePrinterId = DB::table('print_profiles')
                ->where('store_id', $storeId)
                ->where('document_kind', DocumentKind::RECEIPT->value)
                ->value('printer_id');
            if ($profilePrinterId) {
                $validProfile = $this->activePrinterId($storeId, (string) $profilePrinterId);
                if ($validProfile) {
                    return $validProfile;
                }
            }
        }

        $defaultPosPrinter = DB::table('printers')
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->where('is_pos_receipt', true)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->value('id');

        if ($defaultPosPrinter) {
            return (string) $defaultPosPrinter;
        }

        return $this->activePrinterId($storeId, $branchDefault);
    }

    private function defaultBranchPrinterId(string $storeId): ?string
    {
        $id = DB::table('printers')
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->value('id');

        return $id ? (string) $id : null;
    }

    /**
     * @return array{unavailable: bool, status: string, name: string}|null
     */
    private function printerStatusInfo(string $id, string $storeId): ?array
    {
        $row = DB::table('printers')
            ->where('id', $id)
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->first(['name', 'transport', 'is_active', 'status', 'last_heartbeat_at']);
        if (! $row) {
            return ['unavailable' => true, 'status' => 'offline', 'name' => 'PRIMARY PRINTER'];
        }
        $status = strtolower((string) ($row->status ?? 'online'));
        $transport = strtolower((string) ($row->transport ?? ''));
        $unavailable = ! $row->is_active || in_array($status, ['offline', 'paper_out', 'error'], true);

        if (! $unavailable) {
            if ($row->last_heartbeat_at !== null) {
                try {
                    if (Carbon::parse((string) $row->last_heartbeat_at)->lt(now()->subSeconds(60))) {
                        $unavailable = true;
                        $status = 'offline';
                    }
                } catch (Throwable) {
                }
            } elseif ($transport === 'agent') {
                // Agent-managed printer that has never sent a heartbeat is offline and should fail over.
                $unavailable = true;
                $status = 'offline';
            }
        }

        return [
            'unavailable' => $unavailable,
            'status' => $status,
            'name' => (string) ($row->name ?? 'PRIMARY PRINTER'),
        ];
    }

    private function isPrinterOffline(string $id, ?string $storeId = null): bool
    {
        $query = DB::table('printers')
            ->where('id', $id)
            ->whereNull('deleted_at');
        if ($storeId !== null) {
            $query->where('store_id', $storeId);
        }
        $row = $query->first(['transport', 'is_active', 'status', 'last_heartbeat_at']);
        if (! $row || ! $row->is_active) {
            return true;
        }
        if (in_array(strtolower((string) ($row->status ?? '')), ['offline', 'paper_out', 'error'], true)) {
            return true;
        }
        if ($row->last_heartbeat_at !== null) {
            try {
                if (Carbon::parse((string) $row->last_heartbeat_at)->lt(now()->subSeconds(60))) {
                    return true;
                }
            } catch (Throwable) {
                return false;
            }
        } elseif (strtolower((string) ($row->transport ?? '')) === 'agent') {
            return true;
        }

        return false;
    }

    private function onlinePrinterId(string $storeId, mixed ...$candidates): ?string
    {
        foreach ($candidates as $id) {
            if (! is_string($id) || $id === '' || str_starts_with($id, 'prn-')) {
                continue;
            }
            if (! $this->isPrinterOffline($id, $storeId)) {
                return $id;
            }
        }

        return null;
    }

    private function activePrinterId(string $storeId, mixed ...$candidates): ?string
    {
        foreach ($candidates as $id) {
            if (! is_string($id) || $id === '' || str_starts_with($id, 'prn-')) {
                continue;
            }
            $isActive = DB::table('printers')
                ->where('id', $id)
                ->where('store_id', $storeId)
                ->whereNull('deleted_at')
                ->where('is_active', true)
                ->exists();
            if ($isActive) {
                return $id;
            }
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $context
     * @return array<string, mixed>
     */
    private function applyDuplicateWatermark(array $context): array
    {
        $title = trim((string) ($context['copy_title'] ?? ''));
        if (! str_contains(strtoupper($title), 'DUPLICATE REPRINT')) {
            $context['copy_title'] = $title !== ''
                ? "*** DUPLICATE REPRINT ***\n".$title
                : '*** DUPLICATE REPRINT ***';
        }

        return $context;
    }

    /**
     * @param  Collection<int, object>  $lines
     * @return array<string, mixed>
     */
    private function saleContext(object $sale, $lines, Store $store): array
    {
        $itemIds = $lines->pluck('store_item_id')->filter()->unique()->values()->all();
        $skuMap = $itemIds !== []
            ? DB::table('store_items')->whereIn('id', $itemIds)->pluck('sku', 'id')->all()
            : [];
        $mrpMap = $itemIds !== []
            ? DB::table('store_item_prices')
                ->whereIn('store_item_id', $itemIds)
                ->orderByDesc('starts_at')
                ->get(['store_item_id', 'mrp_paise'])
                ->unique('store_item_id')
                ->pluck('mrp_paise', 'store_item_id')
                ->all()
            : [];

        $items = [];
        $mrpLines = [];
        $totalQty = 0.0;
        $mrpSavingsPaise = 0;
        $gstBuckets = [];

        foreach ($lines as $line) {
            $name = (string) ($line->description_snapshot ?? 'Item');
            $qtyNum = (float) ($line->qty ?? 1);
            $qtyStr = $this->formatQty($qtyNum);
            $unitPrice = (int) ($line->unit_price_paise ?? 0);
            $lineTotal = (int) ($line->line_total_paise ?? 0);
            $totalQty += $qtyNum;

            $itemId = (string) ($line->store_item_id ?? '');
            $sku = $itemId !== '' ? (string) ($skuMap[$itemId] ?? '') : '';
            $hsn = (string) ($line->hsn_snapshot ?? '');

            $items[] = [
                'name' => $name,
                'qty' => $qtyStr,
                'unit_price_paise' => $unitPrice,
                'rate' => $this->money($unitPrice),
                'amount_paise' => $lineTotal,
                'amount' => $this->money($lineTotal),
                'sku' => $sku,
                'hsn' => $hsn,
            ];

            $mrpUnit = $itemId !== '' ? (int) ($mrpMap[$itemId] ?? 0) : 0;
            if ($mrpUnit > $unitPrice) {
                $lineSaving = (int) round(($mrpUnit - $unitPrice) * $qtyNum);
                $mrpSavingsPaise += $lineSaving;
                $mrpLines[] = mb_substr($name, 0, 16).' MRP '.$this->money($mrpUnit).' Save '.$this->money($lineSaving);
            }

            $bps = (int) ($line->gst_bps ?? 0);
            $cgst = (int) ($line->cgst_paise ?? 0);
            $sgst = (int) ($line->sgst_paise ?? 0);
            $igst = (int) ($line->igst_paise ?? 0);
            $cess = (int) ($line->cess_paise ?? 0);
            if ($bps > 0 || ($cgst + $sgst + $igst + $cess) > 0) {
                $rateKey = number_format($bps / 100, 1);
                if (! isset($gstBuckets[$rateKey])) {
                    $gstBuckets[$rateKey] = ['taxable' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'cess' => 0];
                }
                $gstBuckets[$rateKey]['taxable'] += (int) ($line->taxable_paise ?? 0);
                $gstBuckets[$rateKey]['cgst'] += $cgst;
                $gstBuckets[$rateKey]['sgst'] += $sgst;
                $gstBuckets[$rateKey]['igst'] += $igst;
                $gstBuckets[$rateKey]['cess'] += $cess;
            }
        }

        $gstLines = [];
        foreach ($gstBuckets as $rate => $b) {
            $cessSuffix = $b['cess'] > 0 ? ' Cess '.$this->money($b['cess']) : '';
            if ($b['igst'] > 0) {
                $gstLines[] = "GST {$rate}%: Taxbl ".$this->money($b['taxable']).' IGST '.$this->money($b['igst']).$cessSuffix;
            } elseif ($b['cgst'] > 0 || $b['sgst'] > 0) {
                $gstLines[] = "GST {$rate}%: Taxbl ".$this->money($b['taxable']).' CGST '.$this->money($b['cgst']).' SGST '.$this->money($b['sgst']).$cessSuffix;
            } elseif ($b['cess'] > 0) {
                $gstLines[] = 'Cess: Taxbl '.$this->money($b['taxable']).$cessSuffix;
            }
        }
        $saleCgst = (int) ($sale->cgst_paise ?? 0);
        $saleSgst = (int) ($sale->sgst_paise ?? 0);
        $saleIgst = (int) ($sale->igst_paise ?? 0);
        $saleCess = (int) ($sale->cess_paise ?? 0);
        if ($gstLines === [] && ($saleCgst + $saleSgst + $saleIgst + $saleCess) > 0) {
            $parts = [];
            if ($saleIgst > 0) {
                $parts[] = 'IGST: '.$this->money($saleIgst);
            } elseif (($saleCgst + $saleSgst) > 0) {
                $parts[] = 'CGST: '.$this->money($saleCgst).' | SGST: '.$this->money($saleSgst);
            }
            if ($saleCess > 0) {
                $parts[] = 'Cess: '.$this->money($saleCess);
            }
            if ($parts !== []) {
                $gstLines[] = implode(' | ', $parts);
            }
        }

        $payments = DB::table('sale_payments')->where('sale_id', $sale->id)->get();
        $hasCash = false;
        $paymentBits = [];
        $totalChange = 0;
        foreach ($payments as $p) {
            $method = strtolower((string) ($p->method ?? 'cash'));
            if ($method === 'cash') {
                $hasCash = true;
            }
            $paymentBits[] = strtoupper($method).' '.$this->money((int) ($p->amount_paise ?? 0));
            $totalChange += (int) ($p->change_paise ?? 0);
        }
        $paymentLine = $paymentBits !== []
            ? 'Payment: '.implode(' + ', $paymentBits).($totalChange > 0 ? ' | Change: '.$this->money($totalChange) : '')
            : 'Payment: CASH';

        $counterLabel = ! empty($sale->counter_id)
            ? (string) (DB::table('counters')->where('id', $sale->counter_id)->value('name') ?? '')
            : '';
        $cashierName = '';
        if (! empty($sale->shift_id)) {
            $shiftUserId = DB::table('shifts')->where('id', $sale->shift_id)->value('user_id');
            if ($shiftUserId) {
                $cashierName = (string) (DB::table('users')->where('id', $shiftUserId)->value('name') ?? '');
            }
        }
        $registerLine = implode(' | ', array_filter([
            'POS',
            $counterLabel !== '' ? 'Counter: '.$counterLabel : null,
            $cashierName !== '' ? 'Cashier: '.$cashierName : null,
        ]));

        $customer = ! empty($sale->customer_id)
            ? DB::table('customers')->where('id', $sale->customer_id)->first()
            : null;
        $customerStr = $customer
            ? trim((string) ($customer->name ?? '').' '.(string) ($customer->phone_e164 ?? ''))
            : '';
        $customerGstin = $customer ? trim((string) ($customer->gstin ?? '')) : '';

        $loyaltyBits = [];
        if ($customer) {
            $earned = (int) DB::table('loyalty_entries')->where('sale_id', $sale->id)->where('direction', 'earn')->sum('points');
            if ($earned > 0 || (int) ($customer->loyalty_points ?? 0) > 0) {
                $loyaltyBits[] = 'Loyalty Pts: '.(int) ($customer->loyalty_points ?? 0).($earned > 0 ? " (+{$earned})" : '');
            }
        }

        $discountPaise = (int) ($sale->discount_paise ?? 0);
        $totalSavings = $mrpSavingsPaise + $discountPaise;
        $token = isset($sale->token_number) && $sale->token_number !== null ? (string) $sale->token_number : '';
        $qr = 'POS-'.($sale->number ?? $sale->id);
        $localWhen = OrderNumberGenerator::formatStoreTimestamp($store, $sale->created_at ?? now());

        return $this->baseContext(
            dispatchStore: $store,
            brandStore: $store,
            channel: 'POS',
            copyTitle: '',
            number: (string) ($sale->number ?? $sale->id),
            items: $items,
            total: (int) $sale->total_paise,
            subtotal: (int) ($sale->subtotal_paise ?? $sale->total_paise),
            discount: $discountPaise,
            when: $localWhen,
            qr: $qr,
            token: $token,
            customer: $customerStr,
            payment: $paymentLine,
            extra: [
                '_has_cash_payment' => $hasCash,
                'customer_gstin' => $customerGstin,
                'register_cashier_line' => $registerLine,
                'items_mrp_savings_text' => implode("\n", $mrpLines),
                'gst_breakup_text' => implode("\n", $gstLines),
                'items_qty_summary_line' => 'Items: '.count($items).' | Total Qty: '.$this->formatQty($totalQty),
                'savings_highlight_line' => $totalSavings > 0 ? 'You Saved '.$this->money($totalSavings).'!' : '',
                'loyalty_khata_line' => implode(' | ', $loyaltyBits),
            ],
        );
    }

    /**
     * @param  Collection<int, object>  $lines
     * @return array<string, mixed>
     */
    private function orderContext(object $order, $lines, Store $dispatchStore, Store $brandStore, string $channel): array
    {
        $itemIds = $lines->pluck('store_item_id')->filter()->unique()->values()->all();
        $skuMap = $itemIds !== []
            ? DB::table('store_items')->whereIn('id', $itemIds)->pluck('sku', 'id')->all()
            : [];
        $mrpMap = $itemIds !== []
            ? DB::table('store_item_prices')
                ->whereIn('store_item_id', $itemIds)
                ->orderByDesc('starts_at')
                ->get(['store_item_id', 'mrp_paise'])
                ->unique('store_item_id')
                ->pluck('mrp_paise', 'store_item_id')
                ->all()
            : [];

        $hsnMap = ($itemIds !== [] && Schema::hasColumn('store_items', 'hsn_code'))
            ? DB::table('store_items')->whereIn('id', $itemIds)->pluck('hsn_code', 'id')->all()
            : [];

        $items = [];
        $mrpLines = [];
        $totalQty = 0.0;
        $mrpSavingsPaise = 0;

        foreach ($lines as $line) {
            $name = (string) ($line->name_snapshot ?? 'Item');
            $qtyNum = (float) ($line->qty ?? 1);
            $qtyStr = $this->formatQty($qtyNum);
            $unitPrice = (int) ($line->unit_price_paise ?? 0);
            $lineTotal = (int) round($qtyNum * $unitPrice);
            $totalQty += $qtyNum;

            $itemId = (string) ($line->store_item_id ?? '');
            $sku = $itemId !== '' ? (string) ($skuMap[$itemId] ?? '') : '';
            $lineHsn = property_exists($line, 'hsn_snapshot') && is_string($line->hsn_snapshot) && trim($line->hsn_snapshot) !== ''
                ? trim($line->hsn_snapshot)
                : ($itemId !== '' ? (string) ($hsnMap[$itemId] ?? '') : '');

            $items[] = [
                'name' => $name,
                'qty' => $qtyStr,
                'unit_price_paise' => $unitPrice,
                'rate' => $this->money($unitPrice),
                'amount_paise' => $lineTotal,
                'amount' => $this->money($lineTotal),
                'sku' => $sku,
                'hsn' => $lineHsn,
            ];

            $mrpUnit = $itemId !== '' ? (int) ($mrpMap[$itemId] ?? 0) : 0;
            if ($mrpUnit > $unitPrice) {
                $lineSaving = (int) round(($mrpUnit - $unitPrice) * $qtyNum);
                $mrpSavingsPaise += $lineSaving;
                $mrpLines[] = mb_substr($name, 0, 16).' MRP '.$this->money($mrpUnit).' Save '.$this->money($lineSaving);
            }
        }

        $snap = is_string($order->address_snapshot ?? null)
            ? (json_decode((string) $order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);

        $deliveryAddress = trim(implode(', ', array_filter([
            $snap['address'] ?? ($snap['line1'] ?? null),
            $snap['landmark'] ?? null,
            $snap['city'] ?? null,
            $snap['pincode'] ?? null,
        ])));
        $deliveryInstructions = trim((string) ($snap['instructions'] ?? $snap['delivery_notes'] ?? $snap['note'] ?? ($order->notes ?? '')));
        $customerGstin = trim((string) ($snap['gstin'] ?? ''));

        $gstLines = [];
        if (! empty($order->sale_id)) {
            $sale = DB::table('sales')->where('id', $order->sale_id)->first();
            $saleLines = $sale ? DB::table('sale_lines')->where('sale_id', $sale->id)->get() : collect();
            $saleBuckets = [];
            foreach ($saleLines as $sl) {
                $bps = (int) ($sl->gst_bps ?? 0);
                $cgst = (int) ($sl->cgst_paise ?? 0);
                $sgst = (int) ($sl->sgst_paise ?? 0);
                $igst = (int) ($sl->igst_paise ?? 0);
                $cess = (int) ($sl->cess_paise ?? 0);
                if ($bps > 0 || ($cgst + $sgst + $igst + $cess) > 0) {
                    $rk = number_format($bps / 100, 1);
                    if (! isset($saleBuckets[$rk])) {
                        $saleBuckets[$rk] = ['taxable' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'cess' => 0];
                    }
                    $saleBuckets[$rk]['taxable'] += (int) ($sl->taxable_paise ?? 0);
                    $saleBuckets[$rk]['cgst'] += $cgst;
                    $saleBuckets[$rk]['sgst'] += $sgst;
                    $saleBuckets[$rk]['igst'] += $igst;
                    $saleBuckets[$rk]['cess'] += $cess;
                }
            }
            foreach ($saleBuckets as $rate => $b) {
                $cessSuffix = $b['cess'] > 0 ? ' Cess '.$this->money($b['cess']) : '';
                if ($b['igst'] > 0) {
                    $gstLines[] = "GST {$rate}%: Taxbl ".$this->money($b['taxable']).' IGST '.$this->money($b['igst']).$cessSuffix;
                } elseif ($b['cgst'] > 0 || $b['sgst'] > 0) {
                    $gstLines[] = "GST {$rate}%: Taxbl ".$this->money($b['taxable']).' CGST '.$this->money($b['cgst']).' SGST '.$this->money($b['sgst']).$cessSuffix;
                } elseif ($b['cess'] > 0) {
                    $gstLines[] = 'Cess: Taxbl '.$this->money($b['taxable']).$cessSuffix;
                }
            }
            if ($gstLines === [] && $sale) {
                $parts = [];
                if ((int) ($sale->igst_paise ?? 0) > 0) {
                    $parts[] = 'IGST: '.$this->money((int) $sale->igst_paise);
                } elseif (((int) ($sale->cgst_paise ?? 0)) + ((int) ($sale->sgst_paise ?? 0)) > 0) {
                    $parts[] = 'CGST: '.$this->money((int) $sale->cgst_paise).' | SGST: '.$this->money((int) $sale->sgst_paise);
                }
                if ((int) ($sale->cess_paise ?? 0) > 0) {
                    $parts[] = 'Cess: '.$this->money((int) $sale->cess_paise);
                }
                if ($parts !== []) {
                    $gstLines[] = implode(' | ', $parts);
                }
            }
        } else {
            $snapIgst = (int) ($snap['igst_paise'] ?? 0);
            $snapCgst = (int) ($snap['cgst_paise'] ?? 0);
            $snapSgst = (int) ($snap['sgst_paise'] ?? 0);
            $snapCess = (int) ($snap['cess_paise'] ?? 0);
            $parts = [];
            if ($snapIgst > 0) {
                $igstPct = $snap['igst_pct'] ?? '';
                $parts[] = 'IGST'.($igstPct !== '' ? " ({$igstPct}%)" : '').': '.$this->money($snapIgst);
            } elseif (($snapCgst + $snapSgst) > 0) {
                $cgstPct = $snap['cgst_pct'] ?? '';
                $sgstPct = $snap['sgst_pct'] ?? '';
                $parts[] = 'CGST'.($cgstPct !== '' ? " ({$cgstPct}%)" : '').': '.$this->money($snapCgst)
                    .' | SGST'.($sgstPct !== '' ? " ({$sgstPct}%)" : '').': '.$this->money($snapSgst);
            }
            if ($snapCess > 0) {
                $parts[] = 'Cess: '.$this->money($snapCess);
            }
            if ($parts !== []) {
                $gstLines[] = implode(' | ', $parts);
            }
        }

        $qr = (string) ($order->pickup_qr ?: $order->number);
        $token = (string) ($order->token_number ?: '');
        $customer = trim((string) $order->customer_name.' '.$order->customer_phone);
        $fulfillment = (string) ($order->fulfillment ?? '');
        $payMethod = strtoupper(str_replace('_', ' ', (string) ($order->payment_method ?? 'COD')));
        $payStatus = strtoupper((string) ($order->payment_status ?? 'UNPAID'));
        $paymentLine = "Payment: {$payMethod} ({$payStatus})";

        $terminalCode = ! empty($order->terminal_id)
            ? (string) (DB::table('counters')->where('id', $order->terminal_id)->value('code') ?? '')
            : '';
        $registerLine = implode(' | ', array_filter([
            strtoupper($channel),
            $fulfillment !== '' ? ucfirst($fulfillment) : null,
            $terminalCode !== '' ? 'Terminal: '.$terminalCode : null,
        ]));

        $loyaltyLine = '';
        if (! empty($order->customer_id)) {
            $cust = DB::table('customers')->where('id', $order->customer_id)->first();
            if ($cust) {
                if ($customerGstin === '' && ! empty($cust->gstin)) {
                    $customerGstin = trim((string) $cust->gstin);
                }
                if ((int) ($cust->loyalty_points ?? 0) > 0) {
                    $loyaltyLine = 'Loyalty Pts: '.(int) $cust->loyalty_points;
                }
            }
        }

        $discountPaise = (int) ($order->discount_paise ?? 0);
        $totalSavings = $mrpSavingsPaise + $discountPaise;
        $copyTitle = $fulfillment === 'pickup'
            ? 'TAX INVOICE · STORE PICKUP'
            : ($fulfillment === 'delivery' ? 'TAX INVOICE · DELIVERY' : 'TAX INVOICE · ORDER');
        $localWhen = OrderNumberGenerator::formatStoreTimestamp($brandStore, $order->created_at ?? now());

        return $this->baseContext(
            dispatchStore: $dispatchStore,
            brandStore: $brandStore,
            channel: strtoupper($channel),
            copyTitle: $copyTitle,
            number: (string) $order->number,
            items: $items,
            total: (int) $order->total_paise,
            subtotal: (int) ($order->subtotal_paise ?? $order->total_paise),
            discount: $discountPaise,
            when: $localWhen,
            qr: $qr,
            token: $token,
            customer: $customer,
            payment: $paymentLine,
            extra: [
                '_has_cash_payment' => false,
                'customer_gstin' => $customerGstin,
                'delivery_address' => $deliveryAddress,
                'delivery_instructions' => $deliveryInstructions,
                'register_cashier_line' => $registerLine,
                'items_mrp_savings_text' => implode("\n", $mrpLines),
                'gst_breakup_text' => implode("\n", $gstLines),
                'items_qty_summary_line' => 'Items: '.count($items).' | Total Qty: '.$this->formatQty($totalQty),
                'savings_highlight_line' => $totalSavings > 0 ? 'You Saved '.$this->money($totalSavings).'!' : '',
                'loyalty_khata_line' => $loyaltyLine,
            ],
        );
    }

    /**
     * Build rich receipt context reading ALL `/printer-setup` overrides from `$brandStore->settings['printer']`
     * with brand-name fallback chain, tenant logo fallback, and UPI VPA resolution.
     *
     * @param  list<array<string, mixed>>  $items
     * @param  array<string, mixed>  $extra
     * @return array<string, mixed>
     */
    private function baseContext(
        Store $dispatchStore,
        Store $brandStore,
        string $channel,
        string $copyTitle,
        string $number,
        array $items,
        int $total,
        int $subtotal,
        int $discount,
        string $when,
        string $qr,
        string $token,
        string $customer,
        string $payment,
        array $extra = []
    ): array {
        $brandSettings = is_array($brandStore->settings) ? $brandStore->settings : [];
        $printerCfg = is_array($brandSettings['printer'] ?? null) ? $brandSettings['printer'] : [];
        $tenantCfg = is_array($brandSettings['tenant'] ?? null) ? $brandSettings['tenant'] : [];

        $tenantRow = DB::table('tenants')
            ->where('id', $brandStore->tenant_id)
            ->first(['name', 'settings']);
        $tenantRowSettings = [];
        if ($tenantRow && ! empty($tenantRow->settings)) {
            $tenantRowSettings = is_string($tenantRow->settings)
                ? (json_decode($tenantRow->settings, true) ?: [])
                : (is_array($tenantRow->settings) ? $tenantRow->settings : []);
        }

        // Brand Name priority: printer.headerStoreName -> tenantCfg.tradeName -> tenantCfg.businessName -> tenants.name -> $brandStore->name
        $storeName = trim((string) ($printerCfg['headerStoreName'] ?? ''))
            ?: trim((string) ($tenantCfg['tradeName'] ?? ''))
            ?: trim((string) ($tenantCfg['businessName'] ?? ''))
            ?: trim((string) ($tenantRow->name ?? ''))
            ?: trim((string) $brandStore->name);

        $rawBranchName = trim((string) ($brandStore->name ?? ''));
        $branchName = ($rawBranchName !== '' && strcasecmp($rawBranchName, $storeName) !== 0)
            ? $rawBranchName
            : '';

        $tagline = trim((string) ($printerCfg['headerTagline'] ?? ''));
        $address = trim((string) ($printerCfg['headerAddress'] ?? ''))
            ?: trim(implode(', ', array_filter([$brandStore->address_line, $brandStore->city, $brandStore->pincode])));
        $phone = trim((string) ($printerCfg['headerPhone'] ?? ''))
            ?: trim((string) ($brandStore->phone ?? $brandSettings['contact_phone'] ?? $tenantCfg['supportPhone'] ?? ''));
        $gstin = trim((string) ($printerCfg['headerGstin'] ?? ''))
            ?: trim((string) ($brandStore->gstin ?? $tenantCfg['gstin'] ?? ''));
        $fssai = trim((string) ($printerCfg['headerFssai'] ?? ''))
            ?: trim((string) ($brandStore->fssai_number ?? $tenantCfg['fssai'] ?? ''));
        $drugLic = trim((string) ($printerCfg['headerDrugLic'] ?? ''))
            ?: trim((string) ($brandStore->drug_license_number ?? $tenantCfg['drugLicense'] ?? ''));

        $defaultTitle = (bool) ($brandStore->is_composition_dealer ?? $tenantCfg['isCompositionDealer'] ?? false)
            ? 'BILL OF SUPPLY'
            : 'TAX INVOICE';
        $invoiceTitle = $copyTitle !== ''
            ? $copyTitle
            : (trim((string) ($printerCfg['invoiceTitle'] ?? '')) ?: $defaultTitle);

        $upiVpa = $this->upiResolver()->resolve($brandStore);
        $upiPayload = ($upiVpa !== '' && $total > 0)
            ? 'upi://pay?pa='.rawurlencode($upiVpa)
                .'&pn='.rawurlencode($storeName)
                .'&am='.number_format($total / 100, 2, '.', '')
                .'&cu=INR&tn='.rawurlencode($number)
            : '';

        $returnPolicy = trim((string) ($printerCfg['returnPolicyText'] ?? ''));
        $footerThankYou = trim((string) ($printerCfg['footerThankYou'] ?? ''))
            ?: trim((string) ($brandSettings['receipt_footer'] ?? ''))
            ?: 'Thank you for shopping with us!';
        $footerPolicyText = implode("\n", array_filter([$returnPolicy, $footerThankYou]));

        $logoUrl = '';
        foreach ([
            $printerCfg['storeLogoUrl'] ?? null,
            $printerCfg['headerLogoUrl'] ?? null,
            $brandSettings['logo_url'] ?? null,
            $tenantCfg['logoUrl'] ?? null,
            $brandSettings['online_store']['branding']['logoUrl'] ?? null,
            $brandSettings['online_store']['branding']['logo_url'] ?? null,
            $tenantRowSettings['logo_url'] ?? null,
            $tenantRowSettings['brand']['logo_url'] ?? null,
        ] as $candidateLogo) {
            $trimmedLogo = trim((string) ($candidateLogo ?? ''));
            if ($trimmedLogo !== '') {
                $logoUrl = $trimmedLogo;
                break;
            }
        }

        $taxLicenceBits = array_filter([
            $gstin !== '' ? 'GSTIN: '.$gstin : null,
            $fssai !== '' ? 'FSSAI: '.$fssai : null,
            $drugLic !== '' ? 'DL: '.$drugLic : null,
        ]);

        $contactParts = [];
        if ($branchName !== '' && ($address === '' || stripos($address, $branchName) === false)) {
            $contactParts[] = 'Branch: '.$branchName;
        }
        if ($address !== '') {
            $contactParts[] = $address;
        }
        if ($phone !== '') {
            $contactParts[] = 'Ph: '.$phone;
        }
        $contactBlock = implode("\n", $contactParts);

        $subtotalLines = ['Subtotal: '.$this->money($subtotal)];
        if ($discount > 0) {
            $subtotalLines[] = 'Discount: -'.$this->money($discount);
        }

        $base = [
            'store_logo_url' => $logoUrl,
            'store_name' => $storeName,
            'branch_name' => $branchName,
            'store_tagline_line' => $tagline !== '' ? "\n".$tagline : '',
            'store_address' => $address,
            'store_phone' => $phone,
            'store_contact_block' => $contactBlock,
            'gstin_line' => $gstin !== '' ? 'GSTIN '.$gstin : '',
            'tax_licences_line' => implode(' | ', $taxLicenceBits),
            'copy_title' => $invoiceTitle,
            'channel_label' => $channel,
            'department' => $channel,
            'register_cashier_line' => $channel,
            'number' => $number,
            'token' => $token,
            'dispatch_note_line' => '',
            'when' => $when,
            'invoice_meta_text' => '',
            'customer_line' => $customer !== '' ? 'Customer: '.$customer : '',
            'customer_gstin' => '',
            'delivery_address' => '',
            'delivery_instructions' => '',
            'items_text' => $this->itemsText($items),
            'line_items' => $items,
            'items_mrp_savings_text' => '',
            'subtotal' => $this->money($subtotal),
            'discount' => $this->money($discount),
            'subtotal_discounts_text' => implode("\n", $subtotalLines),
            'gst_breakup_text' => '',
            'total' => $this->money($total),
            'items_qty_summary_line' => '',
            'savings_highlight_line' => '',
            'payment_line' => $payment,
            'loyalty_khata_line' => '',
            'upi_qr_payload' => $upiPayload,
            'footer' => $footerThankYou,
            'footer_policy_text' => $footerPolicyText,
            'store_copy_footer_text' => 'INTERNAL STORE COPY · DO NOT ISSUE AS TAX INVOICE',
            'validation_qr' => $qr,
            '_has_cash_payment' => false,
        ];

        return array_merge($base, $extra);
    }

    private function upiResolver(): UpiVpaResolver
    {
        return $this->upiVpaResolver ?? app(UpiVpaResolver::class);
    }

    /**
     * @param  list<array<string, mixed>>  $items
     */
    private function itemsText(array $items, bool $checklist = false): string
    {
        return collect($items)->map(function ($item) use ($checklist): string {
            $prefix = $checklist ? '[ ] ' : '';

            return $prefix.($item['qty'] ?? '1').' x '.($item['name'] ?? 'Item').'  '.($item['amount'] ?? '');
        })->implode("\n");
    }

    private function formatQty(float $qty): string
    {
        return fmod($qty, 1.0) === 0.0
            ? (string) (int) $qty
            : rtrim(rtrim(number_format($qty, 3, '.', ''), '0'), '.');
    }

    private function money(int $paise): string
    {
        return '₹'.number_format($paise / 100, 2);
    }

    /**
     * Customer receipt is queued first. The store copy follows it on the same roll.
     * When ONLY customer receipt is printed (`! $storeOn`), ALWAYS cut at the end (`$end`, NEVER `'none'`).
     *
     * @param  array<string, mixed>  $channelConfig
     * @return array{customer: string, store: string}
     */
    private function cuts(array $channelConfig, bool $storeOn): array
    {
        $style = (string) ($channelConfig['cut_style'] ?? 'partial_then_full');
        $between = array_key_exists('cut_between', $channelConfig)
            ? (bool) $channelConfig['cut_between']
            : (bool) ($channelConfig['cut_paper'] ?? true);
        $end = $style === 'partial' ? 'partial' : 'full';

        if (! $storeOn) {
            return ['customer' => $end, 'store' => 'none'];
        }
        if (! $between) {
            return ['customer' => 'none', 'store' => $end];
        }

        return match ($style) {
            'full' => ['customer' => 'full', 'store' => 'full'],
            'partial' => ['customer' => 'partial', 'store' => 'partial'],
            default => ['customer' => 'partial', 'store' => 'full'],
        };
    }

    private function printerId(string $storeId, mixed $preferred, mixed $fallback): ?string
    {
        return $this->activePrinterId($storeId, $preferred, $fallback);
    }
}
