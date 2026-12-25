<?php

namespace App\Modules\Printing\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Catalog\Models\Product;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\IndianStates;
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

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $storeId, $tenantId)) {
            return $denied;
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
                ->get([
                    'cnl.qty',
                    'cnl.total_paise',
                    'sl.description_snapshot',
                    'sl.hsn_snapshot',
                    'sl.qty as sold_qty',
                    'sl.taxable_paise',
                    'sl.cgst_paise',
                    'sl.sgst_paise',
                    'sl.igst_paise',
                    'sl.cess_paise',
                ]);

            $cnTaxable = (int) ($creditNote->taxable_paise ?? 0);
            $cnCgst = (int) ($creditNote->cgst_paise ?? 0);
            $cnSgst = (int) ($creditNote->sgst_paise ?? 0);
            $cnIgst = (int) ($creditNote->igst_paise ?? 0);
            $cnCess = (int) ($creditNote->cess_paise ?? 0);
            $cnTax = (int) ($creditNote->tax_paise ?? 0);

            // Fall back to proportional derivation from parent sale_lines for historical rows predating tax columns.
            if ($cnTaxable === 0 && $cnTax === 0 && $cnCgst === 0 && $cnSgst === 0 && $cnIgst === 0 && $cnCess === 0) {
                foreach ($cnLines as $cl) {
                    $soldQty = max(0.0001, (float) ($cl->sold_qty ?? 1));
                    $ratio = min(1.0, (float) ($cl->qty ?? 0) / $soldQty);
                    $cnTaxable += (int) round(((int) ($cl->taxable_paise ?? 0)) * $ratio);
                    $cnCgst += (int) round(((int) ($cl->cgst_paise ?? 0)) * $ratio);
                    $cnSgst += (int) round(((int) ($cl->sgst_paise ?? 0)) * $ratio);
                    $cnIgst += (int) round(((int) ($cl->igst_paise ?? 0)) * $ratio);
                    $cnCess += (int) round(((int) ($cl->cess_paise ?? 0)) * $ratio);
                }
                $cnTax = $cnCgst + $cnSgst + $cnIgst + $cnCess;
            } elseif ($cnTax === 0) {
                $cnTax = $cnCgst + $cnSgst + $cnIgst + $cnCess;
            }

            $customer = ! empty($sale->customer_id)
                ? DB::table('customers')->where('id', $sale->customer_id)->first()
                : null;

            $totalPaise = (int) ($creditNote->total_paise ?? 0);
            if ($totalPaise === 0 && $cnLines->isNotEmpty()) {
                $totalPaise = (int) $cnLines->sum('total_paise');
            }

            $jobs = $this->receiptDispatch->forReturn((string) $store->id, [
                'credit_note_id' => (string) $creditNote->id,
                'credit_note_number' => (string) $creditNote->number,
                'sale_id' => (string) $sale->id,
                'sale_number' => (string) $sale->number,
                'counter_id' => $sale->counter_id ?? null,
                'reason' => (string) ($creditNote->reason ?? 'Return'),
                'subtotal_paise' => (int) ($creditNote->subtotal_paise ?? $cnTaxable),
                'taxable_paise' => $cnTaxable,
                'tax_paise' => $cnTax,
                'cgst_paise' => $cnCgst,
                'sgst_paise' => $cnSgst,
                'igst_paise' => $cnIgst,
                'cess_paise' => $cnCess,
                'total_paise' => $totalPaise,
                'lines' => $cnLines->map(fn ($l) => [
                    'name' => (string) ($l->description_snapshot ?? 'Returned Item'),
                    'hsn' => (string) ($l->hsn_snapshot ?? ''),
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

            $linkedCn = (! empty($orderReturn->credit_note_id) && Schema::hasTable('sale_credit_notes'))
                ? DB::table('sale_credit_notes')->where('id', $orderReturn->credit_note_id)->first()
                : null;

            $mappedLines = $retLines->map(function ($l): array {
                $qtyApproved = (float) ($l->qty_approved ?? 0);
                $qtyRequested = (float) ($l->qty_requested ?? 0);
                $qty = $qtyApproved > 0 ? $qtyApproved : ($qtyRequested > 0 ? $qtyRequested : (float) ($l->qty ?? 1));
                $lineRefund = (int) ($l->line_refund_paise ?? 0);
                if ($lineRefund <= 0) {
                    $lineRefund = (int) ($l->refund_paise ?? $l->line_total_paise ?? 0);
                }
                if ($lineRefund <= 0 && (int) ($l->unit_price_paise ?? 0) > 0) {
                    $lineRefund = (int) round($qty * (int) $l->unit_price_paise);
                }

                return [
                    'name' => (string) ($l->name_snapshot ?? 'Returned Item'),
                    'qty' => $qty,
                    'total_paise' => $lineRefund,
                ];
            })->values()->all();

            $retTaxable = (int) ($orderReturn->taxable_paise ?? ($linkedCn->taxable_paise ?? 0));
            $retCgst = (int) ($orderReturn->cgst_paise ?? ($linkedCn->cgst_paise ?? 0));
            $retSgst = (int) ($orderReturn->sgst_paise ?? ($linkedCn->sgst_paise ?? 0));
            $retIgst = (int) ($orderReturn->igst_paise ?? ($linkedCn->igst_paise ?? 0));
            $retCess = (int) ($orderReturn->cess_paise ?? ($linkedCn->cess_paise ?? 0));
            $retTax = (int) ($orderReturn->tax_paise ?? ($linkedCn->tax_paise ?? ($retCgst + $retSgst + $retIgst + $retCess)));
            if ($retTax === 0) {
                $retTax = $retCgst + $retSgst + $retIgst + $retCess;
            }

            $totalPaise = (int) ($orderReturn->refund_amount_paise ?? 0);
            if ($totalPaise <= 0) {
                $totalPaise = (int) ($linkedCn->total_paise ?? 0);
            }
            if ($totalPaise <= 0) {
                $totalPaise = array_sum(array_column($mappedLines, 'total_paise'));
            }

            $cnNumber = (string) (
                ($linkedCn->number ?? '')
                ?: ($orderReturn->rma_number ?? '')
                ?: ($orderReturn->return_number ?? '')
                ?: ('RMA-'.substr((string) $orderReturn->id, 0, 8))
            );
            $reason = (string) (
                ($orderReturn->reason_code ?? '')
                ?: ($orderReturn->reason ?? '')
                ?: ($orderReturn->customer_notes ?? '')
                ?: 'Online return'
            );

            $jobs = $this->receiptDispatch->forReturn((string) $store->id, [
                'credit_note_id' => (string) ($linkedCn->id ?? $orderReturn->id),
                'credit_note_number' => $cnNumber,
                'order_id' => (string) $orderReturn->order_id,
                'order_number' => (string) ($order->number ?? ''),
                'reason' => $reason,
                'subtotal_paise' => (int) ($orderReturn->subtotal_paise ?? $retTaxable),
                'taxable_paise' => $retTaxable,
                'tax_paise' => $retTax,
                'cgst_paise' => $retCgst,
                'sgst_paise' => $retSgst,
                'igst_paise' => $retIgst,
                'cess_paise' => $retCess,
                'total_paise' => $totalPaise,
                'lines' => $mappedLines,
                'customer_name' => (string) ($orderReturn->requester_name ?? $order->customer_name ?? ''),
                'customer_phone' => (string) ($orderReturn->requester_phone ?? $order->customer_phone ?? ''),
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
        $lineCommercialDiscountPaise = 0;
        $lineGrossSumPaise = 0;
        foreach ($rawLines as $l) {
            $qty = (float) ($l->qty ?? 1);
            $unitPrice = (int) ($l->unit_price_paise ?? 0);
            $lineDisc = max(0, (int) ($l->discount_paise ?? 0));
            $lineGross = (int) round($qty * $unitPrice);
            $lineCommercialDiscountPaise += $lineDisc;
            $lineGrossSumPaise += $lineGross;

            $lines[] = [
                'name' => (string) ($l->description_snapshot ?? 'Item'),
                'hsn' => (string) ($l->hsn_snapshot ?? '—'),
                'qty' => $qty,
                'unit_price_paise' => $unitPrice,
                'gross_paise' => $lineGross,
                'discount_paise' => $lineDisc,
                'gst_bps' => (int) ($l->gst_bps ?? 0),
                'cess_bps' => (int) ($l->cess_bps ?? 0),
                'taxable_paise' => (int) ($l->taxable_paise ?? 0),
                'cgst_paise' => (int) ($l->cgst_paise ?? 0),
                'sgst_paise' => (int) ($l->sgst_paise ?? 0),
                'igst_paise' => (int) ($l->igst_paise ?? 0),
                'cess_paise' => (int) ($l->cess_paise ?? 0),
                'total_paise' => (int) ($l->line_total_paise ?? $lineGross),
            ];
        }

        $customerAddress = trim(implode(', ', array_filter([
            $snap['address'] ?? null,
            $snap['city'] ?? null,
            $snap['state'] ?? null,
            $snap['pincode'] ?? null,
        ])));

        $buyerGstin = strtoupper(trim((string) ($customer->gstin ?? ($snap['gstin'] ?? ''))));
        $buyerRawState = trim((string) ($snap['state_code'] ?? $snap['state'] ?? ($customer->state_code ?? $customer->state ?? '')));
        $sellerRawState = (string) ($store->state_code ?: ($tenantCfg['stateCode'] ?? ''));
        $sellerGstin = strtoupper(trim((string) ($store->gstin ?: ($tenantCfg['gstin'] ?? '') ?: ($printerCfg['headerGstin'] ?? ''))));

        $buyerPos = IndianStates::normalizeCode($buyerRawState, $buyerGstin);
        $placeOfSupply = $buyerPos !== ''
            ? IndianStates::formatPlaceOfSupply($buyerPos)
            : IndianStates::formatPlaceOfSupply($sellerRawState, $sellerGstin);

        $shippingPaise = max(0, (int) ($sale->shipping_paise ?? 0));
        $tipPaise = max(0, (int) ($sale->tip_paise ?? ($order->tip_paise ?? ($snap['tip_paise'] ?? 0))));
        $loyaltyDiscountPaise = $order
            ? max(0, (int) ($snap['loyalty_discount_paise'] ?? 0))
            : max(0, (int) ($sale->discount_paise ?? 0) - $lineCommercialDiscountPaise);
        $commercialDiscountPaise = $order
            ? (array_key_exists('commercial_discount_paise', $snap)
                ? max(0, (int) $snap['commercial_discount_paise'])
                : max(0, (int) ($sale->discount_paise ?? 0) - $loyaltyDiscountPaise))
            : $lineCommercialDiscountPaise;

        return [
            'business_name' => (string) ($tenantCfg['businessName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'trade_name' => (string) ($tenantCfg['tradeName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'store_name' => (string) $store->name,
            'address' => (string) ($printerCfg['headerAddress'] ?? $tenantCfg['registeredAddress'] ?? trim(implode(', ', array_filter([$store->address_line, $store->city, $store->pincode])))),
            'support_phone' => (string) ($printerCfg['headerPhone'] ?? $tenantCfg['supportPhone'] ?? $store->phone ?? ''),
            'support_email' => (string) ($tenantCfg['supportEmail'] ?? $store->email ?? ''),
            'gstin' => $sellerGstin,
            'pan' => (string) ($store->pan_number ?: ($tenantCfg['pan'] ?? '')),
            'fssai' => (string) ($store->fssai_number ?: ($tenantCfg['fssai'] ?? '') ?: ($printerCfg['headerFssai'] ?? '')),
            'cin' => (string) ($store->cin_number ?: ($tenantCfg['cin'] ?? '')),
            'drug_license' => (string) ($store->drug_license_number ?: ($tenantCfg['drugLicense'] ?? '') ?: ($printerCfg['headerDrugLic'] ?? '')),
            'place_of_supply' => $placeOfSupply,
            'is_composition_dealer' => (bool) ($store->is_composition_dealer ?? false) || (bool) ($tenantCfg['isCompositionDealer'] ?? false),
            'reverse_charge' => (bool) ($store->reverse_charge_default ?? false) || (bool) ($tenantCfg['reverseChargeDefault'] ?? false),
            'is_tax_inclusive' => ($sale->gst_pricing_mode ?? 'inclusive') !== 'exclusive',
            'invoice_number' => (string) ($sale->number ?? $sale->id),
            'invoice_date' => OrderNumberGenerator::formatStoreTimestamp($store, $sale->created_at ?? now()),
            'payment_mode' => $paymentMode,
            'channel' => $channel,
            'customer_name' => (string) ($customer->name ?? ($order->customer_name ?? 'Walk-in Customer')),
            'customer_phone' => (string) ($customer->phone_e164 ?? ($order->customer_phone ?? '')),
            'customer_email' => (string) ($customer->email ?? ($snap['email'] ?? '')),
            'customer_gstin' => $buyerGstin,
            'customer_address' => $customerAddress,
            'lines' => $lines,
            'logo_data_uri' => $this->resolveStoreLogoDataUri($store),
            'gross_before_discount_paise' => $lineGrossSumPaise,
            'subtotal_paise' => (int) ($sale->subtotal_paise ?? $sale->total_paise ?? 0),
            'discount_paise' => (int) ($sale->discount_paise ?? 0),
            'commercial_discount_paise' => $commercialDiscountPaise,
            'loyalty_discount_paise' => $loyaltyDiscountPaise,
            'shipping_paise' => $shippingPaise,
            'tip_paise' => $tipPaise,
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
        $itemCols = ['id', 'master_product_id', 'gst_bps'];
        if (Schema::hasColumn('store_items', 'cess_bps')) {
            $itemCols[] = 'cess_bps';
        }
        if (Schema::hasColumn('store_items', 'hsn_code')) {
            $itemCols[] = 'hsn_code';
        }
        $itemsById = $itemIds !== []
            ? DB::table('store_items')->whereIn('id', $itemIds)->get($itemCols)->keyBy('id')
            : collect();
        $masterIds = $itemsById->pluck('master_product_id')->filter()->unique()->values()->all();
        $taxClassIdsByMaster = $masterIds !== []
            ? Product::query()->whereIn('id', $masterIds)->pluck('tax_class_id', 'id')->all()
            : [];
        $taxClassIds = array_values(array_unique(array_filter($taxClassIdsByMaster)));
        $taxTableName = DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes';
        $taxById = ($taxClassIds !== [] && Schema::hasTable($taxTableName))
            ? DB::table($taxTableName)->whereIn('id', $taxClassIds)->get(['id', 'hsn', 'gst_bps', 'cess_bps'])->keyBy('id')
            : collect();

        $dispatchStore = ! empty($order->allocated_store_id)
            ? (Store::query()->withoutGlobalScopes()->find($order->allocated_store_id) ?? $store)
            : $store;

        $taxInputs = [];
        $lineNames = [];
        foreach ($rawLines as $l) {
            $item = $itemsById->get($l->store_item_id);
            $taxId = ($item && $item->master_product_id) ? ($taxClassIdsByMaster[$item->master_product_id] ?? null) : null;
            $taxRow = $taxId ? $taxById->get($taxId) : null;
            $qty = (float) ($l->qty ?? 1);
            $unitPrice = (int) ($l->unit_price_paise ?? 0);

            $input = [
                'item' => $item,
                'tax_class' => $taxRow,
                'qty' => $qty,
                'unit_price_paise' => $unitPrice,
            ];
            if (property_exists($l, 'gst_bps') && $l->gst_bps !== null) {
                $input['gst_bps'] = (int) $l->gst_bps;
            }
            if (property_exists($l, 'cess_bps') && $l->cess_bps !== null) {
                $input['cess_bps'] = (int) $l->cess_bps;
            }
            if (property_exists($l, 'hsn_snapshot') && is_string($l->hsn_snapshot) && trim($l->hsn_snapshot) !== '') {
                $input['hsn_snapshot'] = trim($l->hsn_snapshot);
            }
            $taxInputs[] = $input;
            $lineNames[] = (string) ($l->name_snapshot ?? 'Item');
        }

        $deliveryFeePaise = max(0, (int) ($order->delivery_fee_paise ?? 0));
        $packagingFeePaise = max(0, (int) ($snap['packaging_fee_paise'] ?? 0));
        $tipPaise = max(0, (int) ($order->tip_paise ?? ($snap['tip_paise'] ?? 0)));
        $loyaltyDiscountPaise = max(0, (int) ($snap['loyalty_discount_paise'] ?? 0));
        $commercialDiscountPaise = array_key_exists('commercial_discount_paise', $snap)
            ? max(0, (int) $snap['commercial_discount_paise'])
            : max(0, (int) ($order->discount_paise ?? 0) - $loyaltyDiscountPaise);

        $taxCalc = app(OrderTaxCalculator::class)->calculate(
            store: $store,
            lines: $taxInputs,
            discountPaise: $commercialDiscountPaise,
            deliveryFeePaise: $deliveryFeePaise,
            packagingFeePaise: $packagingFeePaise,
            dispatchStore: $dispatchStore,
            addressSnapshot: $snap,
        );

        $lines = [];
        foreach ($taxCalc['lines'] as $idx => $cl) {
            $lines[] = [
                'name' => $lineNames[$idx] ?? 'Item',
                'hsn' => (string) ($cl['hsn'] ?? '—'),
                'qty' => (float) ($taxInputs[$idx]['qty'] ?? 1),
                'unit_price_paise' => (int) ($taxInputs[$idx]['unit_price_paise'] ?? 0),
                'gross_paise' => $cl['gross_paise'],
                'discount_paise' => $cl['discount_paise'],
                'gst_bps' => $cl['gst_bps'],
                'cess_bps' => $cl['cess_bps'],
                'taxable_paise' => $cl['taxable_paise'],
                'cgst_paise' => $cl['cgst_paise'],
                'sgst_paise' => $cl['sgst_paise'],
                'igst_paise' => $cl['igst_paise'],
                'cess_paise' => $cl['cess_paise'],
                'total_paise' => $cl['line_total_paise'],
            ];
        }

        $taxableSubtotal = $taxCalc['taxable_subtotal_paise'];
        if ($deliveryFeePaise > 0) {
            $lines[] = [
                'name' => 'Delivery Charge',
                'hsn' => '9968',
                'qty' => 1,
                'unit_price_paise' => $deliveryFeePaise,
                'gross_paise' => $deliveryFeePaise,
                'discount_paise' => 0,
                'gst_bps' => 0,
                'cess_bps' => 0,
                'taxable_paise' => $deliveryFeePaise,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'total_paise' => $deliveryFeePaise,
            ];
            $taxableSubtotal += $deliveryFeePaise;
        }
        if ($packagingFeePaise > 0) {
            $lines[] = [
                'name' => 'Packaging Charge',
                'hsn' => '9985',
                'qty' => 1,
                'unit_price_paise' => $packagingFeePaise,
                'gross_paise' => $packagingFeePaise,
                'discount_paise' => 0,
                'gst_bps' => 0,
                'cess_bps' => 0,
                'taxable_paise' => $packagingFeePaise,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'total_paise' => $packagingFeePaise,
            ];
            $taxableSubtotal += $packagingFeePaise;
        }

        $cgstPaise = $taxCalc['cgst_paise'];
        $sgstPaise = $taxCalc['sgst_paise'];
        $igstPaise = $taxCalc['igst_paise'];
        $cessPaise = $taxCalc['cess_paise'];

        $customerAddress = trim(implode(', ', array_filter([
            $snap['address'] ?? null,
            $snap['city'] ?? null,
            $snap['state'] ?? null,
            $snap['pincode'] ?? null,
        ])));

        $buyerGstin = strtoupper(trim((string) ($snap['gstin'] ?? '')));
        $buyerRawState = trim((string) ($snap['state_code'] ?? $snap['state'] ?? ''));
        $sellerRawState = (string) ($store->state_code ?: ($tenantCfg['stateCode'] ?? ''));
        $sellerGstin = strtoupper(trim((string) ($store->gstin ?: ($tenantCfg['gstin'] ?? '') ?: ($printerCfg['headerGstin'] ?? ''))));
        $buyerPos = IndianStates::normalizeCode($buyerRawState, $buyerGstin);
        $placeOfSupply = $buyerPos !== ''
            ? IndianStates::formatPlaceOfSupply($buyerPos)
            : IndianStates::formatPlaceOfSupply($sellerRawState, $sellerGstin);

        $computedRounding = (int) ($order->total_paise ?? 0)
            - (max(0, ($taxableSubtotal + $cgstPaise + $sgstPaise + $igstPaise + $cessPaise) - $loyaltyDiscountPaise) + $tipPaise);

        return [
            'business_name' => (string) ($tenantCfg['businessName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'trade_name' => (string) ($tenantCfg['tradeName'] ?? $printerCfg['headerStoreName'] ?? $store->name),
            'store_name' => (string) $store->name,
            'address' => (string) ($printerCfg['headerAddress'] ?? $tenantCfg['registeredAddress'] ?? trim(implode(', ', array_filter([$store->address_line, $store->city, $store->pincode])))),
            'support_phone' => (string) ($printerCfg['headerPhone'] ?? $tenantCfg['supportPhone'] ?? $store->phone ?? ''),
            'support_email' => (string) ($tenantCfg['supportEmail'] ?? $store->email ?? ''),
            'gstin' => $sellerGstin,
            'pan' => (string) ($store->pan_number ?: ($tenantCfg['pan'] ?? '')),
            'fssai' => (string) ($store->fssai_number ?: ($tenantCfg['fssai'] ?? '') ?: ($printerCfg['headerFssai'] ?? '')),
            'cin' => (string) ($store->cin_number ?: ($tenantCfg['cin'] ?? '')),
            'drug_license' => (string) ($store->drug_license_number ?: ($tenantCfg['drugLicense'] ?? '') ?: ($printerCfg['headerDrugLic'] ?? '')),
            'place_of_supply' => $placeOfSupply,
            'is_composition_dealer' => (bool) ($store->is_composition_dealer ?? false) || (bool) ($tenantCfg['isCompositionDealer'] ?? false),
            'reverse_charge' => (bool) ($store->reverse_charge_default ?? false) || (bool) ($tenantCfg['reverseChargeDefault'] ?? false),
            'is_tax_inclusive' => $taxCalc['is_tax_inclusive'],
            'invoice_number' => (string) ($order->number ?? $order->id),
            'invoice_date' => OrderNumberGenerator::formatStoreTimestamp($store, $order->created_at ?? now()),
            'payment_mode' => strtoupper(str_replace('_', ' ', (string) ($order->payment_method ?? 'COD'))).' ('.strtoupper((string) ($order->payment_status ?? 'UNPAID')).')',
            'channel' => ucfirst((string) ($order->channel ?? 'Online Store')),
            'customer_name' => (string) ($order->customer_name ?? 'Online Customer'),
            'customer_phone' => (string) ($order->customer_phone ?? ''),
            'customer_email' => (string) ($snap['email'] ?? ''),
            'customer_gstin' => $buyerGstin,
            'customer_address' => $customerAddress,
            'lines' => $lines,
            'logo_data_uri' => $this->resolveStoreLogoDataUri($store),
            'gross_before_discount_paise' => $taxCalc['gross_subtotal_paise'] + $deliveryFeePaise + $packagingFeePaise,
            'subtotal_paise' => $taxableSubtotal,
            'discount_paise' => (int) ($order->discount_paise ?? 0),
            'commercial_discount_paise' => $commercialDiscountPaise,
            'loyalty_discount_paise' => $loyaltyDiscountPaise,
            'shipping_paise' => 0,
            'tip_paise' => $tipPaise,
            'cgst_paise' => $cgstPaise,
            'sgst_paise' => $sgstPaise,
            'igst_paise' => $igstPaise,
            'cess_paise' => $cessPaise,
            'rounding_paise' => (int) ($snap['rounding_paise'] ?? $computedRounding),
            'total_paise' => (int) ($order->total_paise ?? 0),
            'footer' => (string) ($printerCfg['footerThankYou'] ?? $settings['receipt_footer'] ?? 'Thank you for shopping with us!'),
        ];
    }

    /**
     * Load tenant/store logo from local disk as a base64 data URI so DomPDF renders it reliably
     * with isRemoteEnabled=false (`FLOW-23`). Strictly confines file reads within `storage_path('app/public')`
     * to prevent directory traversal (`B-HIGH-62`).
     */
    private function resolveStoreLogoDataUri(Store $store): ?string
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $logoUrl = trim((string) ($settings['branding']['logo_light_url'] ?? $settings['logo_url'] ?? $store->logo_url ?? ''));
        if ($logoUrl === '') {
            return null;
        }
        if (str_starts_with($logoUrl, 'data:image/')) {
            // Allow only raster PNG/JPEG/WEBP data URIs (block SVG / XSS vectors) within 512 KB.
            if (preg_match('/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+\/=]+$/', $logoUrl) === 1 && strlen($logoUrl) <= 700_000) {
                return $logoUrl;
            }

            return null;
        }

        $path = parse_url($logoUrl, PHP_URL_PATH) ?: $logoUrl;
        $decodedPath = rawurldecode((string) $path);
        if (str_contains($decodedPath, "\0") || str_contains($decodedPath, '..')) {
            return null;
        }

        $allowedRoot = realpath(storage_path('app/public'));
        if ($allowedRoot === false) {
            return null;
        }

        // Normalize common public asset URL prefixes to a relative path inside storage/app/public.
        $relative = ltrim($decodedPath, '/');
        foreach (['api/v1/public/asset/storage/', 'storage/'] as $prefix) {
            if (str_starts_with($relative, $prefix)) {
                $relative = substr($relative, strlen($prefix));
                break;
            }
        }
        $relative = ltrim($relative, '/');
        if ($relative === '' || str_contains($relative, '..')) {
            return null;
        }

        $candidate = $allowedRoot.DIRECTORY_SEPARATOR.$relative;
        $realFile = realpath($candidate);
        if ($realFile === false || ! str_starts_with($realFile, $allowedRoot.DIRECTORY_SEPARATOR)) {
            return null;
        }

        if (is_file($realFile) && filesize($realFile) > 0 && filesize($realFile) <= 512 * 1024) {
            $ext = strtolower(pathinfo($realFile, PATHINFO_EXTENSION));
            $mime = match ($ext) {
                'png' => 'image/png',
                'jpg', 'jpeg' => 'image/jpeg',
                'webp' => 'image/webp',
                default => null,
            };
            if ($mime !== null) {
                $raw = @file_get_contents($realFile);
                if (is_string($raw) && $raw !== '') {
                    return 'data:'.$mime.';base64,'.base64_encode($raw);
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
