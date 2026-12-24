<?php

namespace App\Modules\Printing\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Catalog\Models\Product;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class InvoicePdfController extends Controller
{
    public function __construct(
        private DocumentPdfService $pdf,
        private StorefrontCustomerAuthService $storefrontAuth,
        private ReceiptDispatch $receiptDispatch,
        private TenantContext $tenantContext,
    ) {}

    /**
     * GET /api/v1/public/stores/{slug}/orders/{order}/invoice-pdf
     * Storefront Customer A4 GST Tax Invoice PDF.
     * Accessible ONLY by:
     *   1) Authenticated storefront customer who owns the order, OR
     *   2) Valid `token` / `tracking_token` query param (or `X-Order-Token` header), OR
     *   3) Matching 10-digit `phone` query param.
     */
    public function publicOrderInvoicePdf(Request $request, string $slug, string $orderRef): Response|JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $order = DB::table('orders')
            ->where('store_id', $store->id)
            ->where('tenant_id', $store->tenant_id)
            ->where(function ($q) use ($orderRef): void {
                $q->where('id', $orderRef)
                    ->orWhere('number', $orderRef);
            })
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $authorized = false;
        $attemptedAuth = false;
        $orderPhone10 = $this->storefrontAuth->normalizePhone10((string) ($order->customer_phone ?? ''));

        // 1. Storefront authenticated customer session
        $resolvedCustomer = $this->storefrontAuth->resolve($request, $store);
        if ($resolvedCustomer) {
            $attemptedAuth = true;
            $cust = $resolvedCustomer['customer'];
            $custPhone10 = $this->storefrontAuth->normalizePhone10((string) ($cust->phone_e164 ?? ''));
            $ownsById = ! empty($order->customer_id) && (string) $order->customer_id === (string) $cust->id;
            $ownsByPhone = $orderPhone10 !== '' && $custPhone10 !== '' && hash_equals($orderPhone10, $custPhone10);
            if ($ownsById || $ownsByPhone) {
                $authorized = true;
            }
        }

        // 2. Valid tracking / pickup token
        $providedToken = trim((string) (
            $request->query('token')
            ?: $request->query('tracking_token')
            ?: $request->header('X-Order-Token', '')
        ));
        if (! $authorized && $providedToken !== '') {
            $attemptedAuth = true;
            $expectedHmac = self::trackingTokenForOrder((string) $order->id, (string) $order->number);
            $pickupQr = trim((string) ($order->pickup_qr ?? ''));
            if (
                hash_equals($expectedHmac, $providedToken)
                || $this->storefrontAuth->verifyOrderTrackingToken((string) $order->id, (string) $order->tenant_id, $providedToken)
                || ($pickupQr !== '' && hash_equals($pickupQr, $providedToken))
            ) {
                $authorized = true;
            }
        }

        // 3. Matching customer phone number
        $providedPhone = trim((string) ($request->query('phone') ?? ''));
        if (! $authorized && $providedPhone !== '') {
            $attemptedAuth = true;
            $providedPhone10 = $this->storefrontAuth->normalizePhone10($providedPhone);
            if (strlen($providedPhone10) === 10 && $orderPhone10 !== '' && hash_equals($orderPhone10, $providedPhone10)) {
                $authorized = true;
            }
        }

        if (! $authorized) {
            if ($attemptedAuth) {
                return ApiResponse::error('auth.forbidden', 'You are not authorized to access this order invoice.', 403);
            }

            return ApiResponse::error('auth.unauthenticated', 'Sign in or provide a valid tracking token or phone number to download this invoice.', 401);
        }

        $invoiceData = ! empty($order->sale_id)
            ? $this->buildFromSaleId((string) $order->sale_id, $store, 'Online Store')
            : null;

        if (! $invoiceData) {
            $invoiceData = $this->buildFromOrder($order, $store);
        }

        $pdfBytes = $this->pdf->renderInvoicePdf($invoiceData);
        $safeNumber = preg_replace('/[^A-Za-z0-9\-_]/', '_', (string) ($invoiceData['invoice_number'] ?? $order->number));

