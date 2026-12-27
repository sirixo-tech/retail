<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Services\RecommendationResolver;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Models\TimeSlot;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreScope;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreSettings;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class KioskPublicController
{
    use ResolvesStoreScope;
    use ResolvesStoreSettings;

    public function __construct(
        private PlaceOrder $orders,
        private ReserveStock $reservations,
    ) {}

    public function kioskOrder(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'terminal_code' => ['nullable', 'string'],
            'customer_name' => ['nullable', 'string', 'max:120'],
            'customer_phone' => ['nullable', 'string', 'max:20'],
            'table_number' => ['nullable', 'string', 'max:32'],
            'order_type' => ['nullable', 'string', 'in:in_store,takeaway,express_pickup,delivery'],
            'payment_method' => ['nullable', 'string', 'max:40'],
            'provider' => ['nullable', 'string', 'max:40'],
            'payment_captured' => ['nullable', 'boolean'],
            'transaction_id' => ['nullable', 'string', 'max:120'],
            'payment_reference' => ['nullable', 'string', 'max:120'],
            'carry_bag' => ['nullable', 'boolean'],
            'carry_bag_paise' => ['nullable', 'integer', 'min:0'],
            'carry_bag_fee_paise' => ['nullable', 'integer', 'min:0'],
            'coupon_code' => ['nullable', 'string', 'max:40'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'string'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
        ]);

        $paymentMethod = strtolower((string) ($data['payment_method'] ?? 'upi_qr'));
        if (in_array($paymentMethod, ['pay_at_counter', 'cod', 'pay_at_store', 'cash', 'khata'], true)) {
            return ApiResponse::error('payment.required', 'Kiosk orders are strictly prepaid. Complete QR/online payment first.', 422);
        }
        if (empty($data['payment_captured'])) {
            return ApiResponse::error('payment.required', 'Kiosk payment has not succeeded yet. No order or receipt created.', 422);
        }

        $store = $this->resolvePublicKioskRequestStore($request, $data);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Branch not found for kiosk order.', 404);
        }

        $kioskConfig = TerminalController::resolveKioskSettings($store);
        if (($kioskConfig['enabled'] ?? true) === false) {
            return ApiResponse::error('kiosk.disabled', 'Self-service kiosk ordering is currently paused by the store.', 422);
        }

        $availability = $this->hoursFor($store);
        if (! $availability['open_now']) {
            return ApiResponse::error(
                'conflict.closed',
                $availability['closed_message'] ?: 'Ordering is currently closed.',
                422,
            );
        }

        // Unified availability gate across Online, POS, and Kiosk: block any line where store_items.is_available === false
        $lineItemIds = array_values(array_unique(array_filter(
            array_map(static fn (array $line): string => trim((string) ($line['store_item_id'] ?? '')), $data['lines']),
            static fn (string $id): bool => $id !== '' && Str::isUuid($id)
        )));
        if ($lineItemIds !== []) {
            $unavailableItem = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($store, $lineItemIds) {
                return StoreItem::query()
                    ->where('store_id', $store->id)
                    ->whereIn('id', $lineItemIds)
                    ->where('is_available', false)
                    ->first(['id', 'sku', 'name_override']);
            });
            if ($unavailableItem) {
                $label = (string) ($unavailableItem->name_override ?: $unavailableItem->sku);

                return ApiResponse::error(
                    'validation.item_unavailable',
                    "{$label} is currently unavailable and cannot be ordered.",
                    422,
                );
            }
        }

        $txnIdCheck = trim((string) ($data['transaction_id'] ?? $data['payment_reference'] ?? ''));
        $isLocalOrTesting = app()->environment(['local', 'testing']);
        $allowTestSimulation = $isLocalOrTesting && $this->isStoreGatewayTestMode($store);
        $requestedProvider = trim((string) ($data['provider'] ?? ''));
        $provider = $this->resolveActiveUpiProvider(
            $store,
            $requestedProvider !== '' ? $requestedProvider : $paymentMethod,
        ) ?? 'phonepe';
        $verifiedPaidAmountPaise = null;

        // SEC-05: Never trust client-asserted payment_captured in non-local/non-testing environments or live gateways
        if (! $allowTestSimulation) {
            if ($txnIdCheck === '') {
                return ApiResponse::error('payment.unverified', 'A verified prepaid payment transaction reference is required.', 422);
            }
            $gwStatus = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($store, $txnIdCheck, $provider) {
                return app(PaymentGatewayService::class)->verifyPosQrStatus($store, $txnIdCheck, $provider);
            });
            $paidAmt = (int) ($gwStatus['amount_paise'] ?? 0);
            if (empty($gwStatus['paid']) || $paidAmt <= 0) {
                return ApiResponse::error('payment.unverified', 'Prepaid payment has not been verified by the payment gateway yet.', 422);
            }
            $verifiedPaidAmountPaise = $paidAmt;
        }

        $printingConfig = is_array($kioskConfig['printing'] ?? null) ? $kioskConfig['printing'] : [];

        $orderType = $data['order_type'] ?? ($kioskConfig['default_order_type'] ?? 'express_pickup');
        $fulfillment = $orderType === 'delivery' ? 'delivery' : 'pickup';
        $customerName = trim((string) ($data['customer_name'] ?? '')) ?: 'Kiosk Guest';
        $customerPhone = trim((string) ($data['customer_phone'] ?? '')) ?: '0000000000';
        $tableNumber = trim((string) ($data['table_number'] ?? ''));
        $bagFeePaise = $this->resolveKioskCarryBagPaise($data, $kioskConfig);
        $paymentRef = trim((string) ($data['payment_reference'] ?? $data['transaction_id'] ?? ''));

        $noteParts = ['Kiosk Order ('.strtoupper(str_replace('_', ' ', $orderType)).')'];
        if ($tableNumber !== '') {
            $noteParts[] = 'Table '.$tableNumber;
        }
        if ($paymentRef !== '') {
            $noteParts[] = 'Ref '.$paymentRef;
        }

        try {
            $result = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use (
                $request,
                $store,
                $customerName,
                $customerPhone,
                $fulfillment,
                $data,
                $paymentMethod,
                $provider,
                $txnIdCheck,
                $allowTestSimulation,
                $verifiedPaidAmountPaise,
                $orderType,
                $tableNumber,
                $bagFeePaise,
                $paymentRef,
                $printingConfig,
                $noteParts,
            ): array {
                // SEC-05: Enforce exact amount >= order total AND atomic single-use (provider, transaction_id) inside DB::transaction()
                $txOutput = DB::transaction(function () use (
                    $request,
                    $store,
                    $customerName,
                    $customerPhone,
                    $fulfillment,
                    $data,
                    $paymentMethod,
                    $provider,
                    $txnIdCheck,
                    $allowTestSimulation,
                    $verifiedPaidAmountPaise,
                    $orderType,
                    $tableNumber,
                    $bagFeePaise,
                    $paymentRef,
                    $printingConfig,
                    $noteParts,
                ): array {
                    $order = $this->orders->place(
                        $store,
                        $customerName,
                        $customerPhone,
                        $fulfillment,
                        $data['lines'],
                        $store->pincode ?: '560001',
                        $paymentMethod,
                        $data['coupon_code'] ?? null,
                        [
                            'order_source' => 'kiosk',
                            'carry_bag_fee_paise' => $bagFeePaise,
                            'special_instructions' => implode(' · ', $noteParts),
                        ]
                    );

                    $orderTotalPaise = (int) ($order['total_paise'] ?? 0);
                    if (! $allowTestSimulation) {
                        if ($verifiedPaidAmountPaise === null || $verifiedPaidAmountPaise < $orderTotalPaise) {
                            throw new RuntimeException('payment.amount_mismatch');
                        }
                    }

                    if ($txnIdCheck !== '') {
                        if (Schema::hasTable('webhook_receipts')) {
                            $eventKey = Str::limit($txnIdCheck, 160, '');
                            $existingReceipt = DB::table('webhook_receipts')
                                ->where('provider_event_id', $eventKey)
                                ->where('provider', 'like', 'kiosk:%')
                                ->lockForUpdate()
                                ->first();
                            if ($existingReceipt) {
                                throw new RuntimeException('payment.duplicate_reference');
                            }
                            $claimed = DB::table('webhook_receipts')->insertOrIgnore([
                                'id' => (string) Str::uuid7(),
                                'provider' => 'kiosk:'.$provider,
                                'provider_event_id' => $eventKey,
                                'signature_ok' => true,
                                'payload' => json_encode([
                                    'store_id' => (string) $store->id,
                                    'order_id' => (string) $order['id'],
                                    'amount_paise' => $verifiedPaidAmountPaise ?? $orderTotalPaise,
                                ]),
                                'processed_at' => now(),
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                            if ($claimed === 0) {
                                throw new RuntimeException('payment.duplicate_reference');
                            }
                        }

                        if (Schema::hasTable('payments') && Schema::hasColumn('payments', 'provider_reference')) {
                            $alreadyRedeemed = DB::table('payments')
                                ->where('tenant_id', $store->tenant_id)
                                ->where('provider_reference', $txnIdCheck)
                                ->lockForUpdate()
                                ->exists();
                            if ($alreadyRedeemed) {
                                throw new RuntimeException('payment.duplicate_reference');
                            }
                            DB::table('payments')->insert([
                                'id' => (string) Str::uuid7(),
                                'tenant_id' => $store->tenant_id,
                                'store_id' => $store->id,
                                'order_id' => $order['id'],
                                'provider' => $provider,
                                'mode' => $allowTestSimulation ? 'test' : 'live',
                                'amount_paise' => $verifiedPaidAmountPaise ?? $orderTotalPaise,
                                'status' => 'captured',
                                'provider_reference' => $txnIdCheck,
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                        }
                    }

                    $terminalId = $data['terminal_id']
                        ?? $request->attributes->get('token_counter_id')
                        ?? ($request->hasSession() ? $request->session()->get('active_terminal_id') : null);
                    if (! $terminalId && ! empty($data['terminal_code'])) {
                        $terminalId = DB::table('counters')
                            ->where('store_id', $store->id)
                            ->where('code', $data['terminal_code'])
                            ->value('id');
                    }

                    $kioskQr = 'KSK-'.strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $order['number']), -6)).'-'.strtoupper(Str::random(6));
                    $tokenSeq = (int) ($order['token_number'] ?? 1);
                    $tokenDisplay = (string) ($order['token_display'] ?? (string) max(1, $tokenSeq));
                    $tokenLabel = ltrim($tokenDisplay, '0') !== '' ? ltrim($tokenDisplay, '0') : (string) max(1, $tokenSeq);

                    DB::table('orders')->where('id', $order['id'])->update([
                        'channel' => 'kiosk',
                        'terminal_id' => $terminalId,
                        'pickup_qr' => $kioskQr,
                        'payment_status' => 'captured',
                        'status' => 'accepted',
                        'packing_status' => 'new',
                        'order_notes' => $tokenLabel.' · '.strtoupper(str_replace('_', ' ', $orderType)).($tableNumber !== '' ? ' · Table '.$tableNumber : ''),
                        'updated_at' => now(),
                    ]);

                    $orderRow = DB::table('orders')->where('id', $order['id'])->first();
                    if ($orderRow) {
                        $this->reservations->reserve($orderRow);
                    }

                    $lines = DB::table('order_lines')->where('order_id', $order['id'])->get();
                    $snapDecoded = is_string($orderRow?->address_snapshot ?? null)
                        ? (json_decode((string) $orderRow->address_snapshot, true) ?: [])
                        : (is_array($orderRow?->address_snapshot ?? null) ? $orderRow->address_snapshot : []);
                    $orderTaxPaise = (int) ($snapDecoded['cgst_paise'] ?? 0)
                        + (int) ($snapDecoded['sgst_paise'] ?? 0)
                        + (int) ($snapDecoded['igst_paise'] ?? 0)
                        + (int) ($snapDecoded['cess_paise'] ?? 0);

                    $kioskSlip = [
                        'receipt_type' => 'kiosk_order_slip',
                        'store_id' => $store->tenant_id,
                        'branch_id' => $store->id,
                        'store_name' => $store->name,
                        'store_address' => $store->address_line ?? $store->city,
                        'store_phone' => $store->phone ?? '',
                        'terminal_id' => $terminalId,
                        'order_id' => $order['id'],
                        'order_number' => $order['number'],
                        'token_number' => $tokenLabel,
                        'order_type' => strtoupper(str_replace('_', ' ', $orderType)),
                        'table_number' => $tableNumber ?: null,
                        'qr_code' => $kioskQr,
                        'payment_reference' => $paymentRef ?: null,
                        'customer_name' => $customerName,
                        'customer_phone' => $customerPhone,
                        'date' => (function () use ($store): string {
                            $raw = trim((string) ($store->timezone ?: 'Asia/Kolkata'));
                            $tz = trim(explode(' ', $raw)[0]) ?: 'Asia/Kolkata';
                            try {
                                return now($tz)->format('d M Y, h:i A');
                            } catch (\Throwable) {
                                return now('Asia/Kolkata')->format('d M Y, h:i A');
                            }
                        })(),
                        'payment_method' => strtoupper(str_replace('_', ' ', $paymentMethod)),
                        'payment_status' => 'PREPAID',
                        'subtotal_paise' => (int) $order['subtotal_paise'],
                        'tax_paise' => $orderTaxPaise,
                        'carry_bag_paise' => $bagFeePaise,
                        'carry_bag_fee_paise' => $bagFeePaise,
                        'discount_paise' => (int) $order['discount_paise'],
                        'total_paise' => (int) $order['total_paise'],
                        'lines' => $lines->map(fn ($l) => [
                            'store_item_id' => $l->store_item_id,
                            'name' => $l->name_snapshot,
                            'qty' => (float) $l->qty,
                            'price' => (int) $l->unit_price_paise,
                            'total' => (int) round((float) $l->qty * (int) $l->unit_price_paise),
                        ])->values(),
                        'print_settings' => [
                            'printer_name' => (string) ($printingConfig['printer_name'] ?? 'Kiosk Thermal Printer'),
                            'paper_width' => (string) ($printingConfig['printer_paper_width'] ?? '80mm'),
                            'connection_type' => (string) ($printingConfig['printer_connection_type'] ?? 'browser'),
                            'printer_ip' => (string) ($printingConfig['printer_ip'] ?? ''),
                            'auto_print' => (bool) ($printingConfig['auto_print_kiosk_slip'] ?? true),
                            'print_validation_qr' => (bool) ($printingConfig['print_validation_qr'] ?? true),
                            'qr_size' => $printingConfig['qr_size'] ?? 'L',
                            'print_queue_token_banner' => (bool) ($printingConfig['print_queue_token_banner'] ?? true),
                            'print_itemized_lines' => (bool) ($printingConfig['print_itemized_lines'] ?? true),
                            'copies' => (int) ($printingConfig['kiosk_slip_copies'] ?? 1),
                            'instruction_text' => (string) ($printingConfig['kiosk_slip_instruction'] ?? 'Scan this QR slip at the counter to validate & collect your items.'),
                        ],
                    ];

                    $updatedOrder = DB::table('orders')->where('id', $order['id'])->first();

                    return [
                        'order' => $updatedOrder,
                        'kiosk_receipt' => $kioskSlip,
                        'qr_code' => $kioskQr,
                        'token_number' => $tokenLabel,
                        'message' => 'Kiosk prepaid order confirmed and receipt slip generated.',
                    ];
                });

                try {
                    // Strict 2-Stage Kiosk Flow: ReceiptDispatch respects `auto_counter_on_order` (default FALSE),
                    // so NO premature store_copy is queued at order placement.
                    app(ReceiptDispatch::class)->forOrder($store, (string) $txOutput['order']->id, 'kiosk');
                } catch (\Throwable $e) {
                    Log::warning('Kiosk order print dispatch failed', [
                        'order_id' => $txOutput['order']->id,
                        'store_id' => $store->id,
                        'error' => $e->getMessage(),
                    ]);
                }

                return $txOutput;
            });
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'stock.insufficient:')) {
                return ApiResponse::error('stock.insufficient', substr($e->getMessage(), strlen('stock.insufficient:')), 422);
            }
            if ($e->getMessage() === 'payment.duplicate_reference') {
                return ApiResponse::error('payment.duplicate_reference', 'This payment transaction has already been used for another order.', 409);
            }
            if ($e->getMessage() === 'payment.amount_mismatch') {
                return ApiResponse::error('payment.amount_mismatch', 'Verified paid amount is less than the kiosk order total.', 422);
            }
            if ($e->getMessage() === 'feature.disabled:gift_cards') {
                return ApiResponse::error('feature.disabled', 'Gift cards are not enabled for this store.', 403);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($result, 201);
    }

    public function publicKioskBootstrap(Request $request): JsonResponse
    {
        $store = $this->resolvePublicKioskRequestStore($request);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found for kiosk.', 404);
        }

        $payload = app(TenantContext::class)->withoutTenantScope(function () use ($request, $store): array {
            $tenant = Tenant::query()->find($store->tenant_id);
            $hiddenCatIds = array_map('strval', (array) ($tenant?->settings['kiosk_hidden_category_ids'] ?? []));

            $kioskSettings = TerminalController::resolveKioskSettings($store);

            $terminalId = $request->query('terminal_id');
            $terminalCode = $request->query('terminal') ?? $request->query('terminal_code');
            $kioskQuery = DB::table('counters')->where('store_id', $store->id)->where('kind', 'kiosk');
            $allKiosks = $kioskQuery->orderBy('code')->get();
            $activeTerminal = null;
            if ($terminalId) {
                $activeTerminal = $allKiosks->firstWhere('id', $terminalId);
            } elseif ($terminalCode) {
                $activeTerminal = $allKiosks->first(fn ($t) => strcasecmp((string) $t->code, (string) $terminalCode) === 0);
            }
            if (! $activeTerminal) {
                $activeTerminal = $allKiosks->firstWhere('status', 'active') ?? $allKiosks->first();
            }

            $rawCategories = DB::table('tenant_categories')
                ->where('tenant_id', $store->tenant_id)
                ->where(function ($q): void {
                    $q->whereNull('status')->orWhere('status', '!=', 'inactive');
                })
                ->orderBy('sort_order')
                ->orderBy('name')
                ->get();

            $inactiveCatIds = DB::table('tenant_categories')
                ->where('tenant_id', $store->tenant_id)
                ->where('status', 'inactive')
                ->pluck('id')
                ->map(static fn ($id): string => (string) $id)
                ->all();

            $inactiveBrandIds = DB::table('tenant_brands')
                ->where('tenant_id', $store->tenant_id)
                ->where('status', 'inactive')
                ->pluck('id')
                ->map(static fn ($id): string => (string) $id)
                ->all();

            $catProductCounts = DB::table('store_items')
                ->where('store_id', $store->id)
                ->where('status', 'active')
                ->where('is_available', true)
                ->whereNull('deleted_at')
                ->selectRaw('category_id, count(*) as total')
                ->groupBy('category_id')
                ->pluck('total', 'category_id');

            $categoryTranslationsFromSettings = is_array($tenant?->settings['category_translations'] ?? null)
                ? $tenant->settings['category_translations']
                : [];

            $allCategories = $rawCategories->map(function ($cat) use ($hiddenCatIds, $catProductCounts, $categoryTranslationsFromSettings) {
                $rawTranslations = null;
                if (property_exists($cat, 'translations') && $cat->translations !== null) {
                    $rawTranslations = is_string($cat->translations)
                        ? json_decode($cat->translations, true)
                        : $cat->translations;
                }
                if (! is_array($rawTranslations) || $rawTranslations === []) {
                    $fallback = $categoryTranslationsFromSettings[(string) $cat->id] ?? null;
                    $rawTranslations = is_array($fallback) ? $fallback : [];
                }

                return [
                    'id' => $cat->id,
                    'parent_id' => $cat->parent_id,
                    'code' => $cat->code,
                    'name' => $cat->name,
                    'description' => $cat->description,
                    'image' => $cat->image,
                    'sort_order' => (int) ($cat->sort_order ?? 0),
                    'kiosk_visible' => ! in_array((string) $cat->id, $hiddenCatIds, true),
                    'products_count' => (int) ($catProductCounts[$cat->id] ?? 0),
                    'translations' => $rawTranslations !== [] ? $rawTranslations : (object) [],
                ];
            })->values();

            $visibleParentCategories = $allCategories
                ->filter(fn ($c) => empty($c['parent_id']) && $c['kiosk_visible'])
                ->values();

            $categoryNames = $allCategories->pluck('name', 'id');

            $hasSortOrder = Schema::hasColumn('store_items', 'sort_order');
            $itemsQuery = StoreItem::query()
                ->where('store_id', $store->id)
                ->where('status', 'active');
            if ($hasSortOrder) {
                $itemsQuery->orderBy('sort_order');
            }
            $items = $itemsQuery
                ->orderBy('name_override')
                ->orderBy('sku')
                ->get();

            $masterIds = $items->pluck('master_product_id')->filter()->values();
            $masterMap = $masterIds->isNotEmpty()
                ? DB::table($this->catalog('products'))->whereIn('id', $masterIds)->get(['id', 'name', 'image_url', 'reference_mrp_paise'])->keyBy('id')
                : collect();

            $itemIds = $items->pluck('id')->values();
            $latestPrices = collect();
            $stockBalances = collect();
            $primaryBarcodes = collect();
            $allBarcodesByItem = collect();
            $unitsById = Schema::hasTable('tenant_units')
                ? DB::table('tenant_units')->where('tenant_id', $store->tenant_id)->pluck('short_name', 'id')
                : collect();

            if ($itemIds->isNotEmpty()) {
                $nowPriceTs = now();
                $latestPrices = DB::table('store_item_prices')
                    ->whereIn('store_item_id', $itemIds)
                    ->where(function ($q) use ($nowPriceTs): void {
                        $q->whereNull('ends_at')->orWhere('ends_at', '>', $nowPriceTs);
                    })
                    ->where(function ($q) use ($nowPriceTs): void {
                        $q->whereNull('starts_at')->orWhere('starts_at', '<=', $nowPriceTs);
                    })
                    ->orderByDesc('starts_at')
                    ->orderByDesc('created_at')
                    ->get()
                    ->unique('store_item_id')
                    ->keyBy('store_item_id');

                $stockBalances = DB::table('stock_balances')
                    ->where('store_id', $store->id)
                    ->whereIn('store_item_id', $itemIds)
                    ->get(['store_item_id', 'on_hand', 'reserved'])
                    ->mapWithKeys(fn ($b) => [$b->store_item_id => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0))]);

                $barcodeRows = DB::table('store_item_barcodes')
                    ->whereIn('store_item_id', $itemIds)
                    ->orderBy('created_at')
                    ->get(['store_item_id', 'value_normalised']);

                $allBarcodesByItem = $barcodeRows
                    ->groupBy('store_item_id')
                    ->map(static fn ($rows): array => $rows
                        ->pluck('value_normalised')
                        ->map(static fn ($v): string => trim((string) $v))
                        ->filter(static fn (string $v): bool => $v !== '')
                        ->unique()
                        ->values()
                        ->all());

                $primaryBarcodes = $allBarcodesByItem->map(static fn (array $codes): ?string => $codes[0] ?? null);
            }

            $allProducts = $items->map(function (StoreItem $item) use ($masterMap, $latestPrices, $stockBalances, $primaryBarcodes, $allBarcodesByItem, $unitsById, $categoryNames) {
                $details = is_array($item->details) ? $item->details : [];
                $priceRow = $latestPrices[$item->id] ?? null;
                $masterRow = $item->master_product_id ? ($masterMap[$item->master_product_id] ?? null) : null;
                $sellingPaise = (int) ($priceRow?->selling_price_paise ?? 0);
                $mrpPaise = ($priceRow && $priceRow->mrp_paise !== null) ? (int) $priceRow->mrp_paise : $sellingPaise;
                $masterRefMrp = ($masterRow && isset($masterRow->reference_mrp_paise) && $masterRow->reference_mrp_paise !== null)
                    ? (int) $masterRow->reference_mrp_paise
                    : null;
                if ($sellingPaise > 0 && ($mrpPaise <= $sellingPaise) && $masterRefMrp !== null && $masterRefMrp > $sellingPaise) {
                    $mrpPaise = $masterRefMrp;
                }
                $onHand = (float) ($stockBalances[$item->id] ?? 0);
                if ((bool) $item->track_stock && ComboStockService::isComboDetails($details)) {
                    $onHand = app(ComboStockService::class)->maxBuildableQty($item, (string) $item->store_id);
                }
                $kioskVisible = ($details['kiosk_visible'] ?? true) !== false;
                $isAvailable = (bool) ($item->is_available ?? true);
                $soldBy = strtolower(trim((string) ($details['sold_by'] ?? ''))) === 'weight'
                    || in_array(strtolower(trim((string) ($details['product_type'] ?? $details['type'] ?? ''))), ['weighted', 'loose', 'weight'], true)
                    ? 'weight'
                    : 'unit';
                $unitShort = ($item->unit_id && isset($unitsById[$item->unit_id]))
                    ? (string) $unitsById[$item->unit_id]
                    : (string) ($details['unit'] ?? ($soldBy === 'weight' ? 'kg' : 'pcs'));
                $itemBarcodes = $allBarcodesByItem[$item->id] ?? [];

                return [
                    'id' => $item->id,
                    'sku' => $item->sku,
                    'barcode' => (string) ($primaryBarcodes[$item->id] ?? $item->sku),
                    'barcodes' => array_values($itemBarcodes),
                    'name' => $item->name_override ?: ($masterRow?->name ?? $item->sku),
                    'sold_by' => $soldBy,
                    'unit' => $unitShort,
                    'description' => (string) ($details['description'] ?? ''),
                    'selling_price_paise' => $sellingPaise,
                    'mrp_paise' => $mrpPaise,
                    'gst_bps' => (int) ($item->gst_bps ?? 0),
                    'category_id' => $item->category_id,
                    'category_name' => $item->category_id ? ($categoryNames[$item->category_id] ?? null) : null,
                    'sub_category_id' => $item->sub_category_id,
                    'brand_id' => $item->brand_id,
                    'image' => $item->image ?: ($item->image_url ?: ($details['image'] ?? ($masterRow?->image_url ?? null))),
                    'on_hand' => $isAvailable ? $onHand : 0.0,
                    'available_qty' => $isAvailable ? $onHand : 0.0,
                    'track_stock' => (bool) $item->track_stock,
                    'is_available' => $isAvailable,
                    'in_stock' => $isAvailable && (! $item->track_stock || $onHand > 0),
                    'can_order' => $isAvailable && (! $item->track_stock || $onHand > 0),
                    'kiosk_visible' => $kioskVisible,
                    'online_visible' => (bool) $item->online_visible,
                    'is_popular' => ! empty($details['is_popular']) || ! empty($details['featured']),
                    'sort_order' => (int) ($item->sort_order ?? 0),
                    'variant_group_id' => $details['variant_group_id'] ?? null,
                    'variant_parent_name' => $details['variant_parent_name'] ?? null,
                    'variant_label' => $details['variant_label'] ?? null,
                    'translations' => is_array($item->translations) ? $item->translations : (is_array($details['translations'] ?? null) ? $details['translations'] : []),
                ];
            })->filter(fn ($p) => (int) $p['selling_price_paise'] > 0)->values();

            $availableOnly = $request->boolean('available_only');
            $hiddenOrInactiveCatIds = array_values(array_unique(array_merge($hiddenCatIds, $inactiveCatIds)));
            $visibleProducts = $allProducts->filter(function ($p) use ($hiddenOrInactiveCatIds, $inactiveBrandIds, $availableOnly) {
                if ($availableOnly && ! $p['is_available']) {
                    return false;
                }
                if (! $p['kiosk_visible']) {
                    return false;
                }
                if ($p['category_id'] && in_array((string) $p['category_id'], $hiddenOrInactiveCatIds, true)) {
                    return false;
                }
                if (! empty($p['sub_category_id']) && in_array((string) $p['sub_category_id'], $hiddenOrInactiveCatIds, true)) {
                    return false;
                }
                if (! empty($p['brand_id']) && in_array((string) $p['brand_id'], $inactiveBrandIds, true)) {
                    return false;
                }

                return true;
            })->values();

            $onlineSettings = is_array($store->settings['online_store'] ?? null) ? $store->settings['online_store'] : [];
            $taxCalculator = app(OrderTaxCalculator::class);
            $taxCfg = $taxCalculator->storeTaxConfig($store);
            $taxInclusive = $taxCalculator->isTaxInclusive($store);
            $kioskGlobalTaxRates = OrderTaxCalculator::formatGlobalTaxRatesForApi($taxCfg['global_tax_rates']);

            $gateways = DB::table('payment_gateways')
                ->where('store_id', $store->id)
                ->where('status', 'active')
                ->whereNotIn('provider', ['cod', 'cash', 'pay_at_counter', 'khata'])
                ->get(['provider', 'mode', 'is_default']);
            $primaryGw = $gateways->firstWhere('is_default', true) ?? $gateways->first();
            $configuredVpa = trim((string) (
                $store->settings['gateway_configs']['upi_qr']['upi_vpa']
                ?? ($store->settings['gateway_configs']['phonepe']['upi_vpa']
                ?? ($store->settings['online_store']['payments']['phonepe']['upi_vpa']
                ?? ($store->settings['online_store']['payments']['upiQr']['vpa']
                ?? ($store->settings['online_store']['payments']['upiVpaId']
                ?? ''))))
            ));
            $hasValidVpa = (bool) preg_match('/^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,64}$/', $configuredVpa);
            $activeProviders = $gateways->pluck('provider')->map(static fn ($p): string => (string) $p)->values()->all();
            if ($hasValidVpa && ! in_array('upi', $activeProviders, true) && ! in_array('upi_qr', $activeProviders, true)) {
                $activeProviders[] = 'upi';
            }
            $activeProvider = $primaryGw?->provider ?? ($hasValidVpa ? 'upi' : null);
            $testModeAllowed = $this->isStoreGatewayTestMode($store);

            return [
                'store' => [
                    'id' => $store->id,
                    'tenant_id' => $store->tenant_id,
                    'name' => $store->name,
                    'code' => $store->code,
                    'slug' => $store->public_slug ?: $store->code,
                    'city' => $store->city,
                    'address_line' => $store->address_line,
                    'phone' => $store->phone ?? ($onlineSettings['basics']['supportPhone'] ?? ''),
                    'logo_url' => $onlineSettings['branding']['logoUrl'] ?? ($onlineSettings['basics']['logoUrl'] ?? null),
                    'gstin' => $store->gstin,
                    'timezone' => $store->timezone ?: 'Asia/Kolkata',
                    'tax_inclusive' => $taxInclusive,
                    'gst_pricing_mode' => $taxInclusive ? 'inclusive' : 'exclusive',
                    'tax_enabled' => $taxCfg['tax_enabled'],
                    'tax_scope' => $taxCfg['tax_scope'],
                    'global_tax_rates' => $kioskGlobalTaxRates,
                ],
                'terminal' => $activeTerminal ? [
                    'id' => $activeTerminal->id,
                    'name' => $activeTerminal->name,
                    'code' => $activeTerminal->code,
                    'kind' => $activeTerminal->kind,
                    'has_pin' => ! empty($activeTerminal->pin_hash),
                    'is_paired' => ! empty($activeTerminal->paired_at),
                    'device_name' => $activeTerminal->device_name,
                ] : null,
                'kiosk_settings' => $kioskSettings,
                'popular_items_settings' => $this->popularItemsSettingsFor($store),
                'recommendation_rules' => Schema::hasTable('recommendation_rules')
                    ? array_map(
                        static fn (array $rule): array => array_merge($rule, [
                            'min_cart_paise' => $rule['min_cart_paise'] ?? null,
                            'headline' => $rule['headline'] ?? null,
                            'hide_out_of_stock' => (bool) ($rule['hide_out_of_stock'] ?? true),
                        ]),
                        app(RecommendationResolver::class)->activeRulesForChannel(
                            (string) $store->tenant_id,
                            (string) $store->id,
                            'kiosk',
                        ),
                    )
                    : [],
                'categories' => $visibleParentCategories,
                'all_categories' => $allCategories->filter(fn ($c) => empty($c['parent_id']))->values(),
                'products' => $visibleProducts,
                'all_products' => $allProducts,
                'payment_config' => [
                    'active_provider' => $activeProvider,
                    'mode' => $primaryGw?->mode ?? ($hasValidVpa ? 'live' : 'unconfigured'),
                    'active_providers' => $activeProviders,
                    'test_simulation_allowed' => $testModeAllowed,
                ],
                'availability' => $this->hoursFor($store),
            ];
        });

        return ApiResponse::ok($payload);
    }

    public function publicFashionStoreBootstrap(Request $request): JsonResponse
    {
        $store = TerminalController::resolvePublicStore(
            $request->query('branch_id') ?? $request->query('store_id'),
            $request->query('store') ?? $request->query('slug'),
            null,
        );
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found for fashion boutique.', 404);
        }

        $payload = app(TenantContext::class)->withoutTenantScope(function () use ($store): array {
            $fashionSettings = array_replace_recursive(
                self::defaultFashionStoreSettings($store),
                is_array($store->settings['fashion_store'] ?? null) ? $store->settings['fashion_store'] : [],
            );

            $integrations = is_array($store->settings['integrations'] ?? null) ? $store->settings['integrations'] : [];
            $tryonConfig = is_array($integrations['tryon'] ?? null) ? $integrations['tryon'] : [];
            $tryonFields = is_array($tryonConfig['fields'] ?? null) ? $tryonConfig['fields'] : [];

            $categories = DB::table('tenant_categories')
                ->where('tenant_id', $store->tenant_id)
                ->where('status', 'active')
                ->orderBy('sort_order')
                ->orderBy('name')
                ->get(['id', 'name', 'image']);
            $catMap = $categories->pluck('name', 'id');

            $brands = DB::table('tenant_brands')
                ->where('tenant_id', $store->tenant_id)
                ->where(function ($q): void {
                    $q->whereNull('status')->orWhere('status', '!=', 'inactive');
                })
                ->pluck('name', 'id');

            $items = StoreItem::query()
                ->where('store_id', $store->id)
                ->where('status', 'active')
                ->orderByDesc('updated_at')
                ->get();

            $itemIds = $items->pluck('id')->values();
            $prices = collect();
            $balances = collect();
            if ($itemIds->isNotEmpty()) {
                $prices = DB::table('store_item_prices')
                    ->whereIn('store_item_id', $itemIds)
                    ->orderByDesc('starts_at')
                    ->get()
                    ->unique('store_item_id')
                    ->keyBy('store_item_id');

                $balances = DB::table('stock_balances')
                    ->where('store_id', $store->id)
                    ->whereIn('store_item_id', $itemIds)
                    ->get(['store_item_id', 'on_hand', 'reserved'])
                    ->mapWithKeys(fn ($b) => [$b->store_item_id => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0))]);
            }

            $fashionProducts = $items
                ->filter(function (StoreItem $item): bool {
                    $d = is_array($item->details) ? $item->details : [];

                    return ! empty($d['fashion_enabled']) || ! empty($d['is_fashion_item']);
                })
                ->map(function (StoreItem $item) use ($prices, $balances, $catMap, $brands): array {
                    $d = is_array($item->details) ? $item->details : [];
                    $priceRow = $prices[$item->id] ?? null;
                    $sellingPaise = (int) ($priceRow?->selling_price_paise ?? 0);
                    $mrpPaise = (int) ($priceRow?->mrp_paise ?? $sellingPaise);
                    $rawOnHand = isset($balances[$item->id]) ? (float) $balances[$item->id] : 0.0;
                    $isAvailable = (bool) ($item->is_available ?? true);

                    return [
                        'id' => $item->id,
                        'name' => $item->name_override ?: $item->sku,
                        'sku' => $item->sku,
                        'selling_price_paise' => $sellingPaise,
                        'mrp_paise' => $mrpPaise,
                        'category' => $d['fashion_category'] ?? ($item->category_id ? ($catMap[$item->category_id] ?? 'Fashion') : 'Fashion'),
                        'catalog_category' => $item->category_id ? ($catMap[$item->category_id] ?? null) : null,
                        'brand' => $item->brand_id ? ($brands[$item->brand_id] ?? null) : null,
                        'image' => $item->image ?: ($item->image_url ?: ($d['image'] ?? null)),
                        'tryon_cutout_url' => $d['tryon_cutout_url'] ?? ($item->image ?: ($item->image_url ?: null)),
                        'on_hand' => $isAvailable ? $rawOnHand : 0.0,
                        'track_stock' => (bool) $item->track_stock,
                        'is_available' => $isAvailable,
                        'in_stock' => $isAvailable && (! $item->track_stock || $rawOnHand > 0),
                        'fashion_enabled' => true,
                        'gender' => (string) ($d['gender'] ?? 'Women'),
                        'fashion_category' => (string) ($d['fashion_category'] ?? 'Outerwear'),
                        'tryon_category' => (string) ($d['tryon_category'] ?? 'upper_body'),
                        'sizes' => is_array($d['sizes'] ?? null) && ! empty($d['sizes']) ? array_values($d['sizes']) : ['S', 'M', 'L', 'XL'],
                        'colors' => is_array($d['colors'] ?? null) ? array_values($d['colors']) : [],
                        'fabric' => (string) ($d['fabric'] ?? ''),
                        'fit_type' => (string) ($d['fit_type'] ?? 'Regular Fit'),
                        'note' => (string) ($d['note'] ?? ''),
                        'featured' => ! empty($d['featured']),
                    ];
                })
                ->values();

            return [
                'store' => [
                    'id' => $store->id,
                    'tenant_id' => $store->tenant_id,
                    'name' => $store->name,
                    'slug' => $store->public_slug ?: $store->code,
                    'city' => $store->city,
                    'address_line' => $store->address_line,
                    'phone' => $store->phone ?? '',
                ],
                'fashion_store_settings' => $fashionSettings,
                'tryon_config' => [
                    'status' => $tryonConfig['status'] ?? 'disconnected',
                    'integration_mode' => $tryonFields['tryon_integration_mode'] ?? ($fashionSettings['tryon_integration_mode'] ?? 'catalog_bridge'),
                    'allow_personal_photos' => ($tryonFields['allow_personal_photos'] ?? 'true') !== 'false',
                    'allow_avatar_presets' => ($tryonFields['auto_drape_fitting'] ?? 'true') !== 'false',
                ],
                'categories' => $categories,
                'products' => $fashionProducts,
            ];
        });

        return ApiResponse::ok($payload);
    }

    public function publicKioskPaymentQr(Request $request, PaymentGatewayService $gateways): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'amount_paise' => ['required', 'integer', 'min:100'],
            'order_ref' => ['nullable', 'string', 'max:64'],
            'provider' => ['nullable', 'string', 'max:40'],
        ]);

        $store = $this->resolvePublicKioskRequestStore($request, $data);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }

        $orderRef = substr((string) ($data['order_ref'] ?? ('KSK-'.date('YmdHis'))), 0, 64);
        $amountPaise = (int) $data['amount_paise'];
        $requestedProvider = isset($data['provider']) ? strtolower(trim((string) $data['provider'])) : null;
        if ($requestedProvider === '' || $requestedProvider === 'upi_test') {
            $requestedProvider = null;
        }
        $testModeAllowed = $this->isStoreGatewayTestMode($store);

        $qr = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($gateways, $store, $amountPaise, $orderRef, $requestedProvider) {
            return $gateways->generatePosQr($store, $amountPaise, $orderRef, $requestedProvider);
        });

        if (! ($qr['success'] ?? false)) {
            return ApiResponse::error(
                'payment.gateway_unavailable',
                'No active UPI payment gateway is configured for this store.',
                422,
                ['gateway_error' => $qr['error'] ?? null],
            );
        }

        if (empty($qr['transaction_id'])) {
            $qr['transaction_id'] = 'KSKTXN-'.strtoupper(Str::random(10));
        }
        $qr['amount_paise'] = $amountPaise;
        $qr['order_ref'] = $orderRef;
        $qr['is_test_mode'] = $testModeAllowed;
        $qr['test_simulation_allowed'] = $testModeAllowed;

        return ApiResponse::ok($qr);
    }

    /**
     * CRIT-26: Dynamically resolve the store/tenant's active concrete UPI payment gateway
     * instead of hardcoding 'phonepe' when payment_method/provider is 'upi_qr', 'upi', or omitted.
     */
    public function resolveActiveUpiProvider(Store $store, ?string $requested = null): ?string
    {
        $concrete = ['phonepe', 'razorpay', 'paytm', 'stripe'];
        $req = strtolower(trim((string) ($requested ?? '')));
        if ($req !== '' && in_array($req, $concrete, true)) {
            return $req;
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $preferredCandidates = array_values(array_filter(array_unique([
            strtolower(trim((string) ($settings['kiosk']['payment_provider'] ?? ''))),
            strtolower(trim((string) ($settings['kiosk']['upi_provider'] ?? ''))),
            strtolower(trim((string) ($settings['default_payment_provider'] ?? ''))),
            strtolower(trim((string) ($settings['payment_provider'] ?? ''))),
            strtolower(trim((string) ($settings['online_store']['payments']['defaultProvider'] ?? ''))),
        ]), static fn (string $p): bool => in_array($p, $concrete, true)));

        if (Schema::hasTable('payment_gateways')) {
            $activeProviders = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($store, $concrete): array {
                $storeRows = DB::table('payment_gateways')
                    ->where('store_id', $store->id)
                    ->where('status', 'active')
                    ->whereNotNull('credentials_ciphertext')
                    ->whereIn('provider', $concrete)
                    ->orderByDesc('updated_at')
                    ->pluck('provider')
                    ->map(static fn ($p): string => strtolower(trim((string) $p)))
                    ->values()
                    ->all();

                if ($storeRows !== []) {
                    return $storeRows;
                }

                return DB::table('payment_gateways')
                    ->where('tenant_id', $store->tenant_id)
                    ->where('status', 'active')
                    ->whereNotNull('credentials_ciphertext')
                    ->whereIn('provider', $concrete)
                    ->orderByDesc('updated_at')
                    ->pluck('provider')
                    ->map(static fn ($p): string => strtolower(trim((string) $p)))
                    ->values()
                    ->all();
            });

            foreach ($preferredCandidates as $pref) {
                if (in_array($pref, $activeProviders, true)) {
                    return $pref;
                }
            }
            if ($activeProviders !== []) {
                return $activeProviders[0];
            }
        }

        $gwConfigs = is_array($settings['gateway_configs'] ?? null) ? $settings['gateway_configs'] : [];
        foreach (array_merge($preferredCandidates, $concrete) as $candidate) {
            $cfg = is_array($gwConfigs[$candidate] ?? null) ? $gwConfigs[$candidate] : null;
            if ($cfg !== null
                && ($cfg['enabled'] ?? true) !== false
                && trim((string) ($cfg['key_id'] ?? '')) !== ''
                && trim((string) ($cfg['key_secret'] ?? '')) !== ''
            ) {
                return $candidate;
            }
        }

        return null;
    }

    public function publicKioskPaymentStatus(Request $request, PaymentGatewayService $gateways): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'transaction_id' => ['required', 'string', 'max:120'],
            'provider' => ['nullable', 'string', 'max:40'],
            'simulate_paid' => ['nullable', 'boolean'],
            'expected_amount_paise' => ['nullable', 'integer', 'min:0'],
            'amount_paise' => ['nullable', 'integer', 'min:0'],
        ]);

        $store = $this->resolvePublicKioskRequestStore($request, $data);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }

        $txnId = (string) $data['transaction_id'];
        $requestedProvider = strtolower(trim((string) ($data['provider'] ?? '')));
        $resolvedProvider = $this->resolveActiveUpiProvider($store, $requestedProvider !== '' ? $requestedProvider : null);
        $provider = $resolvedProvider ?? ($requestedProvider !== '' ? $requestedProvider : 'phonepe');
        $expectedAmountPaise = isset($data['expected_amount_paise']) ? (int) $data['expected_amount_paise'] : null;

        $isLocalOrTesting = app()->environment(['local', 'testing']);
        $testModeAllowed = $isLocalOrTesting && $this->isStoreGatewayTestMode($store);

        if (! empty($data['simulate_paid'])) {
            if (! $isLocalOrTesting) {
                return ApiResponse::error('payment.simulation_forbidden', 'Payment simulation is not allowed in this environment.', 403);
            }
            if (! $testModeAllowed) {
                return ApiResponse::error('payment.live_gateway_required', 'Live payment gateway active — scan the QR with UPI to pay.', 422);
            }
            $simAmount = isset($data['amount_paise'])
                ? (int) $data['amount_paise']
                : $expectedAmountPaise;
            cache()->put("kiosk_qr_paid_{$store->id}_{$txnId}", [
                'paid' => true,
                'amount_paise' => $simAmount,
            ], now()->addMinutes(20));
        }

        $cachedSim = $isLocalOrTesting ? cache()->get("kiosk_qr_paid_{$store->id}_{$txnId}") : null;
        if ($cachedSim === true || (is_array($cachedSim) && ! empty($cachedSim['paid']))) {
            $simPaidAmount = is_array($cachedSim) && array_key_exists('amount_paise', $cachedSim) && $cachedSim['amount_paise'] !== null
                ? (int) $cachedSim['amount_paise']
                : $expectedAmountPaise;

            return ApiResponse::ok([
                'paid' => true,
                'status' => 'COMPLETED',
                'provider' => $provider,
                'transaction_id' => $txnId,
                'amount_paise' => $simPaidAmount,
            ]);
        }

        if ($resolvedProvider === null && in_array($requestedProvider, ['upi', 'upi_qr'], true)) {
            return ApiResponse::ok([
                'paid' => false,
                'status' => 'PENDING',
                'provider' => $requestedProvider,
                'transaction_id' => $txnId,
            ]);
        }

        $status = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($gateways, $store, $txnId, $provider, $expectedAmountPaise) {
            return $gateways->verifyPosQrStatus($store, $txnId, $provider, $expectedAmountPaise);
        });

        return ApiResponse::ok(array_merge($status, [
            'provider' => $provider,
            'transaction_id' => $txnId,
        ]));
    }

    /**
     * POST /api/v1/kiosk/coupons/validate
     * POST /api/v1/org-kiosk/stores/{store}/coupons/validate
     * Read-only promo code validation against the store's coupons.
     */
    public function validateCoupon(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'code' => ['required', 'string', 'max:64'],
            'subtotal_paise' => ['nullable', 'integer', 'min:0'],
            'customer_phone' => ['nullable', 'string', 'max:24'],
            'lines' => ['nullable', 'array', 'max:100'],
            'lines.*.store_item_id' => ['required_with:lines', 'string'],
            'lines.*.qty' => ['required_with:lines', 'numeric', 'gt:0'],
            'items' => ['nullable', 'array', 'max:100'],
            'items.*.store_item_id' => ['required_with:items', 'string'],
            'items.*.qty' => ['required_with:items', 'numeric', 'gt:0'],
        ]);

        $store = $this->resolvePublicKioskRequestStore($request, $data);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }

        $rawLines = ! empty($data['lines']) && is_array($data['lines'])
            ? $data['lines']
            : (! empty($data['items']) && is_array($data['items']) ? $data['items'] : []);

        return app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($store, $data, $rawLines): JsonResponse {
            $subtotalPaise = (int) ($data['subtotal_paise'] ?? 0);
            if ($rawLines !== []) {
                $itemIds = array_values(array_unique(array_filter(array_map(
                    static fn (array $l): string => trim((string) ($l['store_item_id'] ?? '')),
                    $rawLines
                ), static fn (string $id): bool => $id !== '' && Str::isUuid($id))));

                if ($itemIds !== []) {
                    $validItemIds = StoreItem::query()
                        ->where('store_id', $store->id)
                        ->where('status', 'active')
                        ->whereIn('id', $itemIds)
                        ->pluck('id')
                        ->map(static fn ($id): string => (string) $id)
                        ->flip()
                        ->all();

                    $pricesByItem = ActiveItemPrice::forItems(array_keys($validItemIds));
                    $computedSubtotal = 0;
                    foreach ($rawLines as $line) {
                        $id = trim((string) ($line['store_item_id'] ?? ''));
                        $qty = (float) ($line['qty'] ?? 0);
                        if ($id === '' || $qty <= 0 || ! isset($pricesByItem[$id])) {
                            continue;
                        }
                        $computedSubtotal += (int) round(((int) $pricesByItem[$id]->selling_price_paise) * $qty);
                    }
                    if ($computedSubtotal > 0) {
                        $subtotalPaise = $computedSubtotal;
                    }
                }
            }

            if ($subtotalPaise <= 0) {
                return ApiResponse::error('coupon.empty_cart', 'Add items to your cart before applying a promo code.', 422);
            }

            $eval = $this->evaluateKioskCoupon(
                $store,
                (string) $data['code'],
                $subtotalPaise,
                isset($data['customer_phone']) ? (string) $data['customer_phone'] : null,
            );

            if (! $eval['ok']) {
                return ApiResponse::error(
                    (string) ($eval['error_code'] ?? 'coupon.invalid'),
                    (string) ($eval['message'] ?? 'Promo code is not valid.'),
                    422,
                );
            }

            /** @var object $coupon */
            $coupon = $eval['coupon'];

            return ApiResponse::ok([
                'valid' => true,
                'coupon_id' => (string) $coupon->id,
                'code' => (string) $coupon->code,
                'kind' => (string) $coupon->kind,
                'value' => (int) $coupon->value,
                'discount_paise' => (int) $eval['discount_paise'],
                'label' => (string) ($eval['label'] ?? ''),
                'description' => (string) ($coupon->description ?? $eval['label'] ?? ''),
                'message' => (string) ($eval['message'] ?? 'Promo code applied.'),
            ]);
        });
    }

    /**
     * POST /api/v1/kiosk/cart/quote
     * POST /api/v1/org-kiosk/stores/{store}/cart/quote
     * Authoritative server-side Kiosk cart quote matching PlaceOrder / kioskOrder 1:1.
     */
    public function quoteCart(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'lines' => ['required_without:items', 'nullable', 'array', 'min:1', 'max:100'],
            'lines.*.store_item_id' => ['required_with:lines', 'string'],
            'lines.*.qty' => ['required_with:lines', 'numeric', 'gt:0', 'max:999'],
            'items' => ['required_without:lines', 'nullable', 'array', 'min:1', 'max:100'],
            'items.*.store_item_id' => ['required_with:items', 'string'],
            'items.*.qty' => ['required_with:items', 'numeric', 'gt:0', 'max:999'],
            'coupon_code' => ['nullable', 'string', 'max:64'],
            'carry_bag' => ['nullable', 'boolean'],
            'carry_bag_paise' => ['nullable', 'integer', 'min:0'],
            'carry_bag_fee_paise' => ['nullable', 'integer', 'min:0'],
            'customer_phone' => ['nullable', 'string', 'max:24'],
        ]);

        $store = $this->resolvePublicKioskRequestStore($request, $data);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }

        $rawLines = ! empty($data['lines']) && is_array($data['lines'])
            ? $data['lines']
            : (is_array($data['items'] ?? null) ? $data['items'] : []);

        $kioskConfig = TerminalController::resolveKioskSettings($store);

        return app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($store, $data, $rawLines, $kioskConfig): JsonResponse {
            $itemIds = array_values(array_unique(array_filter(array_map(
                static fn (array $l): string => trim((string) ($l['store_item_id'] ?? '')),
                $rawLines
            ), static fn (string $id): bool => $id !== '' && Str::isUuid($id))));

            $itemsById = $itemIds === []
                ? collect()
                : StoreItem::query()
                    ->where('store_id', $store->id)
                    ->whereIn('id', $itemIds)
                    ->get()
                    ->keyBy('id');

            $pricesByItem = ActiveItemPrice::forItems($itemIds);

            $masterIds = $itemsById->pluck('master_product_id')->filter()->unique()->values()->all();
            $mastersById = $masterIds !== []
                ? Product::query()->whereIn('id', $masterIds)->get(['id', 'name', 'tax_class_id'])->keyBy('id')
                : collect();

            $stockBalances = $itemIds === []
                ? collect()
                : DB::table('stock_balances')
                    ->where('store_id', $store->id)
                    ->whereIn('store_item_id', $itemIds)
                    ->get(['store_item_id', 'on_hand', 'reserved'])
                    ->mapWithKeys(static fn ($b) => [(string) $b->store_item_id => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0))]);

            $blockedCats = Schema::hasTable('time_slots')
                ? (TimeSlot::evaluateRestrictions((string) $store->tenant_id, (string) $store->id, 'kiosk')['blocked_category_ids'] ?? [])
                : [];

            $comboService = app(ComboStockService::class);

            $validEntries = [];
            $unavailableLines = [];
            $subtotalPaise = 0;

            foreach ($rawLines as $rawLine) {
                $itemId = trim((string) ($rawLine['store_item_id'] ?? ''));
                $qty = (float) ($rawLine['qty'] ?? 0);
                if ($itemId === '' || $qty <= 0) {
                    continue;
                }

                /** @var StoreItem|null $item */
                $item = $itemsById->get($itemId);
                if (! $item || (string) ($item->status ?? 'active') !== 'active') {
                    $unavailableLines[] = [
                        'store_item_id' => $itemId,
                        'name' => $item ? (string) ($item->name_override ?: $item->sku) : 'Item',
                        'qty' => $qty,
                        'available_qty' => 0.0,
                        'reason' => 'Item is not available at the kiosk.',
                    ];

                    continue;
                }

                $details = is_array($item->details) ? $item->details : [];
                $master = $item->master_product_id ? $mastersById->get((string) $item->master_product_id) : null;
                $name = (string) ($item->name_override ?: ($master?->name ?: $item->sku));

                if (($details['kiosk_visible'] ?? true) === false) {
                    $unavailableLines[] = [
                        'store_item_id' => (string) $item->id,
                        'name' => $name,
                        'qty' => $qty,
                        'available_qty' => 0.0,
                        'reason' => 'Item is currently hidden from the kiosk menu.',
                    ];

                    continue;
                }

                if (($item->is_available ?? true) === false) {
                    $unavailableLines[] = [
                        'store_item_id' => (string) $item->id,
                        'name' => $name,
                        'qty' => $qty,
                        'available_qty' => 0.0,
                        'reason' => 'Currently unavailable.',
                    ];

                    continue;
                }

                if ($blockedCats !== [] && ! empty($item->category_id) && in_array((string) $item->category_id, $blockedCats, true)) {
                    $unavailableLines[] = [
                        'store_item_id' => (string) $item->id,
                        'name' => $name,
                        'qty' => $qty,
                        'available_qty' => 0.0,
                        'reason' => 'Not available in the current time slot.',
                    ];

                    continue;
                }

                $price = $pricesByItem[(string) $item->id] ?? null;
                if (! $price) {
                    $unavailableLines[] = [
                        'store_item_id' => (string) $item->id,
                        'name' => $name,
                        'qty' => $qty,
                        'available_qty' => 0.0,
                        'reason' => 'Item has no active price.',
                    ];

                    continue;
                }

                $trackStock = (bool) ($item->track_stock ?? true);
                $isCombo = ComboStockService::isComboDetails($details);
                $availableQty = null;
                $inStock = true;
                $stockReason = null;

                if ($trackStock) {
                    $availableQty = $isCombo
                        ? $comboService->maxBuildableQty($item, (string) $store->id)
                        : max(0.0, (float) ($stockBalances[(string) $item->id] ?? 0.0));
                    if ($availableQty < $qty) {
                        $inStock = false;
                        $stockReason = $availableQty <= 0
                            ? 'Out of stock.'
                            : 'Only '.(fmod($availableQty, 1.0) === 0.0 ? (int) $availableQty : $availableQty).' left in stock.';
                        $unavailableLines[] = [
                            'store_item_id' => (string) $item->id,
                            'name' => $name,
                            'qty' => $qty,
                            'available_qty' => $availableQty,
                            'reason' => $stockReason,
                        ];
                    }
                }

                $unitPricePaise = (int) $price->selling_price_paise;
                $grossPaise = (int) round($unitPricePaise * $qty);
                $subtotalPaise += $grossPaise;

                $validEntries[] = [
                    'item' => $item,
                    'name' => $name,
                    'sku' => (string) $item->sku,
                    'qty' => $qty,
                    'unit_price_paise' => $unitPricePaise,
                    'gross_paise' => $grossPaise,
                    'tax_class_id' => $master?->tax_class_id ? (string) $master->tax_class_id : null,
                    'in_stock' => $inStock,
                    'available_qty' => $availableQty,
                    'unavailable_reason' => $stockReason,
                ];
            }

            $rawCoupon = trim((string) ($data['coupon_code'] ?? ''));
            $cleanCoupon = strtoupper($rawCoupon);

            // Resolve optional customer ID for per-customer promotion limits when customer_phone is supplied
            $kioskCustomerId = null;
            if (! empty($data['customer_phone'])) {
                $tenDigits = substr(preg_replace('/\D+/', '', (string) $data['customer_phone']) ?? '', -10);
                if (strlen($tenDigits) === 10 && Schema::hasTable('customers')) {
                    $foundCustomerId = DB::table('customers')
                        ->where('tenant_id', $store->tenant_id)
                        ->whereNull('deleted_at')
                        ->where(function ($q) use ($tenDigits): void {
                            $q->where('phone_e164', $tenDigits)
                                ->orWhere('phone_e164', '+91'.$tenDigits)
                                ->orWhere('phone_e164', '91'.$tenDigits);
                        })
                        ->value('id');
                    if ($foundCustomerId) {
                        $kioskCustomerId = (string) $foundCustomerId;
                    }
                }
            }

            $promoLines = array_map(static fn (array $e): array => [
                'store_item_id' => (string) $e['item']->id,
                'qty' => (float) $e['qty'],
                'unit_price_paise' => (int) $e['unit_price_paise'],
                'line_total_paise' => (int) $e['gross_paise'],
                'category_id' => $e['item']->category_id ? (string) $e['item']->category_id : null,
                'sub_category_id' => ! empty($e['item']->sub_category_id) ? (string) $e['item']->sub_category_id : null,
                'brand_id' => $e['item']->brand_id ? (string) $e['item']->brand_id : null,
                'name' => (string) $e['name'],
            ], $validEntries);

            $promoEval = $subtotalPaise > 0
                ? app(PromotionEngineService::class)->evaluate(
                    (string) $store->tenant_id,
                    (string) $store->id,
                    'kiosk',
                    $promoLines,
                    $rawCoupon !== '' ? $rawCoupon : null,
                    $kioskCustomerId,
                )
                : [
                    'promo_discount_paise' => 0,
                    'applied_promotions' => [],
                    'free_items' => [],
                    'line_discounts' => [],
                ];

            $promoDiscountPaise = (int) ($promoEval['promo_discount_paise'] ?? 0);
            $appliedPromotions = is_array($promoEval['applied_promotions'] ?? null) ? $promoEval['applied_promotions'] : [];
            $freeItems = is_array($promoEval['free_items'] ?? null) ? $promoEval['free_items'] : [];

            $matchedPromoCode = $cleanCoupon !== '' && collect($appliedPromotions)->contains(
                static fn (array $ap): bool => strtoupper((string) ($ap['code'] ?? '')) === $cleanCoupon
            );

            $couponDiscountPaise = 0;
            $appliedCouponCode = $matchedPromoCode ? $cleanCoupon : null;
            $couponError = null;
            $couponMessage = $matchedPromoCode ? "Promotion {$cleanCoupon} applied." : null;

            if ($rawCoupon !== '' && ! $matchedPromoCode && $subtotalPaise > 0) {
                $eval = $this->evaluateKioskCoupon(
                    $store,
                    $rawCoupon,
                    max(0, $subtotalPaise - $promoDiscountPaise),
                    isset($data['customer_phone']) ? (string) $data['customer_phone'] : null,
                );
                if ($eval['ok']) {
                    /** @var object $coupon */
                    $coupon = $eval['coupon'];
                    $couponDiscountPaise = (int) $eval['discount_paise'];
                    $appliedCouponCode = (string) $coupon->code;
                    $couponMessage = (string) ($eval['message'] ?? '');
                } else {
                    $couponError = (string) ($eval['message'] ?? 'Promo code is not valid.');
                    $couponMessage = $couponError;
                }
            }

            $discountPaise = min($subtotalPaise, $promoDiscountPaise + $couponDiscountPaise);

            $carryBagPaise = $subtotalPaise > 0 ? $this->resolveKioskCarryBagPaise($data, $kioskConfig) : 0;

            $taxLines = array_map(static fn (array $e): array => [
                'item' => $e['item'],
                'tax_class_id' => $e['tax_class_id'],
                'qty' => $e['qty'],
                'unit_price_paise' => $e['unit_price_paise'],
            ], $validEntries);

            $taxCalc = app(OrderTaxCalculator::class)->calculate(
                store: $store,
                lines: $taxLines,
                discountPaise: $discountPaise,
                deliveryFeePaise: 0,
                packagingFeePaise: $carryBagPaise,
                dispatchStore: $store,
            );

            $quotedLines = [];
            foreach ($validEntries as $idx => $entry) {
                $computed = $taxCalc['lines'][$idx] ?? null;
                $quotedLines[] = [
                    'store_item_id' => (string) $entry['item']->id,
                    'sku' => $entry['sku'],
                    'name' => $entry['name'],
                    'qty' => (float) $entry['qty'],
                    'unit_price_paise' => (int) $entry['unit_price_paise'],
                    'gross_paise' => (int) $entry['gross_paise'],
                    'discount_paise' => (int) ($computed['discount_paise'] ?? 0),
                    'gst_bps' => (int) ($computed['gst_bps'] ?? 0),
                    'tax_paise' => (int) (($computed['gst_paise'] ?? 0) + ($computed['cess_paise'] ?? 0)),
                    'line_total_paise' => (int) ($computed['line_total_paise'] ?? $entry['gross_paise']),
                    'in_stock' => (bool) $entry['in_stock'],
                    'available_qty' => $entry['available_qty'],
                    'unavailable_reason' => $entry['unavailable_reason'],
                ];
            }

            return ApiResponse::ok([
                'subtotal_paise' => (int) $taxCalc['gross_subtotal_paise'],
                'discount_paise' => (int) $taxCalc['discount_paise'],
                'promo_discount_paise' => $promoDiscountPaise,
                'coupon_discount_paise' => $couponDiscountPaise,
                'applied_promotions' => $appliedPromotions,
                'free_items' => $freeItems,
                'taxable_subtotal_paise' => (int) $taxCalc['taxable_subtotal_paise'],
                'tax_paise' => (int) $taxCalc['total_tax_paise'],
                'cgst_paise' => (int) $taxCalc['cgst_paise'],
                'sgst_paise' => (int) $taxCalc['sgst_paise'],
                'igst_paise' => (int) $taxCalc['igst_paise'],
                'cess_paise' => (int) $taxCalc['cess_paise'],
                'tax_enabled' => (bool) ($taxCalc['tax_enabled'] ?? true),
                'tax_scope' => (string) ($taxCalc['tax_scope'] ?? 'per_product'),
                'tax_breakdown' => $taxCalc['tax_breakdown'] ?? [],
                'tax_inclusive' => (bool) $taxCalc['is_tax_inclusive'],
                'carry_bag_paise' => $carryBagPaise,
                'carry_bag_fee_paise' => $carryBagPaise,
                'total_paise' => (int) $taxCalc['grand_total_paise'],
                'grand_total_paise' => (int) $taxCalc['grand_total_paise'],
                'coupon_code' => $appliedCouponCode,
                'coupon_error' => $couponError,
                'coupon_message' => $couponMessage,
                'all_in_stock' => $unavailableLines === [],
                'can_checkout' => $unavailableLines === [] && $subtotalPaise > 0,
                'unavailable_lines' => $unavailableLines,
                'lines' => $quotedLines,
            ]);
        });
    }

    /**
     * POST /api/v1/kiosk/token/refresh
     * Delegates to KioskAppController::refreshToken() so paired Store Kiosk tokens rotate atomically.
     */
    public function refreshToken(Request $request): JsonResponse
    {
        return app(KioskAppController::class)->refreshToken($request);
    }

    /**
     * Resolve carry bag fee consistently across quoteCart() and kioskOrder().
     *
     * @param  array<string, mixed>  $data
     * @param  array<string, mixed>  $kioskConfig
     */
    private function resolveKioskCarryBagPaise(array $data, array $kioskConfig): int
    {
        $configuredFee = max(0, (int) ($kioskConfig['carry_bag_price_paise'] ?? ($kioskConfig['carry_bag_fee_paise'] ?? 0)));
        $explicitPaise = null;
        if (array_key_exists('carry_bag_paise', $data) && $data['carry_bag_paise'] !== null) {
            $explicitPaise = max(0, (int) $data['carry_bag_paise']);
        } elseif (array_key_exists('carry_bag_fee_paise', $data) && $data['carry_bag_fee_paise'] !== null) {
            $explicitPaise = max(0, (int) $data['carry_bag_fee_paise']);
        }

        if (array_key_exists('carry_bag', $data) && $data['carry_bag'] !== null) {
            if (! (bool) $data['carry_bag']) {
                return 0;
            }
            if ($configuredFee > 0) {
                return $configuredFee;
            }

            return $explicitPaise ?? 0;
        }

        if ($explicitPaise !== null) {
            return $explicitPaise;
        }

        return $configuredFee;
    }

    /**
     * Read-only promo coupon evaluator matching PlaceOrder::applyCoupon() 1:1.
     *
     * @return array{ok: bool, error_code?: string, message?: string, coupon?: object, discount_paise: int, label?: string}
     */
    private function evaluateKioskCoupon(Store $store, string $rawCode, int $subtotalPaise, ?string $customerPhone = null): array
    {
        $cleanCode = strtoupper(trim($rawCode));
        if ($cleanCode === '') {
            return ['ok' => false, 'error_code' => 'coupon.not_found', 'message' => 'Enter a promo code.', 'discount_paise' => 0];
        }

        $coupon = DB::table('coupons')
            ->where('tenant_id', $store->tenant_id)
            ->whereRaw('UPPER(code) = ?', [$cleanCode])
            ->first();

        if (! $coupon) {
            return ['ok' => false, 'error_code' => 'coupon.not_found', 'message' => "Promo code {$cleanCode} does not exist.", 'discount_paise' => 0];
        }

        if (($coupon->status ?? 'active') !== 'active') {
            return ['ok' => false, 'error_code' => 'coupon.inactive', 'message' => "Promo code {$cleanCode} is inactive.", 'discount_paise' => 0];
        }

        if (property_exists($coupon, 'starts_at') && ! empty($coupon->starts_at) && now()->lt(Carbon::parse((string) $coupon->starts_at))) {
            return ['ok' => false, 'error_code' => 'coupon.not_started', 'message' => "Promo code {$cleanCode} is not active yet.", 'discount_paise' => 0];
        }

        if (! empty($coupon->expires_at) && now()->startOfDay()->gt(Carbon::parse((string) $coupon->expires_at))) {
            return ['ok' => false, 'error_code' => 'coupon.expired', 'message' => "Promo code {$cleanCode} has expired.", 'discount_paise' => 0];
        }

        if ($coupon->max_redemptions !== null && (int) ($coupon->redeemed_count ?? 0) >= (int) $coupon->max_redemptions) {
            return ['ok' => false, 'error_code' => 'coupon.exhausted', 'message' => "Promo code {$cleanCode} has reached its usage limit.", 'discount_paise' => 0];
        }

        $minOrderPaise = max(0, (int) ($coupon->min_order_paise ?? 0));
        if ($minOrderPaise > 0 && $subtotalPaise < $minOrderPaise) {
            $minR = number_format($minOrderPaise / 100, 0);

            return [
                'ok' => false,
                'error_code' => 'coupon.min_order',
                'message' => "Minimum order of ₹{$minR} is required for {$coupon->code}.",
                'discount_paise' => 0,
            ];
        }

        $perCustomerLimit = isset($coupon->per_customer_limit) ? (int) $coupon->per_customer_limit : 0;
        if ($perCustomerLimit > 0 && $customerPhone !== null && Schema::hasTable('coupon_redemptions')) {
            $cleanPhone = substr(preg_replace('/\D+/', '', $customerPhone) ?? '', -10);
            if (strlen($cleanPhone) === 10) {
                $usedCount = DB::table('coupon_redemptions')
                    ->where('tenant_id', $store->tenant_id)
                    ->where('coupon_id', $coupon->id)
                    ->whereIn('status', ['reserved', 'applied'])
                    ->where('customer_phone', $cleanPhone)
                    ->count();
                if ($usedCount >= $perCustomerLimit) {
                    return [
                        'ok' => false,
                        'error_code' => 'coupon.per_customer_limit',
                        'message' => "You have already used {$coupon->code} the maximum number of times.",
                        'discount_paise' => 0,
                    ];
                }
            }
        }

        // coupons.value is in whole RUPEES for fixed coupons (aligned 1:1 with PlaceOrder::applyCoupon)
        $off = $coupon->kind === 'percent'
            ? intdiv($subtotalPaise * (int) $coupon->value, 100)
            : ((int) $coupon->value) * 100;

        $maxDiscountPaise = (int) ($coupon->max_discount_paise ?? 0);
        if ($maxDiscountPaise > 0 && $coupon->kind === 'percent') {
            $off = min($off, $maxDiscountPaise);
        }
        $off = min($off, $subtotalPaise);

        $label = trim((string) ($coupon->description ?? '')) !== ''
            ? trim((string) $coupon->description)
            : ($coupon->kind === 'percent'
                ? ((int) $coupon->value).'% OFF'
                : '₹'.((int) $coupon->value).' OFF');

        return [
            'ok' => true,
            'coupon' => $coupon,
            'discount_paise' => $off,
            'label' => $label,
            'message' => "Promo {$coupon->code} applied — saved ₹".number_format($off / 100, 2).'.',
        ];
    }

    public function publicKioskUpdateVisibility(Request $request): JsonResponse
    {
        $headerPin = trim((string) ($request->header('X-Kiosk-Admin-Pin') ?? ''));
        if ($headerPin !== '' && ! $request->filled('pin')) {
            $request->merge(['pin' => $headerPin]);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'terminal_code' => ['nullable', 'string'],
            'pin' => ['nullable', 'string', 'regex:/^\d{4}$/'],
            'target_type' => ['required', 'string', 'in:product,category'],
            'target_id' => ['required', 'uuid'],
            'kiosk_visible' => ['required', 'boolean'],
        ]);

        $store = $this->resolvePublicKioskRequestStore($request, $data);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }

        $pinCheck = TerminalController::verifyKioskAdminPin(
            $store,
            (string) ($data['pin'] ?? ''),
            $data['terminal_id'] ?? null,
            $data['terminal_code'] ?? null,
        );
        // SEC-21: Fail closed (403) whenever kiosk admin PIN is not configured
        if (! $pinCheck['ok']) {
            $status = (int) ($pinCheck['status'] ?? (($pinCheck['pin_configured'] ?? true) === false ? 403 : 422));

            return ApiResponse::error('auth.invalid_pin', $pinCheck['message'] ?? 'Invalid Kiosk Admin PIN.', $status);
        }
        if (empty($pinCheck['pin_configured'])) {
            return ApiResponse::error('auth.pin_not_configured', 'Kiosk Admin PIN is not configured for this terminal.', 403);
        }

        $visible = (bool) $data['kiosk_visible'];
        $targetId = (string) $data['target_id'];

        $updated = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($store, $data, $targetId, $visible): bool {
            if ($data['target_type'] === 'product') {
                $item = StoreItem::query()->where('store_id', $store->id)->find($targetId);
                if (! $item) {
                    return false;
                }
                $details = is_array($item->details) ? $item->details : [];
                $details['kiosk_visible'] = $visible;
                $item->details = $details;
                $item->save();

                return true;
            }

            $catExists = DB::table('tenant_categories')
                ->where('tenant_id', $store->tenant_id)
                ->where('id', $targetId)
                ->exists();
            if (! $catExists) {
                return false;
            }
            $tenant = Tenant::query()->find($store->tenant_id);
            if (! $tenant) {
                return false;
            }
            $settings = is_array($tenant->settings) ? $tenant->settings : [];
            $hidden = array_values(array_unique(array_map('strval', (array) ($settings['kiosk_hidden_category_ids'] ?? []))));
            if ($visible) {
                $hidden = array_values(array_filter($hidden, fn (string $id) => $id !== $targetId));
            } elseif (! in_array($targetId, $hidden, true)) {
                $hidden[] = $targetId;
            }
            $settings['kiosk_hidden_category_ids'] = $hidden;
            $tenant->settings = $settings;
            $tenant->save();

            return true;
        });

        if (! $updated) {
            return ApiResponse::error('resource.not_found', ucfirst($data['target_type']).' not found.', 404);
        }

        return ApiResponse::ok([
            'target_type' => $data['target_type'],
            'target_id' => $targetId,
            'kiosk_visible' => $visible,
        ]);
    }

    public function publicKioskSaveSettings(Request $request): JsonResponse
    {
        $headerPin = trim((string) ($request->header('X-Kiosk-Admin-Pin') ?? ''));
        if ($headerPin !== '' && ! $request->filled('pin')) {
            $request->merge(['pin' => $headerPin]);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'terminal_code' => ['nullable', 'string'],
            'pin' => ['nullable', 'string', 'regex:/^\d{4}$/'],
            'kiosk_settings' => ['required', 'array'],
        ]);

        $store = $this->resolvePublicKioskRequestStore($request, $data);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }

        $pinCheck = TerminalController::verifyKioskAdminPin(
            $store,
            (string) ($data['pin'] ?? ''),
            $data['terminal_id'] ?? null,
            $data['terminal_code'] ?? null,
        );
        // SEC-21: Fail closed (403) whenever kiosk admin PIN is not configured
        if (! $pinCheck['ok']) {
            $status = (int) ($pinCheck['status'] ?? (($pinCheck['pin_configured'] ?? true) === false ? 403 : 422));

            return ApiResponse::error('auth.invalid_pin', $pinCheck['message'] ?? 'Invalid Kiosk Admin PIN.', $status);
        }
        if (empty($pinCheck['pin_configured'])) {
            return ApiResponse::error('auth.pin_not_configured', 'Kiosk Admin PIN is not configured for this terminal.', 403);
        }

        $incoming = $data['kiosk_settings'];
        $mergedKiosk = app(TenantContext::class)->actingAsTenant($store->tenant_id, function () use ($store, $incoming): array {
            $settings = is_array($store->settings) ? $store->settings : [];
            $merged = array_replace_recursive(
                TerminalController::defaultKioskSettings($store),
                is_array($settings['kiosk'] ?? null) ? $settings['kiosk'] : [],
                $incoming,
            );
            if (array_key_exists('primary_color', $incoming) && is_string($incoming['primary_color']) && trim($incoming['primary_color']) !== '' && ! array_key_exists('accent_color', $incoming)) {
                $merged['accent_color'] = trim($incoming['primary_color']);
            } elseif (array_key_exists('accent_color', $incoming) && is_string($incoming['accent_color']) && trim($incoming['accent_color']) !== '' && ! array_key_exists('primary_color', $incoming)) {
                $merged['primary_color'] = trim($incoming['accent_color']);
            }
            if (isset($incoming['supported_languages']) && is_array($incoming['supported_languages'])) {
                $merged['supported_languages'] = array_values($incoming['supported_languages']);
            }
            if (isset($incoming['screensaver_urls']) && is_array($incoming['screensaver_urls'])) {
                $merged['screensaver_urls'] = array_values($incoming['screensaver_urls']);
            }
            $settings['kiosk'] = $merged;
            $store->settings = $settings;
            $store->save();

            return $merged;
        });

        return ApiResponse::ok([
            'saved' => true,
            'kiosk_settings' => $mergedKiosk,
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function resolvePublicKioskRequestStore(Request $request, array $data = []): ?Store
    {
        return TerminalController::resolvePublicStore(
            $data['branch_id'] ?? $data['store_id'] ?? $request->query('branch_id') ?? $request->query('store_id') ?? $request->session()->get('active_store_id'),
            $data['store_slug'] ?? $data['slug'] ?? $request->query('store') ?? $request->query('slug'),
            $data['terminal_id'] ?? $request->query('terminal_id') ?? $request->session()->get('active_terminal_id'),
        );
    }

    private function isStoreGatewayTestMode(Store $store): bool
    {
        // SEC-05: Never permit test-mode payment simulation outside local and testing environments
        if (! app()->environment(['local', 'testing'])) {
            return false;
        }

        $activeGateways = DB::table('payment_gateways')
            ->where('store_id', $store->id)
            ->where('status', 'active')
            ->get(['provider', 'mode', 'credentials_ciphertext']);

        $hasLiveCredentials = $activeGateways->contains(function ($gw) {
            return in_array((string) $gw->provider, ['phonepe', 'razorpay', 'stripe', 'paytm'], true)
                && ($gw->mode ?? 'test') === 'live'
                && ! empty($gw->credentials_ciphertext);
        });

        return ! $hasLiveCredentials;
    }

    public function scanPickupQr(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '' || ! $request->user()) {
            return ApiResponse::error('auth.unauthorized', 'Staff authentication is required to validate order pickup codes.', 401);
        }

        $data = $request->validate([
            'code' => ['required_without:qr_code', 'nullable', 'string'],
            'qr_code' => ['required_without:code', 'nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_id' => ['nullable', 'string'],
            'collect_payment' => ['nullable', 'boolean'],
            'reprint' => ['nullable', 'boolean'],
            'local_print_handled' => ['nullable', 'boolean'],
            'client_print_mode' => ['nullable', 'string', 'in:direct_local,cloud_agent'],
            'agent_id' => ['nullable', 'string', 'max:120'],
            'paper_width_mm' => ['nullable', 'integer', 'in:56,58,80,112'],
        ]);

        $code = trim((string) ($data['code'] ?? $data['qr_code'] ?? ''));
        if ($code === '') {
            return ApiResponse::error('validation.failed', 'A kiosk pickup QR code is required.', 422);
        }

        $query = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($code) {
                $q->where('pickup_qr', $code)
                    ->orWhere('number', $code);
                if (Str::isUuid($code)) {
                    $q->orWhere('id', $code);
                }
            });

        $order = $query->first();
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Pickup order QR code not found.', 404);
        }

        // Strict branch match check when store_id or branch_id is passed
        $requestedBranchId = trim((string) ($data['store_id'] ?? $data['branch_id'] ?? ''));
        if ($requestedBranchId !== '' && (string) $order->store_id !== $requestedBranchId && (string) ($order->allocated_store_id ?? '') !== $requestedBranchId) {
            return ApiResponse::error(
                'conflict.branch_mismatch',
                'Branch mismatch: this kiosk QR belongs to another branch.',
                422
            );
        }

        if (in_array($order->status, ['cancelled', 'rejected'], true)) {
            return ApiResponse::error('conflict.order_cancelled', "Order {$order->number} was {$order->status} and cannot be validated.", 409);
        }

        $storeModel = Store::query()->withoutGlobalScopes()->find($order->store_id);
        $kioskConfig = $storeModel
            ? TerminalController::resolveKioskSettings($storeModel)
            : TerminalController::defaultKioskSettings(null);
        $printingConfig = is_array($kioskConfig['printing'] ?? null) ? $kioskConfig['printing'] : [];

        $singleUse = (bool) ($printingConfig['single_use_qr_redemption'] ?? true);
        $isReprint = ! empty($data['reprint']);
        $alreadyValidated = ! empty($order->qr_validated_at) || $order->status === 'picked_up';
        if ($singleUse && $alreadyValidated && ! $isReprint) {
            return ApiResponse::error(
                'conflict.qr_already_redeemed',
                "Order {$order->number} QR was already scanned and handed over.",
                409,
                ['validated_at' => $order->qr_validated_at ?? $order->updated_at]
            );
        }

        $requirePaid = (bool) ($printingConfig['require_paid_status_on_scan'] ?? true);
        $isPaid = in_array((string) $order->payment_status, ['paid', 'captured'], true);
        $collectNow = ! empty($data['collect_payment']) || in_array($order->payment_method, ['pay_at_store', 'cod'], true);

        if (! $isPaid && $requirePaid && ! $collectNow) {
            return ApiResponse::error(
                'payment.required',
                "Payment is pending for Order {$order->number}. Confirm payment collection at the counter to validate.",
                402
            );
        }

        $validatedAt = now();
        $validatorId = $request->user()?->id;

        try {
            $txResult = DB::transaction(function () use ($order, $singleUse, $isReprint, $validatedAt, $validatorId) {
                $locked = DB::table('orders')->where('id', $order->id)->lockForUpdate()->first();
                if (! $locked) {
                    throw new RuntimeException('resource.not_found');
                }
                $lockedValidated = ! empty($locked->qr_validated_at) || $locked->status === 'picked_up';
                if ($singleUse && $lockedValidated && ! $isReprint) {
                    throw new RuntimeException('conflict.qr_already_redeemed');
                }

                $previousStatus = (string) $locked->status;
                $updates = [
                    'status' => 'picked_up',
                    'packing_status' => 'collected',
                    'payment_status' => 'captured',
                    'qr_validated_at' => $locked->qr_validated_at ?: $validatedAt,
                    'qr_validated_by' => $locked->qr_validated_by ?: $validatorId,
                    'updated_at' => $validatedAt,
                ];
                if (Schema::hasColumn('orders', 'delivered_at') && empty($locked->delivered_at)) {
                    $updates['delivered_at'] = $validatedAt;
                }
                DB::table('orders')->where('id', $locked->id)->update($updates);

                if (! $lockedValidated && Schema::hasTable('order_status_events')) {
                    DB::table('order_status_events')->insert([
                        'id' => (string) Str::uuid7(),
                        'order_id' => $locked->id,
                        'from_status' => $previousStatus,
                        'to_status' => 'picked_up',
                        'actor_id' => $validatorId,
                        'note' => 'Kiosk pickup QR validated and handed over at counter',
                        'created_at' => $validatedAt,
                    ]);
                }

                $freshOrder = DB::table('orders')->where('id', $locked->id)->first();
                $saleId = $freshOrder?->sale_id ? (string) $freshOrder->sale_id : null;

                // Atomically create GST `sales` invoice, convert stock reservation, and settle deferred loyalty
                if ($freshOrder && ! $saleId) {
                    $saleId = app(TenantContext::class)->actingAsTenant((string) $freshOrder->tenant_id, function () use ($freshOrder): string {
                        return app(InvoiceOrder::class)->create($freshOrder);
                    });
                } elseif ($freshOrder) {
                    $hasReserved = DB::table('stock_reservations')
                        ->where('order_id', $freshOrder->id)
                        ->where('status', 'reserved')
                        ->exists();
                    if ($hasReserved) {
                        $this->reservations->convert($freshOrder);
                    }
                }

                $finalOrder = DB::table('orders')->where('id', $locked->id)->first();
                $saleRow = $saleId ? DB::table('sales')->where('id', $saleId)->first() : null;

                return [
                    'order' => $finalOrder,
                    'sale_id' => $saleId,
                    'invoice_number' => $saleRow?->number ? (string) $saleRow->number : (string) ($finalOrder->number ?? ''),
                ];
            });
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'conflict.qr_already_redeemed') {
                return ApiResponse::error(
                    'conflict.qr_already_redeemed',
                    "Order {$order->number} QR was already scanned and handed over.",
                    409
                );
            }
            if ($e->getMessage() === 'resource.not_found') {
                return ApiResponse::error('resource.not_found', 'Pickup order QR code not found.', 404);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $order = $txResult['order'];
        $saleId = $txResult['sale_id'];
        $invoiceNumber = $txResult['invoice_number'];
        $store = DB::table('stores')->where('id', $order->store_id)->first();
        $lines = DB::table('order_lines')->where('order_id', $order->id)->get();

        $stampText = (string) ($printingConfig['counter_stamp_text'] ?? 'QR VERIFIED AT COUNTER — READY TO SERVE');
        $servingChecklist = (bool) ($printingConfig['print_serving_checklist'] ?? true);
        $counterCopies = max(1, min(3, (int) ($printingConfig['counter_receipt_copies'] ?? 1)));
        $openDrawer = ! $isPaid && (bool) ($printingConfig['open_drawer_on_unpaid_scan'] ?? true);
        $autoPrintHandover = (bool) ($printingConfig['auto_print_counter_handover_receipt'] ?? true);

        // Stage 2 Auto-Print: Dispatch Store Copy / Counter Handover Receipt.
        // In `direct_local` mode, ALWAYS compile and return claimed ESC/POS `print_jobs[]` for pos_app;
        // in legacy `cloud_agent` mode, skip only if `local_print_handled` was explicitly set.
        $clientPrintMode = ReceiptDispatch::normalizeClientPrintMode($data['client_print_mode'] ?? null);
        $agentId = isset($data['agent_id']) && trim((string) $data['agent_id']) !== '' ? trim((string) $data['agent_id']) : null;
        $paperWidthMm = isset($data['paper_width_mm']) ? (int) $data['paper_width_mm'] : null;
        $printJobIds = [];
        $serializedPrintJobs = [];
        if (($clientPrintMode === 'direct_local' || ! $request->boolean('local_print_handled')) && ($autoPrintHandover || $isReprint) && $storeModel) {
            try {
                $dispatchStore = ! empty($order->allocated_store_id) && (string) $order->allocated_store_id !== (string) $storeModel->id
                    ? (Store::query()->withoutGlobalScopes()->find($order->allocated_store_id) ?? $storeModel)
                    : $storeModel;

                $handoverJobs = app(ReceiptDispatch::class)->forOrderCopy(
                    store: $dispatchStore,
                    orderId: (string) $order->id,
                    channel: (string) ($order->channel ?: 'kiosk'),
                    copyMode: 'store_copy',
                    force: true,
                    departmentId: null,
                    brandStore: $storeModel,
                    trigger: 'qr_scan',
                    handoverOptions: [
                        'stamp_text' => $stampText,
                        'print_serving_checklist' => $servingChecklist,
                        'copies' => $counterCopies,
                        'open_drawer' => $openDrawer,
                        'is_duplicate' => $isReprint,
                        'validated_by' => $request->user()?->name ?? 'Counter Staff',
                    ],
                    overridePrinterId: null,
                    overrideDrawer: null,
                    overrideCut: null,
                    clientPrintMode: $clientPrintMode,
                    claimedByAgent: $agentId,
                    paperWidthMm: $paperWidthMm,
                );
                $printJobIds = array_map(fn ($j) => (string) $j->id, $handoverJobs);
                $serializedPrintJobs = ReceiptDispatch::serializePrintJobs($handoverJobs);
            } catch (\Throwable $e) {
                Log::warning('scanPickupQr Store Copy print dispatch failed', [
                    'order_id' => $order->id,
                    'store_id' => $storeModel->id,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        $receipt = [
            'receipt_type' => 'counter_handover_receipt',
            'store_id' => $order->tenant_id,
            'branch_id' => $order->store_id,
            'store_name' => $store?->name ?? 'Retail Store',
            'store_address' => $store?->address_line ?? $store?->city,
            'store_phone' => $store?->phone ?? '',
            'order_id' => $order->id,
            'sale_id' => $saleId,
            'invoice_number' => $invoiceNumber,
            'order_number' => $order->number,
            'channel' => $order->channel ?? 'online',
            'qr_code' => $order->pickup_qr ?? $order->number,
            'customer_name' => $order->customer_name,
            'customer_phone' => $order->customer_phone,
            'date' => $validatedAt->format('d M Y, h:i A'),
            'validated_at' => $validatedAt->toIso8601String(),
            'validated_by' => $request->user()?->name ?? 'Counter Staff',
            'lines' => $lines->map(fn ($l) => [
                'store_item_id' => $l->store_item_id,
                'name' => $l->name_snapshot,
                'qty' => (float) $l->qty,
                'price' => (int) $l->unit_price_paise,
                'total' => (int) round((float) $l->qty * (int) $l->unit_price_paise),
                'checked' => true,
            ])->values(),
            'subtotal_paise' => (int) $order->subtotal_paise,
            'discount_paise' => (int) ($order->discount_paise ?? 0),
            'delivery_fee_paise' => (int) $order->delivery_fee_paise,
            'total_paise' => (int) $order->total_paise,
            'payment_method' => strtoupper($order->payment_method ?? 'PREPAID'),
            'payment_status' => 'PAID & VERIFIED',
            'auto_print' => $autoPrintHandover,
            'copies' => $counterCopies,
            'print_serving_checklist' => $servingChecklist,
            'open_drawer' => $openDrawer,
            'stamp_text' => $stampText,
            'validations' => [
                'qr_authentic' => true,
                'branch_matched' => true,
                'payment_verified' => true,
                'single_use_verified' => true,
                'items_count' => (float) $lines->sum('qty'),
            ],
        ];

        return ApiResponse::ok([
            'order' => $order,
            'sale_id' => $saleId,
            'invoice_number' => $invoiceNumber,
            'branch_matched' => true,
            'print_job_ids' => $printJobIds,
            'print_jobs' => $serializedPrintJobs,
            'receipt' => $receipt,
            'validations' => $receipt['validations'],
            'message' => "Order {$order->number} confirmed for pickup and receipt printed.",
        ]);
    }
}
