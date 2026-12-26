<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Jobs\DispatchIntegrationNotificationsJob;
use App\Modules\Catalog\Models\Product;
use App\Modules\Customers\Models\CustomerAddress;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Customers\Support\OrderFeedbackResolver;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Orders\Actions\CancelOrderOrSale;
use App\Modules\Orders\Actions\CancelUnpaidOrderAction;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Services\DeliveryPromiseService;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Payments\Http\Controllers\GatewayController;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Pos\Actions\CompleteCashSale;
use App\Modules\Pos\Actions\ReturnSale;
use App\Modules\Pos\Actions\VoidSale;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreScope;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreSettings;
use App\Modules\Pos\Models\TerminalDevice;
use App\Modules\Pos\Services\PinPolicyService;
use App\Modules\Pos\Support\DriverTelemetryResolver;
use App\Modules\Printing\Http\Controllers\InvoicePdfController;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Support\FranchiseAccess;
use App\Modules\Warehouse\Services\WarehouseRoutingService;
use App\Support\ActiveItemPrice;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessModules;
use App\Support\LocalizationHelper;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use App\Support\UrlResolver;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class SaleController
{
    use ResolvesStoreScope;
    use ResolvesStoreSettings;

    public function __construct(
        private CompleteCashSale $sales,
        private PlaceOrder $orders,
        private ReturnSale $returns,
        private VoidSale $voids,
        private ReserveStock $reservations,
        private Entitlement $entitlements,
        private WarehouseRoutingService $warehouseRouting,
        private CancelOrderOrSale $cancellations,
    ) {}

    public function receipt(Request $request, string $sale): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $row = DB::table('sales')->where('id', $sale)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Sale not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $row->store_id, $tenantId)) {
            return $denied;
        }
        $lines = DB::table('sale_lines')->where('sale_id', $row->id)->get();
        $payment = DB::table('sale_payments')->where('sale_id', $row->id)->first();
        $store = DB::table('stores')->where('id', $row->store_id)->first();
        $settings = [];
        if ($store && $store->settings) {
            $settings = is_string($store->settings) ? json_decode($store->settings, true) : (array) $store->settings;
        }

        $rawToken = isset($row->token_number) && $row->token_number !== null ? (int) $row->token_number : null;
        $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $row->number);

        $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];

        return ApiResponse::ok([
            'id' => $row->id,
            'number' => $row->number,
            'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
            'token_display' => $tokenDisplay,
            'display_token' => $tokenDisplay,
            'store' => $store->name ?? '',
            'business_name' => (string) ($tenantCfg['businessName'] ?? $store->name ?? ''),
            'address' => (string) ($tenantCfg['registeredAddress'] ?? $store->address_line ?? ''),
            'support_phone' => (string) ($tenantCfg['supportPhone'] ?? $store->phone ?? ''),
            'support_email' => (string) ($tenantCfg['supportEmail'] ?? $store->email ?? ''),
            'logo_url' => $settings['logo_url'] ?? ($tenantCfg['logoUrl'] ?? null),
            'dark_logo_url' => $settings['logo_dark_url'] ?? ($tenantCfg['darkLogoUrl'] ?? null),
            'gstin' => (string) ($store->gstin ?? $tenantCfg['gstin'] ?? ''),
            'pan' => (string) ($store->pan_number ?? $tenantCfg['pan'] ?? ''),
            'fssai' => (string) ($store->fssai_number ?? $tenantCfg['fssai'] ?? ''),
            'cin' => (string) ($store->cin_number ?? $tenantCfg['cin'] ?? ''),
            'drug_license' => (string) ($store->drug_license_number ?? $tenantCfg['drugLicense'] ?? ''),
            'state_code' => (string) ($store->state_code ?? $tenantCfg['stateCode'] ?? ''),
            'is_composition_dealer' => (bool) ($store->is_composition_dealer ?? false) || (bool) ($tenantCfg['isCompositionDealer'] ?? false),
            'city' => $store->city ?? '',
            'created_at' => ! empty($row->created_at)
                ? Carbon::parse((string) $row->created_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                : null,
            'lines' => $lines->map(fn ($line) => [
                'id' => $line->id,
                'name' => $line->description_snapshot,
                'qty' => (string) $line->qty,
                'unit_price_paise' => (int) ($line->unit_price_paise ?? ($line->qty > 0 ? (int) ($line->line_total_paise / $line->qty) : (int) $line->line_total_paise)),
                'total_paise' => (int) $line->line_total_paise,
            ]),
            'cgst_paise' => (int) $row->cgst_paise,
            'sgst_paise' => (int) $row->sgst_paise,
            'igst_paise' => (int) ($row->igst_paise ?? 0),
            'round_off_paise' => (int) $row->round_off_paise,
            'discount_paise' => (int) $row->discount_paise,
            'shipping_paise' => (int) ($row->shipping_paise ?? 0),
            'subtotal_paise' => (int) ($row->subtotal_paise ?? max(0, $row->total_paise - $row->cgst_paise - $row->sgst_paise - ($row->igst_paise ?? 0) - ($row->shipping_paise ?? 0) + $row->discount_paise)),
            'total_paise' => (int) $row->total_paise,
            'tender_paise' => $payment ? (int) $payment->amount_paise : 0,
            'change_paise' => $payment ? (int) $payment->change_paise : 0,
            'payment_method' => $payment ? ($payment->method ?? 'Cash') : 'Cash',
            'footer' => (string) ($settings['receipt_footer'] ?? ''),
            'printer_settings' => $settings['printer'] ?? null,
            'license_keys' => [],
        ]);
    }

    public function sell(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'client_uuid' => ['required', 'uuid'],
            'cash_tender_paise' => ['required', 'integer', 'min:0'],
            'customer_id' => ['nullable', 'uuid'],
            'loyalty_points' => ['nullable', 'integer', 'min:0'],
            'discount_paise' => ['nullable', 'integer', 'min:0'],
            'discount_reason' => ['nullable', 'string', 'max:160'],
            'shipping_paise' => ['nullable', 'integer', 'min:0'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.unit_price_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.price_reason' => ['nullable', 'string', 'max:160'],
            'lines.*.serial' => ['nullable', 'string', 'max:64'],
            'lines.*.batch_id' => ['nullable', 'uuid'],
            'payments' => ['nullable', 'array', 'min:1'],
            'payments.*.method' => ['required_with:payments', 'in:cash,upi,card,gift_voucher,other'],
            'payments.*.amount_paise' => ['required_with:payments', 'integer', 'min:1'],
            'payments.*.reference' => ['nullable', 'string', 'max:120'],
            'payments.*.gift_card_code' => ['nullable', 'string', 'max:32'],
            'payments.*.gift_card_pin' => ['nullable', 'string', 'max:12'],
            'oversell' => ['nullable', 'boolean'],
            'terminal_id' => ['nullable', 'uuid'],
            'coupon_code' => ['nullable', 'string', 'max:64'],
            'price_list_id' => ['nullable', 'uuid'],
            'skip_cloud_customer_receipt' => ['nullable', 'boolean'],
        ]);

        try {
            if (! empty($data['customer_id'])) {
                $owns = DB::table('customers')->where('id', $data['customer_id'])->where('tenant_id', $model->tenant_id)->exists();
                if (! $owns) {
                    return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
                }
            }
            $explicitPriceListId = ! empty($data['price_list_id']) ? (string) $data['price_list_id'] : null;
            if ($explicitPriceListId !== null && Schema::hasTable('price_lists')) {
                $ownsPriceList = DB::table('price_lists')
                    ->where('id', $explicitPriceListId)
                    ->where('tenant_id', $model->tenant_id)
                    ->exists();
                if (! $ownsPriceList) {
                    return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
                }
            }
            if ((int) ($data['discount_paise'] ?? 0) > 0 && trim((string) ($data['discount_reason'] ?? '')) === '') {
                return ApiResponse::error('validation.failed', 'A discount needs a reason.', 422);
            }
            foreach ($data['payments'] ?? [] as $payment) {
                if (($payment['method'] ?? '') === 'gift_voucher' && ! TenantSettings::flag($model->tenant_id, 'gift_voucher_enabled')) {
                    return ApiResponse::error('gift_voucher.disabled', 'Gift voucher tender is turned off.', 422);
                }
            }
            if ((int) ($data['discount_paise'] ?? 0) > 0) {
                $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
                $canDiscount = app(PermissionResolver::class)->hasAny(
                    (string) $request->user()->id,
                    (string) $model->tenant_id,
                    ['pos.discount'],
                    (string) $model->id,
                    $isImpersonating,
                );
                if (! $canDiscount) {
                    return ApiResponse::error(
                        'permission.denied',
                        'Your assigned role does not have permission (pos.discount) to apply manual POS discounts.',
                        403,
                        ['required' => ['pos.discount']],
                    );
                }
                if ($denied = $this->assertPolicyPin($request, $model, 'discount')) {
                    return $denied;
                }
            }

            // FLOW-15: Guard manual unit_price_paise overrides with permission or verified supervisor PIN + AuditLog
            $priceOverrides = [];
            $resolvedSellPriceListId = ActiveItemPrice::resolvePriceListId(
                (string) $model->tenant_id,
                ! empty($data['customer_id']) ? (string) $data['customer_id'] : null,
                'pos',
                $explicitPriceListId,
            );
            foreach ($data['lines'] as $lineIn) {
                if (! isset($lineIn['unit_price_paise']) || $lineIn['unit_price_paise'] === null) {
                    continue;
                }
                $submittedPrice = (int) $lineIn['unit_price_paise'];
                $lineQty = (float) ($lineIn['qty'] ?? 1);
                $activePrice = ActiveItemPrice::forItem((string) $lineIn['store_item_id'], null, $resolvedSellPriceListId, $lineQty);
                $catalogPrice = $activePrice ? (int) $activePrice->selling_price_paise : null;
                if ($catalogPrice !== null && $submittedPrice !== $catalogPrice) {
                    $matchesTier = false;
                    $itemDetailsRaw = DB::table('store_items')->where('id', $lineIn['store_item_id'])->value('details');
                    $itemDetails = is_string($itemDetailsRaw)
                        ? (json_decode($itemDetailsRaw, true) ?: [])
                        : (is_array($itemDetailsRaw) ? $itemDetailsRaw : []);
                    $wholesalePaise = (int) ($activePrice->wholesale_price_paise ?? $itemDetails['wholesale_price_paise'] ?? $itemDetails['wholesale_paise'] ?? 0);
                    if ($wholesalePaise > 0 && $submittedPrice === $wholesalePaise) {
                        $matchesTier = true;
                    }
                    if (! $matchesTier) {
                        $matchesTier = ActiveItemPrice::matchesActivePriceListRate(
                            (string) $model->tenant_id,
                            (string) $lineIn['store_item_id'],
                            $submittedPrice,
                        );
                    }
                    if (! $matchesTier && Schema::hasTable('price_list_items')) {
                        $matchesTier = DB::table('price_list_items')
                            ->where('store_item_id', $lineIn['store_item_id'])
                            ->where('price_paise', $submittedPrice)
                            ->exists();
                    }
                    if (! $matchesTier) {
                        $priceOverrides[] = [
                            'store_item_id' => (string) $lineIn['store_item_id'],
                            'catalog_price_paise' => $catalogPrice,
                            'override_price_paise' => $submittedPrice,
                            'reason' => trim((string) ($lineIn['price_reason'] ?? '')),
                        ];
                    }
                }
            }
            if ($priceOverrides !== []) {
                $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
                $canOverridePrice = app(PermissionResolver::class)->hasAny(
                    (string) $request->user()->id,
                    (string) $model->tenant_id,
                    ['pos.price_override', 'catalog.manage'],
                    (string) $model->id,
                    $isImpersonating,
                );
                $overridePin = trim((string) ($request->header('X-Cashier-Pin') ?: $request->input('pin', '')));
                $pinVerified = $overridePin !== '' && app(PinPolicyService::class)
                    ->verify($model, $overridePin, (string) $request->user()->id);

                if (! $canOverridePrice && ! $pinVerified) {
                    return ApiResponse::error(
                        $overridePin !== '' ? 'auth.invalid_pin' : 'permission.denied',
                        $overridePin !== ''
                            ? 'Invalid supervisor PIN for manual price override.'
                            : 'Manual price override requires pos.price_override permission or a verified supervisor PIN.',
                        $overridePin !== '' ? 401 : 403,
                        ['required' => ['pos.price_override', 'catalog.manage']],
                    );
                }

                AuditLog::write(
                    (string) $model->tenant_id,
                    (string) $request->user()->id,
                    'pos.price_override',
                    (string) $data['client_uuid'],
                    [
                        'store_id' => (string) $model->id,
                        'authorized_by' => $pinVerified ? 'supervisor_pin' : 'permission',
                        'overrides' => $priceOverrides,
                    ],
                );
            }
            $terminalId = $data['terminal_id']
                ?? $request->attributes->get('token_counter_id')
                ?? ($request->hasSession() ? $request->session()->get('active_terminal_id') : null);
            $sale = $this->sales->handle(
                $model,
                $request->user()->id,
                $data['client_uuid'],
                $data['lines'],
                (int) $data['cash_tender_paise'],
                $data['customer_id'] ?? null,
                (int) ($data['loyalty_points'] ?? 0),
                (int) ($data['discount_paise'] ?? 0),
                $data['payments'] ?? null,
                false,
                is_string($terminalId) ? $terminalId : null,
                (bool) ($data['skip_cloud_customer_receipt'] ?? false),
                $data['coupon_code'] ?? null,
                (int) ($data['shipping_paise'] ?? 0),
                $explicitPriceListId,
            );
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'gift_card.code_required') {
                return ApiResponse::error('gift_card.code_required', 'A valid gift card code is required for gift card payments.', 422);
            }
            if (str_starts_with($e->getMessage(), 'gift_card.')) {
                return ApiResponse::error($e->getMessage(), 'Gift card validation or redemption failed.', 422);
            }
            if ($e->getMessage() === 'discount.exceeds_limit') {
                return ApiResponse::error('discount.exceeds_limit', 'Manual discount exceeds the maximum allowed limit for POS.', 422);
            }
            $known = [
                'conflict.shift_open' => 'Open a shift before billing.',
                'conflict.insufficient_stock' => 'Not enough stock is available to sell.',
                'discount.exceeds_limit' => 'Manual discount exceeds the maximum allowed limit for POS.',
            ];
            if (str_starts_with($e->getMessage(), 'stock.insufficient:')) {
                return ApiResponse::error('stock.insufficient', substr($e->getMessage(), strlen('stock.insufficient:')), 422);
            }
            if ($e->getMessage() === 'batch.recalled') {
                return ApiResponse::error('batch.recalled', 'This product batch has been recalled and cannot be sold.', 422);
            }
            if ($e->getMessage() === 'conflict.expired_batch_only') {
                return ApiResponse::error('conflict.expired_batch_only', 'Only expired or recalled stock batches remain for this item and cannot be sold.', 422);
            }
            if (isset($known[$e->getMessage()])) {
                return ApiResponse::error($e->getMessage(), $known[$e->getMessage()], 409);
            }
            if ($e->getMessage() === 'entitlement.limit_exceeded') {
                return ApiResponse::error('entitlement.limit_exceeded', 'The plan has no room for another order this month.', 422);
            }
            if ($e->getMessage() === 'entitlement.module_disabled') {
                return ApiResponse::error('entitlement.module_disabled', 'Loyalty is not on this plan.', 403);
            }
            if ($e->getMessage() === 'loyalty.short') {
                return ApiResponse::error('loyalty.short', 'The customer does not have that many points.', 422);
            }
            if ($e->getMessage() === 'loyalty.too_large') {
                return ApiResponse::error('loyalty.too_large', 'Those points are worth more than this bill.', 422);
            }
            if ($e->getMessage() === 'discount.too_large') {
                return ApiResponse::error('discount.too_large', 'The discount is larger than the bill.', 422);
            }
            if ($e->getMessage() === 'serial.taken') {
                return ApiResponse::error('serial.taken', 'That serial is already on a bill.', 422);
            }
            if ($e->getMessage() === 'price.too_high') {
                return ApiResponse::error('price.too_high', 'The price cannot be above the shelf price.', 422);
            }
            if ($e->getMessage() === 'price.reason') {
                return ApiResponse::error('price.reason', 'A changed price needs a reason.', 422);
            }
            if ($e->getMessage() === 'ownership.disabled') {
                return ApiResponse::error('ownership.disabled', 'Vendor-owned stock is turned off.', 422);
            }
            if ($e->getMessage() === 'pick_rule.unset') {
                return ApiResponse::error('pick_rule.unset', 'Pick rule is not set. Configure FEFO or FIFO in Business & Regional settings.', 422);
            }
            if ($e->getMessage() === 'pick_rule.invalid') {
                return ApiResponse::error('pick_rule.invalid', 'Configured pick rule must be FEFO or FIFO.', 422);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $saleId = is_array($sale) ? (string) ($sale['id'] ?? '') : '';
        if (is_array($sale) && $saleId !== '' && Schema::hasTable('print_jobs')) {
            $hasPrinterCol = Schema::hasColumn('print_jobs', 'printer_id');
            $hasSequenceCol = Schema::hasColumn('print_jobs', 'sequence');
            $selectCols = ['id', 'kind', 'sale_id', 'command_plan', 'cut', 'drawer', 'status', 'purpose', 'failure_reason', 'created_at'];
            if ($hasPrinterCol) {
                $selectCols[] = 'printer_id';
            }
            if ($hasSequenceCol) {
                $selectCols[] = 'sequence';
            }
            $jobQuery = DB::table('print_jobs')
                ->where('tenant_id', $model->tenant_id)
                ->where('store_id', $model->id)
                ->where('sale_id', $saleId)
                ->whereIn('status', ['queued', 'pending'])
                ->orderBy('created_at', 'asc');
            if ($hasSequenceCol) {
                $jobQuery->orderBy('sequence', 'asc');
            }
            $sale['print_jobs'] = $jobQuery->get($selectCols)->map(static function ($row) use ($hasPrinterCol, $hasSequenceCol): array {
                $commandPlan = null;
                if (! empty($row->command_plan)) {
                    $commandPlan = is_string($row->command_plan) ? json_decode($row->command_plan, true) : (array) $row->command_plan;
                }

                return [
                    'id' => (string) $row->id,
                    'kind' => (string) $row->kind,
                    'sale_id' => $row->sale_id ? (string) $row->sale_id : null,
                    'printer_id' => ($hasPrinterCol && ! empty($row->printer_id))
                        ? (string) $row->printer_id
                        : ($commandPlan['printer_id'] ?? null),
                    'sequence' => $hasSequenceCol ? (int) ($row->sequence ?? 1) : 1,
                    'command_plan' => $commandPlan,
                    'cut' => $row->cut,
                    'drawer' => (bool) $row->drawer,
                    'status' => (string) $row->status,
                    'purpose' => (string) ($row->purpose ?? 'sale'),
                    'failure_reason' => $row->failure_reason,
                    'created_at' => $row->created_at,
                ];
            })->values()->all();
        }

        return ApiResponse::ok($sale, 201);
    }

    public function posQuote(Request $request, Store|string $store): JsonResponse
    {
        $storeId = $store instanceof Store ? (string) $store->id : trim($store);
        if (! Str::isUuid($storeId)) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $model = $this->store($request, $storeId);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $model->id, (string) $model->tenant_id)) {
            return $denied;
        }

        $data = $request->validate([
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.unit_price_override_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.unit_price_paise' => ['nullable', 'integer', 'min:0'],
            'customer_id' => ['nullable', 'uuid'],
            'price_list_id' => ['nullable', 'uuid'],
            'discount_paise' => ['nullable', 'integer', 'min:0'],
            'discount_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'coupon_code' => ['nullable', 'string', 'max:64'],
            'loyalty_points' => ['nullable', 'integer', 'min:0'],
            'shipping_paise' => ['nullable', 'integer', 'min:0'],
        ]);

        $inclusive = $model->gst_pricing_mode !== 'exclusive';
        $taxCalculator = app(OrderTaxCalculator::class);
        $storeState = $taxCalculator->normalizeStateCode(
            (string) ($model->state_code ?? ($model->settings['tenant']['stateCode'] ?? '')),
            (string) ($model->gstin ?? ($model->settings['tenant']['gstin'] ?? '')),
        );
        $buyerState = '';
        $customerPhone = null;
        $customerRow = null;
        $customerId = ! empty($data['customer_id']) ? (string) $data['customer_id'] : null;

        if ($customerId !== null) {
            $customerRow = DB::table('customers')
                ->where('id', $customerId)
                ->where('tenant_id', $model->tenant_id)
                ->first(['id', 'gstin', 'phone_e164', 'loyalty_points']);
            if (! $customerRow) {
                return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
            }
            $buyerGstin = (string) ($customerRow->gstin ?? '');
            if ($buyerGstin !== '') {
                $buyerState = $taxCalculator->normalizeStateCode('', $buyerGstin);
            }
            $customerPhone = $customerRow->phone_e164 ? (string) $customerRow->phone_e164 : null;
        }

        $interstate = $storeState !== '' && $buyerState !== '' && $storeState !== $buyerState;
        $isComposition = (bool) ($model->is_composition_dealer ?? false)
            || (bool) ($model->settings['tenant']['isCompositionDealer'] ?? false);

        $lineItemIds = array_values(array_unique(array_map(
            static fn (array $l): string => (string) $l['store_item_id'],
            $data['lines']
        )));
        $qtyByItemId = [];
        foreach ($data['lines'] as $l) {
            $iid = (string) $l['store_item_id'];
            $qtyByItemId[$iid] = ($qtyByItemId[$iid] ?? 0.0) + max(0.0, (float) $l['qty']);
        }

        $itemsById = StoreItem::query()
            ->where('store_id', $model->id)
            ->whereIn('id', $lineItemIds)
            ->get()
            ->keyBy('id');

        $explicitPriceListId = ! empty($data['price_list_id']) ? (string) $data['price_list_id'] : null;
        if ($explicitPriceListId !== null && Schema::hasTable('price_lists')) {
            $ownsPriceList = DB::table('price_lists')
                ->where('id', $explicitPriceListId)
                ->where('tenant_id', $model->tenant_id)
                ->exists();
            if (! $ownsPriceList) {
                return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
            }
        }

        $resolvedPriceListId = ActiveItemPrice::resolvePriceListId((string) $model->tenant_id, $customerId, 'pos', $explicitPriceListId);
        $pricesByItem = ActiveItemPrice::forItems($lineItemIds, null, $resolvedPriceListId, $qtyByItemId);

        $masterIds = $itemsById->pluck('master_product_id')->filter()->unique()->values()->all();
        $mastersById = $masterIds !== []
            ? Product::query()->whereIn('id', $masterIds)->get()->keyBy('id')
            : collect();

        $taxClassIds = $mastersById->pluck('tax_class_id')->filter()->unique()->values()->all();
        $taxClassesById = $taxClassIds !== []
            ? DB::table($this->catalog('tax_classes'))->whereIn('id', $taxClassIds)->get()->keyBy('id')
            : collect();

        $built = [];
        $taxableTotal = 0;
        $cgst = 0;
        $sgst = 0;
        $igst = 0;

        foreach ($data['lines'] as $line) {
            /** @var StoreItem|null $item */
            $item = $itemsById->get((string) $line['store_item_id']);
            if (! $item) {
                return ApiResponse::error('resource.not_found', 'Unknown item.', 422);
            }

            $qty = (float) $line['qty'];
            $price = $pricesByItem[(string) $item->id] ?? null;
            $overrideRaw = $line['unit_price_override_paise'] ?? $line['unit_price_paise'] ?? null;

            if (! $price && $overrideRaw === null) {
                return ApiResponse::error('validation.failed', 'Item has no active price for this date and time.', 422);
            }

            $unit = $overrideRaw !== null ? (int) $overrideRaw : (int) $price->selling_price_paise;

            $master = $item->master_product_id ? $mastersById->get((string) $item->master_product_id) : null;
            $tax = ($master && $master->tax_class_id) ? $taxClassesById->get((string) $master->tax_class_id) : null;

            $taxCalculator ??= app(OrderTaxCalculator::class);
            $rates = $taxCalculator->resolveLineRates($model, $item, $tax, $isComposition);
            $gstBps = $rates['gst_bps'];
            $cessBps = $rates['cess_bps'];

            $gross = (int) round($unit * $qty);
            $split = $taxCalculator->splitAmount($gross, $gstBps, $cessBps, $inclusive, $interstate);
            $name = $item->name_override ?: ($master->name ?? $item->sku);

            $built[] = [
                'item' => $item,
                'name' => (string) $name,
                'qty' => $qty,
                'unit' => $unit,
                'gross' => $gross,
                'gst_bps' => $gstBps,
                'cess_bps' => $cessBps,
                'interstate' => $interstate,
                'discount_paise' => 0,
                'split' => $split,
                'cess_paise' => $split['cess_paise'],
            ];

            $taxableTotal += $split['taxable_paise'];
            $cgst += $split['cgst_paise'];
            $sgst += $split['sgst_paise'];
            $igst += $split['igst_paise'];
        }

        $totalGross = array_sum(array_column($built, 'gross'));

        // Manual discount: explicit discount_paise takes precedence; otherwise discount_percent of subtotal, capped at subtotal.
        $manualDiscount = 0;
        if (isset($data['discount_paise']) && (int) $data['discount_paise'] > 0) {
            $manualDiscount = min((int) $data['discount_paise'], $totalGross);
        } elseif (isset($data['discount_percent']) && (float) $data['discount_percent'] > 0) {
            $pct = max(0.0, min(100.0, (float) $data['discount_percent']));
            $manualDiscount = min((int) round($totalGross * $pct / 100.0), $totalGross);
        }

        // Pack 2: Auto-apply & code-matched Promotions Engine for POS quote (penny-identical to CompleteCashSale)
        $promoInputLines = array_map(static fn (array $r): array => [
            'store_item_id' => (string) $r['item']->id,
            'qty' => (float) $r['qty'],
            'unit_price_paise' => (int) $r['unit'],
            'line_total_paise' => (int) $r['gross'],
            'category_id' => $r['item']->category_id ? (string) $r['item']->category_id : null,
            'brand_id' => $r['item']->brand_id ? (string) $r['item']->brand_id : null,
            'name' => (string) $r['name'],
        ], $built);
        $promoEngine = app(PromotionEngineService::class);
        $cleanCoupon = strtoupper(trim((string) ($data['coupon_code'] ?? '')));
        $promoEval = $promoEngine->evaluate(
            (string) $model->tenant_id,
            (string) $model->id,
            'pos',
            $promoInputLines,
            $cleanCoupon !== '' ? $cleanCoupon : null,
            $customerId,
        );
        $promoDiscount = min((int) $promoEval['promo_discount_paise'], max(0, $totalGross - $manualDiscount));
        $appliedPromotions = $promoEval['applied_promotions'];
        $freeItems = $promoEval['free_items'];
        $matchedPromoCode = $cleanCoupon !== '' && collect($appliedPromotions)->contains(
            static fn (array $ap): bool => strtoupper((string) ($ap['code'] ?? '')) === $cleanCoupon
        );

        // Read-only coupon validation matching CompleteCashSale exactly (never mutates redemptions).
        $couponDiscount = 0;
        $appliedCoupon = null;
        $couponError = null;

        if ($cleanCoupon !== '' && ! $matchedPromoCode) {
            $coupon = DB::table('coupons')
                ->where('tenant_id', $model->tenant_id)
                ->whereRaw('UPPER(code) = ?', [$cleanCoupon])
                ->first();

            if (! $coupon) {
                $couponError = "Coupon {$cleanCoupon} is not valid.";
            } elseif (
                ($coupon->status ?? 'active') !== 'active'
                || (property_exists($coupon, 'is_active') && $coupon->is_active !== null && ! (bool) $coupon->is_active)
            ) {
                $couponError = "Coupon {$cleanCoupon} is not active.";
            } elseif (property_exists($coupon, 'applies_to_pos') && $coupon->applies_to_pos !== null && ! (bool) $coupon->applies_to_pos) {
                $couponError = "Coupon {$cleanCoupon} is not valid for POS.";
            } elseif (! empty($coupon->expires_at) && now()->startOfDay()->gt(Carbon::parse((string) $coupon->expires_at))) {
                $couponError = "Coupon {$cleanCoupon} has expired.";
            } elseif ($coupon->max_redemptions !== null && (int) ($coupon->redeemed_count ?? 0) >= (int) $coupon->max_redemptions) {
                $couponError = "Coupon {$cleanCoupon} has reached its usage limit.";
            } else {
                $minOrderPaise = max(0, (int) ($coupon->min_order_paise ?? 0));
                if ($minOrderPaise > 0 && $totalGross < $minOrderPaise) {
                    $minR = number_format($minOrderPaise / 100, 0);
                    $couponError = "Minimum order of ₹{$minR} required for {$coupon->code}.";
                }
            }

            if ($couponError === null && $coupon) {
                $perCustomerLimit = isset($coupon->per_customer_limit) ? (int) $coupon->per_customer_limit : 0;
                if ($perCustomerLimit > 0 && Schema::hasTable('coupon_redemptions')) {
                    $cleanPhone = $customerPhone ? substr(preg_replace('/\D+/', '', $customerPhone) ?? '', -10) : '';
                    if ($customerId || strlen($cleanPhone) === 10) {
                        $usedCount = DB::table('coupon_redemptions')
                            ->where('tenant_id', $model->tenant_id)
                            ->where('coupon_id', $coupon->id)
                            ->whereIn('status', ['reserved', 'applied'])
                            ->where(function ($q) use ($customerId, $cleanPhone): void {
                                if ($customerId) {
                                    $q->where('customer_id', $customerId);
                                    if (strlen($cleanPhone) === 10) {
                                        $q->orWhere('customer_phone', $cleanPhone);
                                    }
                                } else {
                                    $q->where('customer_phone', $cleanPhone);
                                }
                            })
                            ->count();
                        if ($usedCount >= $perCustomerLimit) {
                            $couponError = "You have already used {$coupon->code} the maximum number of times.";
                        }
                    }
                }
            }

            if ($couponError === null && $coupon) {
                $rawCouponOff = $promoEngine->evaluateLineAwareCouponDiscount($coupon, max(0, $totalGross - $promoDiscount), $promoInputLines);
                $couponDiscount = min($rawCouponOff, max(0, $totalGross - $manualDiscount - $promoDiscount));
                $appliedCoupon = [
                    'id' => (string) $coupon->id,
                    'code' => (string) $coupon->code,
                    'kind' => (string) $coupon->kind,
                    'value' => (int) $coupon->value,
                    'discount_paise' => $couponDiscount,
                ];
            }
        }

        // Section 15(3) CGST Act: distribute commercial discounts (manual + promo + coupon) proportionally across lines
        // BEFORE GST calculation — penny-identical to CompleteCashSale::handle().
        $commercialDiscount = min($manualDiscount + $promoDiscount + $couponDiscount, $totalGross);
        $taxCalculator ??= app(OrderTaxCalculator::class);
        if ($commercialDiscount > 0 && $totalGross > 0) {
            $taxableTotal = 0;
            $cgst = 0;
            $sgst = 0;
            $igst = 0;
            $remainingDiscount = $commercialDiscount;
            $lastIndex = count($built) - 1;

            foreach ($built as $idx => &$row) {
                if ($idx === $lastIndex) {
                    $lineDiscount = min($remainingDiscount, (int) $row['gross']);
                } else {
                    $share = $totalGross > 0 ? (int) round(($row['gross'] / $totalGross) * $commercialDiscount) : 0;
                    $lineDiscount = min($share, $remainingDiscount, (int) $row['gross']);
                }
                $remainingDiscount -= $lineDiscount;
                $netGross = max(0, (int) $row['gross'] - $lineDiscount);
                $row['discount_paise'] = $lineDiscount;
                $row['split'] = $taxCalculator->splitAmount($netGross, (int) $row['gst_bps'], (int) ($row['cess_bps'] ?? 0), $inclusive, (bool) $row['interstate']);
                $row['cess_paise'] = $row['split']['cess_paise'];
                $taxableTotal += $row['split']['taxable_paise'];
                $cgst += $row['split']['cgst_paise'];
                $sgst += $row['split']['sgst_paise'];
                $igst += $row['split']['igst_paise'];
            }
            unset($row);
        }

        $cessTotal = 0;
        foreach ($built as $row) {
            $cessTotal += (int) ($row['split']['cess_paise'] ?? 0);
        }

        // Post-tax loyalty redemption preview — penny-identical to CompleteCashSale + PostLoyalty::redeem().
        $postTaxTotal = $taxableTotal + $cgst + $sgst + $igst + $cessTotal;
        $loyaltyService = app(LoyaltyProgramService::class);
        $loyaltyProgram = $loyaltyService->programForStore($model);
        $loyaltyAllowed = $loyaltyService->allowsChannel((string) $model->tenant_id, $loyaltyProgram, 'pos');

        $requestedPoints = max(0, (int) ($data['loyalty_points'] ?? 0));
        $availablePoints = $customerRow ? max(0, (int) ($customerRow->loyalty_points ?? 0)) : 0;
        $appliedPoints = 0;
        $loyaltyDiscount = 0;

        if ($customerRow && $loyaltyAllowed && $requestedPoints > 0) {
            $calc = $loyaltyService->calculateRedemption($requestedPoints, $availablePoints, $postTaxTotal, $loyaltyProgram);
            $appliedPoints = (int) $calc['points'];
            $loyaltyDiscount = (int) $calc['discount_paise'];
        }

        $loyaltyPreview = [
            'enabled' => $loyaltyAllowed,
            'requested_points' => $requestedPoints,
            'applied_points' => $appliedPoints,
            'discount_paise' => $loyaltyDiscount,
            'available_points' => $availablePoints,
        ];

        $totalDiscount = $commercialDiscount + $loyaltyDiscount;
        $shippingPaise = max(0, (int) ($data['shipping_paise'] ?? 0));

        $total = max(0, $postTaxTotal - $loyaltyDiscount) + $shippingPaise;
        $roundOff = 0;
        if ($model->round_to_rupee) {
            $rounded = (int) (round($total / 100) * 100);
            $roundOff = $rounded - $total;
            $total = $rounded;
        }

        $quoteLines = array_map(static fn (array $row): array => [
            'store_item_id' => (string) $row['item']->id,
            'name' => (string) $row['name'],
            'sku' => (string) $row['item']->sku,
            'qty' => (float) $row['qty'],
            'unit_price_paise' => (int) $row['unit'],
            'discount_paise' => (int) $row['discount_paise'],
            'line_total_paise' => (int) $row['split']['line_total_paise'],
            'taxable_paise' => (int) $row['split']['taxable_paise'],
            'gst_bps' => (int) $row['gst_bps'],
            'cess_bps' => (int) ($row['cess_bps'] ?? 0),
            'cgst_paise' => (int) $row['split']['cgst_paise'],
            'sgst_paise' => (int) $row['split']['sgst_paise'],
            'igst_paise' => (int) $row['split']['igst_paise'],
            'cess_paise' => (int) $row['split']['cess_paise'],
        ], $built);

        return ApiResponse::ok([
            'subtotal_paise' => (int) $totalGross,
            'manual_discount_paise' => (int) $manualDiscount,
            'promo_discount_paise' => (int) $promoDiscount,
            'coupon_discount_paise' => (int) $couponDiscount,
            'loyalty_discount_paise' => (int) $loyaltyDiscount,
            'total_discount_paise' => (int) $totalDiscount,
            'shipping_paise' => (int) $shippingPaise,
            'taxable_paise' => (int) $taxableTotal,
            'cgst_paise' => (int) $cgst,
            'sgst_paise' => (int) $sgst,
            'igst_paise' => (int) $igst,
            'cess_paise' => (int) $cessTotal,
            'round_off_paise' => (int) $roundOff,
            'total_paise' => (int) $total,
            'gst_pricing_mode' => $inclusive ? 'inclusive' : 'exclusive',
            'applied_promotions' => $appliedPromotions,
            'free_items' => $freeItems,
            'applied_coupon' => $appliedCoupon,
            'coupon_error' => $couponError,
            'loyalty_preview' => $loyaltyPreview,
            'lines' => $quoteLines,
        ]);
    }

    public function findSale(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $number = (string) $request->query('number', '');
        $row = DB::table('sales')->where('store_id', $model->id)->where('number', $number)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
        }

        return $this->receipt($request, $row->id);
    }

    public function returnSale(Request $request, string $sale): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $row = DB::table('sales')->where('id', $sale)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Sale not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $row->store_id, $tenantId)) {
            return $denied;
        }
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:160'],
            'refund_method' => ['nullable', 'string', 'in:cash,upi,card,gift_voucher,exchange'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.sale_line_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.condition' => ['nullable', 'string', 'in:saleable,quarantined,damaged,write_off'],
        ]);

        try {
            $note = $this->returns->handle($tenantId, $sale, $data['lines'], $data['reason'], $data['refund_method'] ?? null);
        } catch (RuntimeException $e) {
            $status = $e->getMessage() === 'resource.not_found' ? 404 : 422;

            return ApiResponse::error('validation.failed', $e->getMessage(), $status);
        }

        try {
            $saleLinesMap = DB::table('sale_lines')->where('sale_id', $row->id)->get()->keyBy('id');
            $printLines = [];
            foreach ($data['lines'] as $reqLine) {
                $sold = $saleLinesMap->get($reqLine['sale_line_id']);
                $qty = (float) ($reqLine['qty'] ?? 1);
                $lineRefund = $sold && (float) $sold->qty > 0
                    ? (int) round(((int) $sold->line_total_paise) * $qty / (float) $sold->qty)
                    : 0;
                $printLines[] = [
                    'name' => (string) ($sold->description_snapshot ?? 'Returned Item'),
                    'qty' => $qty,
                    'total_paise' => $lineRefund,
                ];
            }
            $customer = ! empty($row->customer_id) ? DB::table('customers')->where('id', $row->customer_id)->first() : null;
            $returnJobs = app(ReceiptDispatch::class)->forReturn((string) $row->store_id, [
                'credit_note_id' => $note['id'] ?? null,
                'credit_note_number' => $note['number'] ?? 'CN',
                'sale_id' => (string) $row->id,
                'sale_number' => (string) ($row->number ?? ''),
                'counter_id' => $row->counter_id ?? null,
                'reason' => $data['reason'],
                'total_paise' => (int) ($note['total_paise'] ?? 0),
                'lines' => $printLines,
                'customer_name' => $customer->name ?? '',
                'customer_phone' => $customer->phone_e164 ?? '',
                'staff_name' => $request->user()?->name ?? 'Staff',
                'refund_mode' => 'POS REFUND',
            ]);
            if ($returnJobs !== []) {
                $note['print_job_ids'] = array_map(fn ($j) => (string) $j->id, $returnJobs);
            }
        } catch (\Throwable $e) {
            Log::warning('Return credit note print dispatch failed', [
                'sale_id' => $sale,
                'store_id' => $row->store_id,
                'error' => $e->getMessage(),
            ]);
        }

        return ApiResponse::ok($note, 201);
    }

    public function exchange(Request $request, string $sale): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $row = DB::table('sales')->where('id', $sale)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Sale not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $row->store_id, $tenantId)) {
            return $denied;
        }
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:160'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.sale_line_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'replacement' => ['required', 'array', 'min:1'],
            'replacement.*.store_item_id' => ['required', 'uuid'],
            'replacement.*.qty' => ['required', 'numeric', 'gt:0'],
            'cash_tender_paise' => ['required', 'integer', 'min:0'],
            'client_uuid' => ['required', 'uuid'],
        ]);
        $store = Store::query()->find($row->store_id);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        try {
            // DB-16 + R2-H05: Wrap ReturnSale + CompleteCashSale inside a single atomic DB::transaction()
            // and apply the return credit note's total_paise as an exchange_credit tender so even and
            // differential exchanges succeed without double-charging or touching the cash drawer.
            [$note, $next, $creditAppliedPaise] = DB::transaction(function () use ($store, $sale, $data, $request): array {
                $note = $this->returns->handle((string) $store->tenant_id, $sale, $data['lines'], $data['reason'], 'exchange');
                $creditPaise = max(0, (int) ($note['total_paise'] ?? 0));
                $cashTenderPaise = (int) $data['cash_tender_paise'];
                $exchangePayments = [];
                if ($creditPaise > 0) {
                    $exchangePayments[] = [
                        'method' => 'exchange_credit',
                        'amount_paise' => $creditPaise,
                        'reference' => (string) ($note['number'] ?? $note['id'] ?? ''),
                    ];
                }
                if ($cashTenderPaise > 0) {
                    $exchangePayments[] = [
                        'method' => 'cash',
                        'amount_paise' => $cashTenderPaise,
                    ];
                }
                $next = $this->sales->handle(
                    store: $store,
                    userId: (string) $request->user()->id,
                    clientUuid: (string) $data['client_uuid'],
                    lines: $data['replacement'],
                    cashTenderPaise: $cashTenderPaise,
                    payments: $exchangePayments !== [] ? $exchangePayments : null,
                );
                $creditAppliedPaise = min($creditPaise, (int) ($next['total_paise'] ?? 0));

                return [$note, $next, $creditAppliedPaise];
            });
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok([
            'credit_note' => $note,
            'sale' => $next,
            'exchange_credit_applied_paise' => $creditAppliedPaise,
        ], 201);
    }

    public function numberBlock(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        if (! $this->entitlements->allows($model->tenant_id, 'module.offline_pos')) {
            return ApiResponse::error('entitlement.module_disabled', 'Offline billing is not on this plan.', 403);
        }
        $data = $request->validate(['size' => ['required', 'integer', 'min:1', 'max:50']]);

        return DB::transaction(function () use ($model, $data) {
            $series = DB::table('invoice_series')->where('store_id', $model->id)->lockForUpdate()->first();
            if (! $series) {
                return ApiResponse::error('resource.not_found', 'No invoice series for this counter.', 404);
            }
            $start = (int) $series->next_number;
            $end = $start + (int) $data['size'] - 1;
            DB::table('invoice_series')->where('id', $series->id)->update([
                'next_number' => $end + 1,
                'updated_at' => now(),
            ]);
            $id = (string) Str::uuid7();
            DB::table('invoice_number_blocks')->insert([
                'id' => $id,
                'store_id' => $model->id,
                'start_number' => $start,
                'end_number' => $end,
                'expires_at' => now()->addDay(),
                'created_at' => now(),
            ]);

            return ApiResponse::ok([
                'id' => $id,
                'prefix' => $series->prefix,
                'start_number' => $start,
                'end_number' => $end,
            ], 201);
        });
    }

    public function sync(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'skip_cloud_customer_receipt' => ['nullable', 'boolean'],
            'sales' => ['required', 'array', 'min:1', 'max:50'],
            'sales.*.client_uuid' => ['required', 'uuid'],
            'sales.*.provisional_number' => ['nullable', 'string', 'max:64'],
            'sales.*.rung_up_at' => ['nullable', 'date'],
            'sales.*.cash_tender_paise' => ['required', 'integer', 'min:0'],
            'sales.*.total_paise' => ['nullable', 'integer', 'min:0'],
            'sales.*.customer_id' => ['nullable', 'uuid'],
            'sales.*.price_list_id' => ['nullable', 'uuid'],
            'sales.*.customer_name' => ['nullable', 'string', 'max:160'],
            'sales.*.loyalty_points' => ['nullable', 'integer', 'min:0'],
            'sales.*.discount_paise' => ['nullable', 'integer', 'min:0'],
            'sales.*.discount_reason' => ['nullable', 'string', 'max:160'],
            'sales.*.coupon_code' => ['nullable', 'string', 'max:64'],
            'sales.*.shipping_paise' => ['nullable', 'integer', 'min:0'],
            'sales.*.terminal_id' => ['nullable', 'uuid'],
            'sales.*.oversell' => ['nullable', 'boolean'],
            'sales.*.skip_cloud_customer_receipt' => ['nullable', 'boolean'],
            'sales.*.payments' => ['nullable', 'array'],
            'sales.*.payments.*.method' => ['required_with:sales.*.payments', 'string', 'max:32'],
            'sales.*.payments.*.amount_paise' => ['required_with:sales.*.payments', 'integer', 'min:0'],
            'sales.*.pin' => ['nullable', 'string', 'max:12'],
            'sales.*.lines' => ['required', 'array', 'min:1'],
            'sales.*.lines.*.store_item_id' => ['required', 'uuid'],
            'sales.*.lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'sales.*.lines.*.unit_price_paise' => ['nullable', 'integer', 'min:0'],
            'sales.*.lines.*.price_reason' => ['nullable', 'string', 'max:160'],
        ]);

        $user = $request->user();
        $results = [];
        $syncedCount = 0;
        $rejectedCount = 0;

        foreach ($data['sales'] as $sale) {
            $clientUuid = (string) $sale['client_uuid'];
            $rungUpAt = ! empty($sale['rung_up_at']) ? Carbon::parse($sale['rung_up_at']) : now();
            $provisional = $sale['provisional_number'] ?? ('OFF-'.strtoupper(substr($clientUuid, 0, 8)));

            // Idempotent check against offline_sales
            $existingOffline = Schema::hasTable('offline_sales')
                ? DB::table('offline_sales')
                    ->where('tenant_id', $model->tenant_id)
                    ->where('client_uuid', $clientUuid)
                    ->first()
                : null;

            if ($existingOffline && $existingOffline->status === 'synced') {
                $syncedCount++;
                $results[] = [
                    'client_uuid' => $clientUuid,
                    'status' => 'synced',
                    'sale_id' => $existingOffline->sale_id,
                    'sale_number' => $existingOffline->sale_number,
                    'repeated' => true,
                ];

                continue;
            }

            // FLOW-17 + SEC-30: Enforce tender flags, pos.discount permission, and supervisor PIN policy in offline sync matching sell()
            $tenderError = null;
            foreach ($sale['payments'] ?? [] as $payment) {
                $pm = (string) ($payment['method'] ?? '');
                if (! in_array($pm, ['cash', 'upi', 'card', 'gift_voucher', 'other'], true)) {
                    $tenderError = ['payment.unsupported_method', "Payment method '{$pm}' is not supported."];
                    break;
                }
                if ($pm === 'gift_voucher' && ! TenantSettings::flag($model->tenant_id, 'gift_voucher_enabled')) {
                    $tenderError = ['gift_voucher.disabled', 'Gift voucher tender is turned off.'];
                    break;
                }
            }
            if ($tenderError !== null) {
                $rejectedCount++;
                $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'rejected', null, $tenderError[0], $tenderError[1]);
                $results[] = [
                    'client_uuid' => $clientUuid,
                    'status' => 'rejected',
                    'rejection_code' => $tenderError[0],
                    'rejection_reason' => $tenderError[1],
                ];

                continue;
            }

            if ((int) ($sale['discount_paise'] ?? 0) > 0) {
                $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
                $canDiscount = app(PermissionResolver::class)->hasAny(
                    (string) $user->id,
                    (string) $model->tenant_id,
                    ['pos.discount'],
                    (string) $model->id,
                    $isImpersonating,
                );
                if (! $canDiscount) {
                    $rejectedCount++;
                    $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'rejected', null, 'permission.denied', 'Your assigned role does not have permission (pos.discount) to apply manual POS discounts.');
                    $results[] = [
                        'client_uuid' => $clientUuid,
                        'status' => 'rejected',
                        'rejection_code' => 'permission.denied',
                        'rejection_reason' => 'Your assigned role does not have permission (pos.discount) to apply manual POS discounts.',
                    ];

                    continue;
                }
                if ($pinDenied = $this->assertPolicyPin($request, $model, 'discount')) {
                    $pinErr = $pinDenied->getData(true);
                    $pinCode = (string) ($pinErr['error']['code'] ?? 'auth.pin_required');
                    $pinMsg = (string) ($pinErr['error']['message'] ?? 'Supervisor / POS PIN is required for discounts.');
                    $rejectedCount++;
                    $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'rejected', null, $pinCode, $pinMsg);
                    $results[] = [
                        'client_uuid' => $clientUuid,
                        'status' => 'rejected',
                        'rejection_code' => $pinCode,
                        'rejection_reason' => $pinMsg,
                    ];

                    continue;
                }
            }

            $salePriceListId = ! empty($sale['price_list_id']) ? (string) $sale['price_list_id'] : null;
            if ($salePriceListId !== null && Schema::hasTable('price_lists')) {
                $plExists = DB::table('price_lists')
                    ->where('id', $salePriceListId)
                    ->where('tenant_id', $model->tenant_id)
                    ->exists();
                if (! $plExists) {
                    $rejectedCount++;
                    $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'rejected', null, 'invalid.price_list', 'Price list does not belong to this tenant.');
                    $results[] = [
                        'client_uuid' => $clientUuid,
                        'status' => 'rejected',
                        'rejection_code' => 'invalid.price_list',
                        'rejection_reason' => 'Price list does not belong to this tenant.',
                    ];

                    continue;
                }
            }

            // SEC (F-03): Enforce pos.price_override / catalog.manage or verified supervisor PIN on offline synced lines
            $priceOverrides = [];
            $resolvedSyncPriceListId = ActiveItemPrice::resolvePriceListId(
                (string) $model->tenant_id,
                ! empty($sale['customer_id']) ? (string) $sale['customer_id'] : null,
                'pos',
                $salePriceListId,
            );
            foreach ($sale['lines'] as $lineIn) {
                if (! isset($lineIn['unit_price_paise']) || $lineIn['unit_price_paise'] === null) {
                    continue;
                }
                $submittedPrice = (int) $lineIn['unit_price_paise'];
                $lineQty = (float) ($lineIn['qty'] ?? 1);
                $activePrice = ActiveItemPrice::forItem((string) $lineIn['store_item_id'], null, $resolvedSyncPriceListId, $lineQty);
                $catalogPrice = $activePrice ? (int) $activePrice->selling_price_paise : null;
                if ($catalogPrice !== null && $submittedPrice !== $catalogPrice) {
                    $matchesTier = false;
                    $itemDetailsRaw = DB::table('store_items')->where('id', $lineIn['store_item_id'])->value('details');
                    $itemDetails = is_string($itemDetailsRaw)
                        ? (json_decode($itemDetailsRaw, true) ?: [])
                        : (is_array($itemDetailsRaw) ? $itemDetailsRaw : []);
                    $wholesalePaise = (int) ($activePrice->wholesale_price_paise ?? $itemDetails['wholesale_price_paise'] ?? $itemDetails['wholesale_paise'] ?? 0);
                    if ($wholesalePaise > 0 && $submittedPrice === $wholesalePaise) {
                        $matchesTier = true;
                    }
                    if (! $matchesTier) {
                        $matchesTier = ActiveItemPrice::matchesActivePriceListRate(
                            (string) $model->tenant_id,
                            (string) $lineIn['store_item_id'],
                            $submittedPrice,
                        );
                    }
                    if (! $matchesTier && Schema::hasTable('price_list_items')) {
                        $matchesTier = DB::table('price_list_items')
                            ->where('store_item_id', $lineIn['store_item_id'])
                            ->where('price_paise', $submittedPrice)
                            ->exists();
                    }
                    if (! $matchesTier) {
                        $priceOverrides[] = [
                            'store_item_id' => (string) $lineIn['store_item_id'],
                            'catalog_price_paise' => $catalogPrice,
                            'override_price_paise' => $submittedPrice,
                            'reason' => trim((string) ($lineIn['price_reason'] ?? '')),
                        ];
                    }
                }
            }
            if ($priceOverrides !== []) {
                $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
                $canOverridePrice = ! ($user instanceof TerminalDevice) && app(PermissionResolver::class)->hasAny(
                    (string) $user->id,
                    (string) $model->tenant_id,
                    ['pos.price_override', 'catalog.manage'],
                    (string) $model->id,
                    $isImpersonating,
                );
                $overridePin = trim((string) ($sale['pin'] ?? ($request->header('X-Cashier-Pin') ?: $request->input('pin', ''))));
                $pinVerified = $overridePin !== '' && app(PinPolicyService::class)
                    ->verify($model, $overridePin, (string) $user->id);

                if (! $canOverridePrice && ! $pinVerified) {
                    $rejCode = $overridePin !== '' ? 'auth.invalid_pin' : 'permission.price_override_denied';
                    $rejMsg = $overridePin !== ''
                        ? 'Invalid supervisor PIN for manual price override in offline sync.'
                        : 'Manual price override requires pos.price_override permission or a verified supervisor PIN.';
                    $rejectedCount++;
                    $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'rejected', null, $rejCode, $rejMsg);
                    $results[] = [
                        'client_uuid' => $clientUuid,
                        'status' => 'rejected',
                        'rejection_code' => $rejCode,
                        'rejection_reason' => $rejMsg,
                    ];

                    continue;
                }

                AuditLog::write(
                    (string) $model->tenant_id,
                    (string) $user->id,
                    'pos.price_override',
                    $clientUuid,
                    [
                        'store_id' => (string) $model->id,
                        'source' => 'offline_sync',
                        'authorized_by' => $pinVerified ? 'supervisor_pin' : 'permission',
                        'overrides' => $priceOverrides,
                    ],
                );
            }

            // Verify customer_id belongs to this tenant (prevent cross-tenant customer attachment)
            $saleCustomerId = $sale['customer_id'] ?? null;
            if (! empty($saleCustomerId)) {
                $customerExists = DB::table('customers')
                    ->where('id', $saleCustomerId)
                    ->where('tenant_id', $model->tenant_id)
                    ->exists();
                if (! $customerExists) {
                    $rejectedCount++;
                    $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'rejected', null, 'invalid.customer', 'Customer does not belong to this tenant.');
                    $results[] = [
                        'client_uuid' => $clientUuid,
                        'status' => 'rejected',
                        'rejection_code' => 'invalid.customer',
                        'rejection_reason' => 'Customer does not belong to this tenant.',
                    ];

                    continue;
                }
            }

            try {
                $posted = $this->sales->handle(
                    store: $model,
                    userId: (string) $user->id,
                    clientUuid: $clientUuid,
                    lines: $sale['lines'],
                    cashTenderPaise: (int) $sale['cash_tender_paise'],
                    customerId: $saleCustomerId,
                    redeemPoints: (int) ($sale['loyalty_points'] ?? 0),
                    discountPaise: (int) ($sale['discount_paise'] ?? 0),
                    payments: $sale['payments'] ?? null,
                    oversell: false,
                    counterId: $sale['terminal_id'] ?? null,
                    skipCloudCustomerReceipt: (bool) ($sale['skip_cloud_customer_receipt'] ?? $data['skip_cloud_customer_receipt'] ?? false),
                    couponCode: $sale['coupon_code'] ?? null,
                    shippingPaise: (int) ($sale['shipping_paise'] ?? 0),
                    priceListId: $salePriceListId,
                );

                $syncedCount++;
                $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'synced', $posted, null, null);
                $results[] = [
                    'client_uuid' => $clientUuid,
                    'status' => 'synced',
                    'sale_id' => $posted['id'] ?? null,
                    'sale_number' => $posted['number'] ?? null,
                ];
            } catch (RuntimeException $e) {
                $rejectedCount++;
                $code = $e->getMessage();
                $friendly = match ($code) {
                    'conflict.insufficient_stock' => 'Stock no longer available at this store.',
                    'conflict.shift_open' => 'No open register shift on this store.',
                    'price.too_high', 'price.too_low' => 'Product price or tier changed since offline checkout.',
                    'gift_card.code_required' => 'A valid gift card code is required for gift card payments.',
                    default => $code,
                };
                $this->upsertOfflineSale($model, $user, $sale, $provisional, $rungUpAt, 'rejected', null, $code, $friendly);
                $results[] = [
                    'client_uuid' => $clientUuid,
                    'status' => 'rejected',
                    'rejection_code' => $code,
                    'rejection_reason' => $friendly,
                ];
            }
        }

        ActivityLogger::record(
            tenantId: (string) $model->tenant_id,
            actorId: (string) $user->id,
            module: 'pos',
            action: 'pos.offline_sync',
            entityType: 'store',
            entityId: (string) $model->id,
            entityLabel: $model->name,
            after: ['synced' => $syncedCount, 'rejected' => $rejectedCount],
            status: $rejectedCount > 0 ? 'failed' : 'success',
            severity: $rejectedCount > 0 ? 'warning' : 'info',
            request: $request,
        );

        return ApiResponse::ok([
            'synced_count' => $syncedCount,
            'rejected_count' => $rejectedCount,
            'results' => $results,
        ]);
    }

    private function upsertOfflineSale(
        Store $store,
        $user,
        array $sale,
        string $provisional,
        $rungUpAt,
        string $status,
        ?array $posted,
        ?string $rejectionCode,
        ?string $rejectionReason,
    ): void {
        if (! Schema::hasTable('offline_sales')) {
            return;
        }
        $clientUuid = (string) $sale['client_uuid'];
        $existing = DB::table('offline_sales')
            ->where('tenant_id', $store->tenant_id)
            ->where('client_uuid', $clientUuid)
            ->first();

        $record = [
            'store_id' => $store->id,
            'cashier_id' => $user?->id,
            'cashier_name' => $user?->name ?? 'Cashier',
            'customer_id' => $sale['customer_id'] ?? null,
            'customer_name' => $sale['customer_name'] ?? 'Walk-in Customer',
            'provisional_number' => $provisional,
            'sale_id' => $posted['id'] ?? null,
            'sale_number' => $posted['number'] ?? null,
            'rung_up_at' => $rungUpAt,
            'synced_at' => $status === 'synced' ? now() : null,
            'total_paise' => (int) ($posted['total_paise'] ?? ($sale['total_paise'] ?? $sale['cash_tender_paise'])),
            'status' => $status,
            'rejection_code' => $rejectionCode,
            'rejection_reason' => $rejectionReason,
            'payload' => json_encode($sale),
            'updated_at' => now(),
        ];

        if ($existing) {
            DB::table('offline_sales')->where('id', $existing->id)->update($record);
        } else {
            DB::table('offline_sales')->insert(array_merge($record, [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'client_uuid' => $clientUuid,
                'created_at' => now(),
            ]));
        }
    }

    public function proof(Request $request, string $order): JsonResponse
    {
        $data = $request->validate(['note' => ['required', 'string', 'max:240']]);
        $tenantId = $this->resolveTenantId($request);
        $row = DB::table('orders')->where('id', $order)->where('tenant_id', $tenantId)->first();
        if (! $row || $row->status !== 'out_for_delivery') {
            return ApiResponse::error('conflict.transition', 'A proof photo can be saved while the order is out for delivery.', 409);
        }
        $targetStoreId = (string) ($row->allocated_store_id ?: $row->store_id);
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $targetStoreId, $tenantId)) {
            return $denied;
        }
        $delivery = DB::table('deliveries')->where('order_id', $row->id)->first();
        if (! $delivery) {
            return ApiResponse::error('resource.not_found', 'Delivery not found.', 404);
        }
        DB::table('deliveries')->where('id', $delivery->id)->update([
            'proof_note' => $data['note'],
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['order_id' => $row->id, 'proof_note' => $data['note']]);
    }

    public function void(Request $request, string $sale): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $saleRow = DB::table('sales')->where('id', $sale)->where('tenant_id', $tenantId)->first();
        if ($saleRow && ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $saleRow->store_id, $tenantId))) {
            return $denied;
        }
        $storeModel = $saleRow ? Store::query()->find($saleRow->store_id) : null;
        if ($storeModel && ($denied = $this->assertPolicyPin($request, $storeModel, 'void'))) {
            return $denied;
        }
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:160'],
        ]);
        try {
            $updated = $this->voids->handle($tenantId, $sale, $data['reason']);
        } catch (RuntimeException $e) {
            $message = match ($e->getMessage()) {
                'resource.not_found' => 'Sale not found.',
                'conflict.void' => 'Only a completed counter bill can be voided.',
                'conflict.online' => 'An online invoice cannot be voided from the counter.',
                'conflict.returned' => 'This bill already has a return.',
                'conflict.shift_closed' => 'The shift for this bill is already closed.',
                'loyalty.short' => 'Those points have already been used.',
                default => 'The bill was not voided.',
            };
            $status = match ($e->getMessage()) {
                'resource.not_found' => 404,
                'loyalty.short' => 422,
                default => 409,
            };

            return ApiResponse::error($e->getMessage(), $message, $status);
        }

        if ($saleRow) {
            try {
                $voidJobs = app(ReceiptDispatch::class)->forVoid((string) $saleRow->store_id, [
                    'sale_id' => (string) $saleRow->id,
                    'sale_number' => (string) ($saleRow->number ?? ''),
                    'counter_id' => $saleRow->counter_id ?? null,
                    'total_paise' => (int) ($saleRow->total_paise ?? 0),
                    'reason' => $data['reason'],
                    'staff_name' => $request->user()?->name ?? 'Supervisor',
                ]);
                if ($voidJobs !== []) {
                    $updated['print_job_ids'] = array_map(fn ($j) => (string) $j->id, $voidJobs);
                }
            } catch (\Throwable $e) {
                Log::warning('Void slip print dispatch failed', [
                    'sale_id' => $sale,
                    'store_id' => $saleRow->store_id,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        return ApiResponse::ok($updated);
    }

    public function checkout(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        app(TenantContext::class)->setTenantId((string) $store->tenant_id);

        if (! BusinessModules::isEnabledForTenant((string) $store->tenant_id, 'online_store')) {
            return ApiResponse::error('ecommerce.disabled', 'Online checkout is turned off.', 403);
        }
        $onlineBasics = is_array($store->settings['online_store']['basics'] ?? null)
            ? $store->settings['online_store']['basics']
            : [];
        if (($onlineBasics['enabled'] ?? true) === false) {
            return ApiResponse::error('ecommerce.disabled', 'This online store is currently turned off.', 403);
        }
        if (
            ! TenantSettings::flag($store->tenant_id, 'ecommerce_enabled')
            && ($onlineBasics['enabled'] ?? null) !== true
        ) {
            return ApiResponse::error('ecommerce.disabled', 'Online checkout is turned off.', 403);
        }
        if (! empty($onlineBasics['maintenanceMode'])) {
            $msg = trim((string) ($onlineBasics['maintenanceMessage'] ?? ''));

            return ApiResponse::error(
                'store.maintenance',
                $msg !== '' ? $msg : 'Store is currently under maintenance. Please check back shortly.',
                503
            );
        }

        // DB-27 / FLOW-30: Guard Idempotency-Key check + order creation + insert with Cache::lock to prevent double-tap race
        $idemKey = trim((string) $request->header('Idempotency-Key', ''));
        $idemScope = 'public_checkout:'.$store->id;
        $idemHash = hash('sha256', (string) $request->getContent());
        $idemLock = null;
        if ($idemKey !== '' && Schema::hasTable('idempotency_keys')) {
            $idemLock = Cache::lock("idem_checkout:{$store->id}:{$idemKey}", 15);
            if (! $idemLock->get()) {
                return ApiResponse::error(
                    'conflict.idempotency_in_progress',
                    'A checkout request with this Idempotency-Key is already in progress. Please wait a moment.',
                    409
                );
            }
        }

        try {
            if ($idemKey !== '' && Schema::hasTable('idempotency_keys')) {
                $existingIdem = DB::table('idempotency_keys')
                    ->where('tenant_id', $store->tenant_id)
                    ->where('scope', $idemScope)
                    ->where('idempotency_key', $idemKey)
                    ->where(function ($q): void {
                        $q->whereNull('expires_at')->orWhere('expires_at', '>', now());
                    })
                    ->first();
                if ($existingIdem) {
                    if (! empty($existingIdem->request_hash) && ! hash_equals((string) $existingIdem->request_hash, $idemHash)) {
                        return ApiResponse::error(
                            'conflict.idempotency_mismatch',
                            'This Idempotency-Key was already used with a different checkout payload.',
                            409
                        );
                    }
                    if (! empty($existingIdem->response_body)) {
                        $decoded = json_decode((string) $existingIdem->response_body, true);
                        if (is_array($decoded)) {
                            return response()->json($decoded, (int) ($existingIdem->response_status ?: 201))
                                ->header('X-Idempotent-Replayed', 'true');
                        }
                    }
                }
            }

            $router = app(FulfillmentRouter::class);
            $modeCfg = $router->resolveModeAndPreference((string) $store->tenant_id);
            $hasScheduledSlot = $request->filled('delivery_slot_id');
            $allowScheduledWhenClosed = $router->allowScheduledOrdersWhenClosed($store);
            $bypassClosedForSlot = $hasScheduledSlot && $allowScheduledWhenClosed;
            if (! $bypassClosedForSlot && $modeCfg['mode'] === 'stores') {
                $otherOnlineStoreExists = Store::query()
                    ->where('tenant_id', $store->tenant_id)
                    ->where('id', '!=', $store->id)
                    ->where('status', 'active')
                    ->where(fn ($q) => $q->whereNull('location_role')->orWhere('location_role', 'store'))
                    ->when(Schema::hasColumn('stores', 'accepts_online_orders'), fn ($q) => $q->where('accepts_online_orders', true))
                    ->exists();
                if (! $otherOnlineStoreExists) {
                    $availability = $this->hoursFor($store);
                    if (! $availability['open_now']) {
                        return ApiResponse::error(
                            'conflict.closed',
                            $availability['closed_message'] ?: 'The shop is closed.',
                            422,
                        );
                    }
                }
            }

            // Resolve authenticated storefront customer session (if logged in via OTP, Google, or Global Shopper gss_)
            $customerAuth = app(StorefrontCustomerAuthService::class);
            $resolvedAuth = $customerAuth->resolve($request, $store);
            $authCustomer = $resolvedAuth['customer'] ?? null;
            $globalShopper = $resolvedAuth['global_shopper'] ?? null;

            // Backend enforcement of guestCheckout setting!
            $guestAllowed = ($onlineBasics['guestCheckout'] ?? true) !== false;
            if (! $guestAllowed && ! $authCustomer) {
                return ApiResponse::error(
                    'auth.login_required',
                    'Please sign in to place an order at this store.',
                    401
                );
            }

            // Support both string `address` (web storefront) and object `address` (user_app ShopperAddress.toJson())
            $inlineAddrObj = is_array($request->input('address')) ? $request->input('address') : null;

            $data = $request->validate([
                'customer_name' => ['nullable', 'string', 'max:120'],
                'customer_phone' => ['nullable', 'string', 'max:20'],
                'customer_email' => ['nullable', 'string', 'email', 'max:120'],
                'gstin' => ['nullable', 'string', 'max:20'],
                'customer_gstin' => ['nullable', 'string', 'max:20'],
                'address_id' => ['nullable', 'uuid'],
                'fulfillment' => ['required', 'in:delivery,pickup'],
                'payment_method' => ['nullable', 'string', 'max:50'],
                'pincode' => ['nullable', 'string', 'max:12'],
                'address' => $inlineAddrObj !== null ? ['nullable', 'array'] : ['nullable', 'string', 'max:500'],
                'address_line' => ['nullable', 'string', 'max:500'],
                'landmark' => ['nullable', 'string', 'max:200'],
                'city' => ['nullable', 'string', 'max:100'],
                'state' => ['nullable', 'string', 'max:64'],
                'state_code' => ['nullable', 'string', 'max:16'],
                'latitude' => ['nullable', 'numeric'],
                'longitude' => ['nullable', 'numeric'],
                'lat' => ['nullable', 'numeric'],
                'lng' => ['nullable', 'numeric'],
                'live_location_url' => ['nullable', 'string', 'max:500'],
                'special_instructions' => ['nullable', 'string', 'max:500'],
                'note' => ['nullable', 'string', 'max:500'],
                'delivery_slot' => ['nullable', 'string', 'max:120'],
                'delivery_slot_label' => ['nullable', 'string', 'max:120'],
                'delivery_slot_id' => ['nullable', 'uuid'],
                'delivery_slot_date' => ['nullable', 'date_format:Y-m-d'],
                'customer_auth_mode' => ['nullable', 'in:signed_in,guest'],
                'coupon_code' => ['nullable', 'string', 'max:32'],
                'gift_card_code' => ['nullable', 'string', 'max:32'],
                'gift_card_pin' => ['nullable', 'string', 'max:12'],
                'loyalty_points' => ['nullable', 'integer', 'min:0'],
                'redeem_points' => ['nullable', 'integer', 'min:0'],
                'tip_paise' => ['nullable', 'integer', 'min:0', 'max:50000'],
                'lines' => ['required', 'array', 'min:1'],
                'lines.*.store_item_id' => ['required', 'uuid'],
                'lines.*.qty' => ['required', 'numeric', 'gt:0'],
                'lines.*.size' => ['nullable', 'string', 'max:40'],
                'lines.*.color' => ['nullable', 'string', 'max:60'],
                'lines.*.note' => ['nullable', 'string', 'max:120'],
            ]);

            if (($data['fulfillment'] ?? 'delivery') !== 'delivery') {
                return ApiResponse::error(
                    'validation.failed',
                    'Store pickup is not available for online orders. Please choose doorstep delivery.',
                    422
                );
            }

            // Hydrate delivery address from tenant customer_addresses or fall back gracefully to global_shopper_addresses
            $savedAddr = null;
            if (! empty($data['address_id']) && $authCustomer) {
                $savedAddr = CustomerAddress::query()
                    ->withoutGlobalScopes()
                    ->where('id', $data['address_id'])
                    ->where('tenant_id', $store->tenant_id)
                    ->where('customer_id', $authCustomer->id)
                    ->whereNull('deleted_at')
                    ->first();

                if (! $savedAddr && $globalShopper && Schema::hasTable('global_shopper_addresses')) {
                    $savedAddr = DB::table('global_shopper_addresses')
                        ->where('id', $data['address_id'])
                        ->where('shopper_id', $globalShopper->id)
                        ->whereNull('deleted_at')
                        ->first();
                }

                if (! $savedAddr) {
                    return ApiResponse::error('validation.failed', 'Selected saved address was not found.', 422);
                }
            } elseif (! $savedAddr && $globalShopper && is_array($inlineAddrObj) && ! empty($inlineAddrObj['id']) && Str::isUuid((string) $inlineAddrObj['id']) && Schema::hasTable('global_shopper_addresses')) {
                $savedAddr = DB::table('global_shopper_addresses')
                    ->where('id', (string) $inlineAddrObj['id'])
                    ->where('shopper_id', $globalShopper->id)
                    ->whereNull('deleted_at')
                    ->first();
            }

            $customerName = trim((string) (
                $data['customer_name']
                ?? ($inlineAddrObj['recipient_name'] ?? null)
                ?? ($savedAddr?->recipient_name ?: ($authCustomer?->name ?? ''))
            ));
            $customerPhone = trim((string) (
                $data['customer_phone']
                ?? ($inlineAddrObj['phone'] ?? ($inlineAddrObj['recipient_phone'] ?? null))
                ?? ($savedAddr?->recipient_phone ?: ($authCustomer?->phone_e164 ?? ''))
            ));
            if ($customerName === '') {
                return ApiResponse::error('validation.failed', 'Customer name is required.', 422);
            }
            if ($customerPhone === '') {
                return ApiResponse::error('validation.failed', 'Customer mobile number is required.', 422);
            }

            $resolvedAddress = is_string($data['address'] ?? null) ? trim((string) $data['address']) : '';
            if ($resolvedAddress === '' && ! empty($data['address_line'])) {
                $resolvedAddress = trim((string) $data['address_line']);
            }
            if ($resolvedAddress === '' && is_array($inlineAddrObj)) {
                $resolvedAddress = implode(', ', array_values(array_filter([
                    trim((string) ($inlineAddrObj['line1'] ?? '')),
                    trim((string) ($inlineAddrObj['line2'] ?? '')),
                    trim((string) ($inlineAddrObj['city'] ?? '')),
                    trim((string) ($inlineAddrObj['state'] ?? '')),
                ])));
            }
            if ($resolvedAddress === '' && $savedAddr) {
                $resolvedAddress = implode(', ', array_values(array_filter([
                    trim((string) ($savedAddr->line1 ?? '')),
                    trim((string) ($savedAddr->line2 ?? '')),
                    trim((string) ($savedAddr->city ?? '')),
                    trim((string) ($savedAddr->state ?? '')),
                ])));
            }

            // Support the 5 real payment gateways (cod, razorpay, phonepe, paytm, stripe)
            $method = strtolower(trim((string) ($data['payment_method'] ?? 'cod')));
            $allowedMethods = array_merge(GatewayController::OFFLINE, GatewayController::PREPAID);
            if ($method === 'pay_at_store') {
                return ApiResponse::error('validation.failed', 'Pay at Store is no longer supported. Please select Cash on Delivery or an online payment method.', 422);
            }
            if (! in_array($method, $allowedMethods, true)) {
                return ApiResponse::error('validation.failed', 'That payment method is not supported for online checkout.', 422);
            }

            $gatewayRow = DB::table('payment_gateways')
                ->where('store_id', $store->id)
                ->where('provider', $method)
                ->where('status', 'active')
                ->first();

            if (in_array($method, GatewayController::PREPAID, true)) {
                if (! $gatewayRow || empty($gatewayRow->credentials_ciphertext)) {
                    return ApiResponse::error('validation.failed', 'That payment method is not turned on for this store.', 422);
                }
            } else {
                // COD: allow if active row exists, or if store has zero payment_gateways rows (e.g. legacy branch without seed)
                $anyRowForMethod = DB::table('payment_gateways')
                    ->where('store_id', $store->id)
                    ->where('provider', $method)
                    ->exists();
                if ($anyRowForMethod && ! $gatewayRow) {
                    return ApiResponse::error('validation.failed', 'That payment method is not turned on for this store.', 422);
                }
            }

            $submittedGstin = $data['gstin'] ?? ($data['customer_gstin'] ?? null);
            $normalizedGstin = ! empty($submittedGstin) ? strtoupper(trim((string) $submittedGstin)) : null;
            if ($normalizedGstin !== null && ! preg_match('/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/', $normalizedGstin)) {
                return ApiResponse::error('validation.failed', 'Please enter a valid 15-character GSTIN.', 422);
            }
            $requestedLoyaltyPoints = (int) ($data['loyalty_points'] ?? ($data['redeem_points'] ?? 0));
            $requestedTipPaise = (int) ($data['tip_paise'] ?? 0);
            $addressData = [
                'name' => $customerName,
                'phone' => $customerPhone,
                'email' => $data['customer_email'] ?? ($authCustomer?->email ?? null),
                'gstin' => $normalizedGstin ?? ($authCustomer?->gstin ?? null),
                'address' => $resolvedAddress !== '' ? $resolvedAddress : null,
                'landmark' => $data['landmark'] ?? ($inlineAddrObj['landmark'] ?? ($savedAddr?->landmark ?? null)),
                'city' => $data['city'] ?? ($inlineAddrObj['city'] ?? ($savedAddr?->city ?? null)),
                'state' => $data['state'] ?? ($inlineAddrObj['state'] ?? ($savedAddr?->state ?? null)),
                'state_code' => $data['state_code'] ?? ($data['state'] ?? ($inlineAddrObj['state'] ?? ($savedAddr?->state ?? null))),
                'latitude' => $data['latitude'] ?? ($data['lat'] ?? ($inlineAddrObj['latitude'] ?? ($inlineAddrObj['lat'] ?? ($savedAddr?->latitude ?? null)))),
                'longitude' => $data['longitude'] ?? ($data['lng'] ?? ($inlineAddrObj['longitude'] ?? ($inlineAddrObj['lng'] ?? ($savedAddr?->longitude ?? null)))),
                'live_location_url' => $data['live_location_url'] ?? null,
                'special_instructions' => $data['special_instructions'] ?? ($data['note'] ?? null),
                'delivery_slot' => $data['delivery_slot'] ?? ($data['delivery_slot_label'] ?? null),
                'delivery_slot_id' => $data['delivery_slot_id'] ?? null,
                'delivery_slot_date' => $data['delivery_slot_date'] ?? null,
                'customer_auth_mode' => $authCustomer ? 'signed_in' : 'guest',
                'authenticated_customer_id' => $authCustomer ? (string) $authCustomer->id : null,
                'pincode' => $data['pincode'] ?? ($inlineAddrObj['pincode'] ?? ($savedAddr?->pincode ?? null)),
                'loyalty_points' => $authCustomer ? $requestedLoyaltyPoints : 0,
                'tip_paise' => $requestedTipPaise,
                'gift_card_code' => $data['gift_card_code'] ?? null,
                'gift_card_pin' => $data['gift_card_pin'] ?? null,
            ];

            // Persist GSTIN onto authenticated customer profile if provided
            if ($authCustomer && ! empty($addressData['gstin']) && Schema::hasColumn('customers', 'gstin')) {
                DB::table('customers')->where('id', $authCustomer->id)->update([
                    'gstin' => $addressData['gstin'],
                    'updated_at' => now(),
                ]);
            }

            try {
                $order = $this->orders->place(
                    $store,
                    $customerName,
                    $customerPhone,
                    $data['fulfillment'],
                    $data['lines'],
                    $addressData['pincode'] ?? null,
                    $method,
                    $data['coupon_code'] ?? null,
                    $addressData,
                    $requestedTipPaise
                );
            } catch (RuntimeException $e) {
                if ($e->getMessage() === 'entitlement.limit_exceeded') {
                    return ApiResponse::error('entitlement.limit_exceeded', 'The plan has no room for another order this month.', 422);
                }
                if ($e->getMessage() === 'ecommerce.disabled') {
                    return ApiResponse::error('ecommerce.disabled', 'Online checkout is turned off.', 403);
                }
                if ($e->getMessage() === 'slot.full') {
                    return ApiResponse::error('slot.full', 'This delivery time slot is fully booked. Please select another slot.', 409);
                }
                if ($e->getMessage() === 'slot.closed' || $e->getMessage() === 'slot.unavailable') {
                    return ApiResponse::error($e->getMessage(), 'This delivery time slot is not available for the selected date.', 409);
                }
                if ($e->getMessage() === 'store_not_accepting_online_orders') {
                    return ApiResponse::error('store_not_accepting_online_orders', 'This store is not currently accepting online orders.', 422);
                }
                if ($e->getMessage() === 'delivery.out_of_service_area') {
                    return ApiResponse::error('delivery.out_of_service_area', 'Sorry, we do not currently deliver to your selected location.', 422);
                }
                if ($e->getMessage() === 'delivery.all_locations_closed') {
                    $poolAvail = $router->evaluatePoolAvailability($store);
                    $closedMsg = is_string($poolAvail['closed_message'] ?? null) && trim($poolAvail['closed_message']) !== ''
                        ? trim($poolAvail['closed_message'])
                        : ($allowScheduledWhenClosed
                            ? 'All nearby fulfillment locations are currently closed. Please schedule a delivery slot or check back later.'
                            : 'Store is closed for now — browse the catalog and check back when we reopen.');

                    return ApiResponse::error('delivery.all_locations_closed', $closedMsg, 422);
                }
                if ($e->getMessage() === 'delivery.all_locations_busy') {
                    return ApiResponse::error('delivery.all_locations_busy', 'All nearby fulfillment locations are currently at full capacity. Please try again shortly.', 422);
                }
                if (str_starts_with($e->getMessage(), 'stock.insufficient:')) {
                    return ApiResponse::error('stock.insufficient', substr($e->getMessage(), strlen('stock.insufficient:')), 422);
                }
                if ($e->getMessage() === 'conflict.insufficient_stock') {
                    return ApiResponse::error('conflict.insufficient_stock', 'Not enough stock is available at any eligible location to fulfill your cart.', 422);
                }
                if ($e->getMessage() === 'delivery.location_required') {
                    return ApiResponse::error('delivery.location_required', 'Please provide your delivery pincode or location so we can route your order to the nearest serviceable branch.', 422);
                }
                if ($e->getMessage() === 'gift_card.disabled') {
                    return ApiResponse::error('gift_voucher.disabled', 'Gift cards are currently disabled for this store.', 422);
                }
                if (str_starts_with($e->getMessage(), 'gift_card.')) {
                    return ApiResponse::error($e->getMessage(), 'Gift card validation or redemption failed.', 422);
                }
                if (str_starts_with($e->getMessage(), 'validation.cod_min_order:')) {
                    return ApiResponse::error('validation.cod_min_order', substr($e->getMessage(), strlen('validation.cod_min_order:')), 422);
                }
                if (str_starts_with($e->getMessage(), 'validation.cod_max_order:')) {
                    return ApiResponse::error('validation.cod_max_order', substr($e->getMessage(), strlen('validation.cod_max_order:')), 422);
                }

                return ApiResponse::error('validation.failed', $e->getMessage(), 422);
            }

            $orderTrackingToken = (string) (
                $order['tracking_token']
                ?? app(StorefrontCustomerAuthService::class)->makeOrderTrackingToken((string) $order['id'], (string) $store->tenant_id)
            );
            $order['tracking_token'] = $orderTrackingToken;

            if (in_array($method, GatewayController::PREPAID, true) && (($order['payment_status'] ?? 'unpaid') !== 'captured')) {
                $returnUrl = $this->safeStorefrontReturnUrl($request, $store, $slug, (string) $order['id'], (string) $order['number']);
                try {
                    $paymentInit = app(PaymentGatewayService::class)->initiate($store, $order, $method, array_merge($data, [
                        'customer_name' => $customerName,
                        'customer_phone' => $customerPhone,
                        'customer_email' => $addressData['email'],
                    ]), $returnUrl);
                } catch (\Throwable $e) {
                    app(CancelUnpaidOrderAction::class)
                        ->execute((string) $order['id'], 'Gateway initiation error: '.$e->getMessage(), 'gateway_init_error', true);

                    return ApiResponse::error('payment.initiation_failed', 'Could not connect to the payment gateway. Please try again or pick another payment method.', 422);
                }

                if (! empty($paymentInit['error'])) {
                    app(CancelUnpaidOrderAction::class)
                        ->execute((string) $order['id'], (string) $paymentInit['error'], 'gateway_init_failed', true);

                    return ApiResponse::error('payment.initiation_failed', (string) $paymentInit['error'], 422);
                }

                // Additive structured mobile in-app checkout fields (100% backward-compatible with Web Storefront)
                $storeCurrency = LocalizationHelper::resolveStoreLocalization($store)['currency_code'] ?? 'INR';
                $resolvedCheckoutUrl = $paymentInit['checkout_url'] ?? ($paymentInit['payment_url'] ?? ($paymentInit['redirect_url'] ?? null));
                $resolvedQrData = $paymentInit['qr_data'] ?? ($paymentInit['qr_string'] ?? null);
                $paymentInit['provider'] = (string) ($paymentInit['provider'] ?? $method);
                $paymentInit['payment_url'] = $paymentInit['payment_url'] ?? $resolvedCheckoutUrl;
                $paymentInit['checkout_url'] = $resolvedCheckoutUrl;
                $paymentInit['upi_intent_url'] = $paymentInit['upi_intent_url'] ?? null;
                $paymentInit['qr_data'] = $resolvedQrData;
                $paymentInit['razorpay_order_id'] = $paymentInit['razorpay_order_id'] ?? null;
                $paymentInit['key_id'] = $paymentInit['key_id'] ?? null;
                $payableAfterGiftCard = max(0, (int) ($order['total_paise'] ?? 0) - (int) ($order['gift_card_discount_paise'] ?? 0));
                $paymentInit['amount_paise'] = (int) ($paymentInit['amount_paise'] ?? $payableAfterGiftCard);
                $paymentInit['currency'] = (string) ($paymentInit['currency'] ?? $storeCurrency);
                $paymentInit['order_id'] = (string) $order['id'];
                $paymentInit['tracking_token'] = $orderTrackingToken;

                $order['payment'] = $paymentInit;
            }

            $response = ApiResponse::ok($order, 201);

            if ($idemKey !== '' && Schema::hasTable('idempotency_keys')) {
                try {
                    DB::table('idempotency_keys')->insertOrIgnore([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $store->tenant_id,
                        'scope' => $idemScope,
                        'idempotency_key' => $idemKey,
                        'request_hash' => hash('sha256', (string) $request->getContent()),
                        'response_status' => 201,
                        'response_body' => $response->getContent(),
                        'expires_at' => now()->addHours(24),
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                } catch (\Throwable) {
                }
            }

            return $response;
        } finally {
            $idemLock?->release();
        }
    }

    public function cancelPayment(Request $request, string $slug, string $orderId): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        app(TenantContext::class)->setTenantId((string) $store->tenant_id);

        $order = DB::table('orders')
            ->where('id', $orderId)
            ->where('tenant_id', $store->tenant_id)
            ->first();
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $resolvedAuth = $customerAuth->resolve($request, $store);
        $trackingToken = trim((string) ($request->input('tracking_token') ?: $request->header('X-Order-Tracking-Token', '')));

        $ownsViaSession = $resolvedAuth && ! empty($order->customer_id) && (string) $order->customer_id === (string) $resolvedAuth['customer']->id;
        $ownsViaToken = $customerAuth->verifyOrderTrackingToken((string) $order->id, (string) $store->tenant_id, $trackingToken);

        if (! $ownsViaSession && ! $ownsViaToken) {
            return ApiResponse::error('auth.forbidden', 'You are not authorized to cancel this payment session.', 403);
        }

        if ((string) $order->payment_status === 'captured') {
            return ApiResponse::ok([
                'cancelled' => false,
                'paid' => true,
                'status' => 'captured',
                'number' => $order->number,
            ]);
        }

        $reason = trim((string) $request->input('reason', 'Payment cancelled or failed by customer'));
        $cancelled = app(CancelUnpaidOrderAction::class)
            ->execute((string) $order->id, $reason, 'customer_cancelled', true);

        return ApiResponse::ok([
            'cancelled' => $cancelled,
            'paid' => false,
            'status' => 'failed',
            'number' => $order->number,
            'failure_reason' => $reason,
        ]);
    }

    public function updateEstimatedDelivery(Request $request, string $orderId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'estimated_delivery_date' => ['required', 'date_format:Y-m-d'],
            'estimated_delivery_note' => ['nullable', 'string', 'max:240'],
            'notify_customer' => ['sometimes', 'boolean'],
        ]);

        $order = $this->findAccessibleOrder($tenantId, $orderId, false);
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        if ($denied = $this->assertOrderAccessible($request, $order, $tenantId)) {
            return $denied;
        }

        $store = Store::query()->where('id', $order->store_id)->first();
        $tz = OrderNumberGenerator::sanitizeTimezone((string) ($store?->timezone ?? '')) ?? 'Asia/Kolkata';
        $label = app(DeliveryPromiseService::class)
            ->formatUpdatedDateLabel($data['estimated_delivery_date'], $tz);

        $snap = is_string($order->address_snapshot ?? null)
            ? (json_decode($order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);
        $snap['estimated_delivery_date'] = $data['estimated_delivery_date'];
        $snap['estimated_delivery_label'] = $label;
        if (array_key_exists('estimated_delivery_note', $data)) {
            $snap['estimated_delivery_note'] = $data['estimated_delivery_note'];
        }

        $update = [
            'address_snapshot' => json_encode($snap),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('orders', 'estimated_delivery_date')) {
            $update['delivery_promise_mode'] = 'days';
            $update['estimated_delivery_start_date'] = $data['estimated_delivery_date'];
            $update['estimated_delivery_date'] = $data['estimated_delivery_date'];
            $update['estimated_delivery_label'] = $label;
            $update['estimated_delivery_note'] = isset($data['estimated_delivery_note']) ? trim((string) $data['estimated_delivery_note']) : null;
            $update['estimated_delivery_updated_at'] = now();
            $update['estimated_delivery_updated_by'] = $request->user()?->id;
        }
        DB::table('orders')->where('id', $order->id)->update($update);

        if (Schema::hasTable('order_status_events')) {
            $noteText = "Estimated delivery date set to {$data['estimated_delivery_date']}"
                .(! empty($data['estimated_delivery_note']) ? ' — '.trim((string) $data['estimated_delivery_note']) : '');
            DB::table('order_status_events')->insert([
                'id' => (string) Str::uuid7(),
                'order_id' => $order->id,
                'from_status' => $order->status,
                'to_status' => $order->status,
                'actor_id' => $request->user()?->id,
                'note' => Str::limit($noteText, 240, ''),
                'created_at' => now(),
            ]);
        }

        if (($data['notify_customer'] ?? true) !== false && $store && ! empty($order->customer_phone)) {
            try {
                $noteSuffix = ! empty($data['estimated_delivery_note']) ? ' ('.trim((string) $data['estimated_delivery_note']).')' : '';
                app(TenantNotificationService::class)->sendSms(
                    (string) $store->tenant_id,
                    (string) $order->customer_phone,
                    "Update for order {$order->number} at {$store->name}: {$label}.{$noteSuffix}",
                    [
                        'store_id' => (string) $store->id,
                        'event_key' => 'order.estimated_delivery_updated',
                        'reference_id' => (string) $order->id,
                    ],
                );
            } catch (\Throwable) {
            }
        }

        return ApiResponse::ok([
            'id' => (string) $order->id,
            'number' => (string) $order->number,
            'delivery_promise_mode' => 'days',
            'estimated_delivery_start_date' => $data['estimated_delivery_date'],
            'estimated_delivery_date' => $data['estimated_delivery_date'],
            'estimated_delivery_label' => $label,
            'estimated_delivery_note' => $data['estimated_delivery_note'] ?? null,
            'estimated_delivery_updated_at' => now()->toIso8601String(),
        ]);
    }

    private function safeStorefrontReturnUrl(Request $request, Store $store, string $slug, string $orderId, string $orderNumber): string
    {
        $fallback = UrlResolver::storePublicUrl($slug, (string) $store->tenant_id)
            .'?payment_order_id='.rawurlencode($orderId).'&order_number='.rawurlencode($orderNumber);
        $clientReturn = trim((string) $request->input('return_url', ''));
        if ($clientReturn === '' || ! preg_match('#^https?://#i', $clientReturn)) {
            return $fallback;
        }
        $parsedHost = strtolower((string) (parse_url($clientReturn, PHP_URL_HOST) ?? ''));
        if ($parsedHost === '') {
            return $fallback;
        }

        $primaryDomain = UrlResolver::primaryDomain();
        $storefrontDomain = UrlResolver::normalizeHost((string) config('brand.storefront_domain', $primaryDomain));
        $allowedHosts = array_values(array_unique(array_filter([
            strtolower((string) parse_url(UrlResolver::primaryOrigin(), PHP_URL_HOST)),
            strtolower((string) parse_url(UrlResolver::storefrontUrl('', (string) $store->tenant_id), PHP_URL_HOST)),
            $primaryDomain,
            $storefrontDomain,
            strtolower((string) $request->getHost()),
        ])));
        if (app()->environment(['local', 'testing'])) {
            $allowedHosts[] = 'localhost';
            $allowedHosts[] = '127.0.0.1';
        }
        $customDomainQuery = DB::table('tenants')->where('id', $store->tenant_id);
        if (Schema::hasColumn('tenants', 'custom_domain_verified_at')) {
            $customDomainQuery->whereNotNull('custom_domain_verified_at');
        }
        $customDomain = $customDomainQuery->value('custom_domain');
        if (is_string($customDomain) && trim($customDomain) !== '') {
            $allowedHosts[] = UrlResolver::normalizeHost($customDomain);
        }

        $isAllowed = in_array($parsedHost, $allowedHosts, true)
            || ($primaryDomain !== '' && str_ends_with($parsedHost, '.'.$primaryDomain))
            || ($storefrontDomain !== '' && str_ends_with($parsedHost, '.'.$storefrontDomain));
        if (! $isAllowed) {
            return $fallback;
        }

        $join = str_contains($clientReturn, '?') ? '&' : '?';

        return $clientReturn.$join.'payment_order_id='.rawurlencode($orderId).'&order_number='.rawurlencode($orderNumber);
    }

    private function authorizePublicOrderAccess(Request $request, string $orderId): ?JsonResponse
    {
        $order = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('orders')->where('id', $orderId)->first(['id', 'tenant_id', 'store_id', 'customer_id', 'customer_phone'])
        );
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $trackingToken = trim((string) (
            $request->query('tracking_token')
            ?: $request->query('token')
            ?: $request->input('tracking_token')
            ?: $request->input('token')
            ?: $request->header('X-Order-Tracking-Token', '')
        ));

        $customerAuth = app(StorefrontCustomerAuthService::class);
        if ($trackingToken !== '' && $customerAuth->verifyOrderTrackingToken((string) $order->id, (string) $order->tenant_id, $trackingToken)) {
            return null;
        }

        $resolvedAuth = $customerAuth->resolveForTenant($request, (string) $order->tenant_id, (string) $order->store_id);
        if ($resolvedAuth && (string) $resolvedAuth['session']->tenant_id === (string) $order->tenant_id) {
            $customer = $resolvedAuth['customer'];
            $idMatch = ! empty($order->customer_id) && (string) $order->customer_id === (string) $customer->id;
            $cust10 = $customerAuth->normalizePhone10((string) ($customer->phone_e164 ?? ''));
            $ord10 = $customerAuth->normalizePhone10((string) ($order->customer_phone ?? ''));
            $phoneMatch = strlen($cust10) === 10 && strlen($ord10) === 10 && $cust10 === $ord10;
            if ($idMatch || $phoneMatch) {
                return null;
            }
        }

        // Allow authenticated tenant staff of this order's tenant
        if ($request->user()) {
            $staffTenantId = $this->resolveTenantId($request);
            if ($staffTenantId !== '' && $staffTenantId === (string) $order->tenant_id) {
                return null;
            }
        }

        return ApiResponse::error('auth.forbidden', 'A valid order tracking token or authenticated session is required.', 403);
    }

    public function paymentStatus(Request $request, string $orderId): JsonResponse
    {
        if ($denied = $this->authorizePublicOrderAccess($request, $orderId)) {
            return $denied;
        }

        $status = app(PaymentGatewayService::class)->verifyStatus($orderId);

        return ApiResponse::ok($status);
    }

    public function verifyPayment(Request $request, string $orderId): JsonResponse
    {
        if ($denied = $this->authorizePublicOrderAccess($request, $orderId)) {
            return $denied;
        }

        $status = app(PaymentGatewayService::class)->verifyStatus($orderId);

        return ApiResponse::ok($status);
    }

    public function pollSummary(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, (string) $tenantId);
        $isWarehouseOnly = $resolver->isWarehouseOnlyScoped($request, (string) $tenantId);

        $pinnedFranchiseStoreId = FranchiseAccess::pinnedStoreId(
            (string) $tenantId,
            $request->user()?->id ? (string) $request->user()->id : null,
        );
        $explicitQueryStore = trim((string) ($request->query('store_id') ?: $request->query('branch_id') ?: ''));
        if ($assignedStoreIds !== null && $explicitQueryStore !== '' && ! in_array($explicitQueryStore, $assignedStoreIds, true)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to access orders for this branch or warehouse.',
                403,
                ['store_id' => $explicitQueryStore],
            );
        }

        $storeFilter = $pinnedFranchiseStoreId
            ? (string) $pinnedFranchiseStoreId
            : $explicitQueryStore;
        if ($storeFilter === '' && ($assignedStoreIds !== null || $request->query('all_branches') !== '1') && $request->hasSession()) {
            $sessionStore = trim((string) ($request->session()->get('active_store_id') ?: $request->session()->get('store_id')));
            if ($assignedStoreIds === null || ($sessionStore !== '' && in_array($sessionStore, $assignedStoreIds, true))) {
                $storeFilter = $sessionStore;
            }
        }
        $targetStoreIds = $storeFilter !== ''
            ? [$storeFilter]
            : ($assignedStoreIds ?? []);

        $hasFulfillingTenant = Schema::hasColumn('orders', 'fulfilling_tenant_id');
        $onlineQuery = DB::table('orders')
            ->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                $q->where('tenant_id', $tenantId);
                if ($hasFulfillingTenant) {
                    $q->orWhere('fulfilling_tenant_id', $tenantId);
                }
            })
            ->orderByDesc('created_at')
            ->limit(30);

        $hasOrderFulfillments = Schema::hasTable('order_fulfillments');
        if ($isWarehouseOnly) {
            $whStoreIds = $targetStoreIds !== [] ? $targetStoreIds : $assignedStoreIds;
            $onlineQuery->where(function ($q) use ($whStoreIds, $hasOrderFulfillments): void {
                $q->whereIn('allocated_store_id', $whStoreIds);
                if ($hasOrderFulfillments) {
                    $q->orWhereExists(function ($leg) use ($whStoreIds): void {
                        $leg->selectRaw('1')
                            ->from('order_fulfillments')
                            ->whereColumn('order_fulfillments.order_id', 'orders.id')
                            ->whereIn('order_fulfillments.store_id', $whStoreIds);
                    });
                }
            })->where(function ($q): void {
                $q->whereNull('channel')->orWhere('channel', '!=', 'kiosk');
            });
        } elseif ($targetStoreIds !== []) {
            $onlineQuery->where(function ($q) use ($targetStoreIds, $hasOrderFulfillments): void {
                $q->whereIn('allocated_store_id', $targetStoreIds)
                    ->orWhereIn('store_id', $targetStoreIds);
                if ($hasOrderFulfillments) {
                    $q->orWhereExists(function ($leg) use ($targetStoreIds): void {
                        $leg->selectRaw('1')
                            ->from('order_fulfillments')
                            ->whereColumn('order_fulfillments.order_id', 'orders.id')
                            ->whereIn('order_fulfillments.store_id', $targetStoreIds);
                    });
                }
            });
        }
        $online = $onlineQuery->get(['id', 'number', 'status', 'payment_status', 'fulfillment', 'total_paise', 'created_at'])
            ->map(fn ($o): array => [
                'id' => (string) $o->id,
                'number' => (string) $o->number,
                'status' => (string) $o->status,
                'payment_status' => (string) ($o->payment_status ?? 'unpaid'),
                'fulfillment' => (string) ($o->fulfillment ?? 'delivery'),
                'channel' => 'online',
                'total_paise' => (int) $o->total_paise,
                'created_at' => (string) $o->created_at,
            ]);

        if ($isWarehouseOnly) {
            $counter = collect();
        } else {
            $salesQuery = DB::table('sales')
                ->where('tenant_id', $tenantId)
                ->whereNull('order_id')
                ->orderByDesc('created_at')
                ->limit(20);
            if ($targetStoreIds !== []) {
                $salesQuery->whereIn('store_id', $targetStoreIds);
            }
            $counter = $salesQuery->get(['id', 'number', 'status', 'total_paise', 'created_at'])
                ->map(fn ($s): array => [
                    'id' => (string) $s->id,
                    'number' => (string) $s->number,
                    'status' => (string) $s->status,
                    'payment_status' => 'captured',
                    'fulfillment' => 'counter',
                    'channel' => 'counter',
                    'total_paise' => (int) $s->total_paise,
                    'created_at' => (string) $s->created_at,
                ]);
        }

        $items = $online->concat($counter)
            ->sortByDesc('created_at')
            ->take(30)
            ->values()
            ->all();

        return ApiResponse::ok([
            'count' => count($items),
            'latest_id' => $items[0]['id'] ?? null,
            'latest_created_at' => $items[0]['created_at'] ?? null,
            'items' => $items,
        ]);
    }

    public function orders(Request $request): JsonResponse
    {
        // DB-29: Reservation expiration is handled asynchronously by stock:release-reservations, not synchronously on GET /orders
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);
        $isWarehouseOnly = $resolver->isWarehouseOnlyScoped($request, $tenantId);

        $pinnedFranchiseStoreId = FranchiseAccess::pinnedStoreId(
            $tenantId,
            $request->user()?->id ? (string) $request->user()->id : null,
        );
        $explicitQueryStore = trim((string) ($request->query('store_id') ?: $request->query('branch_id') ?: ''));
        if ($assignedStoreIds !== null && $explicitQueryStore !== '' && ! in_array($explicitQueryStore, $assignedStoreIds, true)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to access orders for this branch or warehouse.',
                403,
                ['store_id' => $explicitQueryStore],
            );
        }

        $storeFilter = $pinnedFranchiseStoreId
            ? (string) $pinnedFranchiseStoreId
            : $explicitQueryStore;
        if ($storeFilter === '' && ($assignedStoreIds !== null || $request->query('all_branches') !== '1') && $request->hasSession()) {
            $sessionStore = trim((string) ($request->session()->get('active_store_id') ?: $request->session()->get('store_id')));
            if ($assignedStoreIds === null || ($sessionStore !== '' && in_array($sessionStore, $assignedStoreIds, true))) {
                $storeFilter = $sessionStore;
            }
        }
        if ($storeFilter === '' && $assignedStoreIds !== null && count($assignedStoreIds) === 1) {
            $storeFilter = $assignedStoreIds[0];
        }

        $context = strtolower(trim((string) $request->query('context', '')));
        $isStoreDisplay = $context === 'store_display';
        $hasFulfillingTenant = Schema::hasColumn('orders', 'fulfilling_tenant_id');

        $activeStoreModel = $storeFilter !== ''
            ? Store::query()->withoutGlobalScopes()->where('id', $storeFilter)->first()
            : null;
        $isWarehouseStore = $activeStoreModel !== null
            && in_array((string) ($activeStoreModel->location_role ?? 'store'), ['warehouse', 'dark_store'], true);
        $showKioskPickup = ! $isWarehouseStore
            && ! $isWarehouseOnly
            && (bool) ($activeStoreModel?->settings['store_display']['show_kiosk_pickup'] ?? false);
        $showPosOrders = ! $isWarehouseStore
            && ! $isWarehouseOnly
            && (bool) ($activeStoreModel?->settings['store_display']['show_pos_orders'] ?? false);

        $hasOrderFulfillments = Schema::hasTable('order_fulfillments');

        if ($isStoreDisplay) {
            if ($storeFilter !== '' && $isWarehouseStore) {
                $rows = DB::table('orders')
                    ->where(function ($q) use ($storeFilter, $hasOrderFulfillments): void {
                        $q->where('allocated_store_id', $storeFilter);
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($storeFilter): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->where('order_fulfillments.store_id', $storeFilter);
                            });
                        }
                    })
                    ->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                        $q->where('tenant_id', $tenantId);
                        if ($hasFulfillingTenant) {
                            $q->orWhere('fulfilling_tenant_id', $tenantId);
                        }
                    })
                    ->where(function ($q): void {
                        $q->whereNull('channel')->orWhere('channel', '!=', 'kiosk');
                    });
            } elseif ($storeFilter !== '') {
                // CRIT-13: Include store-to-store reassigned orders (allocated_store_id = $storeFilter)
                // AND split-order Leg 2 allocations (order_fulfillments.store_id = $storeFilter) on Store Display!
                $rows = DB::table('orders')
                    ->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                        $q->where('tenant_id', $tenantId);
                        if ($hasFulfillingTenant) {
                            $q->orWhere('fulfilling_tenant_id', $tenantId);
                        }
                    })
                    ->where(function ($q) use ($storeFilter, $hasOrderFulfillments): void {
                        $q->where('allocated_store_id', $storeFilter)
                            ->orWhere(function ($sub) use ($storeFilter): void {
                                $sub->whereNull('allocated_store_id')->where('store_id', $storeFilter);
                            });
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($storeFilter): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->where('order_fulfillments.store_id', $storeFilter);
                            });
                        }
                    });
                if (! $showKioskPickup) {
                    $rows->where(function ($q): void {
                        $q->whereNull('channel')->orWhere('channel', '!=', 'kiosk');
                    });
                }
            } elseif ($assignedStoreIds !== null) {
                $rows = DB::table('orders')
                    ->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                        $q->where('tenant_id', $tenantId);
                        if ($hasFulfillingTenant) {
                            $q->orWhere('fulfilling_tenant_id', $tenantId);
                        }
                    });
                if ($isWarehouseOnly) {
                    $rows->where(function ($q) use ($assignedStoreIds, $hasOrderFulfillments): void {
                        $q->whereIn('allocated_store_id', $assignedStoreIds);
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($assignedStoreIds): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->whereIn('order_fulfillments.store_id', $assignedStoreIds);
                            });
                        }
                    })->where(function ($q): void {
                        $q->whereNull('channel')->orWhere('channel', '!=', 'kiosk');
                    });
                } else {
                    $rows->where(function ($q) use ($assignedStoreIds, $hasOrderFulfillments): void {
                        $q->whereIn('allocated_store_id', $assignedStoreIds)
                            ->orWhere(function ($sub) use ($assignedStoreIds): void {
                                $sub->whereNull('allocated_store_id')->whereIn('store_id', $assignedStoreIds);
                            });
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($assignedStoreIds): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->whereIn('order_fulfillments.store_id', $assignedStoreIds);
                            });
                        }
                    });
                    if (! $showKioskPickup) {
                        $rows->where(function ($q): void {
                            $q->whereNull('channel')->orWhere('channel', '!=', 'kiosk');
                        });
                    }
                }
            } else {
                $rows = DB::table('orders')
                    ->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                        $q->where('tenant_id', $tenantId);
                        if ($hasFulfillingTenant) {
                            $q->orWhere('fulfilling_tenant_id', $tenantId);
                        }
                    });
                if (! $showKioskPickup) {
                    $rows->where(function ($q): void {
                        $q->whereNull('channel')->orWhere('channel', '!=', 'kiosk');
                    });
                }
            }

            if (! $request->boolean('include_older')) {
                $cutoff = now()->subHours(12);
                $hasDeliverySlotDate = Schema::hasColumn('orders', 'delivery_slot_date');
                $todayIso = now()->toDateString();
                $rows->where(function ($q) use ($cutoff, $hasDeliverySlotDate, $todayIso): void {
                    // CRIT-13: Always show ALL open/active and scheduled orders regardless of 12h created_at age!
                    $q->whereIn('status', [
                        'placed',
                        'accepted',
                        'packing',
                        'ready',
                        'ready_for_pickup',
                        'partner_assigned',
                        'arrived',
                        'out_for_delivery',
                    ])->orWhere(function ($sub) use ($cutoff): void {
                        $sub->whereIn('status', ['delivered', 'picked_up', 'cancelled', 'rejected', 'completed'])
                            ->where(function ($ts) use ($cutoff): void {
                                $ts->where('updated_at', '>=', $cutoff)
                                    ->orWhere(function ($fb) use ($cutoff): void {
                                        $fb->whereNull('updated_at')->where('created_at', '>=', $cutoff);
                                    });
                            });
                    });
                    if ($hasDeliverySlotDate) {
                        $q->orWhere(function ($sched) use ($todayIso): void {
                            $sched->whereNotNull('delivery_slot_date')
                                ->where('delivery_slot_date', '>=', $todayIso)
                                ->whereNotIn('status', ['cancelled', 'rejected', 'voided', 'awaiting_payment']);
                        });
                    }
                });
            }
        } else {
            $rows = DB::table('orders')->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                $q->where('tenant_id', $tenantId);
                if ($hasFulfillingTenant) {
                    $q->orWhere('fulfilling_tenant_id', $tenantId);
                }
            });
            if ($storeFilter !== '') {
                if ($isWarehouseStore || $isWarehouseOnly) {
                    $rows->where(function ($q) use ($storeFilter, $hasOrderFulfillments): void {
                        $q->where('allocated_store_id', $storeFilter);
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($storeFilter): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->where('order_fulfillments.store_id', $storeFilter);
                            });
                        }
                    });
                } else {
                    $rows->where(function ($q) use ($storeFilter, $context, $hasOrderFulfillments): void {
                        $q->where('allocated_store_id', $storeFilter);
                        if ($context === 'pos') {
                            $q->orWhere(function ($sub) use ($storeFilter): void {
                                $sub->whereNull('allocated_store_id')->where('store_id', $storeFilter);
                            });
                        } else {
                            $q->orWhere('store_id', $storeFilter);
                        }
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($storeFilter): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->where('order_fulfillments.store_id', $storeFilter);
                            });
                        }
                    });
                }
            } elseif ($assignedStoreIds !== null) {
                if ($isWarehouseOnly) {
                    $rows->where(function ($q) use ($assignedStoreIds, $hasOrderFulfillments): void {
                        $q->whereIn('allocated_store_id', $assignedStoreIds);
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($assignedStoreIds): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->whereIn('order_fulfillments.store_id', $assignedStoreIds);
                            });
                        }
                    });
                } else {
                    $rows->where(function ($q) use ($assignedStoreIds, $hasOrderFulfillments): void {
                        $q->whereIn('allocated_store_id', $assignedStoreIds)
                            ->orWhereIn('store_id', $assignedStoreIds);
                        if ($hasOrderFulfillments) {
                            $q->orWhereExists(function ($leg) use ($assignedStoreIds): void {
                                $leg->selectRaw('1')
                                    ->from('order_fulfillments')
                                    ->whereColumn('order_fulfillments.order_id', 'orders.id')
                                    ->whereIn('order_fulfillments.store_id', $assignedStoreIds);
                            });
                        }
                    });
                }
            }
        }

        $search = trim((string) $request->query('search', ''));
        $statusFilter = trim((string) $request->query('status', ''));
        $channelFilter = strtolower(trim((string) $request->query('channel', '')));
        $departmentFilter = trim((string) $request->query('department_id', ''));
        $page = max(1, (int) $request->query('page', 1));
        $defaultPerPage = ($request->has('page') || $request->has('per_page')) ? 25 : 60;
        $perPage = max(1, min(100, (int) $request->query('per_page', $defaultPerPage)));
        $statusValues = $statusFilter !== ''
            ? array_values(array_filter(array_map(static fn (string $s): string => strtolower(trim($s)), explode(',', $statusFilter))))
            : [];

        if ($request->query('since')) {
            $rows->where('created_at', '>', $request->query('since'));
        }
        if (! $isStoreDisplay) {
            if ($search !== '') {
                $needle = '%'.mb_strtolower($search).'%';
                $rows->where(function ($q) use ($needle): void {
                    $q->whereRaw('LOWER(COALESCE(number, \'\')) LIKE ?', [$needle])
                        ->orWhereRaw('LOWER(COALESCE(customer_name, \'\')) LIKE ?', [$needle])
                        ->orWhereRaw('LOWER(COALESCE(customer_phone, \'\')) LIKE ?', [$needle]);
                });
            }
            if ($statusValues !== []) {
                $rows->where(function ($q) use ($statusValues): void {
                    $q->whereIn('status', $statusValues)
                        ->orWhereIn('packing_status', $statusValues);
                });
            }
            if ($channelFilter !== '' && ! in_array($channelFilter, ['all', 'counter', 'pos'], true)) {
                $rows->where('channel', $channelFilter);
            }
        }

        $skipOnlineOrders = ! $isStoreDisplay && in_array($channelFilter, ['counter', 'pos'], true);
        $fetchLimit = $isStoreDisplay
            ? 120
            : ($departmentFilter !== '' ? max(200, $page * $perPage) : ($page * $perPage));
        $onlineTotalCount = $skipOnlineOrders ? 0 : ($isStoreDisplay ? 0 : (clone $rows)->count());
        $rows = $skipOnlineOrders
            ? collect()
            : $rows->orderByDesc('created_at')->limit($fetchLimit)->get();

        // Filter out kiosk orders tagged via address_snapshot.order_source when store_display excludes kiosk
        if ($isStoreDisplay && ! $showKioskPickup) {
            $rows = $rows->filter(static function ($order): bool {
                if (strtolower((string) ($order->channel ?? '')) === 'kiosk') {
                    return false;
                }
                $addr = $order->address_snapshot
                    ? (is_string($order->address_snapshot) ? json_decode($order->address_snapshot, true) : (array) $order->address_snapshot)
                    : [];

                return strtolower((string) ($addr['order_source'] ?? '')) !== 'kiosk';
            })->values();
        }

        $referencedStoreIds = $rows->pluck('store_id')
            ->merge($rows->pluck('allocated_store_id'))
            ->filter()
            ->map(static fn ($id): string => (string) $id)
            ->unique()
            ->values()
            ->all();
        $storeRowsMeta = DB::table('stores')
            ->where(function ($q) use ($tenantId, $referencedStoreIds): void {
                $q->where('tenant_id', $tenantId);
                if ($referencedStoreIds !== []) {
                    $q->orWhereIn('id', $referencedStoreIds);
                }
            })
            ->get(['id', 'name', 'location_role']);
        $stores = $storeRowsMeta->pluck('name', 'id');
        $storeRoles = $storeRowsMeta->mapWithKeys(static function ($sr): array {
            $raw = strtolower(trim((string) ($sr->location_role ?? 'store')));

            return [(string) $sr->id => in_array($raw, ['warehouse', 'dark_store'], true) ? 'warehouse' : 'store'];
        });

        $orderIds = $rows->pluck('id')->all();
        $orderLineCols = [
            'order_lines.id',
            'order_lines.order_id',
            'order_lines.store_item_id',
            'order_lines.name_snapshot',
            'order_lines.qty',
            'order_lines.unit_price_paise',
            'store_items.sku',
            'store_items.details',
        ];
        if (Schema::hasColumn('order_lines', 'pick_result')) {
            $orderLineCols[] = 'order_lines.pick_result';
        }
        if (Schema::hasColumn('order_lines', 'substitute_item_id')) {
            $orderLineCols[] = 'order_lines.substitute_item_id';
        }
        if (Schema::hasColumn('order_lines', 'substitution_decision')) {
            $orderLineCols[] = 'order_lines.substitution_decision';
        }
        if (Schema::hasColumn('order_lines', 'order_fulfillment_id')) {
            $orderLineCols[] = 'order_lines.order_fulfillment_id';
        }

        $orderLines = $orderIds === []
            ? collect()
            : DB::table('order_lines')
                ->leftJoin('store_items', 'store_items.id', '=', 'order_lines.store_item_id')
                ->whereIn('order_lines.order_id', $orderIds)
                ->get($orderLineCols);

        $subItemIds = $orderLines->pluck('substitute_item_id')->filter()->unique()->values()->all();
        $subNamesById = $subItemIds === []
            ? []
            : DB::table('store_items')
                ->whereIn('id', $subItemIds)
                ->get(['id', 'name_override', 'sku'])
                ->mapWithKeys(static fn ($si): array => [(string) $si->id => (string) ($si->name_override ?: $si->sku)])
                ->all();

        $fulfillmentsByOrder = ($orderIds !== [] && $hasOrderFulfillments)
            ? DB::table('order_fulfillments')
                ->whereIn('order_id', $orderIds)
                ->orderBy('leg_index')
                ->get()
                ->groupBy('order_id')
            : collect();

        $deptResolver = $this->buildStoreDepartmentLookup($rows, $orderLines, 'order_id', 'online');

        // Batch-resolve warehouse bin codes for order lines (warehouse_bin_balances + warehouse_bins + warehouse_locations)
        $effectiveStoreIds = $rows->map(static fn ($o): string => (string) (! empty($o->allocated_store_id) ? $o->allocated_store_id : $o->store_id))
            ->filter()
            ->unique()
            ->values()
            ->all();
        $lineItemIds = $orderLines->pluck('store_item_id')->filter()->map(static fn ($id): string => (string) $id)->unique()->values()->all();

        $binByStoreItem = [];
        if ($lineItemIds !== [] && Schema::hasTable('warehouse_bin_balances') && Schema::hasTable('warehouse_bins')) {
            $binRows = DB::table('warehouse_bin_balances as wbb')
                ->join('warehouse_bins as wb', 'wb.id', '=', 'wbb.bin_id')
                ->whereIn('wbb.store_item_id', $lineItemIds)
                ->where('wbb.qty', '>', 0)
                ->orderByDesc('wbb.qty')
                ->get(['wbb.store_id', 'wbb.store_item_id', 'wb.bin_code']);
            foreach ($binRows as $br) {
                $key = ((string) $br->store_id).':'.((string) $br->store_item_id);
                if (! isset($binByStoreItem[$key]) && ! empty($br->bin_code)) {
                    $binByStoreItem[$key] = (string) $br->bin_code;
                }
            }
        }

        $locCodeById = [];
        $defaultPickBinByStore = [];
        if ($effectiveStoreIds !== [] && Schema::hasTable('warehouse_locations')) {
            $locRows = DB::table('warehouse_locations')
                ->whereIn('store_id', $effectiveStoreIds)
                ->where('is_active', true)
                ->orderByDesc('is_default_pick')
                ->orderBy('sort_order')
                ->get(['id', 'store_id', 'code', 'is_default_pick']);
            foreach ($locRows as $lr) {
                $locCodeById[(string) $lr->id] = (string) $lr->code;
                if ($lr->is_default_pick && ! isset($defaultPickBinByStore[(string) $lr->store_id])) {
                    $defaultPickBinByStore[(string) $lr->store_id] = (string) $lr->code;
                }
            }
        }

        // Batch-resolve delivery time slot labels when order has delivery_slot_id
        $slotLabelById = [];
        if (Schema::hasTable('delivery_time_slots') && Schema::hasColumn('orders', 'delivery_slot_id')) {
            $slotIds = $rows->pluck('delivery_slot_id')->filter()->unique()->values()->all();
            if ($slotIds !== []) {
                $slotRows = DB::table('delivery_time_slots')
                    ->whereIn('id', $slotIds)
                    ->get(['id', 'label', 'start_time', 'end_time']);
                foreach ($slotRows as $sr) {
                    $timePart = (! empty($sr->start_time) && ! empty($sr->end_time)) ? " ({$sr->start_time}–{$sr->end_time})" : '';
                    $slotLabelById[(string) $sr->id] = trim(((string) $sr->label).$timePart);
                }
            }
        }

        $online = $rows->map(function ($order) use (
            $stores,
            $storeRoles,
            $orderLines,
            $subNamesById,
            $fulfillmentsByOrder,
            $isStoreDisplay,
            $storeFilter,
            $deptResolver,
            $binByStoreItem,
            $locCodeById,
            $defaultPickBinByStore,
            $slotLabelById,
            $showKioskPickup
        ) {
            $orderFulfillmentRows = collect($fulfillmentsByOrder->get($order->id, []));
            $activeFulfillment = ($isStoreDisplay && $storeFilter !== '' && $orderFulfillmentRows->isNotEmpty())
                ? $orderFulfillmentRows->first(static fn ($f): bool => (string) $f->store_id === $storeFilter)
                : null;

            $lines = $orderLines->where('order_id', $order->id)->values();
            if ($activeFulfillment !== null && $lines->contains(static fn ($l): bool => property_exists($l, 'order_fulfillment_id') && ! empty($l->order_fulfillment_id))) {
                $legLines = $lines->filter(static fn ($l): bool => (string) ($l->order_fulfillment_id ?? '') === (string) $activeFulfillment->id)->values();
                if ($legLines->isNotEmpty()) {
                    $lines = $legLines;
                }
            }
            $effectiveStoreId = $activeFulfillment !== null
                ? (string) $activeFulfillment->store_id
                : (! empty($order->allocated_store_id) ? (string) $order->allocated_store_id : (string) $order->store_id);
            $storeDeptMap = $deptResolver[$effectiveStoreId] ?? [];

            $address = $order->address_snapshot ? (is_string($order->address_snapshot) ? json_decode($order->address_snapshot, true) : (array) $order->address_snapshot) : [];
            $lat = $order->latitude ?? ($address['latitude'] ?? null);
            $lng = $order->longitude ?? ($address['longitude'] ?? null);
            $liveLoc = $order->live_location_url ?? ($address['live_location_url'] ?? ($lat && $lng ? "https://www.google.com/maps?q={$lat},{$lng}" : null));

            $rawToken = isset($order->token_number) && $order->token_number !== null ? (int) $order->token_number : null;
            $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $order->number);

            $mappedLines = $lines->map(function ($l) use ($storeDeptMap, $effectiveStoreId, $binByStoreItem, $locCodeById, $defaultPickBinByStore, $subNamesById) {
                $dept = ! empty($l->store_item_id) ? ($storeDeptMap[(string) $l->store_item_id] ?? null) : null;
                $itemDetails = is_string($l->details ?? null)
                    ? (json_decode((string) $l->details, true) ?: [])
                    : (is_array($l->details ?? null) ? $l->details : []);

                $rawPick = property_exists($l, 'pick_result') && $l->pick_result !== null && trim((string) $l->pick_result) !== ''
                    ? strtolower(trim((string) $l->pick_result))
                    : 'pending';
                $pickedQty = in_array($rawPick, ['picked', 'substituted'], true) ? (float) $l->qty : 0.0;
                $subItemId = property_exists($l, 'substitute_item_id') && ! empty($l->substitute_item_id) ? (string) $l->substitute_item_id : null;
                $subDecision = property_exists($l, 'substitution_decision') ? $l->substitution_decision : null;
                $substitutionStatus = $subDecision !== null
                    ? (string) $subDecision
                    : ($rawPick === 'substituted' ? 'pending' : null);

                $binKey = $effectiveStoreId.':'.((string) ($l->store_item_id ?? ''));
                $binCode = $binByStoreItem[$binKey]
                    ?? (is_string($itemDetails['bin_code'] ?? null) && trim($itemDetails['bin_code']) !== '' ? trim($itemDetails['bin_code']) : null)
                    ?? (is_string($itemDetails['warehouse_bin_code'] ?? null) && trim($itemDetails['warehouse_bin_code']) !== '' ? trim($itemDetails['warehouse_bin_code']) : null)
                    ?? (! empty($itemDetails['warehouse_location_id']) ? ($locCodeById[(string) $itemDetails['warehouse_location_id']] ?? null) : null)
                    ?? ($defaultPickBinByStore[$effectiveStoreId] ?? null);

                return [
                    'id' => (string) $l->id,
                    'store_item_id' => $l->store_item_id ?? null,
                    'order_fulfillment_id' => property_exists($l, 'order_fulfillment_id') ? ($l->order_fulfillment_id ?: null) : null,
                    'sku' => $l->sku ?? null,
                    'name' => $l->name_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'total_paise' => (int) round($l->qty * $l->unit_price_paise),
                    'notes' => is_string($itemDetails['pick_notes'] ?? null) ? $itemDetails['pick_notes'] : null,
                    'department_id' => $dept['department_id'] ?? null,
                    'department_name' => $dept['department_name'] ?? null,
                    'counter_name' => $dept['counter_name'] ?? null,
                    'department_code' => $dept['code'] ?? null,
                    'pick_result' => $rawPick,
                    'picked_qty' => $pickedQty,
                    'substitute_item_id' => $subItemId,
                    'substitute_name' => $subItemId !== null ? ($subNamesById[$subItemId] ?? null) : null,
                    'substitution_status' => $substitutionStatus,
                    'bin_code' => $binCode,
                ];
            })->values();

            $addrLine = trim((string) ($address['address'] ?? ($address['address_line'] ?? '')));
            $addrLandmark = trim((string) ($address['landmark'] ?? ''));
            $addrCity = trim((string) ($address['city'] ?? ''));
            $addrPin = trim((string) ($address['pincode'] ?? ''));
            $formattedAddress = implode(', ', array_filter([$addrLine, $addrLandmark, $addrCity, $addrPin], static fn (string $v): bool => $v !== ''));
            $deliveryAddress = $formattedAddress !== '' ? $formattedAddress : null;

            $deliverySlotLabel = trim((string) ($address['delivery_slot'] ?? ''));
            if ($deliverySlotLabel === '' && ! empty($order->delivery_slot_id)) {
                $deliverySlotLabel = $slotLabelById[(string) $order->delivery_slot_id] ?? '';
            }
            $deliverySlotLabel = $deliverySlotLabel !== '' ? $deliverySlotLabel : null;

            $deliveryInstructions = $order->order_notes ?? ($address['special_instructions'] ?? null);
            $estimatedLabel = $order->estimated_delivery_label ?? ($address['estimated_delivery_label'] ?? null);
            $source = (string) ($address['order_source'] ?? ($order->channel ?: 'online'));
            $sellingStoreName = (string) ($stores[$order->store_id] ?? 'Default Store');

            $allocatedStoreId = ! empty($order->allocated_store_id) ? (string) $order->allocated_store_id : null;
            $routingDecisionLog = property_exists($order, 'routing_decision_log') && $order->routing_decision_log !== null
                ? (is_string($order->routing_decision_log) ? json_decode($order->routing_decision_log, true) : (array) $order->routing_decision_log)
                : null;

            return [
                'id' => $order->id,
                'store_id' => $order->store_id,
                'allocated_store_id' => $allocatedStoreId,
                'allocated_store_name' => $allocatedStoreId !== null ? (($__st = $stores->get($allocatedStoreId)) ? (is_object($__st) ? ($__st->name ?? null) : (string) $__st) : null) : null,
                'allocated_store_role' => $allocatedStoreId !== null ? ($storeRoles->get($allocatedStoreId) ?? 'store') : ($storeRoles->get((string) $order->store_id) ?? 'store'),
                'is_split_order' => (bool) ($order->is_split_order ?? ($orderFulfillmentRows->count() > 1)),
                'fulfillment_count' => (int) ($order->fulfillment_count ?? max(1, $orderFulfillmentRows->count())),
                'active_fulfillment' => $activeFulfillment ? [
                    'id' => (string) $activeFulfillment->id,
                    'store_id' => (string) $activeFulfillment->store_id,
                    'fulfillment_number' => (string) $activeFulfillment->fulfillment_number,
                    'leg_index' => (int) $activeFulfillment->leg_index,
                    'status' => (string) $activeFulfillment->status,
                ] : null,
                'fulfillments' => $orderFulfillmentRows->map(static fn ($f): array => [
                    'id' => (string) $f->id,
                    'store_id' => (string) $f->store_id,
                    'fulfillment_number' => (string) $f->fulfillment_number,
                    'leg_index' => (int) $f->leg_index,
                    'status' => (string) $f->status,
                ])->values()->all(),
                'routing_decision_log' => $routingDecisionLog,
                'selling_store_name' => $sellingStoreName,
                'show_kiosk_pickup' => $showKioskPickup,
                'number' => $order->number,
                'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
                'token_display' => $tokenDisplay,
                'packing_status' => in_array($order->status, ['cancelled', 'rejected'], true)
                    ? 'cancelled'
                    : ($order->packing_status ?? ($order->status === 'packing' ? 'packing' : (in_array($order->status, ['ready', 'ready_for_pickup'], true) ? 'ready' : (in_array($order->status, ['picked_up', 'delivered'], true) ? 'completed' : 'new')))),
                'status' => $order->status,
                'fulfillment' => $order->fulfillment,
                'source' => $source,
                'customer_name' => $order->customer_name,
                'customer_phone' => $order->customer_phone ?? null,
                'payment_method' => $order->payment_method ?? 'cod',
                'payment_status' => $order->payment_status ?? 'unpaid',
                'subtotal_paise' => (int) ($order->subtotal_paise ?? $order->total_paise),
                'discount_paise' => (int) ($order->discount_paise ?? 0),
                'delivery_fee_paise' => (int) ($order->delivery_fee_paise ?? 0),
                'tip_paise' => (int) ($order->tip_paise ?? 0),
                'total_paise' => (int) $order->total_paise,
                'sale_id' => $order->sale_id,
                'pickup_qr' => $order->pickup_qr ?? null,
                'delivery_status' => $order->delivery_status ?? ($order->fulfillment === 'delivery' ? 'unassigned' : 'not_applicable'),
                'delivery_staff_id' => $order->delivery_staff_id ?? null,
                'delivery_staff_name' => $order->delivery_staff_name ?? null,
                'delivery_staff_phone' => $order->delivery_staff_phone ?? null,
                'latitude' => $lat,
                'longitude' => $lng,
                'live_location_url' => $liveLoc,
                'address' => $address['address'] ?? ($address['address_line'] ?? null),
                'delivery_address' => $deliveryAddress,
                'city' => $address['city'] ?? null,
                'pincode' => $address['pincode'] ?? null,
                'landmark' => $address['landmark'] ?? null,
                'delivery_slot' => $deliverySlotLabel,
                'delivery_slot_label' => $deliverySlotLabel,
                'delivery_instructions' => $deliveryInstructions,
                'delivery_promise_mode' => $order->delivery_promise_mode ?? 'minutes',
                'delivery_promise_label' => $estimatedLabel,
                'estimated_delivery_start_date' => $order->estimated_delivery_start_date ?? null,
                'estimated_delivery_date' => $order->estimated_delivery_date ?? null,
                'estimated_delivery_label' => $estimatedLabel,
                'estimated_delivery_note' => $order->estimated_delivery_note ?? null,
                'coupon_code' => $order->coupon_code ?? ($address['coupon_code'] ?? null),
                'customer_auth_mode' => $address['customer_auth_mode'] ?? 'guest',
                'upi_utr' => $address['upi_utr'] ?? null,
                'payment_submethod' => $address['payment_submethod'] ?? null,
                'order_notes' => $deliveryInstructions,
                'address_snapshot' => $address,
                'store_name' => $sellingStoreName,
                'items_count' => (float) $lines->sum('qty'),
                'lines_summary' => $lines->map(fn ($l) => ((float) $l->qty).' × '.$l->name_snapshot)->implode(', '),
                'lines' => $mappedLines,
                'departments' => $this->distinctDepartmentsFromLines($mappedLines),
                'channel' => $order->channel ?: 'online',
                'cancel_reason' => $order->cancel_reason ?? null,
                'cancel_comments' => $order->cancel_comments ?? null,
                'cancelled_at' => $order->cancelled_at ?? null,
                'refund_status' => $order->refund_status ?? 'none',
                'refunded_paise' => (int) ($order->refunded_paise ?? 0),
                'refunded_at' => $order->refunded_at ?? null,
                'created_at' => $order->created_at,
                'updated_at' => $order->updated_at ?? $order->created_at,
            ];
        });

        $counterTotalCount = 0;
        if ($isStoreDisplay) {
            if ($showPosOrders) {
                $counterRows = $this->counterSales(
                    $tenantId,
                    $stores,
                    $request->query('since'),
                    $storeFilter !== '' ? $storeFilter : null,
                    $assignedStoreIds,
                    forStoreDisplay: true,
                    includeOlder: $request->boolean('include_older'),
                    limit: 120,
                );
                $combined = $online->concat($counterRows)->sortByDesc('created_at');
            } else {
                $combined = $online->sortByDesc('created_at');
            }
        } elseif ($isWarehouseOnly || $isWarehouseStore || ($channelFilter !== '' && ! in_array($channelFilter, ['all', 'counter', 'pos'], true))) {
            $combined = $online->sortByDesc('created_at');
        } else {
            $counterQuery = $this->counterSalesBaseQuery(
                $tenantId,
                $request->query('since'),
                $storeFilter !== '' ? $storeFilter : null,
                $assignedStoreIds,
                forStoreDisplay: false,
                includeOlder: false,
                search: $search,
                statusValues: $statusValues,
            );
            $counterTotalCount = (clone $counterQuery)->count();
            $counterRows = $this->hydrateCounterSales(
                $counterQuery->orderByDesc('sales.created_at')->limit($fetchLimit),
                $tenantId,
                $stores,
            );
            $combined = $online->concat($counterRows)->sortByDesc('created_at');
        }

        if ($departmentFilter !== '') {
            $combined = $combined->map(function ($entry) use ($departmentFilter) {
                $matchingLines = collect($entry['lines'] ?? [])
                    ->filter(fn ($line) => ($line['department_id'] ?? null) === $departmentFilter)
                    ->values();

                if ($matchingLines->isEmpty()) {
                    return null;
                }

                $entry['lines'] = $matchingLines->all();
                $entry['items_count'] = (float) $matchingLines->sum('qty');
                $entry['lines_summary'] = $matchingLines->map(fn ($l) => ((float) $l['qty']).' × '.($l['name'] ?? ''))->implode(', ');
                $entry['departments'] = $this->distinctDepartmentsFromLines($matchingLines);

                return $entry;
            })->filter()->values();
        }

        if ($isStoreDisplay) {
            return ApiResponse::ok($combined->values(), 200, [
                'show_kiosk_pickup' => $showKioskPickup,
                'show_pos_orders' => $showPosOrders,
            ]);
        }

        $total = $departmentFilter !== ''
            ? $combined->count()
            : ($onlineTotalCount + $counterTotalCount);
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;
        $paged = $combined->values()->slice($offset, $perPage)->values();

        return ApiResponse::ok($paged, 200, [
            'show_kiosk_pickup' => $showKioskPickup,
            'show_pos_orders' => $showPosOrders,
            'current_page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'last_page' => $lastPage,
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => $lastPage,
                'next_cursor' => null,
            ],
        ]);
    }

    /**
     * @param  list<string>|null  $allowedStoreIds
     * @param  list<string>  $statusValues
     */
    private function counterSalesBaseQuery(
        mixed $tenantId,
        mixed $since = null,
        ?string $storeId = null,
        ?array $allowedStoreIds = null,
        bool $forStoreDisplay = false,
        bool $includeOlder = false,
        string $search = '',
        array $statusValues = [],
    ): Builder {
        $query = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereNull('sales.order_id');
        if ($storeId !== null && $storeId !== '') {
            $query->where('sales.store_id', $storeId);
        } elseif ($allowedStoreIds !== null) {
            $query->whereIn('sales.store_id', $allowedStoreIds);
        }
        if ($since) {
            $query->where('sales.created_at', '>', $since);
        }
        if ($forStoreDisplay) {
            $query->whereNotIn('sales.status', ['voided', 'cancelled']);
            if (! $includeOlder) {
                $cutoff = now()->subHours(12);
                $query->where(function ($q) use ($cutoff): void {
                    $q->whereNull('sales.packing_status')
                        ->orWhereIn('sales.packing_status', ['new', 'packing', 'preparing', 'ready', 'prepared'])
                        ->orWhere(function ($sub) use ($cutoff): void {
                            $sub->whereIn('sales.packing_status', ['completed', 'collected'])
                                ->where(function ($ts) use ($cutoff): void {
                                    $ts->where('sales.updated_at', '>=', $cutoff)
                                        ->orWhere(function ($fb) use ($cutoff): void {
                                            $fb->whereNull('sales.updated_at')->where('sales.created_at', '>=', $cutoff);
                                        });
                                });
                        });
                });
            }
        }
        if ($search !== '') {
            $needle = '%'.mb_strtolower($search).'%';
            $query->where(function ($q) use ($needle): void {
                $q->whereRaw('LOWER(COALESCE(sales.number, \'\')) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(COALESCE(customers.name, \'Walk-in Customer\')) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(COALESCE(customers.phone_e164, \'\')) LIKE ?', [$needle]);
            });
        }
        if ($statusValues !== []) {
            $query->where(function ($q) use ($statusValues): void {
                $q->whereIn('sales.status', $statusValues)
                    ->orWhereIn('sales.packing_status', $statusValues);
            });
        }

        return $query;
    }

    /**
     * @param  Collection<string, string>  $stores
     * @param  list<string>|null  $allowedStoreIds
     * @return Collection<int, array<string, mixed>>
     */
    private function counterSales(
        mixed $tenantId,
        $stores = null,
        mixed $since = null,
        ?string $storeId = null,
        ?array $allowedStoreIds = null,
        bool $forStoreDisplay = false,
        bool $includeOlder = false,
        int $limit = 60,
    ): Collection {
        $query = $this->counterSalesBaseQuery(
            $tenantId,
            $since,
            $storeId,
            $allowedStoreIds,
            $forStoreDisplay,
            $includeOlder,
        );

        return $this->hydrateCounterSales($query->orderByDesc('sales.created_at')->limit($limit), $tenantId, $stores);
    }

    /**
     * @param  Collection<string, string>|null  $stores
     * @return Collection<int, array<string, mixed>>
     */
    private function hydrateCounterSales(Builder $query, mixed $tenantId, $stores = null): Collection
    {
        $stores ??= DB::table('stores')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $sales = $query->get([
            'sales.id',
            'sales.store_id',
            'sales.number',
            'sales.token_number',
            'sales.status',
            'sales.subtotal_paise',
            'sales.discount_paise',
            'sales.cgst_paise',
            'sales.sgst_paise',
            'sales.total_paise',
            'sales.packing_status',
            'sales.cancel_reason',
            'sales.cancel_comments',
            'sales.cancelled_at',
            'sales.refund_status',
            'sales.refunded_paise',
            'sales.refunded_at',
            'sales.created_at',
            'sales.updated_at',
            DB::raw("coalesce(customers.name, 'Walk-in Customer') as customer_name"),
            'customers.phone_e164 as customer_phone',
        ]);
        $saleIds = $sales->pluck('id');
        $saleLines = $saleIds->isEmpty()
            ? collect()
            : DB::table('sale_lines')
                ->leftJoin('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
                ->whereIn('sale_lines.sale_id', $saleIds)
                ->get([
                    'sale_lines.id',
                    'sale_lines.sale_id',
                    'sale_lines.store_item_id',
                    'sale_lines.description_snapshot',
                    'sale_lines.qty',
                    'sale_lines.line_total_paise',
                    'store_items.sku',
                ]);
        $salePayments = $saleIds->isEmpty()
            ? collect()
            : DB::table('sale_payments')->whereIn('sale_id', $saleIds)->get(['sale_id', 'method', 'amount_paise', 'change_paise']);
        $deptResolver = $this->buildStoreDepartmentLookup($sales, $saleLines, 'sale_id', 'pos');

        return $sales->map(function ($sale) use ($stores, $saleLines, $salePayments, $deptResolver) {
            $lines = $saleLines->where('sale_id', $sale->id)->values();
            $storeDeptMap = $deptResolver[(string) $sale->store_id] ?? [];
            $payments = $salePayments->where('sale_id', $sale->id)->values();
            $method = $payments->pluck('method')->unique()->implode(', ') ?: 'cash';
            $paidPaise = (int) $payments->where('method', '!=', 'khata')->sum(fn ($p) => (int) $p->amount_paise - (int) $p->change_paise);
            $paymentStatus = ($sale->refund_status ?? 'none') === 'refunded'
                ? 'refunded'
                : ($sale->status === 'voided'
                    ? 'voided'
                    : ($paidPaise >= (int) $sale->total_paise ? 'paid' : ($paidPaise > 0 ? 'partial' : 'due')));
            $rawToken = isset($sale->token_number) && $sale->token_number !== null ? (int) $sale->token_number : null;
            $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $sale->number);

            $mappedLines = $lines->map(function ($l) use ($storeDeptMap) {
                $dept = ! empty($l->store_item_id) ? ($storeDeptMap[(string) $l->store_item_id] ?? null) : null;

                return [
                    'id' => (string) ($l->id ?? ''),
                    'store_item_id' => $l->store_item_id ?? null,
                    'sku' => $l->sku ?? null,
                    'name' => $l->description_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) ($l->line_total_paise / max(1, $l->qty)),
                    'total_paise' => (int) $l->line_total_paise,
                    'department_id' => $dept['department_id'] ?? null,
                    'department_name' => $dept['department_name'] ?? null,
                    'counter_name' => $dept['counter_name'] ?? null,
                    'department_code' => $dept['code'] ?? null,
                ];
            })->values();

            return [
                'id' => $sale->id,
                'store_id' => $sale->store_id,
                'number' => $sale->number,
                'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
                'token_display' => $tokenDisplay,
                'status' => $sale->status,
                'fulfillment' => 'counter',
                'source' => 'pos',
                'customer_name' => $sale->customer_name,
                'customer_phone' => $sale->customer_phone ?? null,
                'payment_method' => $method,
                'payment_status' => $paymentStatus,
                'subtotal_paise' => (int) ($sale->subtotal_paise ?? $sale->total_paise),
                'discount_paise' => (int) ($sale->discount_paise ?? 0),
                'cgst_paise' => (int) ($sale->cgst_paise ?? 0),
                'sgst_paise' => (int) ($sale->sgst_paise ?? 0),
                'total_paise' => (int) $sale->total_paise,
                'paid_paise' => $paidPaise,
                'due_paise' => max(0, (int) $sale->total_paise - $paidPaise),
                'sale_id' => $sale->id,
                'store_name' => $stores[$sale->store_id] ?? 'Default Store',
                'items_count' => (float) $lines->sum('qty'),
                'lines_summary' => $lines->map(fn ($l) => ((float) $l->qty).' × '.$l->description_snapshot)->implode(', '),
                'lines' => $mappedLines,
                'departments' => $this->distinctDepartmentsFromLines($mappedLines),
                'channel' => 'counter',
                'packing_status' => in_array($sale->status, ['cancelled', 'voided'], true)
                    ? 'cancelled'
                    : ($sale->packing_status ?: 'new'),
                'cancel_reason' => $sale->cancel_reason ?? null,
                'cancel_comments' => $sale->cancel_comments ?? null,
                'cancelled_at' => $sale->cancelled_at ?? null,
                'refund_status' => $sale->refund_status ?? 'none',
                'refunded_paise' => (int) ($sale->refunded_paise ?? 0),
                'refunded_at' => $sale->refunded_at ?? null,
                'created_at' => $sale->created_at,
                'updated_at' => $sale->updated_at ?? $sale->created_at,
            ];
        });
    }

    public function pickList(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);
        $isWarehouseOnly = $resolver->isWarehouseOnlyScoped($request, $tenantId);

        $pinnedFranchiseStoreId = FranchiseAccess::pinnedStoreId(
            $tenantId,
            $request->user()?->id ? (string) $request->user()->id : null,
        );
        $explicitQueryStore = trim((string) $request->query('store_id', ''));
        if ($assignedStoreIds !== null && $explicitQueryStore !== '' && ! in_array($explicitQueryStore, $assignedStoreIds, true)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to access pick lists for this branch or warehouse.',
                403,
                ['store_id' => $explicitQueryStore],
            );
        }

        $storeFilter = $pinnedFranchiseStoreId ?: $explicitQueryStore;
        if ($storeFilter === '' && ($assignedStoreIds !== null || $request->query('all_branches') !== '1') && $request->hasSession()) {
            $sessionStore = trim((string) ($request->session()->get('active_store_id') ?: $request->session()->get('store_id') ?: ''));
            if ($assignedStoreIds === null || ($sessionStore !== '' && in_array($sessionStore, $assignedStoreIds, true))) {
                $storeFilter = $sessionStore;
            }
        }
        $targetStoreIds = $storeFilter !== '' ? [$storeFilter] : ($assignedStoreIds ?? []);

        $hasFulfillingTenant = Schema::hasColumn('orders', 'fulfilling_tenant_id');
        $ordersQuery = DB::table('orders')
            ->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                $q->where('tenant_id', $tenantId);
                if ($hasFulfillingTenant) {
                    $q->orWhere('fulfilling_tenant_id', $tenantId);
                }
            })
            ->whereIn('status', ['accepted', 'packing']);

        $hasOrderFulfillments = Schema::hasTable('order_fulfillments');
        if ($isWarehouseOnly) {
            $whIds = $targetStoreIds !== [] ? $targetStoreIds : $assignedStoreIds;
            $ordersQuery->where(function ($q) use ($whIds, $hasOrderFulfillments): void {
                $q->whereIn('allocated_store_id', $whIds);
                if ($hasOrderFulfillments) {
                    $q->orWhereExists(function ($leg) use ($whIds): void {
                        $leg->selectRaw('1')
                            ->from('order_fulfillments')
                            ->whereColumn('order_fulfillments.order_id', 'orders.id')
                            ->whereIn('order_fulfillments.store_id', $whIds);
                    });
                }
            });
        } elseif ($targetStoreIds !== [] && ($assignedStoreIds !== null || $request->query('all_branches') !== '1')) {
            $ordersQuery->where(function ($q) use ($targetStoreIds, $hasOrderFulfillments): void {
                $q->whereIn('allocated_store_id', $targetStoreIds)
                    ->orWhere(function ($sub) use ($targetStoreIds): void {
                        $sub->whereNull('allocated_store_id')->whereIn('store_id', $targetStoreIds);
                    });
                if ($hasOrderFulfillments) {
                    $q->orWhereExists(function ($leg) use ($targetStoreIds): void {
                        $leg->selectRaw('1')
                            ->from('order_fulfillments')
                            ->whereColumn('order_fulfillments.order_id', 'orders.id')
                            ->whereIn('order_fulfillments.store_id', $targetStoreIds);
                    });
                }
            });
        }
        $orders = $ordersQuery
            ->orderBy('created_at')
            ->get(['id', 'store_id', 'allocated_store_id', 'number', 'status', 'customer_name', 'fulfillment']);
        $lines = DB::table('order_lines')->whereIn('order_id', $orders->pluck('id'))->get(['id', 'order_id', 'store_item_id', 'name_snapshot', 'qty', 'pick_result']);
        $deptResolver = $this->buildStoreDepartmentLookup($orders, $lines, 'order_id', 'online');
        $departmentFilter = trim((string) $request->query('department_id', ''));

        $payload = $orders->map(function ($order) use ($lines, $deptResolver) {
            $effectiveStoreId = ! empty($order->allocated_store_id) ? (string) $order->allocated_store_id : (string) $order->store_id;
            $storeDeptMap = $deptResolver[$effectiveStoreId] ?? [];
            $mappedLines = $lines->where('order_id', $order->id)->map(function ($line) use ($storeDeptMap) {
                $dept = ! empty($line->store_item_id) ? ($storeDeptMap[(string) $line->store_item_id] ?? null) : null;

                return [
                    'id' => $line->id,
                    'store_item_id' => $line->store_item_id ?? null,
                    'name' => $line->name_snapshot,
                    'qty' => (float) $line->qty,
                    'pick_result' => $line->pick_result ?? null,
                    'department_id' => $dept['department_id'] ?? null,
                    'department_name' => $dept['department_name'] ?? null,
                    'counter_name' => $dept['counter_name'] ?? null,
                    'department_code' => $dept['code'] ?? null,
                ];
            })->values();

            return [
                'id' => $order->id,
                'number' => $order->number,
                'status' => $order->status,
                'customer_name' => $order->customer_name,
                'fulfillment' => $order->fulfillment,
                'lines' => $mappedLines,
                'departments' => $this->distinctDepartmentsFromLines($mappedLines),
            ];
        });

        if ($departmentFilter !== '') {
            $payload = $payload->filter(function ($entry) use ($departmentFilter) {
                foreach ($entry['lines'] as $line) {
                    if (($line['department_id'] ?? null) === $departmentFilter) {
                        return true;
                    }
                }

                return false;
            });
        }

        return ApiResponse::ok($payload->values());
    }

    public function packing(Request $request, string $sale): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $resolver = app(PermissionResolver::class);
        if ($resolver->isWarehouseOnlyScoped($request, $tenantId)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'Warehouse accounts cannot access POS counter packing.',
                403,
            );
        }
        $data = $request->validate([
            'packing_status' => ['required', 'in:new,preparing,prepared,packing,ready,completed,collected'],
        ]);
        $nextStatus = $data['packing_status'];
        $existingSale = DB::table('sales')
            ->where('id', $sale)
            ->where('tenant_id', $tenantId)
            ->whereNull('order_id')
            ->first(['id', 'store_id', 'status']);
        if ($existingSale) {
            if ($denied = $resolver->assertStoreAllowed($request, (string) $existingSale->store_id, $tenantId)) {
                return $denied;
            }
            if (in_array((string) ($existingSale->status ?? ''), ['voided', 'void', 'cancelled'], true)) {
                return ApiResponse::error(
                    'conflict.invalid_status',
                    'Cannot update packing status for a voided or cancelled sale.',
                    409,
                );
            }
        }
        $updated = $existingSale
            ? DB::table('sales')
                ->where('id', $sale)
                ->where('tenant_id', $tenantId)
                ->whereNull('order_id')
                ->update([
                    'packing_status' => $nextStatus,
                    'updated_at' => now(),
                ])
            : 0;
        if (! $updated) {
            $orderRow = $this->findAccessibleOrder($tenantId, $sale, false);
            if ($orderRow) {
                if ($denied = $this->assertOrderAccessible($request, $orderRow, $tenantId)) {
                    return $denied;
                }
                $previousStatus = (string) $orderRow->status;
                if (in_array($previousStatus, ['awaiting_payment', 'cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true)) {
                    return ApiResponse::error(
                        'conflict.invalid_status',
                        'Cannot update packing status for an unpaid, terminal, or cancelled order.',
                        409,
                    );
                }
                $effectiveTenantId = (string) $orderRow->tenant_id;
                $actorId = $request->user()?->id ? (string) $request->user()->id : null;
                $nextOrderStatus = $previousStatus;
                $finalPackingStatus = $nextStatus;

                // F-49: Route online order status jumps through PlaceOrder::transition() so PlaceOrder::EDGES,
                // reservations, InvoiceOrder (for prepaid/wallet), order_fulfillments, and notifications always fire cleanly.
                try {
                    if ($nextStatus === 'packing' && in_array($previousStatus, ['placed', 'accepted'], true)) {
                        if ($previousStatus === 'placed') {
                            $this->orders->transition($effectiveTenantId, (string) $orderRow->id, 'accepted', $actorId);
                        }
                        $this->orders->transition($effectiveTenantId, (string) $orderRow->id, 'packing', $actorId);
                        $nextOrderStatus = 'packing';
                    } elseif (in_array($nextStatus, ['ready', 'completed'], true) && in_array($previousStatus, ['placed', 'accepted', 'packing'], true)) {
                        if ($previousStatus === 'placed') {
                            $this->orders->transition($effectiveTenantId, (string) $orderRow->id, 'accepted', $actorId);
                            $this->orders->transition($effectiveTenantId, (string) $orderRow->id, 'packing', $actorId);
                        } elseif ($previousStatus === 'accepted') {
                            $this->orders->transition($effectiveTenantId, (string) $orderRow->id, 'packing', $actorId);
                        }
                        $targetReady = $orderRow->fulfillment === 'pickup' ? 'ready_for_pickup' : 'ready';
                        $this->orders->transition($effectiveTenantId, (string) $orderRow->id, $targetReady, $actorId);
                        $nextOrderStatus = $targetReady;
                        if ($targetReady === 'ready') {
                            $finalPackingStatus = 'completed';
                        }
                    } elseif ($nextStatus === 'collected' && $orderRow->fulfillment === 'pickup' && in_array($previousStatus, ['ready', 'ready_for_pickup'], true)) {
                        $this->orders->transition($effectiveTenantId, (string) $orderRow->id, 'picked_up', $actorId);
                        $nextOrderStatus = 'picked_up';
                    } else {
                        DB::table('orders')->where('id', $orderRow->id)->update([
                            'packing_status' => $nextStatus,
                            'updated_at' => now(),
                        ]);
                    }
                } catch (RuntimeException $e) {
                    return ApiResponse::error(
                        $e->getMessage(),
                        $e->getMessage() === 'conflict.insufficient_stock'
                            ? 'Not enough stock is available for this order.'
                            : 'That packing status transition is not allowed.',
                        409,
                    );
                }

                return ApiResponse::ok([
                    'id' => $sale,
                    'packing_status' => $finalPackingStatus,
                    'status' => $nextOrderStatus,
                ]);
            }

            return ApiResponse::error('resource.not_found', 'Counter sale not found.', 404);
        }

        return ApiResponse::ok(['id' => $sale, 'packing_status' => $nextStatus]);
    }

    public function transition(Request $request, string $order): JsonResponse
    {
        $data = $request->validate([
            'to' => ['required', 'string'],
            'otp' => ['nullable', 'string', 'max:8'],
            'reason' => ['nullable', 'string', 'max:160'],
        ]);
        $tenantId = $this->resolveTenantId($request);

        $orderRow = $this->findAccessibleOrder($tenantId, $order, false);
        if ($orderRow) {
            if ($denied = $this->assertOrderAccessible($request, $orderRow, $tenantId)) {
                return $denied;
            }
        }
        $effectiveTenantId = $orderRow ? (string) $orderRow->tenant_id : $tenantId;

        try {
            $updated = $this->orders->transition(
                $effectiveTenantId,
                $order,
                $data['to'],
                $request->user()->id,
                $data['otp'] ?? null,
                $data['reason'] ?? null,
            );
        } catch (RuntimeException $e) {
            $status = match ($e->getMessage()) {
                'resource.not_found' => 404,
                'auth.invalid_code' => 401,
                'auth.locked' => 423,
                default => 409,
            };
            $message = match ($e->getMessage()) {
                'conflict.insufficient_stock' => 'Not enough stock is available for this order.',
                'conflict.unpaid_order' => 'Order cannot be accepted or fulfilled until online payment is captured.',
                'resource.not_found' => 'Order not found.',
                'auth.invalid_code' => 'That delivery code is not valid.',
                'auth.locked' => 'Too many attempts. The delivery code is locked.',
                default => 'That status change is not allowed.',
            };

            return ApiResponse::error($e->getMessage(), $message, $status);
        }

        return ApiResponse::ok($updated);
    }

    public function cancelOrder(Request $request, string $order): JsonResponse
    {
        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:160'],
            'comments' => ['nullable', 'string', 'max:500'],
            'refund' => ['sometimes', 'boolean'],
            'target_status' => ['nullable', 'in:cancelled,rejected'],
            'pin' => ['nullable', 'string', 'max:12'],
        ]);
        $tenantId = $this->resolveTenantId($request);

        $orderRow = $this->findAccessibleOrder($tenantId, $order, false);
        if ($orderRow) {
            if ($denied = $this->assertOrderAccessible($request, $orderRow, $tenantId)) {
                return $denied;
            }
        } else {
            $saleRow = DB::table('sales')->where('id', $order)->where('tenant_id', $tenantId)->first(['id', 'store_id']);
            if ($saleRow) {
                $resolver = app(PermissionResolver::class);
                if ($denied = $resolver->assertStoreAllowed($request, (string) $saleRow->store_id, $tenantId)) {
                    return $denied;
                }

                // SEC (F-04): Cancelling a counter Sale via /orders/{id}/cancel MUST enforce pos.void AND Supervisor PIN policy!
                $actor = $request->user();
                if (! $actor || $actor instanceof TerminalDevice) {
                    return ApiResponse::error(
                        'permission.denied',
                        'Counter sales can only be cancelled/voided by staff with pos.void permission.',
                        403,
                        ['required' => ['pos.void']],
                    );
                }
                $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
                $canVoid = $resolver->hasAny(
                    (string) $actor->id,
                    $tenantId,
                    ['pos.void'],
                    (string) $saleRow->store_id,
                    $isImpersonating,
                );
                if (! $canVoid) {
                    return ApiResponse::error(
                        'permission.denied',
                        'Your assigned role does not have permission (pos.void) to cancel or void counter sales.',
                        403,
                        ['required' => ['pos.void']],
                    );
                }

                $storeModel = Store::query()->withoutGlobalScopes()->where('id', $saleRow->store_id)->where('tenant_id', $tenantId)->first();
                if ($storeModel && ($pinDenied = $this->assertPolicyPin($request, $storeModel, 'void'))) {
                    return $pinDenied;
                }
            }
        }
        $effectiveTenantId = $orderRow ? (string) $orderRow->tenant_id : $tenantId;

        try {
            $cancelled = $this->cancellations->handle(
                $effectiveTenantId,
                $order,
                $request->user()?->id,
                $data,
            );
        } catch (RuntimeException $e) {
            $status = match ($e->getMessage()) {
                'resource.not_found' => 404,
                default => 409,
            };
            $message = match ($e->getMessage()) {
                'resource.not_found' => 'Order not found.',
                'conflict.already_cancelled' => 'This order is already cancelled.',
                'conflict.already_completed' => 'Completed orders cannot be cancelled here. Use returns instead.',
                'conflict.returned' => 'Orders with credit note returns cannot be cancelled.',
                default => 'This order could not be cancelled.',
            };

            return ApiResponse::error($e->getMessage(), $message, $status);
        }

        return ApiResponse::ok($cancelled);
    }

    public function show(Request $request, string $order): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = $this->findAccessibleOrder((string) $tenantId, $order, true);

        if ($row) {
            if ($denied = $this->assertOrderAccessible($request, $row, (string) $tenantId)) {
                return $denied;
            }
            $events = DB::table('order_status_events')
                ->where('order_id', $row->id)
                ->orderBy('created_at')
                ->get(['from_status', 'to_status', 'created_at']);

            $orderLineSelect = [
                'order_lines.id',
                'order_lines.store_item_id',
                'order_lines.name_snapshot',
                'order_lines.qty',
                'order_lines.unit_price_paise',
                'store_items.sku',
                'store_items.image',
                'store_items.image_url',
                'store_items.gst_bps',
                'store_items.details',
            ];
            if (Schema::hasColumn('store_items', 'is_returnable')) {
                $orderLineSelect[] = 'store_items.is_returnable';
            }
            if (Schema::hasColumn('store_items', 'return_window_days')) {
                $orderLineSelect[] = 'store_items.return_window_days';
            }
            $orderLines = DB::table('order_lines')
                ->leftJoin('store_items', 'order_lines.store_item_id', '=', 'store_items.id')
                ->where('order_lines.order_id', $row->id)
                ->get($orderLineSelect);

            $deptMap = $this->warehouseRouting->resolveForItems(
                (string) ($row->allocated_store_id ?: $row->store_id),
                $orderLines->pluck('store_item_id')->filter()->map(fn ($v) => (string) $v)->values()->all(),
                (string) ($row->channel ?: 'online'),
            );
            $mappedOrderLines = $orderLines->map(function ($l) use ($deptMap) {
                $dept = ! empty($l->store_item_id) ? ($deptMap[(string) $l->store_item_id] ?? null) : null;
                $details = is_string($l->details)
                    ? json_decode($l->details, true)
                    : (is_array($l->details) ? $l->details : []);

                return [
                    'id' => $l->id,
                    'store_item_id' => $l->store_item_id ?? null,
                    'name' => $l->name_snapshot,
                    'sku' => $l->sku ?? null,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'total_paise' => (int) round($l->qty * $l->unit_price_paise),
                    'gst_bps' => (int) ($l->gst_bps ?? 0),
                    'hsn' => is_array($details) ? ($details['hsn'] ?? null) : null,
                    'image_url' => $l->image_url ?? $l->image ?? null,
                    'is_returnable' => property_exists($l, 'is_returnable') ? (bool) ($l->is_returnable ?? true) : true,
                    'return_window_days' => (property_exists($l, 'return_window_days') && $l->return_window_days !== null)
                        ? (int) $l->return_window_days
                        : null,
                    'department_id' => $dept['department_id'] ?? null,
                    'department_name' => $dept['department_name'] ?? null,
                    'counter_name' => $dept['counter_name'] ?? null,
                    'department_code' => $dept['code'] ?? null,
                ];
            })->values();

            $orderReturns = [];
            if (Schema::hasTable('order_returns')) {
                $rawReturns = DB::table('order_returns as r')
                    ->leftJoin('users as rev', 'rev.id', '=', 'r.reviewed_by')
                    ->leftJoin('users as insp', 'insp.id', '=', 'r.inspected_by')
                    ->where('r.tenant_id', $tenantId)
                    ->where('r.order_id', $row->id)
                    ->orderByDesc('r.created_at')
                    ->orderByDesc('r.id')
                    ->get([
                        'r.*',
                        'rev.name as reviewer_name',
                        'insp.name as inspector_name',
                    ]);

                $retLinesByRet = $rawReturns->isNotEmpty() && Schema::hasTable('order_return_lines')
                    ? DB::table('order_return_lines')->whereIn('order_return_id', $rawReturns->pluck('id'))->get()->groupBy('order_return_id')
                    : collect();

                $orderReturns = $rawReturns->map(function ($r) use ($retLinesByRet): array {
                    $ev = [];
                    if (is_string($r->evidence_urls ?? null) && $r->evidence_urls !== '') {
                        $dec = json_decode($r->evidence_urls, true);
                        if (is_array($dec)) {
                            $ev = array_values(array_filter($dec, static fn ($u) => is_string($u) && trim($u) !== ''));
                        }
                    } elseif (is_array($r->evidence_urls ?? null)) {
                        $ev = array_values(array_filter($r->evidence_urls, static fn ($u) => is_string($u) && trim($u) !== ''));
                    }

                    return [
                        'id' => (string) $r->id,
                        'rma_number' => (string) $r->rma_number,
                        'request_type' => (string) ($r->request_type ?? 'return_refund'),
                        'status' => (string) $r->status,
                        'reason_code' => (string) $r->reason_code,
                        'customer_notes' => $r->customer_notes,
                        'evidence_urls' => $ev,
                        'refund_method' => (string) ($r->refund_method ?? 'original_gateway'),
                        'refund_status' => (string) ($r->refund_status ?? 'pending'),
                        'refund_amount_paise' => (int) ($r->refund_amount_paise ?? 0),
                        'refund_reference' => $r->refund_reference,
                        'credit_note_id' => $r->credit_note_id,
                        'reviewed_by' => $r->reviewed_by,
                        'reviewer_name' => $r->reviewer_name ?? null,
                        'review_notes' => $r->review_notes,
                        'inspected_by' => $r->inspected_by,
                        'inspector_name' => $r->inspector_name ?? null,
                        'inspected_at' => $r->inspected_at,
                        'restocked_at' => $r->restocked_at ?? null,
                        'refunded_at' => $r->refunded_at,
                        'created_at' => $r->created_at,
                        'lines' => ($retLinesByRet->get($r->id) ?? collect())->values()->all(),
                    ];
                })->values()->all();
            }
            $latestReturnRefundMethod = $orderReturns[0]['refund_method'] ?? null;

            $store = DB::table('stores')->where('id', $row->store_id)->first(['id', 'name', 'city', 'address_line', 'gstin', 'location_role', 'settings']);
            $storeSettingsArr = is_string($store?->settings ?? null)
                ? (json_decode((string) $store->settings, true) ?: [])
                : (is_array($store?->settings ?? null) ? $store->settings : []);
            $storePhone = $storeSettingsArr['contact_phone']
                ?? ($storeSettingsArr['online_store']['basics']['contactPhone'] ?? ($storeSettingsArr['tenant']['supportPhone'] ?? null));
            $allocatedStore = ! empty($row->allocated_store_id) && (string) $row->allocated_store_id !== (string) $row->store_id
                ? DB::table('stores')->where('id', $row->allocated_store_id)->first(['id', 'name', 'location_role'])
                : $store;
            $allocatedRawRole = strtolower(trim((string) ($allocatedStore?->location_role ?? 'store')));
            $allocatedStoreRole = in_array($allocatedRawRole, ['warehouse', 'dark_store'], true) ? 'warehouse' : 'store';
            $routingDecisionLog = property_exists($row, 'routing_decision_log') && $row->routing_decision_log !== null
                ? (is_string($row->routing_decision_log) ? json_decode($row->routing_decision_log, true) : (array) $row->routing_decision_log)
                : null;
            $address = $row->address_snapshot ? (is_string($row->address_snapshot) ? json_decode($row->address_snapshot, true) : (array) $row->address_snapshot) : [];
            $lat = $row->latitude ?? ($address['latitude'] ?? null);
            $lng = $row->longitude ?? ($address['longitude'] ?? null);
            $liveLoc = $row->live_location_url ?? ($address['live_location_url'] ?? ($lat && $lng ? "https://www.google.com/maps?q={$lat},{$lng}" : null));

            $deliveryRow = DB::table('deliveries')->where('order_id', $row->id)->first();
            $driverMeta = DriverTelemetryResolver::forOrder($row);
            $rawToken = isset($row->token_number) && $row->token_number !== null ? (int) $row->token_number : null;
            $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $row->number);
            $orderFulfillments = [];
            if (Schema::hasTable('order_fulfillments')) {
                $orderFulfillments = DB::table('order_fulfillments')
                    ->leftJoin('stores', 'stores.id', '=', 'order_fulfillments.store_id')
                    ->where('order_fulfillments.order_id', $row->id)
                    ->orderBy('order_fulfillments.leg_index')
                    ->get([
                        'order_fulfillments.id',
                        'order_fulfillments.store_id',
                        'order_fulfillments.fulfillment_number',
                        'order_fulfillments.leg_index',
                        'order_fulfillments.status',
                        'order_fulfillments.subtotal_paise',
                        'order_fulfillments.tax_paise',
                        'order_fulfillments.total_paise',
                        'order_fulfillments.distance_km',
                        'order_fulfillments.eta_minutes',
                        'order_fulfillments.printed_at',
                        'stores.name as store_name',
                        'stores.location_role as store_role',
                    ])
                    ->map(static fn ($f) => [
                        'id' => (string) $f->id,
                        'store_id' => (string) $f->store_id,
                        'store_name' => $f->store_name,
                        'store_role' => $f->store_role,
                        'fulfillment_number' => (string) $f->fulfillment_number,
                        'leg_index' => (int) $f->leg_index,
                        'status' => (string) $f->status,
                        'subtotal_paise' => (int) $f->subtotal_paise,
                        'tax_paise' => (int) $f->tax_paise,
                        'total_paise' => (int) $f->total_paise,
                        'distance_km' => $f->distance_km !== null ? (float) $f->distance_km : null,
                        'eta_minutes' => $f->eta_minutes !== null ? (int) $f->eta_minutes : null,
                        'printed_at' => $f->printed_at,
                    ])
                    ->values()
                    ->all();
            }

            $linkedSale = ! empty($row->sale_id)
                ? DB::table('sales')->where('id', $row->sale_id)->first([
                    'cgst_paise',
                    'sgst_paise',
                    'igst_paise',
                    'cess_paise',
                    'round_off_paise',
                ])
                : null;
            $resolvedCgstPaise = $linkedSale ? (int) ($linkedSale->cgst_paise ?? 0) : (int) ($address['cgst_paise'] ?? ($row->cgst_paise ?? 0));
            $resolvedSgstPaise = $linkedSale ? (int) ($linkedSale->sgst_paise ?? 0) : (int) ($address['sgst_paise'] ?? ($row->sgst_paise ?? 0));
            $resolvedIgstPaise = $linkedSale ? (int) ($linkedSale->igst_paise ?? 0) : (int) ($address['igst_paise'] ?? ($row->igst_paise ?? 0));
            $resolvedCessPaise = $linkedSale ? (int) ($linkedSale->cess_paise ?? 0) : (int) ($address['cess_paise'] ?? ($row->cess_paise ?? 0));
            $resolvedRoundOffPaise = $linkedSale ? (int) ($linkedSale->round_off_paise ?? 0) : (int) ($row->round_off_paise ?? 0);
            $resolvedPackagingFeePaise = (int) ($address['packaging_fee_paise'] ?? 0);
            $resolvedStoreAddress = $store ? trim(($store->address_line ?? '').', '.($store->city ?? ''), ', ') : null;

            return ApiResponse::ok([
                'id' => $row->id,
                'number' => $row->number,
                'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
                'token_display' => $tokenDisplay,
                'status' => $row->status,
                'packing_status' => $row->packing_status ?? (in_array($row->status, ['packing', 'ready', 'ready_for_pickup', 'out_for_delivery', 'delivered', 'picked_up']) ? ($row->status === 'packing' ? 'packing' : 'completed') : 'new'),
                'channel' => $row->channel ?: 'online',
                'fulfillment' => $row->fulfillment,
                'customer_name' => $row->customer_name ?: 'Online Customer',
                'customer_phone' => $row->customer_phone ?? ($address['phone'] ?? null),
                'customer_email' => $row->customer_email ?? ($address['email'] ?? null),
                'customer_auth_mode' => $address['customer_auth_mode'] ?? 'guest',
                'payment_method' => $row->payment_method ?? 'cod',
                'payment_status' => $row->payment_status ?? 'unpaid',
                'payment_submethod' => $address['payment_submethod'] ?? null,
                'upi_utr' => $address['upi_utr'] ?? null,
                'subtotal_paise' => (int) ($row->subtotal_paise ?? $row->total_paise),
                'discount_paise' => (int) ($row->discount_paise ?? 0),
                'delivery_fee_paise' => (int) ($row->delivery_fee_paise ?? 0),
                'packaging_fee_paise' => $resolvedPackagingFeePaise,
                'tip_paise' => (int) ($row->tip_paise ?? 0),
                'cgst_paise' => $resolvedCgstPaise,
                'sgst_paise' => $resolvedSgstPaise,
                'igst_paise' => $resolvedIgstPaise,
                'cess_paise' => $resolvedCessPaise,
                'round_off_paise' => $resolvedRoundOffPaise,
                'total_paise' => (int) $row->total_paise,
                'sale_id' => $row->sale_id,
                'pickup_qr' => $row->pickup_qr ?? null,
                'order_notes' => $row->order_notes ?? ($address['special_instructions'] ?? null),
                'delivery_status' => $driverMeta['delivery_status'],
                'delivery_staff_id' => $row->delivery_staff_id ?? null,
                'delivery_staff_name' => $driverMeta['delivery_staff_name'],
                'delivery_staff_phone' => $driverMeta['delivery_staff_phone'],
                'delivery_vehicle_type' => $driverMeta['delivery_vehicle_type'],
                'delivery_vehicle_number' => $driverMeta['delivery_vehicle_number'],
                'delivery_staff_vehicle_type' => $driverMeta['delivery_vehicle_type'],
                'delivery_staff_vehicle_number' => $driverMeta['delivery_vehicle_number'],
                'driver_lat' => $driverMeta['driver_lat'],
                'driver_lng' => $driverMeta['driver_lng'],
                'has_delivery_otp' => ! empty($deliveryRow?->otp_hash),
                'address' => $address['address'] ?? ($address['address_line'] ?? null),
                'city' => $address['city'] ?? null,
                'pincode' => $address['pincode'] ?? null,
                'landmark' => $address['landmark'] ?? null,
                'delivery_slot' => $address['delivery_slot'] ?? null,
                'delivery_promise_mode' => $row->delivery_promise_mode ?? 'minutes',
                'estimated_delivery_start_date' => $row->estimated_delivery_start_date ?? null,
                'estimated_delivery_date' => $row->estimated_delivery_date ?? null,
                'estimated_delivery_label' => $row->estimated_delivery_label ?? ($address['estimated_delivery_label'] ?? null),
                'estimated_delivery_note' => $row->estimated_delivery_note ?? null,
                'estimated_delivery_updated_at' => $row->estimated_delivery_updated_at ?? null,
                'coupon_code' => $row->coupon_code ?? ($address['coupon_code'] ?? null),
                'address_snapshot' => $address,
                'cancel_reason' => $row->cancel_reason ?? null,
                'cancel_comments' => $row->cancel_comments ?? null,
                'cancelled_at' => $row->cancelled_at ?? null,
                'refund_status' => $row->refund_status ?? 'none',
                'refund_method' => $latestReturnRefundMethod,
                'refunded_paise' => (int) ($row->refunded_paise ?? 0),
                'refunded_at' => $row->refunded_at ?? null,
                'delivered_at' => $row->delivered_at ?? null,
                'returns' => $orderReturns,
                'latitude' => $lat,
                'longitude' => $lng,
                'live_location_url' => $liveLoc,
                'store_id' => $row->store_id,
                'allocated_store_id' => $row->allocated_store_id ?? null,
                'allocated_store_name' => $allocatedStore?->name ?? null,
                'allocated_store_role' => $allocatedStoreRole,
                'routing_decision_log' => $routingDecisionLog,
                'is_split_order' => (bool) ($row->is_split_order ?? ($orderFulfillments !== [] && count($orderFulfillments) > 1)),
                'fulfillment_count' => (int) ($row->fulfillment_count ?? max(1, count($orderFulfillments))),
                'fulfillments' => $orderFulfillments,
                'store_name' => $store?->name ?? 'Default Store',
                'store_address' => $resolvedStoreAddress,
                'store_phone' => $storePhone,
                'store_gstin' => $store?->gstin ?? null,
                'store' => $store ? [
                    'id' => (string) $store->id,
                    'name' => $store->name ?? 'Default Store',
                    'address' => $resolvedStoreAddress,
                    'city' => $store->city ?? null,
                    'phone' => $storePhone,
                    'gstin' => $store->gstin ?? null,
                ] : null,
                'items_count' => (float) $orderLines->sum('qty'),
                'lines' => $mappedOrderLines,
                'departments' => $this->distinctDepartmentsFromLines($mappedOrderLines),
                'timeline' => $events,
                'created_at' => $row->created_at,
                'updated_at' => $row->updated_at,
            ]);
        }

        // Check if $order is a counter sale
        $sale = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->where(function ($q) use ($order) {
                if (Str::isUuid($order)) {
                    $q->where('sales.id', $order)->orWhere('sales.number', $order);
                } else {
                    $q->where('sales.number', $order);
                }
            })
            ->first([
                'sales.*',
                DB::raw("coalesce(customers.name, 'Walk-in Customer') as customer_name"),
                'customers.phone_e164 as customer_phone',
                'customers.email as customer_email',
            ]);

        if (! $sale) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $sale->store_id, (string) $tenantId)) {
            return $denied;
        }

        $saleLines = DB::table('sale_lines')
            ->leftJoin('store_items', 'sale_lines.store_item_id', '=', 'store_items.id')
            ->where('sale_lines.sale_id', $sale->id)
            ->get([
                'sale_lines.id',
                'sale_lines.store_item_id',
                'sale_lines.description_snapshot',
                'sale_lines.hsn_snapshot',
                'sale_lines.qty',
                'sale_lines.unit_price_paise',
                'sale_lines.discount_paise',
                'sale_lines.taxable_paise',
                'sale_lines.cgst_paise',
                'sale_lines.sgst_paise',
                'sale_lines.line_total_paise',
                'sale_lines.serial',
                'store_items.sku',
                'store_items.image_url',
            ]);

        $salePayments = DB::table('sale_payments')
            ->where('sale_id', $sale->id)
            ->get(['method', 'amount_paise', 'change_paise', 'created_at']);

        $paidPaise = (int) $salePayments->where('method', '!=', 'khata')->sum(fn ($p) => (int) $p->amount_paise - (int) $p->change_paise);
        $method = $salePayments->pluck('method')->unique()->implode(', ') ?: 'cash';
        $paymentStatus = ($sale->refund_status ?? 'none') === 'refunded'
            ? 'refunded'
            : ($sale->status === 'voided' ? 'voided' : ($paidPaise >= (int) $sale->total_paise ? 'paid' : ($paidPaise > 0 ? 'partial' : 'due')));
        $store = DB::table('stores')->where('id', $sale->store_id)->first(['name', 'city', 'address_line', 'gstin', 'settings']);
        $saleStoreSettings = is_string($store?->settings ?? null)
            ? (json_decode((string) $store->settings, true) ?: [])
            : (is_array($store?->settings ?? null) ? $store->settings : []);
        $saleStorePhone = $saleStoreSettings['contact_phone']
            ?? ($saleStoreSettings['online_store']['basics']['contactPhone'] ?? ($saleStoreSettings['tenant']['supportPhone'] ?? null));
        $rawSaleToken = isset($sale->token_number) && $sale->token_number !== null ? (int) $sale->token_number : null;
        $saleTokenDisplay = OrderNumberGenerator::formatToken($rawSaleToken, $sale->number);

        $saleDeptMap = $this->warehouseRouting->resolveForItems(
            (string) $sale->store_id,
            $saleLines->pluck('store_item_id')->filter()->map(fn ($v) => (string) $v)->values()->all(),
            'pos',
        );
        $mappedSaleLines = $saleLines->map(function ($l) use ($saleDeptMap) {
            $dept = ! empty($l->store_item_id) ? ($saleDeptMap[(string) $l->store_item_id] ?? null) : null;

            return [
                'id' => $l->id,
                'store_item_id' => $l->store_item_id ?? null,
                'name' => $l->description_snapshot,
                'sku' => $l->sku ?? null,
                'hsn' => $l->hsn_snapshot ?? null,
                'qty' => (float) $l->qty,
                'unit_price_paise' => (int) $l->unit_price_paise,
                'discount_paise' => (int) ($l->discount_paise ?? 0),
                'taxable_paise' => (int) ($l->taxable_paise ?? 0),
                'cgst_paise' => (int) ($l->cgst_paise ?? 0),
                'sgst_paise' => (int) ($l->sgst_paise ?? 0),
                'total_paise' => (int) $l->line_total_paise,
                'serial' => $l->serial ?? null,
                'image_url' => $l->image_url ?? null,
                'department_id' => $dept['department_id'] ?? null,
                'department_name' => $dept['department_name'] ?? null,
                'counter_name' => $dept['counter_name'] ?? null,
                'department_code' => $dept['code'] ?? null,
            ];
        })->values();

        return ApiResponse::ok([
            'id' => $sale->id,
            'number' => $sale->number,
            'token_number' => $rawSaleToken ?? (int) ltrim($saleTokenDisplay, '0'),
            'token_display' => $saleTokenDisplay,
            'status' => $sale->status,
            'packing_status' => $sale->packing_status ?: 'new',
            'channel' => 'counter',
            'fulfillment' => 'counter',
            'customer_name' => $sale->customer_name,
            'customer_phone' => $sale->customer_phone,
            'customer_email' => $sale->customer_email,
            'payment_method' => $method,
            'payment_status' => $paymentStatus,
            'subtotal_paise' => (int) ($sale->subtotal_paise ?? $sale->total_paise),
            'discount_paise' => (int) ($sale->discount_paise ?? 0),
            'delivery_fee_paise' => 0,
            'cgst_paise' => (int) ($sale->cgst_paise ?? 0),
            'sgst_paise' => (int) ($sale->sgst_paise ?? 0),
            'igst_paise' => (int) ($sale->igst_paise ?? 0),
            'round_off_paise' => (int) ($sale->round_off_paise ?? 0),
            'total_paise' => (int) $sale->total_paise,
            'paid_paise' => $paidPaise,
            'due_paise' => max(0, (int) $sale->total_paise - $paidPaise),
            'payments' => $salePayments->map(fn ($p) => [
                'method' => $p->method,
                'amount_paise' => (int) $p->amount_paise,
                'change_paise' => (int) $p->change_paise,
                'created_at' => $p->created_at,
            ])->values(),
            'store_id' => $sale->store_id,
            'store_name' => $store?->name ?? 'POS Counter',
            'store_address' => $store ? trim(($store->address_line ?? '').', '.($store->city ?? ''), ', ') : null,
            'store_phone' => $saleStorePhone,
            'store_gstin' => $store?->gstin ?? null,
            'items_count' => (float) $saleLines->sum('qty'),
            'lines' => $mappedSaleLines,
            'departments' => $this->distinctDepartmentsFromLines($mappedSaleLines),
            'cancel_reason' => $sale->cancel_reason ?? null,
            'cancel_comments' => $sale->cancel_comments ?? null,
            'cancelled_at' => $sale->cancelled_at ?? null,
            'refund_status' => $sale->refund_status ?? 'none',
            'refunded_paise' => (int) ($sale->refunded_paise ?? 0),
            'refunded_at' => $sale->refunded_at ?? null,
            'timeline' => [
                ['from_status' => null, 'to_status' => $sale->status, 'created_at' => $sale->created_at],
            ],
            'created_at' => $sale->created_at,
            'updated_at' => $sale->updated_at,
        ]);
    }

    public function track(Request $request): JsonResponse
    {
        $data = $request->validate([
            'number' => ['required_without:order_number', 'nullable', 'string'],
            'order_number' => ['required_without:number', 'nullable', 'string'],
            'phone' => ['nullable', 'string'],
            'tracking_token' => ['nullable', 'string', 'max:128'],
            'token' => ['nullable', 'string', 'max:128'],
            'store_slug' => ['nullable', 'string', 'max:120'],
        ]);

        $orderRef = trim((string) ($data['number'] ?? $data['order_number'] ?? ''));
        $presentedToken = trim((string) ($data['tracking_token'] ?? ($data['token'] ?? $request->header('X-Order-Tracking-Token', ''))));
        $storeSlug = trim((string) ($data['store_slug'] ?? ''));

        $rawPhoneInput = trim((string) ($data['phone'] ?? ''));
        $phoneFailKey = 'public_order_track_phone_fail:'.hash('sha256', strtolower($orderRef).'|'.(string) $request->ip());
        if ($rawPhoneInput !== '' && RateLimiter::tooManyAttempts($phoneFailKey, 10)) {
            return ApiResponse::error(
                'rate_limit.exceeded',
                'Too many phone verification attempts for this order. Please wait a few minutes and try again.',
                429
            );
        }

        $phoneProvided = false;
        $candidates = app(TenantContext::class)->withoutTenantScope(function () use ($data, $orderRef, &$phoneProvided) {
            $query = DB::table('orders')->where(function ($q) use ($orderRef) {
                $q->where('number', $orderRef);
                if (Str::isUuid($orderRef)) {
                    $q->orWhere('id', $orderRef);
                }
            });

            if (! empty($data['phone'])) {
                $cleaned = preg_replace('/\D/', '', $data['phone']);
                $tenDigits = substr($cleaned, -10);
                if (strlen($tenDigits) === 10) {
                    $phoneProvided = true;
                    $query->where(function ($q) use ($data, $tenDigits) {
                        $q->where('customer_phone', $data['phone'])
                            ->orWhere('customer_phone', 'LIKE', "%{$tenDigits}");
                    });
                }
            }

            return $query->orderByDesc('created_at')->limit(25)->get();
        });

        if ($candidates->isEmpty()) {
            if ($rawPhoneInput !== '') {
                RateLimiter::hit($phoneFailKey, 900);
            }

            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        if ($phoneProvided) {
            RateLimiter::clear($phoneFailKey);
        }

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $row = null;

        // 1. Disambiguate multi-tenant order numbers by valid tracking_token
        if ($presentedToken !== '') {
            foreach ($candidates as $cand) {
                if (
                    $customerAuth->verifyOrderTrackingToken((string) $cand->id, (string) $cand->tenant_id, $presentedToken)
                    || hash_equals(InvoicePdfController::trackingTokenForOrder((string) $cand->id, (string) $cand->number), $presentedToken)
                ) {
                    $row = $cand;
                    break;
                }
            }
        }

        // 2. Disambiguate by store_slug if supplied
        if (! $row && $storeSlug !== '') {
            $targetStore = Store::resolvePublic($storeSlug);
            if ($targetStore) {
                $row = $candidates->first(static fn ($c): bool => (string) $c->store_id === (string) $targetStore->id);
            }
        }

        // 3. Disambiguate by authenticated storefront/global shopper session when multiple tenants share an order number
        if (! $row && $candidates->count() > 1 && $customerAuth->extractRawToken($request) !== null) {
            foreach ($candidates as $cand) {
                $candAuth = $customerAuth->resolveForTenant($request, (string) $cand->tenant_id, (string) $cand->store_id);
                if (! $candAuth) {
                    continue;
                }
                $candAuthPhone10 = $customerAuth->normalizePhone10((string) ($candAuth['customer']->phone_e164 ?? ''));
                $candOrderPhone10 = $customerAuth->normalizePhone10((string) ($cand->customer_phone ?? ''));
                $matchesCustomer = (! empty($cand->customer_id) && (string) $cand->customer_id === (string) $candAuth['customer']->id)
                    || (strlen($candAuthPhone10) === 10 && $candOrderPhone10 !== '' && $candAuthPhone10 === $candOrderPhone10);
                if ($matchesCustomer) {
                    $row = $cand;
                    break;
                }
            }
        }

        // 4. Fallback to most recent matching order
        $row ??= $candidates->first();

        app(TenantContext::class)->setTenantId((string) $row->tenant_id);

        $resolvedAuth = $customerAuth->resolveForTenant($request, (string) $row->tenant_id, (string) $row->store_id);
        $tokenVerified = $presentedToken !== ''
            && (
                $customerAuth->verifyOrderTrackingToken((string) $row->id, (string) $row->tenant_id, $presentedToken)
                || hash_equals(InvoicePdfController::trackingTokenForOrder((string) $row->id, (string) $row->number), $presentedToken)
            );
        $authCustomerPhone10 = $resolvedAuth
            ? $customerAuth->normalizePhone10((string) ($resolvedAuth['customer']->phone_e164 ?? ''))
            : '';
        $orderPhone10 = $customerAuth->normalizePhone10((string) ($row->customer_phone ?? ''));
        $sessionPhoneMatches = strlen($authCustomerPhone10) === 10 && $orderPhone10 !== '' && $authCustomerPhone10 === $orderPhone10;
        $sessionVerified = $resolvedAuth
            && (string) $resolvedAuth['session']->tenant_id === (string) $row->tenant_id
            && (
                (! empty($row->customer_id) && (string) $row->customer_id === (string) $resolvedAuth['customer']->id)
                || $sessionPhoneMatches
            );
        $strongVerified = $tokenVerified || $sessionVerified;
        $piiUnlocked = $phoneProvided || $strongVerified;
        $isTerminalOrder = in_array((string) $row->status, ['delivered', 'cancelled', 'rejected', 'voided'], true);

        $events = DB::table('order_status_events')
            ->where('order_id', $row->id)
            ->orderBy('created_at')
            ->get(['from_status', 'to_status', 'created_at']);

        // CRIT-06: Never query or expose purchased line items on unverified bare order-number lookups
        $lines = $piiUnlocked
            ? DB::table('order_lines')
                ->leftJoin('store_items', 'order_lines.store_item_id', '=', 'store_items.id')
                ->where('order_lines.order_id', $row->id)
                ->get([
                    'order_lines.id',
                    'order_lines.store_item_id',
                    'order_lines.name_snapshot',
                    'order_lines.qty',
                    'order_lines.unit_price_paise',
                    'order_lines.pick_result',
                    'order_lines.substitute_item_id',
                    'order_lines.substitution_decision',
                    'store_items.image',
                    'store_items.image_url',
                    'store_items.details',
                ])
            : collect();

        $store = DB::table('stores')->where('id', $row->store_id)->first();
        $storeSettings = $store && $store->settings ? (is_string($store->settings) ? json_decode($store->settings, true) : (array) $store->settings) : [];
        $onlineSettings = $storeSettings['online_store'] ?? ($storeSettings['online_store_settings'] ?? []);
        $showLiveMap = (bool) (TenantSettings::forTenant((string) $row->tenant_id)['show_tracking_live_map'] ?? true);
        // CRIT-06: Never expose raw Google Maps API key on unauthenticated/unverified order-number lookups
        $mapsKey = ($piiUnlocked && $showLiveMap) ? PlatformConfig::mapsKey() : null;
        $storeLat = $store?->lat ?: ($onlineSettings['contact']['storeLatitude'] ?? null);
        $storeLng = $store?->lng ?: ($onlineSettings['contact']['storeLongitude'] ?? null);

        $addressData = $row->address_snapshot ? (is_string($row->address_snapshot) ? json_decode($row->address_snapshot, true) : (array) $row->address_snapshot) : [];
        $custLat = $row->latitude ?? ($addressData['latitude'] ?? null);
        $custLng = $row->longitude ?? ($addressData['longitude'] ?? null);
        $liveLocUrl = $row->live_location_url ?? ($addressData['live_location_url'] ?? ($custLat && $custLng ? "https://www.google.com/maps?q={$custLat},{$custLng}" : null));

        $driverMeta = DriverTelemetryResolver::forOrder($row);
        $staffName = $driverMeta['delivery_staff_name'];
        $staffPhone = $driverMeta['delivery_staff_phone'];

        // SEC (F-35): Never expose raw delivery OTP from bare phone/order-number lookup — require signed tracking token or authenticated session!
        $deliveryOtpHint = null;
        if ($strongVerified && ($row->fulfillment ?? '') === 'delivery' && ! $isTerminalOrder) {
            $deliveryRow = Schema::hasTable('deliveries') ? DB::table('deliveries')->where('order_id', $row->id)->first() : null;
            if ($deliveryRow && ! empty($deliveryRow->otp_hash)) {
                $encryptedOtp = Cache::get("delivery_otp:{$row->id}");
                if ((! is_string($encryptedOtp) || $encryptedOtp === '') && property_exists($deliveryRow, 'otp_encrypted') && is_string($deliveryRow->otp_encrypted) && $deliveryRow->otp_encrypted !== '') {
                    $encryptedOtp = $deliveryRow->otp_encrypted;
                }
                if (is_string($encryptedOtp) && $encryptedOtp !== '') {
                    try {
                        $plainOtp = Crypt::decryptString($encryptedOtp);
                        if ($plainOtp !== '' && hash_equals((string) $deliveryRow->otp_hash, hash_hmac('sha256', $plainOtp, (string) config('app.key')))) {
                            $deliveryOtpHint = $plainOtp;
                        }
                    } catch (\Throwable) {
                        $deliveryOtpHint = null;
                    }
                }
            }
        }

        $rawTrackToken = isset($row->token_number) && $row->token_number !== null ? (int) $row->token_number : null;
        $trackTokenDisplay = OrderNumberGenerator::formatToken($rawTrackToken, $row->number);

        $deliveryRating = $piiUnlocked
            ? (OrderFeedbackResolver::forOrderIds([(string) $row->id], (string) $row->tenant_id)[(string) $row->id] ?? null)
            : null;

        $resolvedStoreSlug = (string) ($store?->public_slug ?? ($store?->slug ?? 'bangalore'));
        $invoiceUrl = $strongVerified
            ? "/api/v1/public/stores/{$resolvedStoreSlug}/orders/{$row->id}/invoice-pdf?tracking_token=".InvoicePdfController::trackingTokenForOrder((string) $row->id, (string) $row->number)
            : null;
        $timelineFormatted = $events->map(static fn ($ev): array => [
            'from_status' => $ev->from_status,
            'to_status' => $ev->to_status,
            'created_at' => ! empty($ev->created_at)
                ? Carbon::parse((string) $ev->created_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                : null,
        ])->values();

        return ApiResponse::ok([
            // SEC-04 & CRIT-06: Strictly redact all PII, phone digits, line items, driver identity & Maps key unless verified
            'id' => $piiUnlocked ? $row->id : null,
            'verified' => $piiUnlocked,
            'number' => $row->number,
            'token_number' => $rawTrackToken ?? (int) ltrim($trackTokenDisplay, '0'),
            'token_display' => $trackTokenDisplay,
            'status' => $row->status,
            'fulfillment' => $row->fulfillment,
            'customer_name' => $piiUnlocked ? $row->customer_name : null,
            'customer_phone' => $piiUnlocked ? $row->customer_phone : null,
            'address_snapshot' => $piiUnlocked ? $addressData : null,
            'subtotal_paise' => $piiUnlocked ? (int) $row->subtotal_paise : null,
            'delivery_fee_paise' => $piiUnlocked ? (int) $row->delivery_fee_paise : null,
            'tip_paise' => $piiUnlocked ? (int) ($row->tip_paise ?? 0) : null,
            'discount_paise' => $piiUnlocked ? (int) ($row->discount_paise ?? 0) : null,
            'total_paise' => $piiUnlocked ? (int) $row->total_paise : null,
            'payment_status' => $piiUnlocked ? $row->payment_status : null,
            'payment_method' => $piiUnlocked ? ($row->payment_method ?? 'cod') : null,
            'delivery_promise_mode' => $row->delivery_promise_mode ?? 'minutes',
            'estimated_delivery_start_date' => $row->estimated_delivery_start_date ?? null,
            'estimated_delivery_date' => $row->estimated_delivery_date ?? null,
            'estimated_delivery_label' => $row->estimated_delivery_label ?? ($addressData['estimated_delivery_label'] ?? null),
            'estimated_delivery_note' => $piiUnlocked ? ($row->estimated_delivery_note ?? null) : null,
            'pickup_qr' => $strongVerified ? ($row->pickup_qr ?: ('SELFX-ORD-'.$row->number)) : null,
            'invoice_url' => $invoiceUrl,
            'qr_validated_at' => ! empty($row->qr_validated_at)
                ? Carbon::parse((string) $row->qr_validated_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                : null,
            'created_at' => ! empty($row->created_at)
                ? Carbon::parse((string) $row->created_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                : null,
            'latitude' => ($piiUnlocked && $custLat) ? (float) $custLat : null,
            'longitude' => ($piiUnlocked && $custLng) ? (float) $custLng : null,
            'live_location_url' => $piiUnlocked ? $liveLocUrl : null,
            'delivery_staff_id' => $strongVerified ? ($row->delivery_staff_id ?? null) : null,
            'delivery_staff_name' => $piiUnlocked ? $staffName : null,
            'delivery_staff_phone' => $strongVerified ? $staffPhone : null,
            'masked_calling_enabled' => $piiUnlocked ? (bool) ($driverMeta['masked_calling_enabled'] ?? false) : false,
            'can_call_driver' => ($strongVerified || ($piiUnlocked && (bool) ($driverMeta['masked_calling_enabled'] ?? false)))
                ? (bool) ($driverMeta['can_call_driver'] ?? false)
                : false,
            'brand_caller_id' => $piiUnlocked ? ($driverMeta['brand_caller_id'] ?? null) : null,
            'delivery_vehicle_type' => $strongVerified ? $driverMeta['delivery_vehicle_type'] : null,
            'delivery_vehicle_number' => $strongVerified ? $driverMeta['delivery_vehicle_number'] : null,
            'driver_lat' => ($strongVerified && ! $isTerminalOrder) ? $driverMeta['driver_lat'] : null,
            'driver_lng' => ($strongVerified && ! $isTerminalOrder) ? $driverMeta['driver_lng'] : null,
            'delivery_otp_hint' => $deliveryOtpHint,
            'delivery_status' => $driverMeta['delivery_status'],
            'delivery_rating' => $deliveryRating,
            'store' => [
                'name' => $store?->name ?? 'Retail Store',
                'slug' => $resolvedStoreSlug,
                'phone' => $store?->phone ?? null,
                'address' => $store?->address_line ?? ($store?->address ?? null),
                'city' => $store?->city ?? null,
                'lat' => ($piiUnlocked && $storeLat) ? (float) $storeLat : null,
                'lng' => ($piiUnlocked && $storeLng) ? (float) $storeLng : null,
                'show_live_map' => $piiUnlocked ? $showLiveMap : false,
                'google_maps_api_key' => ($piiUnlocked && $showLiveMap) ? $mapsKey : null,
            ],
            'lines' => $piiUnlocked
                ? $lines->map(function ($l) {
                    $rawDetails = ! empty($l->details) ? (is_string($l->details) ? json_decode($l->details, true) : (array) $l->details) : [];
                    $img = $l->image_url ?: ($l->image ?: ($rawDetails['images'][0] ?? ($rawDetails['image'] ?? null)));

                    return [
                        'id' => $l->id,
                        'store_item_id' => $l->store_item_id,
                        'name' => $l->name_snapshot,
                        'qty' => (float) $l->qty,
                        'unit_price_paise' => (int) $l->unit_price_paise,
                        'total_paise' => (int) ($l->qty * $l->unit_price_paise),
                        'image_url' => $img,
                        'pick_result' => $l->pick_result ?? null,
                        'substitute_item_id' => $l->substitute_item_id ?? null,
                        'substitution_decision' => $l->substitution_decision ?? null,
                    ];
                })->values()
                : [],
            'timeline' => $timelineFormatted,
        ]);
    }

    public function customerOrders(Request $request): JsonResponse
    {
        $customerAuth = app(StorefrontCustomerAuthService::class);
        $slug = trim((string) ($request->query('store_slug') ?: $request->query('slug') ?: ''));
        $storeContext = $slug !== '' ? Store::resolvePublic($slug) : null;
        $resolved = $customerAuth->resolve($request, $storeContext);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your orders.', 401);
        }

        $customer = $resolved['customer'];
        $tenantId = (string) $resolved['session']->tenant_id;
        $tenDigits = $customerAuth->normalizePhone10((string) ($customer->phone_e164 ?? ''));

        $orders = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($customer, $tenDigits): void {
                if (Schema::hasColumn('orders', 'customer_id')) {
                    $q->where('customer_id', $customer->id);
                    if (strlen($tenDigits) === 10) {
                        $q->orWhere(function ($q2) use ($tenDigits): void {
                            $q2->whereNull('customer_id')
                                ->where(function ($q3) use ($tenDigits): void {
                                    $q3->where('customer_phone', $tenDigits)
                                        ->orWhere('customer_phone', '+91'.$tenDigits)
                                        ->orWhere('customer_phone', '91'.$tenDigits);
                                });
                        });
                    }
                } elseif (strlen($tenDigits) === 10) {
                    $q->where('customer_phone', $tenDigits)
                        ->orWhere('customer_phone', '+91'.$tenDigits)
                        ->orWhere('customer_phone', '91'.$tenDigits);
                } else {
                    $q->whereRaw('1 = 0');
                }
            })
            ->orderByDesc('created_at')
            ->limit(40)
            ->get();

        $orderIds = $orders->pluck('id');
        $lines = DB::table('order_lines')
            ->leftJoin('store_items', 'order_lines.store_item_id', '=', 'store_items.id')
            ->whereIn('order_lines.order_id', $orderIds)
            ->get([
                'order_lines.order_id',
                'order_lines.store_item_id',
                'order_lines.name_snapshot',
                'order_lines.qty',
                'order_lines.unit_price_paise',
                'store_items.image',
                'store_items.image_url',
                'store_items.details',
            ]);

        $stores = DB::table('stores')->whereIn('id', $orders->pluck('store_id')->merge($orders->pluck('allocated_store_id')->filter())->unique())->get()->keyBy('id');
        $telemetryByOrder = DriverTelemetryResolver::forOrders($orders);
        $ratingsByOrder = OrderFeedbackResolver::forOrderIds($orderIds->map(static fn ($id): string => (string) $id)->all(), $tenantId);

        $result = $orders->map(function ($order) use ($lines, $stores, $telemetryByOrder, $ratingsByOrder) {
            $orderLines = $lines->where('order_id', $order->id)->values();
            $store = $stores->get($order->store_id);
            $driverMeta = $telemetryByOrder[(string) $order->id] ?? null;
            $addressData = $order->address_snapshot ? (is_string($order->address_snapshot) ? json_decode($order->address_snapshot, true) : (array) $order->address_snapshot) : [];
            $custLat = $order->latitude ?? ($addressData['latitude'] ?? null);
            $custLng = $order->longitude ?? ($addressData['longitude'] ?? null);
            $liveLoc = $order->live_location_url ?? ($addressData['live_location_url'] ?? ($custLat && $custLng ? "https://www.google.com/maps?q={$custLat},{$custLng}" : null));

            $mappedLines = $orderLines->map(function ($l) {
                $rawDetails = ! empty($l->details) ? (is_string($l->details) ? json_decode($l->details, true) : (array) $l->details) : [];
                $img = $l->image_url ?: ($l->image ?: ($rawDetails['images'][0] ?? ($rawDetails['image'] ?? null)));

                return [
                    'store_item_id' => $l->store_item_id,
                    'name' => $l->name_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'total_paise' => (int) ($l->qty * $l->unit_price_paise),
                    'image_url' => $img,
                ];
            });

            $orderImg = $mappedLines->first()['image_url'] ?? null;

            $rawToken = isset($order->token_number) && $order->token_number !== null ? (int) $order->token_number : null;
            $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $order->number);

            return [
                'id' => $order->id,
                'store_id' => $order->store_id,
                'allocated_store_id' => $order->allocated_store_id ?? null,
                'allocated_store_name' => ! empty($order->allocated_store_id) ? (($__st = $stores->get($order->allocated_store_id)) ? (is_object($__st) ? ($__st->name ?? null) : (string) $__st) : null) : null,
                'number' => $order->number,
                'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
                'token_display' => $tokenDisplay,
                'packing_status' => in_array($order->status, ['cancelled', 'rejected'], true)
                    ? 'cancelled'
                    : ($order->packing_status ?? ($order->status === 'packing' ? 'packing' : (in_array($order->status, ['ready', 'ready_for_pickup'], true) ? 'ready' : (in_array($order->status, ['picked_up', 'delivered'], true) ? 'completed' : 'new')))),
                'status' => $order->status,
                'fulfillment' => $order->fulfillment,
                'customer_name' => $order->customer_name,
                'total_paise' => (int) $order->total_paise,
                'delivery_fee_paise' => (int) $order->delivery_fee_paise,
                'tip_paise' => (int) ($order->tip_paise ?? 0),
                'discount_paise' => (int) ($order->discount_paise ?? 0),
                'subtotal_paise' => (int) $order->subtotal_paise,
                'payment_status' => $order->payment_status,
                'payment_method' => $order->payment_method ?? 'cod',
                'created_at' => $order->created_at,
                'latitude' => $custLat ? (float) $custLat : null,
                'longitude' => $custLng ? (float) $custLng : null,
                'live_location_url' => $liveLoc,
                'delivery_status' => $driverMeta['delivery_status'] ?? ($order->delivery_status ?? $order->status),
                'delivery_staff_name' => $driverMeta['delivery_staff_name'] ?? ($order->delivery_staff_name ?? null),
                'delivery_staff_phone' => $driverMeta ? $driverMeta['delivery_staff_phone'] : null,
                'masked_calling_enabled' => (bool) ($driverMeta['masked_calling_enabled'] ?? false),
                'can_call_driver' => (bool) ($driverMeta['can_call_driver'] ?? false),
                'brand_caller_id' => $driverMeta['brand_caller_id'] ?? null,
                'delivery_vehicle_type' => $driverMeta['delivery_vehicle_type'] ?? null,
                'delivery_vehicle_number' => $driverMeta['delivery_vehicle_number'] ?? null,
                'driver_lat' => $driverMeta['driver_lat'] ?? null,
                'driver_lng' => $driverMeta['driver_lng'] ?? null,
                'delivery_slot' => $addressData['delivery_slot'] ?? null,
                'upi_utr' => $addressData['upi_utr'] ?? null,
                'payment_submethod' => $addressData['payment_submethod'] ?? null,
                'store_slug' => $store?->public_slug ?? ($store?->slug ?? 'bangalore'),
                'store_name' => $store?->name ?? 'Retail Store',
                'items_count' => $orderLines->count(),
                'image_url' => $orderImg,
                'delivery_rating' => $ratingsByOrder[(string) $order->id] ?? null,
                'lines' => $mappedLines,
            ];
        });

        return ApiResponse::ok($result);
    }

    public function deliveryOrders(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);
        $isWarehouseOnly = $resolver->isWarehouseOnlyScoped($request, $tenantId);
        $hasFulfillingTenant = Schema::hasColumn('orders', 'fulfilling_tenant_id');

        $applyDeliveryScope = static function ($qb) use ($tenantId, $assignedStoreIds, $isWarehouseOnly, $hasFulfillingTenant): void {
            $qb->where(function ($sub) use ($tenantId, $hasFulfillingTenant): void {
                $sub->where('tenant_id', $tenantId);
                if ($hasFulfillingTenant) {
                    $sub->orWhere('fulfilling_tenant_id', $tenantId);
                }
            });
            if ($assignedStoreIds !== null) {
                if ($isWarehouseOnly) {
                    $qb->whereIn('allocated_store_id', $assignedStoreIds);
                } else {
                    $qb->where(function ($sub) use ($assignedStoreIds): void {
                        $sub->whereIn('allocated_store_id', $assignedStoreIds)
                            ->orWhere(function ($fb) use ($assignedStoreIds): void {
                                $fb->whereNull('allocated_store_id')->whereIn('store_id', $assignedStoreIds);
                            });
                    });
                }
            }
        };

        $allTenantOrdersQuery = DB::table('orders');
        $applyDeliveryScope($allTenantOrdersQuery);
        $allTenantOrders = $allTenantOrdersQuery->get(['id', 'status', 'fulfillment', 'delivery_status', 'created_at']);
        $counts = [
            'total' => $allTenantOrders->count(),
            'pending' => $allTenantOrders->filter(function ($o) {
                return (in_array($o->delivery_status, ['unassigned', 'assigned'], true) || ($o->fulfillment === 'pickup' && in_array($o->status, ['placed', 'accepted', 'packing', 'ready'], true)))
                    && ! in_array($o->status, ['awaiting_payment', 'out_for_delivery', 'arrived', 'delivered', 'picked_up', 'rejected', 'cancelled'], true);
            })->count(),
            'active' => $allTenantOrders->filter(function ($o) {
                return in_array($o->delivery_status, ['out_for_delivery', 'arrived'], true)
                    || in_array($o->status, ['out_for_delivery', 'arrived'], true)
                    || ($o->fulfillment === 'pickup' && $o->status === 'ready');
            })->count(),
            'delivered' => $allTenantOrders->filter(function ($o) {
                return $o->delivery_status === 'delivered' || $o->status === 'picked_up';
            })->count(),
        ];

        $fulfillment = $request->query('fulfillment');
        $query = DB::table('orders');
        $applyDeliveryScope($query);
        if ($fulfillment && $fulfillment !== 'all') {
            $query->where('fulfillment', $fulfillment);
        } else {
            // Default to online delivery orders, or all online orders
            $query->whereIn('fulfillment', ['delivery', 'pickup']);
        }
        $query->whereNotIn('status', ['awaiting_payment']);

        $status = $request->query('status');
        if ($status && $status !== 'all') {
            if ($status === 'pending') {
                $query->where(function ($sub) {
                    $sub->whereIn('delivery_status', ['unassigned', 'assigned'])
                        ->orWhere(function ($p) {
                            $p->where('fulfillment', 'pickup')->whereIn('status', ['placed', 'accepted', 'packing', 'ready']);
                        });
                })->whereNotIn('status', ['delivered', 'picked_up', 'rejected', 'cancelled']);
            } elseif ($status === 'active' || $status === 'out_for_delivery') {
                $query->where(function ($sub) {
                    $sub->whereIn('delivery_status', ['out_for_delivery', 'arrived'])
                        ->orWhere('status', 'arrived')
                        ->orWhere(function ($p) {
                            $p->where('fulfillment', 'pickup')->where('status', 'ready');
                        });
                });
            } elseif ($status === 'delivered') {
                $query->where(function ($sub) {
                    $sub->where('delivery_status', 'delivered')
                        ->orWhere('status', 'picked_up');
                });
            } elseif ($status === 'failed') {
                $query->where('delivery_status', 'failed');
            } else {
                $query->where('delivery_status', $status);
            }
        }

        $staffId = $request->query('staff_id');
        if ($staffId) {
            $query->where('delivery_staff_id', $staffId);
        }

        $search = $request->query('search');
        if ($search) {
            $query->where(function ($q) use ($search) {
                $q->where('number', 'LIKE', "%{$search}%")
                    ->orWhere('customer_name', 'LIKE', "%{$search}%")
                    ->orWhere('customer_phone', 'LIKE', "%{$search}%");
            });
        }

        $orders = $query->orderByDesc('created_at')->limit(80)->get();
        $orderIds = $orders->pluck('id');
        $lines = DB::table('order_lines')->whereIn('order_id', $orderIds)->get(['order_id', 'name_snapshot', 'qty', 'unit_price_paise']);
        $stores = DB::table('stores')->whereIn('id', $orders->pluck('store_id')->merge($orders->pluck('allocated_store_id')->filter())->unique())->pluck('name', 'id');

        $permissionResolver = app(PermissionResolver::class);
        $staffList = DB::table('staff_profiles')
            ->join('users', 'users.id', '=', 'staff_profiles.user_id')
            ->leftJoin('delivery_partner_settings', 'delivery_partner_settings.user_id', '=', 'users.id')
            ->where('staff_profiles.tenant_id', $tenantId)
            ->where('staff_profiles.status', 'active')
            ->where('users.status', 'active')
            ->get([
                'staff_profiles.id',
                'staff_profiles.user_id',
                'staff_profiles.display_name',
                'delivery_partner_settings.user_id as partner_user_id',
            ])
            ->filter(fn ($row) => $permissionResolver->isDeliveryRiderCandidate((string) $row->user_id, (string) $tenantId, ! empty($row->partner_user_id)))
            ->map(fn ($row) => [
                'id' => $row->id,
                'display_name' => $row->display_name,
            ])
            ->values();

        $result = $orders->map(function ($order) use ($lines, $stores) {
            $orderLines = $lines->where('order_id', $order->id)->values();
            $address = $order->address_snapshot ? (is_string($order->address_snapshot) ? json_decode($order->address_snapshot, true) : (array) $order->address_snapshot) : [];

            $lat = $order->latitude ?? ($address['latitude'] ?? null);
            $lng = $order->longitude ?? ($address['longitude'] ?? null);
            $mapsUrl = $order->live_location_url ?? ($address['live_location_url'] ?? ($lat && $lng ? "https://www.google.com/maps?q={$lat},{$lng}" : null));

            $rawToken = isset($order->token_number) && $order->token_number !== null ? (int) $order->token_number : null;
            $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, $order->number);

            return [
                'id' => $order->id,
                'store_id' => $order->store_id,
                'allocated_store_id' => $order->allocated_store_id ?? null,
                'allocated_store_name' => ! empty($order->allocated_store_id) ? (($__st = $stores->get($order->allocated_store_id)) ? (is_object($__st) ? ($__st->name ?? null) : (string) $__st) : null) : null,
                'number' => $order->number,
                'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
                'token_display' => $tokenDisplay,
                'packing_status' => in_array($order->status, ['cancelled', 'rejected'], true)
                    ? 'cancelled'
                    : ($order->packing_status ?? ($order->status === 'packing' ? 'packing' : (in_array($order->status, ['ready', 'ready_for_pickup'], true) ? 'ready' : (in_array($order->status, ['picked_up', 'delivered'], true) ? 'completed' : 'new')))),
                'status' => $order->status,
                'fulfillment' => $order->fulfillment,
                'customer_name' => $order->customer_name,
                'customer_phone' => $order->customer_phone,
                'total_paise' => (int) $order->total_paise,
                'subtotal_paise' => (int) ($order->subtotal_paise ?? $order->total_paise),
                'delivery_fee_paise' => (int) ($order->delivery_fee_paise ?? 0),
                'tip_paise' => (int) ($order->tip_paise ?? 0),
                'discount_paise' => (int) ($order->discount_paise ?? 0),
                'payment_status' => $order->payment_status,
                'payment_method' => $order->payment_method ?? 'cod',
                'delivery_status' => $order->delivery_status ?? 'unassigned',
                'delivery_staff_id' => $order->delivery_staff_id,
                'delivery_staff_name' => $order->delivery_staff_name,
                'delivery_staff_phone' => $order->delivery_staff_phone,
                'latitude' => $lat,
                'longitude' => $lng,
                'live_location_url' => $mapsUrl,
                'address' => $address['address'] ?? ($address['address_line'] ?? ($order->address_line ?? 'Customer Address')),
                'city' => $address['city'] ?? 'Bangalore',
                'pincode' => $address['pincode'] ?? '',
                'landmark' => $address['landmark'] ?? null,
                'delivery_slot' => $address['delivery_slot'] ?? null,
                'delivery_promise_mode' => $order->delivery_promise_mode ?? 'minutes',
                'estimated_delivery_start_date' => $order->estimated_delivery_start_date ?? null,
                'estimated_delivery_date' => $order->estimated_delivery_date ?? null,
                'estimated_delivery_label' => $order->estimated_delivery_label ?? ($address['estimated_delivery_label'] ?? null),
                'estimated_delivery_note' => $order->estimated_delivery_note ?? null,
                'coupon_code' => $order->coupon_code ?? ($address['coupon_code'] ?? null),
                'customer_auth_mode' => $address['customer_auth_mode'] ?? 'guest',
                'upi_utr' => $address['upi_utr'] ?? null,
                'payment_submethod' => $address['payment_submethod'] ?? null,
                'order_notes' => $order->order_notes ?? ($address['special_instructions'] ?? null),
                'store_name' => $stores[$order->store_id] ?? 'Main Store',
                'created_at' => $order->created_at,
                'updated_at' => $order->updated_at,
                'items_count' => (float) $orderLines->sum('qty'),
                'lines' => $orderLines->map(fn ($l) => [
                    'name' => $l->name_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'total_paise' => (int) ($l->qty * $l->unit_price_paise),
                ])->values(),
            ];
        });

        return ApiResponse::ok([
            'orders' => $result,
            'counts' => $counts,
            'available_riders' => $staffList,
        ]);
    }

    public function assignDeliveryStaff(Request $request, string $orderId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $data = $request->validate([
            'staff_id' => ['required', 'string'],
            'staff_name' => ['nullable', 'string', 'max:120'],
            'staff_phone' => ['nullable', 'string', 'max:30'],
        ]);

        $order = $this->findAccessibleOrder((string) $tenantId, $orderId, false);
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        if ($denied = $this->assertOrderAccessible($request, $order, (string) $tenantId)) {
            return $denied;
        }
        if ((string) ($order->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error(
                'conflict.not_delivery_order',
                'A delivery partner can only be assigned to doorstep delivery orders.',
                422
            );
        }
        if (in_array((string) $order->status, ['awaiting_payment', 'placed', 'cancelled', 'rejected', 'delivered', 'picked_up'], true)) {
            return ApiResponse::error(
                'order.not_confirmed',
                'Order must be confirmed and active before assigning a delivery partner.',
                422
            );
        }

        $profile = DB::table('staff_profiles')
            ->where('id', $data['staff_id'])
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $profile) {
            return ApiResponse::error('resource.not_found', 'Delivery staff member not found in this tenant.', 404);
        }

        $staffName = $data['staff_name'] ?? $profile->display_name ?? 'Rider';
        $staffPhone = $data['staff_phone'] ?? null;
        if (! $staffPhone) {
            $user = DB::table('users')->where('id', $profile->user_id)->first();
            $staffPhone = $user?->phone_e164 ?? null;
        }

        // DB-12: Atomic order + deliveries + status event update with lockForUpdate on orders
        [$nextStatus, $freshOrder] = DB::transaction(function () use ($orderId, $tenantId, $data, $staffName, $staffPhone, $request): array {
            $lockedOrder = DB::table('orders')->where('id', $orderId)->lockForUpdate()->first();
            $nextStatus = in_array((string) $lockedOrder->status, ['accepted', 'packing', 'ready'], true)
                ? 'partner_assigned'
                : (string) $lockedOrder->status;

            DB::table('orders')->where('id', $orderId)->update([
                'delivery_staff_id' => $data['staff_id'],
                'delivery_staff_name' => $staffName,
                'delivery_staff_phone' => $staffPhone,
                'delivery_status' => 'assigned',
                'status' => $nextStatus,
                'updated_at' => now(),
            ]);

            if (Schema::hasTable('deliveries')) {
                $existingDelivery = DB::table('deliveries')->where('order_id', $orderId)->lockForUpdate()->first();
                if ($existingDelivery) {
                    DB::table('deliveries')->where('order_id', $orderId)->update([
                        'status' => 'assigned',
                        'updated_at' => now(),
                    ]);
                } else {
                    $detOtp = DriverTelemetryResolver::generateOrGetOtp($lockedOrder);
                    $delInsert = [
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'order_id' => $orderId,
                        'otp_hash' => hash_hmac('sha256', $detOtp, (string) config('app.key')),
                        'otp_attempts' => 0,
                        'status' => 'assigned',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('deliveries', 'otp_encrypted')) {
                        $delInsert['otp_encrypted'] = Crypt::encryptString($detOtp);
                    }
                    DB::table('deliveries')->insert($delInsert);
                }
            }

            DB::table('order_status_events')->insert([
                'id' => (string) Str::uuid7(),
                'order_id' => $orderId,
                'from_status' => $lockedOrder->status,
                'to_status' => $nextStatus,
                'actor_id' => $request->user()?->id,
                'note' => "Assigned to delivery rider {$staffName}",
                'created_at' => now(),
            ]);

            return [$nextStatus, DB::table('orders')->where('id', $orderId)->first()];
        });

        try {
            app(TenantNotificationService::class)->notifyInPlatform(
                (string) $tenantId,
                (string) $profile->user_id,
                'delivery.assigned',
                "Assigned Order #{$order->number}",
                "You have been assigned to deliver order #{$order->number} to {$order->customer_name}.",
                '/driver-app'
            );
            app(StoreOrderNotifier::class)->onStatusChanged(
                (string) $tenantId,
                $freshOrder ?? $order,
                'partner_assigned'
            );
            app(StoreOrderNotifier::class)->sendDriverPush(
                (string) $tenantId,
                [(string) $profile->user_id],
                'driver_orders',
                "Assigned Order #{$order->number}",
                "You have been assigned to deliver order #{$order->number} to {$order->customer_name}.",
                [
                    'type' => 'delivery.assigned',
                    'order_id' => (string) $order->id,
                    'order_number' => (string) $order->number,
                ],
            );
        } catch (\Throwable) {
        }

        return ApiResponse::ok([
            'assigned' => true,
            'staff_name' => $staffName,
            'status' => $nextStatus,
            'delivery_status' => 'assigned',
        ]);
    }

    public function updateDeliveryStatus(Request $request, string $orderId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $data = $request->validate([
            'status' => ['required', 'in:assigned,arrived,out_for_delivery,delivered,failed'],
            'notes' => ['nullable', 'string', 'max:500'],
            'mark_paid' => ['nullable', 'boolean'],
            'otp' => ['nullable', 'string'],
        ]);

        $order = $this->findAccessibleOrder((string) $tenantId, $orderId, false);
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        if ($denied = $this->assertOrderAccessible($request, $order, (string) $tenantId)) {
            return $denied;
        }

        // R2-H08: Reject delivery status transitions on non-delivery, terminal, or unpaid orders.
        if ((string) ($order->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error(
                'conflict.not_delivery_order',
                'Delivery status updates are only permitted for delivery orders.',
                422,
            );
        }
        if (in_array((string) $order->status, ['cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true) || (string) ($order->delivery_status ?? '') === 'delivered') {
            return ApiResponse::error(
                'conflict.terminal_order',
                'Cannot update delivery status on a terminal or already delivered order.',
                422,
            );
        }
        if ((string) $order->status === 'awaiting_payment') {
            return ApiResponse::error(
                'conflict.unpaid_order',
                'Cannot dispatch or update delivery status for an order awaiting payment.',
                422,
            );
        }

        // SEC-20: Restrict mark_paid: true strictly to COD orders (payment_method === 'cod')
        if (! empty($data['mark_paid']) && (string) ($order->payment_method ?? '') !== 'cod') {
            return ApiResponse::error(
                'payment.cod_only',
                'Manual mark_paid is only permitted for Cash on Delivery (COD) orders.',
                422,
            );
        }

        // SEC-20 + R2-H09: Enforce delivery OTP unconditionally on 'delivered' when delivery OTP is enabled (no deterministic fallback!)
        $otpEnabled = true;
        $providedOtp = trim((string) ($data['otp'] ?? ''));
        if ($data['status'] === 'delivered') {
            $storeForOtp = Store::query()->withoutGlobalScopes()->find($order->store_id);
            $storeSettings = is_array($storeForOtp?->settings) ? $storeForOtp->settings : [];
            $deliveryRow = Schema::hasTable('deliveries')
                ? DB::table('deliveries')->where('order_id', $orderId)->first()
                : null;
            $onlineDeliveryCfg = is_array($storeSettings['online_store']['delivery'] ?? null)
                ? $storeSettings['online_store']['delivery']
                : [];
            $legacyDeliveryCfg = is_array($storeSettings['delivery'] ?? null)
                ? $storeSettings['delivery']
                : [];
            $legacyCodCfg = is_array($storeSettings['gateway_configs']['cod'] ?? null)
                ? $storeSettings['gateway_configs']['cod']
                : [];
            // D3 / CRIT-30: Canonical online_store.delivery.requireOtp first, falling back non-destructively
            // to legacy delivery.require_otp / gateway_configs.cod.require_otp when canonical key is unset.
            if (array_key_exists('requireOtp', $onlineDeliveryCfg) && $onlineDeliveryCfg['requireOtp'] !== null) {
                $otpEnabled = (bool) $onlineDeliveryCfg['requireOtp'];
            } elseif (array_key_exists('require_otp', $legacyDeliveryCfg) && $legacyDeliveryCfg['require_otp'] !== null) {
                $otpEnabled = (bool) $legacyDeliveryCfg['require_otp'];
            } elseif (array_key_exists('require_otp', $legacyCodCfg) && $legacyCodCfg['require_otp'] !== null) {
                $otpEnabled = (bool) $legacyCodCfg['require_otp'];
            } else {
                $otpEnabled = true;
            }

            if ($otpEnabled) {
                if ($providedOtp === '') {
                    return ApiResponse::error(
                        'validation.otp_required',
                        'Delivery verification OTP is required to mark this order as delivered.',
                        422,
                    );
                }

                if (! $deliveryRow || empty($deliveryRow->otp_hash)) {
                    return ApiResponse::error(
                        'validation.otp_not_issued',
                        'Delivery verification OTP has not been issued yet. Mark order Out for Delivery first.',
                        422,
                    );
                }

                if ((int) ($deliveryRow->otp_attempts ?? 0) >= 5) {
                    return ApiResponse::error(
                        'auth.locked',
                        'Too many invalid delivery OTP attempts. Contact store support.',
                        423,
                    );
                }
                $computedHash = hash_hmac('sha256', $providedOtp, (string) config('app.key'));
                if (! hash_equals((string) $deliveryRow->otp_hash, $computedHash)) {
                    // F-49: Atomic SQL increment outside tx so concurrent failed guesses cannot race
                    DB::table('deliveries')
                        ->where('order_id', $orderId)
                        ->increment('otp_attempts', 1, ['updated_at' => now()]);

                    return ApiResponse::error('validation.invalid_otp', 'Invalid delivery verification OTP. Please check the verification code on the customer tracking screen.', 422);
                }
            }
        }

        $effectiveTenantId = (string) $order->tenant_id;
        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;

        // CRIT-12: Route delivery status transitions through canonical PlaceOrder::transition() FSM so EDGES,
        // InvoiceOrder (for BOTH COD and prepaid), stock conversion/deduction, order_fulfillments sync, and loyalty ALWAYS fire!
        if ($data['status'] === 'failed') {
            $txOutcome = DB::transaction(function () use ($orderId, $effectiveTenantId, $actorId, $notes): array {
                $lockedOrder = DB::table('orders')->where('id', $orderId)->lockForUpdate()->first();
                if (! $lockedOrder) {
                    return ['error' => 'resource.not_found', 'message' => 'Order not found.', 'http' => 404];
                }
                if ((string) ($lockedOrder->fulfillment ?? '') !== 'delivery') {
                    return ['error' => 'conflict.not_delivery_order', 'message' => 'Delivery status updates are only permitted for delivery orders.', 'http' => 422];
                }
                if (in_array((string) $lockedOrder->status, ['cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true) || (string) ($lockedOrder->delivery_status ?? '') === 'delivered') {
                    return ['error' => 'conflict.terminal_order', 'message' => 'Cannot update delivery status on a terminal or already delivered order.', 'http' => 422];
                }
                if (! in_array((string) $lockedOrder->status, ['partner_assigned', 'ready', 'out_for_delivery', 'arrived'], true)) {
                    return ['error' => 'conflict.transition', 'message' => 'Order must be ready or dispatched before marking delivery as failed.', 'http' => 422];
                }

                DB::table('orders')->where('id', $orderId)->update([
                    'delivery_status' => 'failed',
                    'updated_at' => now(),
                ]);

                if (Schema::hasTable('deliveries')) {
                    $deliveryUpdate = [
                        'status' => 'failed',
                        'updated_at' => now(),
                    ];
                    if ($notes !== null && Schema::hasColumn('deliveries', 'proof_note')) {
                        $deliveryUpdate['proof_note'] = mb_substr($notes, 0, 250);
                    }
                    $existingDelivery = DB::table('deliveries')->where('order_id', $orderId)->lockForUpdate()->first();
                    if ($existingDelivery) {
                        DB::table('deliveries')->where('order_id', $orderId)->update($deliveryUpdate);
                    } else {
                        DB::table('deliveries')->insert(array_merge([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $effectiveTenantId,
                            'order_id' => $orderId,
                            'otp_hash' => '',
                            'otp_attempts' => 0,
                            'created_at' => now(),
                        ], $deliveryUpdate));
                    }
                }

                DB::table('order_status_events')->insert([
                    'id' => (string) Str::uuid7(),
                    'order_id' => $orderId,
                    'from_status' => $lockedOrder->status,
                    'to_status' => 'delivery_failed',
                    'actor_id' => $actorId,
                    'note' => $notes ?? 'Delivery attempt failed',
                    'created_at' => now(),
                ]);

                return [
                    'ok' => true,
                    'fresh_order' => DB::table('orders')->where('id', $orderId)->first(),
                ];
            });

            if (isset($txOutcome['error'])) {
                return ApiResponse::error($txOutcome['error'], $txOutcome['message'], $txOutcome['http']);
            }
            $freshOrder = $txOutcome['fresh_order'];

            AuditLog::write($effectiveTenantId, $actorId, 'order.delivery_status_updated', $orderId, [
                'delivery_status' => 'failed',
                'notes' => $notes,
            ]);

            try {
                $branch = Store::query()->withoutGlobalScopes()->find($order->store_id);
                if ($branch) {
                    DispatchIntegrationNotificationsJob::dispatchFor((string) $branch->id, 'delivery_changed', [
                        'number' => (string) $order->number,
                        'status' => 'failed',
                    ]);
                }
                app(StoreOrderNotifier::class)->onStatusChanged(
                    $effectiveTenantId,
                    $freshOrder ?? $order,
                    'delivery_failed',
                    null
                );
            } catch (\Throwable) {
            }

            return ApiResponse::ok([
                'updated' => true,
                'status' => $freshOrder->status ?? $order->status,
                'delivery_status' => 'failed',
                'payment_status' => $freshOrder->payment_status ?? $order->payment_status,
                'sale_id' => $freshOrder->sale_id ?? null,
            ]);
        }

        $targetOrderStatus = match ($data['status']) {
            'assigned' => 'partner_assigned',
            'out_for_delivery' => 'out_for_delivery',
            'arrived' => 'arrived',
            'delivered' => 'delivered',
        };

        $alreadyInTarget = $targetOrderStatus === 'partner_assigned' && (string) $order->status === 'partner_assigned';
        if (! $alreadyInTarget) {
            try {
                app(TenantContext::class)->actingAsTenant($effectiveTenantId, function () use (
                    $effectiveTenantId,
                    $orderId,
                    $targetOrderStatus,
                    $actorId,
                    $providedOtp,
                    $notes,
                    $otpEnabled,
                    $data,
                ): void {
                    $this->orders->transition(
                        $effectiveTenantId,
                        $orderId,
                        $targetOrderStatus,
                        $actorId,
                        $data['status'] === 'delivered' ? $providedOtp : null,
                        $notes ?? "Delivery status updated to {$data['status']}",
                        $data['status'] === 'delivered' ? $otpEnabled : true,
                    );
                });
            } catch (RuntimeException $e) {
                $code = $e->getMessage();
                $http = match ($code) {
                    'resource.not_found' => 404,
                    'auth.invalid_code' => 422,
                    'auth.locked' => 423,
                    default => 422,
                };
                $msg = match ($code) {
                    'conflict.unpaid_order' => 'Cannot dispatch or update delivery status for an order awaiting payment.',
                    'conflict.transition' => "Invalid order status transition to '{$targetOrderStatus}' from '{$order->status}'.",
                    'conflict.insufficient_stock' => 'Not enough stock is available for this order.',
                    'auth.invalid_code' => 'Invalid delivery verification OTP.',
                    'auth.locked' => 'Too many invalid delivery OTP attempts. Contact store support.',
                    default => 'Delivery status transition is not allowed.',
                };

                return ApiResponse::error($code, $msg, $http);
            }
        }

        $freshOrder = DB::table('orders')->where('id', $orderId)->first();

        // Defense-in-depth: ensure any delivered order with captured payment (COD OR prepaid) is invoiced + stock converted.
        if (
            $data['status'] === 'delivered'
            && $freshOrder
            && empty($freshOrder->sale_id)
            && in_array((string) ($freshOrder->payment_status ?? ''), ['captured', 'paid'], true)
            && DB::table('invoice_series')->where('store_id', $freshOrder->store_id)->exists()
        ) {
            app(TenantContext::class)->actingAsTenant($effectiveTenantId, function () use ($freshOrder): void {
                app(InvoiceOrder::class)->create($freshOrder);
            });
            $freshOrder = DB::table('orders')->where('id', $orderId)->first();
        }

        AuditLog::write($effectiveTenantId, $actorId, 'order.delivery_status_updated', $orderId, [
            'status' => $freshOrder->status ?? $targetOrderStatus,
            'delivery_status' => $data['status'],
            'sale_id' => $freshOrder->sale_id ?? null,
            'notes' => $notes,
        ]);

        try {
            $branch = Store::query()->withoutGlobalScopes()->find($order->store_id);
            if ($branch) {
                DispatchIntegrationNotificationsJob::dispatchFor((string) $branch->id, 'delivery_changed', [
                    'number' => (string) $order->number,
                    'status' => (string) $data['status'],
                ]);
            }
        } catch (\Throwable) {
        }

        return ApiResponse::ok([
            'updated' => true,
            'status' => $freshOrder->status ?? $targetOrderStatus,
            'delivery_status' => $freshOrder->delivery_status ?? $data['status'],
            'payment_status' => $freshOrder->payment_status ?? $order->payment_status,
            'sale_id' => $freshOrder->sale_id ?? null,
        ]);
    }

    public function kioskOrder(Request $request): JsonResponse
    {
        return app(KioskPublicController::class)->kioskOrder($request);
    }

    public function publicKioskBootstrap(Request $request): JsonResponse
    {
        return app(KioskPublicController::class)->publicKioskBootstrap($request);
    }

    public function publicKioskPaymentQr(Request $request, PaymentGatewayService $gateways): JsonResponse
    {
        return app(KioskPublicController::class)->publicKioskPaymentQr($request, $gateways);
    }

    public function publicKioskPaymentStatus(Request $request, PaymentGatewayService $gateways): JsonResponse
    {
        return app(KioskPublicController::class)->publicKioskPaymentStatus($request, $gateways);
    }

    public function publicKioskUpdateVisibility(Request $request): JsonResponse
    {
        return app(KioskPublicController::class)->publicKioskUpdateVisibility($request);
    }

    public function publicKioskSaveSettings(Request $request): JsonResponse
    {
        return app(KioskPublicController::class)->publicKioskSaveSettings($request);
    }

    private function assertPolicyPin(Request $request, Store $store, string $policy): ?JsonResponse
    {
        $tenantCfg = is_array($store->settings['tenant'] ?? null) ? $store->settings['tenant'] : [];
        $required = match ($policy) {
            'void' => ($tenantCfg['requirePinForVoid'] ?? false) === true,
            'discount' => ($tenantCfg['requirePinForDiscount'] ?? false) === true,
            default => false,
        };

        if (! $required && $policy === 'void' && ! array_key_exists('requirePinForVoid', $tenantCfg) && $request->user()) {
            $required = DB::table('staff_profiles')
                ->where('tenant_id', $store->tenant_id)
                ->where('user_id', $request->user()->id)
                ->whereNotNull('pin_hash')
                ->where('pin_hash', '!=', '')
                ->exists();
        }

        if (! $required) {
            return null;
        }

        $pin = trim((string) ($request->header('X-Cashier-Pin') ?: $request->input('pin', '')));
        if ($pin === '') {
            return ApiResponse::error('auth.pin_required', 'Supervisor / POS PIN is required for this action.', 401);
        }

        $ok = app(PinPolicyService::class)
            ->verify($store, $pin, (string) ($request->user()?->id ?? ''));

        if (! $ok) {
            return ApiResponse::error('auth.invalid_pin', 'The POS PIN is incorrect.', 401);
        }

        return null;
    }

    public function verifyPosPin(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'pin' => ['required', 'string', 'regex:/^\d{4}$/'],
        ]);

        $ok = app(PinPolicyService::class)
            ->verify($model, $data['pin'], (string) ($request->user()?->id ?? ''));

        if (! $ok) {
            return ApiResponse::error('auth.invalid_pin', 'The POS PIN is incorrect.', 401);
        }

        return ApiResponse::ok(['verified' => true]);
    }

    public function posDynamicQr(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'amount_paise' => ['required', 'numeric', 'min:1'],
            'order_ref' => ['nullable', 'string', 'max:64'],
        ]);

        $orderRef = (string) ($data['order_ref'] ?? ('ORD-'.date('YmdHis')));
        $qrResult = app(PaymentGatewayService::class)->generatePosQr($model, (int) round((float) $data['amount_paise']), $orderRef);

        return ApiResponse::ok($qrResult);
    }

    public function posDynamicQrStatus(Request $request, string $store, string $transactionId): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $status = app(PaymentGatewayService::class)->verifyPosQrStatus($model, $transactionId, (string) $request->query('provider', 'phonepe'));

        return ApiResponse::ok($status);
    }

    /**
     * @param  Collection<int, object>  $parents
     * @param  Collection<int, object>  $lines
     * @return array<string, array<string, array{department_id: string, department_name: string, counter_name: string, code: ?string, zone: ?string, printer_id: ?string, sort_order: int, is_override: bool}>>
     */
    private function buildStoreDepartmentLookup($parents, $lines, string $parentKey, string $channel): array
    {
        $itemsByStore = [];
        $parentStore = [];
        foreach ($parents as $parent) {
            $parentStore[(string) $parent->id] = (string) (($parent->allocated_store_id ?? null) ?: $parent->store_id);
        }
        foreach ($lines as $line) {
            $pid = (string) ($line->{$parentKey} ?? '');
            $itemId = (string) ($line->store_item_id ?? '');
            $storeId = $parentStore[$pid] ?? '';
            if ($storeId !== '' && $itemId !== '') {
                $itemsByStore[$storeId][$itemId] = $itemId;
            }
        }

        $out = [];
        foreach ($itemsByStore as $storeId => $itemMap) {
            $out[$storeId] = $this->warehouseRouting->resolveForItems($storeId, array_values($itemMap), $channel);
        }

        return $out;
    }

    /**
     * @param  Collection<int, array<string, mixed>>  $lines
     * @return list<array{id: string, name: string, counter_name: string, code: ?string}>
     */
    private function distinctDepartmentsFromLines($lines): array
    {
        $seen = [];
        $out = [];
        foreach ($lines as $line) {
            $id = $line['department_id'] ?? null;
            if (! is_string($id) || $id === '' || isset($seen[$id])) {
                continue;
            }
            $seen[$id] = true;
            $out[] = [
                'id' => $id,
                'name' => (string) ($line['department_name'] ?? ''),
                'counter_name' => (string) ($line['counter_name'] ?? ($line['department_name'] ?? '')),
                'code' => $line['department_code'] ?? null,
            ];
        }

        return $out;
    }

    private function findAccessibleOrder(string $tenantId, string $orderIdOrNumber, bool $allowByNumber = false): ?object
    {
        $hasFulfillingTenant = Schema::hasColumn('orders', 'fulfilling_tenant_id');

        return DB::table('orders')
            ->where(function ($q) use ($tenantId, $hasFulfillingTenant): void {
                $q->where('tenant_id', $tenantId);
                if ($hasFulfillingTenant) {
                    $q->orWhere('fulfilling_tenant_id', $tenantId);
                }
            })
            ->where(function ($q) use ($orderIdOrNumber, $allowByNumber): void {
                if (Str::isUuid($orderIdOrNumber)) {
                    $q->where('id', $orderIdOrNumber);
                    if ($allowByNumber) {
                        $q->orWhere('number', $orderIdOrNumber);
                    }
                } elseif ($allowByNumber) {
                    $q->where('number', $orderIdOrNumber);
                } else {
                    $q->whereRaw('1 = 0');
                }
            })
            ->first();
    }

    private function assertOrderAccessible(Request $request, object $order, string $tenantId): ?JsonResponse
    {
        $resolver = app(PermissionResolver::class);
        $assigned = $resolver->assignedStoreIdsForRequest($request, $tenantId);
        if ($assigned === null) {
            return null;
        }

        $allocatedId = ! empty($order->allocated_store_id) ? (string) $order->allocated_store_id : '';
        $storeId = ! empty($order->store_id) ? (string) $order->store_id : '';

        $hasFulfillmentLeg = Schema::hasTable('order_fulfillments')
            && DB::table('order_fulfillments')
                ->where('order_id', $order->id)
                ->whereIn('store_id', $assigned)
                ->exists();

        if ($resolver->isWarehouseOnlyScoped($request, $tenantId)) {
            if (($allocatedId !== '' && in_array($allocatedId, $assigned, true)) || $hasFulfillmentLeg) {
                return null;
            }

            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to access orders outside your assigned warehouse.',
                403,
                ['store_id' => $allocatedId !== '' ? $allocatedId : $storeId],
            );
        }

        if (($allocatedId !== '' && in_array($allocatedId, $assigned, true))
            || ($storeId !== '' && in_array($storeId, $assigned, true))
            || $hasFulfillmentLeg) {
            return null;
        }

        return ApiResponse::error(
            'permission.branch_denied',
            'You do not have permission to access orders for this branch.',
            403,
            ['store_id' => $allocatedId !== '' ? $allocatedId : $storeId],
        );
    }
}