        return response($pdfBytes, 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => 'inline; filename="invoice-'.$safeNumber.'.pdf"',
            'Cache-Control' => 'private, no-store',
        ]);
    }

    /**
     * GET /api/v1/sales/{sale}/invoice-pdf
     * Authenticated staff A4 GST Tax Invoice PDF.
     */
    public function staffSaleInvoicePdf(Request $request, string $saleId): Response|JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $sale = DB::table('sales')
            ->where('id', $saleId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $sale) {
            return ApiResponse::error('resource.not_found', 'Sale not found.', 404);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $sale->store_id, $tenantId)) {
            return $denied;
        }

        $store = Store::query()->withoutGlobalScopes()->where('id', $sale->store_id)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $channel = ! empty($sale->order_id) ? 'Online Store' : 'POS';
        $invoiceData = $this->buildFromSale($sale, $store, $channel);
        $pdfBytes = $this->pdf->renderInvoicePdf($invoiceData);
        $safeNumber = preg_replace('/[^A-Za-z0-9\-_]/', '_', (string) ($sale->number ?? $sale->id));

        return response($pdfBytes, 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => 'inline; filename="invoice-'.$safeNumber.'.pdf"',
            'Cache-Control' => 'private, no-store',
        ]);
    }

    /**
     * POST /api/v1/stores/{store}/returns/{return}/print
     * Queue a thermal Credit Note / Refund slip for either a POS `sale_credit_notes` row or an Online `order_returns` row.
     */
    public function printReturnCreditNote(Request $request, string $storeId, string $returnId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $store = Store::query()->withoutGlobalScopes()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        // 1. Check POS `sale_credit_notes`
        $creditNote = Schema::hasTable('sale_credit_notes')
            ? DB::table('sale_credit_notes')
                ->where('id', $returnId)
                ->where('tenant_id', $tenantId)
                ->first()
            : null;

        if ($creditNote) {
            $sale = DB::table('sales')->where('id', $creditNote->sale_id)->where('tenant_id', $tenantId)->first();
            if (! $sale || ((string) $sale->store_id !== (string) $store->id && (string) ($sale->fulfilling_store_id ?? '') !== (string) $store->id)) {
                return ApiResponse::error('resource.not_found', 'Credit note not found for this store.', 404);
            }

            $cnLines = DB::table('sale_credit_note_lines as cnl')
                ->leftJoin('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
                ->where('cnl.credit_note_id', $creditNote->id)
                ->get(['cnl.qty', 'cnl.total_paise', 'sl.description_snapshot']);

            $customer = ! empty($sale->customer_id)
                ? DB::table('customers')->where('id', $sale->customer_id)->first()
                : null;

            $jobs = $this->receiptDispatch->forReturn((string) $store->id, [
                'credit_note_id' => (string) $creditNote->id,
                'credit_note_number' => (string) $creditNote->number,
                'sale_id' => (string) $sale->id,
                'sale_number' => (string) $sale->number,
                'counter_id' => $sale->counter_id ?? null,
                'reason' => (string) ($creditNote->reason ?? 'Return'),
                'total_paise' => (int) ($creditNote->total_paise ?? 0),
                'lines' => $cnLines->map(fn ($l) => [
                    'name' => (string) ($l->description_snapshot ?? 'Returned Item'),
                    'qty' => (float) ($l->qty ?? 1),
                    'total_paise' => (int) ($l->total_paise ?? 0),
                ])->values()->all(),
                'customer_name' => $customer->name ?? '',
                'customer_phone' => $customer->phone_e164 ?? '',
                'staff_name' => $request->user()?->name ?? 'Staff',
                'refund_mode' => 'POS CREDIT NOTE',
                'trigger_source' => 'manual_return_print',
            ], force: true);

            return ApiResponse::ok([
                'job_id' => $jobs[0]->id ?? null,
                'status' => $jobs[0]->status ?? 'queued',
                'jobs' => array_map(fn ($j) => ['id' => $j->id, 'purpose' => $j->purpose, 'status' => $j->status], $jobs),
            ], 201);
        }

        // 2. Check Online RMA `order_returns`
        $orderReturn = Schema::hasTable('order_returns')
            ? DB::table('order_returns')
                ->where('id', $returnId)
                ->where('tenant_id', $tenantId)
                ->first()
            : null;

        if ($orderReturn) {
            $order = DB::table('orders')->where('id', $orderReturn->order_id)->first();
            $matchesStore = ((string) ($orderReturn->store_id ?? '') === (string) $store->id)
                || ($order && ((string) $order->store_id === (string) $store->id || (string) ($order->allocated_store_id ?? '') === (string) $store->id));
            if (! $matchesStore) {
                return ApiResponse::error('resource.not_found', 'Return not found for this store.', 404);
            }

            $retLines = Schema::hasTable('order_return_lines')
                ? DB::table('order_return_lines')->where('order_return_id', $orderReturn->id)->get()
                : collect();

            $jobs = $this->receiptDispatch->forReturn((string) $store->id, [
                'credit_note_id' => (string) $orderReturn->id,
                'credit_note_number' => (string) ($orderReturn->return_number ?? $orderReturn->credit_note_number ?? ('RMA-'.substr((string) $orderReturn->id, 0, 8))),
                'order_id' => (string) $orderReturn->order_id,
                'order_number' => (string) ($order->number ?? ''),
                'reason' => (string) ($orderReturn->reason ?? 'Online return'),
                'total_paise' => (int) ($orderReturn->refund_amount_paise ?? $orderReturn->requested_refund_paise ?? 0),
                'lines' => $retLines->map(fn ($l) => [
                    'name' => (string) ($l->name_snapshot ?? 'Returned Item'),
                    'qty' => (float) ($l->qty ?? 1),
                    'total_paise' => (int) ($l->refund_paise ?? $l->line_total_paise ?? 0),
                ])->values()->all(),
                'customer_name' => (string) ($order->customer_name ?? ''),
                'customer_phone' => (string) ($order->customer_phone ?? ''),
                'staff_name' => $request->user()?->name ?? 'Staff',
                'refund_mode' => strtoupper(str_replace('_', ' ', (string) ($orderReturn->refund_method ?? 'REFUND'))),
                'trigger_source' => 'online_return_print',
            ], force: true);

            return ApiResponse::ok([
                'job_id' => $jobs[0]->id ?? null,
                'status' => $jobs[0]->status ?? 'queued',
                'jobs' => array_map(fn ($j) => ['id' => $j->id, 'purpose' => $j->purpose, 'status' => $j->status], $jobs),
            ], 201);
        }

        return ApiResponse::error('resource.not_found', 'Return or credit note not found.', 404);
    }

    public static function trackingTokenForOrder(string $orderId, string $orderNumber): string
    {
        return hash_hmac('sha256', $orderId.'|'.$orderNumber, (string) config('app.key'));
    }

    /**
     * @return array<string, mixed>|null
     */
    private function buildFromSaleId(string $saleId, Store $store, string $channel): ?array
    {
        $sale = DB::table('sales')->where('id', $saleId)->first();
        if (! $sale) {
            return null;
        }

        return $this->buildFromSale($sale, $store, $channel);
    }

    /**
     * @return array<string, mixed>
     */
    private function buildFromSale(object $sale, Store $store, string $channel): array
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];

        $customer = ! empty($sale->customer_id)
            ? DB::table('customers')->where('id', $sale->customer_id)->first()
            : null;
        $order = ! empty($sale->order_id)
            ? DB::table('orders')->where('id', $sale->order_id)->first()
            : null;
        $snap = $order && ! empty($order->address_snapshot)
            ? (is_string($order->address_snapshot) ? (json_decode($order->address_snapshot, true) ?: []) : (array) $order->address_snapshot)
            : [];

        $payments = DB::table('sale_payments')->where('sale_id', $sale->id)->pluck('method')->filter()->unique()->values()->all();
        $paymentMode = $payments !== []
            ? strtoupper(implode(' + ', $payments))
            : strtoupper(str_replace('_', ' ', (string) ($order->payment_method ?? 'PAID')));

        $rawLines = DB::table('sale_lines')->where('sale_id', $sale->id)->get();
        $lines = [];
        foreach ($rawLines as $l) {
            $lines[] = [
                'name' => (string) ($l->description_snapshot ?? 'Item'),
                'hsn' => (string) ($l->hsn_snapshot ?? '—'),
                'qty' => (float) ($l->qty ?? 1),
                'unit_price_paise' => (int) ($l->unit_price_paise ?? 0),
                'gst_bps' => (int) ($l->gst_bps ?? 0),
                'total_paise' => (int) ($l->line_total_paise ?? ((int) ($l->unit_price_paise ?? 0) * (float) ($l->qty ?? 1))),
            ];
        }

        $customerAddress = trim(implode(', ', array_filter([
            $snap['address'] ?? null,
            $snap['city'] ?? null,
            $snap['pincode'] ?? null,
        ])));

        return [
            'business_name' => (string) ($tenantCfg['businessName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'trade_name' => (string) ($tenantCfg['tradeName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'store_name' => (string) $store->name,
            'address' => (string) ($printerCfg['headerAddress'] ?? $tenantCfg['registeredAddress'] ?? trim(implode(', ', array_filter([$store->address_line, $store->city, $store->pincode])))),
            'support_phone' => (string) ($printerCfg['headerPhone'] ?? $tenantCfg['supportPhone'] ?? $store->phone ?? ''),
            'support_email' => (string) ($tenantCfg['supportEmail'] ?? $store->email ?? ''),
            'gstin' => (string) ($printerCfg['headerGstin'] ?? $store->gstin ?? $tenantCfg['gstin'] ?? ''),
            'pan' => (string) ($store->pan_number ?? $tenantCfg['pan'] ?? ''),
            'fssai' => (string) ($printerCfg['headerFssai'] ?? $store->fssai_number ?? $tenantCfg['fssai'] ?? ''),
            'cin' => (string) ($store->cin_number ?? $tenantCfg['cin'] ?? ''),
            'drug_license' => (string) ($printerCfg['headerDrugLic'] ?? $store->drug_license_number ?? $tenantCfg['drugLicense'] ?? ''),
            'place_of_supply' => (string) ($store->state_code ?? $tenantCfg['stateCode'] ?? ''),
            'is_composition_dealer' => (bool) ($store->is_composition_dealer ?? false) || (bool) ($tenantCfg['isCompositionDealer'] ?? false),
            'reverse_charge' => (bool) ($store->reverse_charge_default ?? false) || (bool) ($tenantCfg['reverseChargeDefault'] ?? false),
            'invoice_number' => (string) ($sale->number ?? $sale->id),
            'invoice_date' => OrderNumberGenerator::formatStoreTimestamp($store, $sale->created_at ?? now()),
            'payment_mode' => $paymentMode,
            'channel' => $channel,
            'customer_name' => (string) ($customer->name ?? ($order->customer_name ?? 'Walk-in Customer')),
            'customer_phone' => (string) ($customer->phone_e164 ?? ($order->customer_phone ?? '')),
            'customer_email' => (string) ($customer->email ?? ($snap['email'] ?? '')),
            'customer_gstin' => (string) ($customer->gstin ?? ($snap['gstin'] ?? '')),
            'customer_address' => $customerAddress,
            'lines' => $lines,
            'logo_data_uri' => $this->resolveStoreLogoDataUri($store),
            'subtotal_paise' => (int) ($sale->subtotal_paise ?? $sale->total_paise ?? 0),
            'discount_paise' => (int) ($sale->discount_paise ?? 0),
            'cgst_paise' => (int) ($sale->cgst_paise ?? 0),
            'sgst_paise' => (int) ($sale->sgst_paise ?? 0),
            'igst_paise' => (int) ($sale->igst_paise ?? 0),
            'cess_paise' => (int) ($sale->cess_paise ?? 0),
            'rounding_paise' => (int) ($sale->round_off_paise ?? 0),
            'total_paise' => (int) ($sale->total_paise ?? 0),
            'footer' => (string) ($printerCfg['footerThankYou'] ?? $settings['receipt_footer'] ?? 'Thank you for shopping with us!'),
        ];
    }

    /**
     * Build A4 GST Tax Invoice data directly from `orders` + `order_lines` before invoicing.
     *
     * @return array<string, mixed>
     */
    private function buildFromOrder(object $order, Store $store): array
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
        $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];

        $snap = is_string($order->address_snapshot ?? null)
            ? (json_decode((string) $order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);

        $rawLines = DB::table('order_lines')->where('order_id', $order->id)->get();
        $itemIds = $rawLines->pluck('store_item_id')->filter()->unique()->values()->all();
        $itemsById = $itemIds !== []
            ? DB::table('store_items')->whereIn('id', $itemIds)->get(['id', 'master_product_id', 'gst_bps'])->keyBy('id')
            : collect();
        $masterIds = $itemsById->pluck('master_product_id')->filter()->unique()->values()->all();
        $taxClassIdsByMaster = $masterIds !== []
            ? Product::query()->whereIn('id', $masterIds)->pluck('tax_class_id', 'id')->all()
            : [];
        $taxClassIds = array_values(array_unique(array_filter($taxClassIdsByMaster)));
        $taxTableName = DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes';
        $taxById = ($taxClassIds !== [] && Schema::hasTable($taxTableName))
            ? DB::table($taxTableName)->whereIn('id', $taxClassIds)->get(['id', 'hsn', 'gst_bps'])->keyBy('id')
            : collect();

        $defaultGstBps = max(0, (int) ($store->default_gst_bps ?? 0));

        $lines = [];
        foreach ($rawLines as $l) {
            $item = $itemsById->get($l->store_item_id);
            $taxId = ($item && $item->master_product_id) ? ($taxClassIdsByMaster[$item->master_product_id] ?? null) : null;
            $taxRow = $taxId ? $taxById->get($taxId) : null;
            $gstBps = (property_exists($l, 'gst_bps') && $l->gst_bps !== null)
                ? (int) $l->gst_bps
                : (int) ($taxRow->gst_bps ?? $item->gst_bps ?? $defaultGstBps);
            $hsnSnapshot = property_exists($l, 'hsn_snapshot') ? trim((string) ($l->hsn_snapshot ?? '')) : '';
            $hsn = $hsnSnapshot !== '' ? $hsnSnapshot : (string) ($taxRow->hsn ?? '—');
            $qty = (float) ($l->qty ?? 1);
            $unitPrice = (int) ($l->unit_price_paise ?? 0);

            $lines[] = [
                'name' => (string) ($l->name_snapshot ?? 'Item'),
                'hsn' => $hsn,
                'qty' => $qty,
                'unit_price_paise' => $unitPrice,
                'gst_bps' => $gstBps,
                'total_paise' => (int) round($qty * $unitPrice),
            ];
        }

        if ((int) ($order->delivery_fee_paise ?? 0) > 0) {
            $lines[] = [
                'name' => 'Delivery Charge',
                'hsn' => '9968',
                'qty' => 1,
                'unit_price_paise' => (int) $order->delivery_fee_paise,
                'gst_bps' => 0,
                'total_paise' => (int) $order->delivery_fee_paise,
            ];
        }

        $tipPaise = max(0, (int) ($order->tip_paise ?? ($snap['tip_paise'] ?? 0)));
        if ($tipPaise > 0) {
            $lines[] = [
                'name' => 'Rider Tip (100% to Driver)',
                'hsn' => '',
                'qty' => 1,
                'unit_price_paise' => $tipPaise,
                'gst_bps' => 0,
                'total_paise' => $tipPaise,
            ];
        }

        $cgstPaise = (int) ($snap['cgst_paise'] ?? 0);
        $sgstPaise = (int) ($snap['sgst_paise'] ?? 0);
        $igstPaise = (int) ($snap['igst_paise'] ?? 0);
        $cessPaise = (int) ($snap['cess_paise'] ?? 0);
        $isTaxInclusive = ($snap['is_tax_inclusive'] ?? true) !== false;
        $rawSubtotal = (int) ($order->subtotal_paise ?? $order->total_paise ?? 0);
        $totalTaxPaise = $igstPaise > 0 ? ($igstPaise + $cessPaise) : ($cgstPaise + $sgstPaise + $cessPaise);
        $taxableSubtotal = $isTaxInclusive ? max(0, $rawSubtotal - $totalTaxPaise) : $rawSubtotal;

        $customerAddress = trim(implode(', ', array_filter([
            $snap['address'] ?? null,
            $snap['city'] ?? null,
            $snap['pincode'] ?? null,
        ])));

        return [
            'business_name' => (string) ($tenantCfg['businessName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'trade_name' => (string) ($tenantCfg['tradeName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'store_name' => (string) $store->name,
            'address' => (string) ($printerCfg['headerAddress'] ?? $tenantCfg['registeredAddress'] ?? trim(implode(', ', array_filter([$store->address_line, $store->city, $store->pincode])))),
            'support_phone' => (string) ($printerCfg['headerPhone'] ?? $tenantCfg['supportPhone'] ?? $store->phone ?? ''),
            'support_email' => (string) ($tenantCfg['supportEmail'] ?? $store->email ?? ''),
            'gstin' => (string) ($printerCfg['headerGstin'] ?? $store->gstin ?? $tenantCfg['gstin'] ?? ''),
            'pan' => (string) ($store->pan_number ?? $tenantCfg['pan'] ?? ''),
            'fssai' => (string) ($printerCfg['headerFssai'] ?? $store->fssai_number ?? $tenantCfg['fssai'] ?? ''),
            'cin' => (string) ($store->cin_number ?? $tenantCfg['cin'] ?? ''),
            'drug_license' => (string) ($printerCfg['headerDrugLic'] ?? $store->drug_license_number ?? $tenantCfg['drugLicense'] ?? ''),
            'place_of_supply' => (string) ($store->state_code ?? $tenantCfg['stateCode'] ?? ''),
            'is_composition_dealer' => (bool) ($store->is_composition_dealer ?? false) || (bool) ($tenantCfg['isCompositionDealer'] ?? false),
            'reverse_charge' => (bool) ($store->reverse_charge_default ?? false) || (bool) ($tenantCfg['reverseChargeDefault'] ?? false),
            'invoice_number' => (string) ($order->number ?? $order->id),
            'invoice_date' => OrderNumberGenerator::formatStoreTimestamp($store, $order->created_at ?? now()),
            'payment_mode' => strtoupper(str_replace('_', ' ', (string) ($order->payment_method ?? 'COD'))).' ('.strtoupper((string) ($order->payment_status ?? 'UNPAID')).')',
            'channel' => ucfirst((string) ($order->channel ?? 'Online Store')),
            'customer_name' => (string) ($order->customer_name ?? 'Online Customer'),
            'customer_phone' => (string) ($order->customer_phone ?? ''),
            'customer_email' => (string) ($snap['email'] ?? ''),
            'customer_gstin' => (string) ($snap['gstin'] ?? ''),
            'customer_address' => $customerAddress,
            'lines' => $lines,
            'logo_data_uri' => $this->resolveStoreLogoDataUri($store),
            'subtotal_paise' => $taxableSubtotal,
            'discount_paise' => (int) ($order->discount_paise ?? 0),
            'cgst_paise' => $cgstPaise,
            'sgst_paise' => $sgstPaise,
            'igst_paise' => $igstPaise,
            'cess_paise' => $cessPaise,
            'rounding_paise' => (int) ($snap['rounding_paise'] ?? 0),
            'total_paise' => (int) ($order->total_paise ?? 0),
            'footer' => (string) ($printerCfg['footerThankYou'] ?? $settings['receipt_footer'] ?? 'Thank you for shopping with us!'),
        ];
    }

    /**
     * Load tenant/store logo from local disk as a base64 data URI so DomPDF renders it reliably
     * with isRemoteEnabled=false (`FLOW-23`).
     */
    private function resolveStoreLogoDataUri(Store $store): ?string
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $logoUrl = (string) ($settings['branding']['logo_light_url'] ?? $settings['logo_url'] ?? $store->logo_url ?? '');
        if ($logoUrl === '') {
            return null;
        }
        if (str_starts_with($logoUrl, 'data:image/')) {
            return $logoUrl;
        }
        $path = parse_url($logoUrl, PHP_URL_PATH) ?: $logoUrl;
        $candidates = [
            public_path(ltrim($path, '/')),
            storage_path('app/public/'.ltrim(str_replace('/storage/', '', $path), '/')),
        ];
        foreach ($candidates as $file) {
            if (is_file($file) && filesize($file) > 0 && filesize($file) <= 512 * 1024) {
                $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
                $mime = match ($ext) {
                    'png' => 'image/png',
                    'jpg', 'jpeg' => 'image/jpeg',
                    'webp' => 'image/webp',
                    default => null,
                };
                if ($mime !== null) {
                    $raw = @file_get_contents($file);
                    if (is_string($raw) && $raw !== '') {
                        return 'data:'.$mime.';base64,'.base64_encode($raw);
                    }
                }
            }
        }

        return null;
    }

    private function resolveTenantId(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }
        $fromCtx = (string) ($this->tenantContext->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }
}
