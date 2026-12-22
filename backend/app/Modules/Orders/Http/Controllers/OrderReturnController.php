<?php

declare(strict_types=1);

namespace App\Modules\Orders\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Customers\Support\KhataLedger;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Support\OnlineReturnPolicyService;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;

class OrderReturnController
{
    public function __construct(
        private readonly PostStock $stock,
        private readonly PaymentGatewayService $gateways,
        private readonly OnlineReturnPolicyService $returnPolicy,
        private readonly CustomerWalletService $wallets,
        private readonly StorefrontCustomerAuthService $customerAuth,
    ) {}

    /**
     * Shared atomic return creation helper used by Storefront public return & Customer Portal.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public static function createReturnForOrder(object $order, array $data, ?object $store = null): array
    {
        if (! $store) {
            $store = DB::table('stores')->where('id', $order->store_id)->first();
        }

        $policyService = app(OnlineReturnPolicyService::class);
        $policy = $policyService->forStore($store);

        if (empty($policy['enabled'])) {
            throw new RuntimeException('Online returns and refunds are currently disabled by this store.');
        }

        $eligibleStatuses = array_map(
            static fn ($s): string => strtolower(trim((string) $s)),
            (array) ($policy['eligibleOrderStatuses'] ?? ['delivered', 'completed'])
        );
        if (! in_array(strtolower((string) $order->status), $eligibleStatuses, true)) {
            throw new RuntimeException('Order must be delivered before requesting a return.');
        }

        $requestType = strtolower(trim((string) ($data['request_type'] ?? 'return_refund')));
        $allowedRequestTypes = array_map(
            static fn ($t): string => strtolower(trim((string) $t)),
            (array) ($policy['allowedRequestTypes'] ?? ['return_refund', 'refund_only'])
        );
        if (! in_array($requestType, $allowedRequestTypes, true)) {
            throw new RuntimeException("Request type '{$requestType}' is not allowed by this store.");
        }

        $allowedRefundMethods = array_map(
            static fn ($m): string => strtolower(trim((string) $m)),
            (array) ($policy['allowedRefundMethods'] ?? ['original_gateway', 'store_wallet'])
        );
        $isOfflinePay = in_array((string) ($order->payment_method ?? 'cod'), ['cod', 'pay_at_store', 'cash'], true);
        $defaultRefundMethod = $requestType === 'replacement'
            ? 'store_wallet'
            : ($isOfflinePay
                ? (in_array('store_wallet', $allowedRefundMethods, true) ? 'store_wallet' : $allowedRefundMethods[0])
                : (in_array('original_gateway', $allowedRefundMethods, true) ? 'original_gateway' : $allowedRefundMethods[0]));

        $refundMethod = strtolower(trim((string) ($data['refund_method'] ?? $defaultRefundMethod)));
        if ($requestType !== 'replacement') {
            $methodAllowed = in_array($refundMethod, $allowedRefundMethods, true)
                || ($refundMethod === 'store_credit_khata' && in_array('store_wallet', $allowedRefundMethods, true))
                || ($refundMethod === 'store_wallet' && in_array('store_credit_khata', $allowedRefundMethods, true));
            if (! $methodAllowed) {
                throw new RuntimeException("Refund method '{$refundMethod}' is not enabled by this store.");
            }
        }

        $storeWindowDays = max(1, min(90, (int) ($policy['returnWindowDays'] ?? 7)));
        $deliveredRef = $order->delivered_at ?? $order->updated_at ?? $order->created_at ?? null;
        $baseTs = $deliveredRef ? Carbon::parse((string) $deliveredRef) : now();

        if (empty($data['lines']) && $baseTs->copy()->addDays($storeWindowDays)->isPast()) {
            throw new RuntimeException("Return window of {$storeWindowDays} day(s) has expired for this order.");
        }

        $evidenceUrls = [];
        if (is_array($data['evidence_urls'] ?? null)) {
            foreach ($data['evidence_urls'] as $u) {
                if (is_string($u) && trim($u) !== '') {
                    $evidenceUrls[] = trim($u);
                }
            }
        }
        if (! empty($policy['requirePhotoEvidence']) && $evidenceUrls === []) {
            throw new RuntimeException('Photo evidence is required to submit a return request.');
        }

        $customerNotes = trim((string) ($data['customer_notes'] ?? ''));
        if (! empty($policy['requireCustomerNote']) && $customerNotes === '') {
            throw new RuntimeException('Please provide a note describing the reason for your return.');
        }

        return DB::transaction(function () use (
            $order,
            $data,
            $requestType,
            $refundMethod,
            $evidenceUrls,
            $customerNotes,
            $storeWindowDays,
            $baseTs,
        ): array {
            // DB-26: Lock parent order row before computing existing returns to prevent concurrent double-return race
            $lockedOrder = DB::table('orders')->where('id', $order->id)->lockForUpdate()->first();
            if ($lockedOrder) {
                $order = $lockedOrder;
            }

            $orderLinesAll = DB::table('order_lines')->where('order_id', $order->id)->get();
            if ($orderLinesAll->isEmpty()) {
                if ($baseTs->copy()->addDays($storeWindowDays)->isPast()) {
                    throw new RuntimeException("Return window of {$storeWindowDays} day(s) has expired for this order.");
                }
                throw new RuntimeException('No items found on this order.');
            }
            $orderLinesById = $orderLinesAll->keyBy('id');
            $orderLinesByItem = $orderLinesAll->keyBy('store_item_id');

            $itemIds = $orderLinesAll->pluck('store_item_id')->filter()->unique()->map(static fn ($id): string => (string) $id)->values()->all();
            $siCols = ['id'];
            if (Schema::hasColumn('store_items', 'is_returnable')) {
                $siCols[] = 'is_returnable';
            }
            if (Schema::hasColumn('store_items', 'return_window_days')) {
                $siCols[] = 'return_window_days';
            }
            $storeItems = DB::table('store_items')->whereIn('id', $itemIds)->get($siCols)->keyBy('id');

            $existingReturnedByLine = DB::table('order_return_lines as orl')
                ->join('order_returns as r', 'r.id', '=', 'orl.order_return_id')
                ->where('r.order_id', $order->id)
                ->whereNotIn('r.status', ['rejected', 'cancelled'])
                ->whereNotNull('orl.order_line_id')
                ->groupBy('orl.order_line_id')
                ->selectRaw('orl.order_line_id, coalesce(sum(orl.qty_requested), 0) as total_qty')
                ->pluck('total_qty', 'order_line_id');

            $existingReturnedLegacyByItem = DB::table('order_return_lines as orl')
                ->join('order_returns as r', 'r.id', '=', 'orl.order_return_id')
                ->where('r.order_id', $order->id)
                ->whereNotIn('r.status', ['rejected', 'cancelled'])
                ->whereNull('orl.order_line_id')
                ->groupBy('orl.store_item_id')
                ->selectRaw('orl.store_item_id, coalesce(sum(orl.qty_requested), 0) as total_qty')
                ->pluck('total_qty', 'store_item_id');

            $saleLines = $order->sale_id
                ? DB::table('sale_lines')->where('sale_id', $order->sale_id)->get()->keyBy('store_item_id')
                : collect();

            $customerId = $data['customer_id'] ?? ($order->customer_id ?? null);
            if (! $customerId && $order->sale_id) {
                $customerId = DB::table('sales')->where('id', $order->sale_id)->value('customer_id');
            }
            if (! $customerId && ! empty($order->customer_phone)) {
                $digits10 = substr(preg_replace('/\D+/', '', (string) $order->customer_phone) ?? '', -10);
                if (strlen($digits10) === 10) {
                    $customerId = DB::table('customers')
                        ->where('tenant_id', $order->tenant_id)
                        ->whereNull('deleted_at')
                        ->where(function ($q) use ($digits10): void {
                            $q->where('phone_e164', $digits10)
                                ->orWhere('phone_e164', '+91'.$digits10)
                                ->orWhere('phone_e164', '91'.$digits10)
                                ->orWhere('phone_e164', 'like', '%'.$digits10);
                        })
                        ->value('id');
                }
            }

            $orderGrossSubtotal = (int) ($order->subtotal_paise ?? 0);
            if ($orderGrossSubtotal <= 0) {
                $orderGrossSubtotal = max(1, (int) $orderLinesAll->sum(static fn ($l): int => (int) round((float) $l->qty * (int) $l->unit_price_paise)));
            }
            $orderDiscountPaise = max(0, (int) ($order->discount_paise ?? 0));
            $orderExclusiveTaxPaise = self::resolveExclusiveTaxPaise($order, $orderGrossSubtotal, $orderDiscountPaise);

            $returnId = (string) Str::uuid7();
            $rmaNumber = self::nextRmaNumberForTenant((string) $order->tenant_id);
            $refundTotalPaise = 0;
            $lineRows = [];

            // R2-H06: Aggregate requested quantities per order_line_id across the entire submission payload
            // BEFORE checking against purchased/previously-returned qty so duplicate entries cannot over-return.
            $aggregatedByOrderLine = [];
            foreach ($data['lines'] as $lineIn) {
                $ol = null;
                if (! empty($lineIn['order_line_id'])) {
                    $ol = $orderLinesById->get((string) $lineIn['order_line_id']);
                }
                if (! $ol && ! empty($lineIn['store_item_id'])) {
                    $ol = $orderLinesByItem->get((string) $lineIn['store_item_id']);
                }
                if (! $ol) {
                    throw new RuntimeException('Item does not belong to this order.');
                }

                $qtyPart = (float) ($lineIn['qty'] ?? 0);
                if ($qtyPart <= 0) {
                    throw new RuntimeException("Return quantity must be positive for {$ol->name_snapshot}.");
                }

                $olKey = (string) $ol->id;
                if (! isset($aggregatedByOrderLine[$olKey])) {
                    $aggregatedByOrderLine[$olKey] = ['ol' => $ol, 'qty' => 0.0];
                }
                $aggregatedByOrderLine[$olKey]['qty'] += $qtyPart;
            }

            foreach ($aggregatedByOrderLine as $olKey => $agg) {
                $ol = $agg['ol'];
                $qtyReq = (float) $agg['qty'];
                $itemId = (string) $ol->store_item_id;
                $si = $storeItems->get($itemId);
                if ($si && property_exists($si, 'is_returnable') && ! (bool) $si->is_returnable) {
                    throw new RuntimeException("{$ol->name_snapshot} is marked non-returnable and cannot be returned.");
                }

                $effectiveWindow = ($si && property_exists($si, 'return_window_days') && $si->return_window_days !== null)
                    ? max(1, min(90, (int) $si->return_window_days))
                    : $storeWindowDays;
                if ($baseTs->copy()->addDays($effectiveWindow)->isPast()) {
                    throw new RuntimeException("Return window of {$effectiveWindow} day(s) has expired for {$ol->name_snapshot}.");
                }

                $already = (float) ($existingReturnedByLine[$ol->id] ?? 0)
                    + (float) ($existingReturnedLegacyByItem[$itemId] ?? 0);
                if ($qtyReq <= 0 || ($already + $qtyReq) > ((float) $ol->qty + 0.0001)) {
                    throw new RuntimeException("Return quantity exceeds remaining eligible qty for {$ol->name_snapshot}.");
                }

                $unitPricePaise = (int) $ol->unit_price_paise;
                $sl = $saleLines->get($itemId);
                $lineRefund = $requestType === 'replacement'
                    ? 0
                    : self::computeTaxAwareLineRefundPaise(
                        $sl,
                        $unitPricePaise,
                        $qtyReq,
                        $orderGrossSubtotal,
                        $orderDiscountPaise,
                        $orderExclusiveTaxPaise,
                    );
                $refundTotalPaise += $lineRefund;

                $lineRows[] = [
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $order->tenant_id,
                    'order_return_id' => $returnId,
                    'order_line_id' => $ol->id,
                    'sale_line_id' => $sl?->id,
                    'store_item_id' => $itemId,
                    'name_snapshot' => $ol->name_snapshot,
                    'qty_requested' => $qtyReq,
                    'qty_approved' => $qtyReq,
                    'qty_restocked' => 0,
                    'qty_damaged' => 0,
                    'disposition' => 'saleable',
                    'unit_price_paise' => $unitPricePaise,
                    'line_refund_paise' => $lineRefund,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
            }

            $alreadyAllocatedRefund = (int) DB::table('order_returns')
                ->where('order_id', $order->id)
                ->whereNotIn('status', ['rejected', 'cancelled'])
                ->sum('refund_amount_paise');
            $maxRemainingPaid = max(0, (int) $order->total_paise - $alreadyAllocatedRefund);
            $finalRefundPaise = $requestType === 'replacement' ? 0 : min($maxRemainingPaid, $refundTotalPaise);

            $insertRow = [
                'id' => $returnId,
                'rma_number' => $rmaNumber,
                'tenant_id' => $order->tenant_id,
                'store_id' => $order->allocated_store_id ?: $order->store_id,
                'order_id' => $order->id,
                'sale_id' => $order->sale_id,
                'customer_id' => $customerId,
                'requester_name' => (string) ($data['requester_name'] ?? $order->customer_name ?: 'Customer'),
                'requester_phone' => (string) ($data['requester_phone'] ?? $order->customer_phone ?: ''),
                'status' => 'requested',
                'reason_code' => mb_substr(trim((string) $data['reason_code']), 0, 120),
                'customer_notes' => $customerNotes !== '' ? $customerNotes : null,
                'evidence_urls' => $evidenceUrls !== [] ? json_encode($evidenceUrls) : null,
                'refund_method' => $refundMethod,
                'refund_status' => $requestType === 'replacement' ? 'none' : 'pending',
                'refund_amount_paise' => $finalRefundPaise,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('order_returns', 'request_type')) {
                $insertRow['request_type'] = $requestType;
            }

            DB::table('order_returns')->insert($insertRow);

            foreach ($lineRows as $r) {
                DB::table('order_return_lines')->insert($r);
            }

            AuditLog::write((string) $order->tenant_id, null, 'order_return.requested', $rmaNumber, [
                'order_id' => (string) $order->id,
                'request_type' => $requestType,
                'refund_method' => $refundMethod,
                'refund_amount_paise' => $finalRefundPaise,
            ]);

            $saved = DB::table('order_returns')->where('id', $returnId)->first();
            if ($saved) {
                $saved->evidence_urls = self::decodeEvidence($saved->evidence_urls ?? null);
            }

            return [
                'return' => $saved,
                'lines' => $lineRows,
            ];
        });
    }

    /**
     * POST /api/v1/public/stores/{slug}/returns/evidence
     * Upload photo evidence for an online return request (authenticated storefront customer only).
     */
    public function publicUploadEvidence(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->customerAuth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to upload return evidence.', 401);
        }

        $request->validate([
            'file' => ['required', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
        ]);

        $file = $request->file('file');
        $path = Storage::disk('public')->putFile("returns/{$store->tenant_id}", $file);
        if (! $path) {
            return ApiResponse::error('storage.failed', 'Could not store uploaded photo evidence.', 500);
        }

        return ApiResponse::ok([
            'url' => '/api/v1/public/asset/storage/'.ltrim((string) $path, '/'),
            'path' => (string) $path,
        ], 201);
    }

    public function publicRequestReturn(Request $request, string $slug, string $orderNumber): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $authResolved = $this->customerAuth->resolve($request, $store);
        $authCustomer = $authResolved['customer'] ?? null;
        $trackingToken = trim((string) (
            $request->input('tracking_token')
            ?: $request->query('tracking_token')
            ?: $request->header('X-Order-Tracking-Token', '')
        ));

        // Check if an authenticated tenant staff member of this store's tenant is invoking on behalf of a customer
        $isTenantStaff = false;
        if (! $authCustomer && $request->user()) {
            $staffTenantId = $this->resolveTenantId($request);
            if ($staffTenantId !== '' && $staffTenantId === (string) $store->tenant_id) {
                $isTenantStaff = true;
            }
        }

        // SEC-19: Require authenticated customer session, valid HMAC tracking_token, or authenticated tenant staff
        if (! $authCustomer && $trackingToken === '' && ! $isTenantStaff) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in or provide a valid order tracking token to request a return.', 401);
        }

        $data = $request->validate([
            'phone' => ['nullable', 'string', 'max:24'],
            'tracking_token' => ['nullable', 'string', 'max:128'],
            'reason_code' => ['required', 'string', 'max:120'],
            'request_type' => ['nullable', Rule::in(['return_refund', 'refund_only', 'replacement'])],
            'customer_notes' => ['nullable', 'string', 'max:1000'],
            'refund_method' => ['nullable', Rule::in(['original_gateway', 'store_wallet', 'store_credit_khata', 'upi', 'cash', 'bank_transfer'])],
            'evidence_urls' => ['nullable', 'array', 'max:5'],
            'evidence_urls.*' => ['string', 'max:500'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.order_line_id' => ['nullable', 'uuid'],
            'lines.*.store_item_id' => ['required_without:lines.*.order_line_id', 'nullable', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
        ]);

        $phone10 = $authCustomer
            ? $this->customerAuth->normalizePhone10((string) ($authCustomer->phone_e164 ?? ($data['phone'] ?? '')))
            : $this->customerAuth->normalizePhone10((string) ($data['phone'] ?? ''));

        $created = app(TenantContext::class)->withoutTenantScope(function () use ($store, $orderNumber, $phone10, $authCustomer, $trackingToken, $isTenantStaff, $data): array {
            $order = DB::table('orders')
                ->where('tenant_id', $store->tenant_id)
                ->where(function ($q) use ($orderNumber): void {
                    $q->where('number', $orderNumber);
                    if (Str::isUuid($orderNumber)) {
                        $q->orWhere('id', $orderNumber);
                    }
                })
                ->first();

            if (! $order) {
                return ['error' => 'not_found'];
            }

            $tokenValid = $trackingToken !== ''
                && $this->customerAuth->verifyOrderTrackingToken((string) $order->id, (string) $order->tenant_id, $trackingToken);

            $ord10 = $this->customerAuth->normalizePhone10((string) ($order->customer_phone ?? ''));
            if ($authCustomer) {
                $idMatch = ! empty($order->customer_id) && (string) $order->customer_id === (string) $authCustomer->id;
                $phoneMatch = $ord10 !== '' && $phone10 !== '' && $ord10 === $phone10;
                if (! $idMatch && ! $phoneMatch && ! $tokenValid) {
                    return ['error' => 'phone_mismatch'];
                }
                $data['customer_id'] = (string) $authCustomer->id;
                $data['requester_name'] = (string) ($authCustomer->name ?: $order->customer_name);
                $data['requester_phone'] = (string) ($authCustomer->phone_e164 ?: $order->customer_phone);
            } elseif ($tokenValid) {
                // Verified HMAC tracking_token proves ownership of this exact order
            } elseif ($isTenantStaff) {
                // Fail closed if customer_phone is empty or mismatched
                if ($ord10 === '' || $phone10 === '' || $ord10 !== $phone10) {
                    return ['error' => 'phone_mismatch'];
                }
            } else {
                return ['error' => 'phone_mismatch'];
            }

            try {
                return ['ok' => self::createReturnForOrder($order, $data, $store)];
            } catch (RuntimeException $e) {
                return ['error' => 'invalid', 'message' => $e->getMessage()];
            }
        });

        if (($created['error'] ?? null) === 'not_found') {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        if (($created['error'] ?? null) === 'phone_mismatch') {
            return ApiResponse::error('auth.forbidden', 'Not authorized to request a return for this order.', 403);
        }
        if (($created['error'] ?? null) === 'invalid') {
            return ApiResponse::error('return.invalid', (string) ($created['message'] ?? 'Return request is not eligible.'), 422);
        }

        return ApiResponse::ok($created['ok'], 201);
    }

    public function publicListReturns(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $authResolved = $this->customerAuth->resolve($request, $store);
        $authCustomer = $authResolved['customer'] ?? null;

        $orderNumber = trim((string) $request->query('order_number', ''));
        $trackingToken = trim((string) (
            $request->query('tracking_token')
            ?: $request->header('X-Order-Tracking-Token', '')
        ));

        // SEC-19: Require authenticated customer session OR valid HMAC tracking_token for a specific order (never unauthenticated ?phone= listing)
        if (! $authCustomer && ($trackingToken === '' || $orderNumber === '')) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in or provide a valid order tracking token to view returns.', 401);
        }

        $rows = app(TenantContext::class)->withoutTenantScope(function () use ($store, $orderNumber, $trackingToken, $authCustomer) {
            $query = DB::table('order_returns as r')
                ->join('orders as o', 'o.id', '=', 'r.order_id')
                ->where('r.tenant_id', $store->tenant_id);

            if ($authCustomer) {
                $cust10 = $this->customerAuth->normalizePhone10((string) ($authCustomer->phone_e164 ?? ''));
                $query->where(function ($sub) use ($authCustomer, $cust10): void {
                    $sub->where('r.customer_id', (string) $authCustomer->id)
                        ->orWhere('o.customer_id', (string) $authCustomer->id);
                    if (strlen($cust10) === 10) {
                        $sub->orWhere('r.requester_phone', 'like', '%'.$cust10)
                            ->orWhere('o.customer_phone', 'like', '%'.$cust10);
                    }
                });
                if ($orderNumber !== '') {
                    $query->where('o.number', $orderNumber);
                }
            } else {
                $order = DB::table('orders')
                    ->where('tenant_id', $store->tenant_id)
                    ->where(function ($q) use ($orderNumber): void {
                        $q->where('number', $orderNumber);
                        if (Str::isUuid($orderNumber)) {
                            $q->orWhere('id', $orderNumber);
                        }
                    })
                    ->first(['id', 'tenant_id']);

                if (! $order || ! $this->customerAuth->verifyOrderTrackingToken((string) $order->id, (string) $order->tenant_id, $trackingToken)) {
                    return null;
                }
                $query->where('r.order_id', (string) $order->id);
            }

            $returns = $query->orderByDesc('r.created_at')->orderByDesc('r.id')->limit(50)->get(['r.*', 'o.number as order_number']);
            $lines = $returns->isEmpty()
                ? collect()
                : DB::table('order_return_lines')->whereIn('order_return_id', $returns->pluck('id'))->get()->groupBy('order_return_id');

            return $returns->map(function ($r) use ($lines): array {
                return [
                    'id' => (string) $r->id,
                    'rma_number' => (string) $r->rma_number,
                    'order_id' => (string) $r->order_id,
                    'order_number' => (string) $r->order_number,
                    'request_type' => (string) ($r->request_type ?? 'return_refund'),
                    'status' => (string) $r->status,
                    'reason_code' => (string) $r->reason_code,
                    'customer_notes' => $r->customer_notes,
                    'evidence_urls' => self::decodeEvidence($r->evidence_urls ?? null),
                    'refund_method' => (string) ($r->refund_method ?? 'original_gateway'),
                    'refund_status' => (string) ($r->refund_status ?? 'pending'),
                    'refund_amount_paise' => (int) ($r->refund_amount_paise ?? 0),
                    'refund_reference' => $r->refund_reference,
                    'review_notes' => $r->review_notes,
                    'inspected_at' => $r->inspected_at,
                    'refunded_at' => $r->refunded_at,
                    'created_at' => $r->created_at,
                    'lines' => ($lines->get($r->id) ?? collect())->values()->all(),
                ];
            })->values();
        });

        if ($rows === null) {
            return ApiResponse::error('auth.forbidden', 'Invalid order tracking token.', 403);
        }

        return ApiResponse::ok($rows);
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $perms = app(PermissionResolver::class);
        if ($request->filled('store_id')) {
            $denied = $perms->assertStoreAllowed($request, (string) $request->query('store_id'), $tenantId);
            if ($denied) {
                return $denied;
            }
        }
        $assignedStores = $perms->assignedStoreIdsForRequest($request, $tenantId);

        $baseScope = DB::table('order_returns as r')
            ->join('orders as o', 'o.id', '=', 'r.order_id')
            ->where('r.tenant_id', $tenantId);

        if ($request->filled('store_id')) {
            $baseScope->where('r.store_id', (string) $request->query('store_id'));
        } elseif ($assignedStores !== null) {
            $baseScope->whereIn('r.store_id', $assignedStores);
        }
        if ($request->filled('date_from')) {
            try {
                $baseScope->where('r.created_at', '>=', Carbon::parse((string) $request->query('date_from'))->startOfDay());
            } catch (\Throwable) {
            }
        }
        if ($request->filled('date_to')) {
            try {
                $baseScope->where('r.created_at', '<=', Carbon::parse((string) $request->query('date_to'))->endOfDay());
            } catch (\Throwable) {
            }
        }

        // Compute KPI summary across scoped returns
        $summaryRows = (clone $baseScope)->get([
            'r.order_id',
            'r.status',
            'r.refund_status',
            'r.refund_amount_paise',
        ]);

        $total = $summaryRows->count();
        $requestedCount = 0;
        $approvedCount = 0;
        $rejectedCount = 0;
        $refundedCount = 0;
        $totalRefundedPaise = 0;
        $pendingRefundPaise = 0;
        $returnedOrderIds = [];

        foreach ($summaryRows as $sr) {
            $st = (string) $sr->status;
            $rs = (string) $sr->refund_status;
            $amt = (int) ($sr->refund_amount_paise ?? 0);

            if ($st === 'requested') {
                $requestedCount++;
            } elseif ($st === 'approved') {
                $approvedCount++;
            } elseif ($st === 'rejected') {
                $rejectedCount++;
            }
            if ($st === 'refunded' || $st === 'closed' || $rs === 'refunded') {
                $refundedCount++;
            }
            if ($rs === 'refunded') {
                $totalRefundedPaise += $amt;
            } elseif (in_array($st, ['requested', 'approved', 'inspected'], true) && in_array($rs, ['pending', 'processing', 'failed'], true)) {
                $pendingRefundPaise += $amt;
            }
            if (! in_array($st, ['rejected', 'cancelled'], true)) {
                $returnedOrderIds[(string) $sr->order_id] = true;
            }
        }

        $deliveredOrdersQ = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['delivered', 'picked_up', 'completed']);
        if ($request->filled('store_id')) {
            $deliveredOrdersQ->where('store_id', (string) $request->query('store_id'));
        } elseif ($assignedStores !== null) {
            $deliveredOrdersQ->whereIn('store_id', $assignedStores);
        }
        $deliveredOrdersCount = $deliveredOrdersQ->count();
        $returnRatePct = $deliveredOrdersCount > 0
            ? round((count($returnedOrderIds) / $deliveredOrdersCount) * 100, 1)
            : 0.0;

        // Filtered query for list payload
        $query = (clone $baseScope)
            ->leftJoin('stores as s', 's.id', '=', 'r.store_id')
            ->leftJoin('users as rev', 'rev.id', '=', 'r.reviewed_by')
            ->leftJoin('users as insp', 'insp.id', '=', 'r.inspected_by');

        if ($request->filled('status') && $request->query('status') !== 'all') {
            $query->where('r.status', (string) $request->query('status'));
        }
        if ($request->filled('request_type') && $request->query('request_type') !== 'all' && Schema::hasColumn('order_returns', 'request_type')) {
            $query->where('r.request_type', (string) $request->query('request_type'));
        }
        if ($request->filled('refund_status') && $request->query('refund_status') !== 'all') {
            $query->where('r.refund_status', (string) $request->query('refund_status'));
        }
        if ($request->filled('order_id')) {
            $query->where('r.order_id', (string) $request->query('order_id'));
        }

        $search = trim((string) ($request->query('search', $request->query('q', ''))));
        if ($search !== '') {
            $term = '%'.strtolower($search).'%';
            $query->where(function ($sub) use ($term): void {
                $sub->whereRaw('LOWER(r.rma_number) LIKE ?', [$term])
                    ->orWhereRaw('LOWER(o.number) LIKE ?', [$term])
                    ->orWhereRaw('LOWER(r.requester_name) LIKE ?', [$term])
                    ->orWhereRaw('LOWER(r.requester_phone) LIKE ?', [$term])
                    ->orWhereRaw('LOWER(r.reason_code) LIKE ?', [$term]);
            });
        }

        $selectCols = [
            'r.*',
            'o.number as order_number',
            'o.payment_method as order_payment_method',
            'o.payment_status as order_payment_status',
            'o.total_paise as order_total_paise',
            's.name as store_name',
            'rev.name as reviewer_name',
            'insp.name as inspector_name',
        ];
        if (Schema::hasColumn('orders', 'delivered_at')) {
            $selectCols[] = 'o.delivered_at as order_delivered_at';
        }

        $rows = $query->orderByDesc('r.created_at')->orderByDesc('r.id')->limit(150)->get($selectCols);
        $rawLines = $rows->isEmpty()
            ? collect()
            : DB::table('order_return_lines')->whereIn('order_return_id', $rows->pluck('id'))->get();
        $lines = $rawLines->groupBy('order_return_id');

        // R2-M09: Batch-load store_items return_window_days once before the map loop (eliminates N+1)
        $allItemIds = $rawLines
            ->pluck('store_item_id')
            ->filter(static fn ($id): bool => ! empty($id))
            ->map(static fn ($id): string => (string) $id)
            ->unique()
            ->values()
            ->all();
        $returnWindowByItem = [];
        if ($allItemIds !== [] && Schema::hasColumn('store_items', 'return_window_days')) {
            $returnWindowByItem = DB::table('store_items')
                ->whereIn('id', $allItemIds)
                ->whereNotNull('return_window_days')
                ->pluck('return_window_days', 'id')
                ->map(static fn ($d): int => max(1, min(90, (int) $d)))
                ->all();
        }

        $activeStore = $this->resolveStoreForPolicy($request, $tenantId);
        $policy = $this->returnPolicy->forStore($activeStore);
        $defaultWindowDays = max(1, min(90, (int) ($policy['returnWindowDays'] ?? 7)));

        $payload = $rows->map(fn ($r): array => $this->presentEnrichedReturn(
            $r,
            $lines->get($r->id, collect())->values()->all(),
            $defaultWindowDays,
            $returnWindowByItem,
        ))->values()->all();

        return ApiResponse::ok([
            'returns' => $payload,
            'summary' => [
                'total' => $total,
                'requested' => $requestedCount,
                'approved' => $approvedCount,
                'rejected' => $rejectedCount,
                'refunded' => $refundedCount,
                'total_refunded_paise' => $totalRefundedPaise,
                'pending_refund_paise' => $pendingRefundPaise,
                'return_rate_pct' => $returnRatePct,
            ],
            'policy' => $policy,
        ]);
    }

    public function show(Request $request, string $returnId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $selectCols = [
            'r.*',
            'o.number as order_number',
            'o.payment_method as order_payment_method',
            'o.payment_status as order_payment_status',
            'o.total_paise as order_total_paise',
            's.name as store_name',
            'rev.name as reviewer_name',
            'insp.name as inspector_name',
        ];
        if (Schema::hasColumn('orders', 'delivered_at')) {
            $selectCols[] = 'o.delivered_at as order_delivered_at';
        }

        $row = DB::table('order_returns as r')
            ->join('orders as o', 'o.id', '=', 'r.order_id')
            ->leftJoin('stores as s', 's.id', '=', 'r.store_id')
            ->leftJoin('users as rev', 'rev.id', '=', 'r.reviewed_by')
            ->leftJoin('users as insp', 'insp.id', '=', 'r.inspected_by')
            ->where('r.id', $returnId)
            ->where('r.tenant_id', $tenantId)
            ->first($selectCols);

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Return request not found.', 404);
        }
        $denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $row->store_id, $tenantId);
        if ($denied) {
            return $denied;
        }

        $returnLines = DB::table('order_return_lines')->where('order_return_id', $row->id)->get()->values()->all();
        $orderLines = DB::table('order_lines')->where('order_id', $row->order_id)->get()->values()->all();
        $store = DB::table('stores')->where('id', $row->store_id)->first();
        $policy = $this->returnPolicy->forStore($store);
        $defaultWindowDays = max(1, min(90, (int) ($policy['returnWindowDays'] ?? 7)));

        return ApiResponse::ok([
            'return' => $this->presentEnrichedReturn($row, $returnLines, $defaultWindowDays),
            'order_lines' => $orderLines,
            'policy' => $policy,
        ]);
    }

    public function review(Request $request, string $returnId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $row = DB::table('order_returns')->where('id', $returnId)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Return request not found.', 404);
        }
        $denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $row->store_id, $tenantId);
        if ($denied) {
            return $denied;
        }
        if (! in_array($row->status, ['requested', 'approved'], true)) {
            return ApiResponse::error('conflict.invalid_status', 'Only requested returns can be reviewed.', 422);
        }

        $data = $request->validate([
            'decision' => ['required_without:action', 'nullable', Rule::in(['approve', 'reject'])],
            'action' => ['required_without:decision', 'nullable', Rule::in(['approve', 'reject'])],
            'review_notes' => ['nullable', 'string', 'max:500'],
            'refund_method' => ['nullable', Rule::in(['original_gateway', 'store_wallet', 'store_credit_khata', 'upi', 'cash', 'bank_transfer'])],
            'approved_quantities' => ['nullable', 'array'],
        ]);

        $decision = (string) ($data['decision'] ?? $data['action'] ?? '');
        $reviewNotes = trim((string) ($data['review_notes'] ?? ''));
        if ($decision === 'reject' && $reviewNotes === '') {
            return ApiResponse::error(
                'validation.failed',
                'Review notes are required when rejecting a return request.',
                422,
                ['review_notes' => ['Review notes are required when rejecting a return request.']],
            );
        }

        DB::transaction(function () use ($row, $data, $decision, $reviewNotes, $request): void {
            if ($decision === 'approve' && is_array($data['approved_quantities'] ?? null)) {
                $order = DB::table('orders')->where('id', $row->order_id)->first();
                $orderGrossSubtotal = max(1, (int) ($order->subtotal_paise ?? 0));
                $orderDiscountPaise = max(0, (int) ($order->discount_paise ?? 0));
                $isReplacement = (string) ($row->request_type ?? 'return_refund') === 'replacement';

                $lines = DB::table('order_return_lines')->where('order_return_id', $row->id)->get();
                $totalRefund = 0;
                foreach ($lines as $line) {
                    $qtyApp = isset($data['approved_quantities'][$line->id])
                        ? max(0.0, min((float) $line->qty_requested, (float) $data['approved_quantities'][$line->id]))
                        : (float) $line->qty_requested;
                    $grossLine = (int) round($qtyApp * (int) $line->unit_price_paise);
                    $proratedDisc = $orderDiscountPaise > 0
                        ? (int) round($orderDiscountPaise * ($grossLine / $orderGrossSubtotal))
                        : 0;
                    $lineRef = $isReplacement ? 0 : max(0, $grossLine - $proratedDisc);
                    $totalRefund += $lineRef;
                    DB::table('order_return_lines')->where('id', $line->id)->update([
                        'qty_approved' => $qtyApp,
                        'line_refund_paise' => $lineRef,
                        'updated_at' => now(),
                    ]);
                }
                $alreadyAllocatedOther = (int) DB::table('order_returns')
                    ->where('order_id', $row->order_id)
                    ->where('id', '!=', $row->id)
                    ->whereNotIn('status', ['rejected', 'cancelled'])
                    ->sum('refund_amount_paise');
                $maxRemainingOrder = $order ? max(0, (int) $order->total_paise - $alreadyAllocatedOther) : $totalRefund;
                DB::table('order_returns')->where('id', $row->id)->update([
                    'refund_amount_paise' => min($maxRemainingOrder, $totalRefund),
                ]);
            }

            $updates = [
                'status' => $decision === 'approve' ? 'approved' : 'rejected',
                'refund_status' => $decision === 'reject' ? 'none' : $row->refund_status,
                'reviewed_by' => $request->user()?->id,
                'review_notes' => $reviewNotes !== '' ? $reviewNotes : $row->review_notes,
                'updated_at' => now(),
            ];
            if (! empty($data['refund_method'])) {
                $updates['refund_method'] = (string) $data['refund_method'];
            }

            DB::table('order_returns')->where('id', $row->id)->update($updates);
        });

        AuditLog::write($tenantId, $request->user()?->id, 'order_return.'.$decision, $row->rma_number, [
            'review_notes' => $reviewNotes !== '' ? $reviewNotes : null,
            'refund_method' => $data['refund_method'] ?? $row->refund_method,
        ]);

        $fresh = DB::table('order_returns')->where('id', $row->id)->first();
        if ($fresh) {
            $fresh->evidence_urls = self::decodeEvidence($fresh->evidence_urls ?? null);
        }

        return ApiResponse::ok($fresh);
    }

    public function inspectAndRefund(Request $request, string $returnId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $initialRow = DB::table('order_returns')->where('id', $returnId)->where('tenant_id', $tenantId)->first();
        if (! $initialRow) {
            return ApiResponse::error('resource.not_found', 'Return request not found.', 404);
        }
        $denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $initialRow->store_id, $tenantId);
        if ($denied) {
            return $denied;
        }
        if (in_array($initialRow->status, ['rejected', 'refunded', 'closed'], true) || (string) ($initialRow->refund_status ?? '') === 'processing') {
            return ApiResponse::error('conflict.invalid_status', 'This return has already been finalized or is currently processing.', 422);
        }

        $data = $request->validate([
            'refund_method' => ['nullable', Rule::in(['original_gateway', 'store_wallet', 'store_credit_khata', 'upi', 'cash', 'bank_transfer', 'none'])],
            'refund_reference' => ['nullable', 'string', 'max:120'],
            'refund_amount_paise' => ['nullable', 'integer', 'min:0'],
            'notes' => ['nullable', 'string', 'max:500'],
            'lines' => ['nullable', 'array'],
            'lines.*.line_id' => ['required_with:lines', 'uuid'],
            'lines.*.qty_restocked' => ['required_with:lines', 'numeric', 'min:0'],
            'lines.*.qty_damaged' => ['nullable', 'numeric', 'min:0'],
            'lines.*.disposition' => ['nullable', Rule::in(['saleable', 'damaged', 'expired', 'write_off'])],
        ]);

        $requestType = (string) ($initialRow->request_type ?? 'return_refund');
        $refundMethod = (string) ($data['refund_method'] ?? ($requestType === 'replacement' ? 'none' : ($initialRow->refund_method ?: 'store_wallet')));
        $store = Store::query()->where('id', $initialRow->store_id)->where('tenant_id', $tenantId)->firstOrFail();

        $capturedGatewayPayment = null;
        if ($requestType !== 'replacement' && $refundMethod === 'original_gateway') {
            $capturedGatewayPayment = DB::table('payments')
                ->where('order_id', $initialRow->order_id)
                ->where('status', 'captured')
                ->whereNotIn('provider', ['cod', 'cash', 'manual', 'pay_at_store'])
                ->orderByDesc('created_at')
                ->first();

            if (! $capturedGatewayPayment) {
                return ApiResponse::error(
                    'refund.no_online_payment',
                    'No captured online gateway payment exists for this order. Choose Store Wallet, UPI, Cash, or Bank Transfer instead.',
                    422,
                );
            }
        }

        try {
            // Phase 1: Lock order_returns + orders, restock, issue credit note, cap refund amount.
            // For original_gateway, commit refund_status='processing' and invoke external gateway OUTSIDE DB::transaction (DB-13).
            $phase1 = DB::transaction(function () use ($returnId, $data, $store, $tenantId, $request, $requestType, $refundMethod, $capturedGatewayPayment): array {
                $row = DB::table('order_returns')
                    ->where('id', $returnId)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();

                if (! $row || in_array($row->status, ['rejected', 'refunded', 'closed'], true) || (string) ($row->refund_status ?? '') === 'processing') {
                    throw new RuntimeException('conflict.invalid_status');
                }

                $order = DB::table('orders')->where('id', $row->order_id)->lockForUpdate()->first();
                $dbLines = DB::table('order_return_lines')->where('order_return_id', $row->id)->get()->keyBy('id');
                $seenLineIds = [];
                foreach ($data['lines'] ?? [] as $rawLine) {
                    $lid = (string) ($rawLine['line_id'] ?? '');
                    if (isset($seenLineIds[$lid])) {
                        throw new RuntimeException('Duplicate return line entry in inspection payload.');
                    }
                    $seenLineIds[$lid] = true;
                }
                $inputByLine = collect($data['lines'] ?? [])->keyBy('line_id');
                $alreadyRestocked = Schema::hasColumn('order_returns', 'restocked_at') && ! empty($row->restocked_at);

                $computedRefund = 0;
                $updatedLinesForCn = [];

                if (! $alreadyRestocked) {
                    $orderGrossSubtotal = max(1, (int) ($order->subtotal_paise ?? 0));
                    $orderDiscountPaise = max(0, (int) ($order->discount_paise ?? 0));
                    $orderExclusiveTaxPaise = $order
                        ? self::resolveExclusiveTaxPaise($order, $orderGrossSubtotal, $orderDiscountPaise)
                        : 0;
                    $saleLinesById = ($order && ! empty($order->sale_id))
                        ? DB::table('sale_lines')->where('sale_id', $order->sale_id)->get()->keyBy('id')
                        : collect();
                    $saleLinesByItem = ($order && ! empty($order->sale_id))
                        ? DB::table('sale_lines')->where('sale_id', $order->sale_id)->get()->keyBy('store_item_id')
                        : collect();

                    foreach ($dbLines as $line) {
                        $in = $inputByLine->get($line->id);
                        $allowedQty = (float) ($line->qty_approved > 0 ? $line->qty_approved : $line->qty_requested);
                        $defaultRestock = $requestType === 'refund_only'
                            ? 0.0
                            : $allowedQty;
                        $qtyRestocked = $in !== null ? (float) $in['qty_restocked'] : $defaultRestock;
                        $qtyDamaged = $in !== null ? (float) ($in['qty_damaged'] ?? 0) : 0.0;
                        // R2-H06: Strictly enforce qty_restocked + qty_damaged <= qty_approved (or qty_requested).
                        if ($qtyRestocked < 0 || $qtyDamaged < 0 || ($qtyRestocked + $qtyDamaged) > ($allowedQty + 0.0001)) {
                            throw new RuntimeException("Inspected quantity (restocked + damaged) exceeds approved return quantity for {$line->name_snapshot}.");
                        }
                        $disposition = $in['disposition'] ?? ($qtyDamaged > 0 && $qtyRestocked <= 0 ? 'damaged' : 'saleable');

                        $item = StoreItem::withTrashed()->where('id', $line->store_item_id)->where('store_id', $store->id)->first();
                        if ($item && $qtyRestocked > 0) {
                            $this->stock->post($item, $qtyRestocked, 'order_return_restock', (int) ($item->cost_paise ?? 0), false);
                        }
                        if ($item && $qtyDamaged > 0 && Schema::hasTable('stock_condition_buckets')) {
                            DB::table('stock_condition_buckets')->insert([
                                'id' => (string) Str::uuid7(),
                                'tenant_id' => $tenantId,
                                'store_id' => $store->id,
                                'store_item_id' => $item->id,
                                'condition' => in_array($disposition, ['damaged', 'expired', 'write_off'], true) ? $disposition : 'damaged',
                                'qty' => $qtyDamaged,
                                'reason' => "Customer Return {$row->rma_number}",
                                'reference_type' => 'order_return',
                                'reference_id' => $row->id,
                                'user_id' => $request->user()?->id,
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                        }

                        $billableQty = ($qtyRestocked + $qtyDamaged) > 0
                            ? ($qtyRestocked + $qtyDamaged)
                            : (float) ($line->qty_approved ?: $line->qty_requested);
                        $sl = (! empty($line->sale_line_id) ? $saleLinesById->get((string) $line->sale_line_id) : null)
                            ?? $saleLinesByItem->get((string) $line->store_item_id);
                        $lineRefund = $requestType === 'replacement'
                            ? 0
                            : self::computeTaxAwareLineRefundPaise(
                                $sl,
                                (int) $line->unit_price_paise,
                                $billableQty,
                                $orderGrossSubtotal,
                                $orderDiscountPaise,
                                $orderExclusiveTaxPaise,
                            );
                        $computedRefund += $lineRefund;

                        DB::table('order_return_lines')->where('id', $line->id)->update([
                            'qty_restocked' => $qtyRestocked,
                            'qty_damaged' => $qtyDamaged,
                            'disposition' => $disposition,
                            'line_refund_paise' => $lineRefund,
                            'updated_at' => now(),
                        ]);

                        $updatedLinesForCn[] = [
                            'sale_line_id' => $line->sale_line_id,
                            'qty' => $billableQty,
                            'total_paise' => $lineRefund,
                        ];
                    }

                    if (Schema::hasColumn('order_returns', 'restocked_at')) {
                        DB::table('order_returns')->where('id', $row->id)->update([
                            'restocked_at' => now(),
                        ]);
                    }
                }

                // SEC-30 + R2-H06: Enforce strict cap refund_amount_paise <= ($order->total_paise - $alreadyRefundedPaise)
                $alreadyRefundedOther = (int) DB::table('order_returns')
                    ->where('order_id', $row->order_id)
                    ->where('id', '!=', $row->id)
                    ->whereIn('refund_status', ['refunded', 'completed', 'processing'])
                    ->sum('refund_amount_paise');
                $alreadyRefundedPaise = max($alreadyRefundedOther, (int) ($order->refunded_paise ?? 0));
                $maxRefundablePaise = $order
                    ? max(0, (int) $order->total_paise - $alreadyRefundedPaise)
                    : PHP_INT_MAX;

                $refundAmountPaise = $requestType === 'replacement'
                    ? 0
                    : (isset($data['refund_amount_paise'])
                        ? (int) $data['refund_amount_paise']
                        : ($computedRefund > 0 ? min($maxRefundablePaise, $computedRefund) : min($maxRefundablePaise, (int) $row->refund_amount_paise)));

                if ($requestType !== 'replacement' && $order && $refundAmountPaise > $maxRefundablePaise) {
                    throw new RuntimeException('Refund amount exceeds remaining refundable order total.');
                }

                // Idempotent credit note creation (only once, guarded by ! $alreadyRestocked and empty credit_note_id)
                $creditNoteId = $row->credit_note_id ?: null;
                if (! $alreadyRestocked && ! $creditNoteId && $row->sale_id && $refundAmountPaise > 0) {
                    $creditNoteId = (string) Str::uuid7();
                    $cnNumber = $this->nextCreditNoteNumberForTenant($tenantId);
                    DB::table('sale_credit_notes')->insert([
                        'id' => $creditNoteId,
                        'tenant_id' => $tenantId,
                        'sale_id' => $row->sale_id,
                        'number' => $cnNumber,
                        'total_paise' => $refundAmountPaise,
                        'reason' => "Order return {$row->rma_number}",
                        'status' => 'issued',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);

                    if (Schema::hasTable('sale_credit_note_lines')) {
                        foreach ($updatedLinesForCn as $cnLine) {
                            if (! empty($cnLine['sale_line_id']) && $cnLine['qty'] > 0) {
                                DB::table('sale_credit_note_lines')->insert([
                                    'id' => (string) Str::uuid7(),
                                    'credit_note_id' => $creditNoteId,
                                    'sale_line_id' => $cnLine['sale_line_id'],
                                    'qty' => $cnLine['qty'],
                                    'total_paise' => $cnLine['total_paise'],
                                    'created_at' => now(),
                                    'updated_at' => now(),
                                ]);
                            }
                        }
                    }
                }

                $refundRef = trim((string) ($data['refund_reference'] ?? ''));

                // DB-13: Two-phase commit for external payment gateway refunds
                if ($requestType !== 'replacement' && $refundMethod === 'original_gateway' && $refundAmountPaise > 0 && $capturedGatewayPayment) {
                    $processingUpdates = [
                        'status' => 'inspected',
                        'refund_method' => $refundMethod,
                        'refund_status' => 'processing',
                        'refund_amount_paise' => $refundAmountPaise,
                        'credit_note_id' => $creditNoteId,
                        'review_notes' => $data['notes'] ?? $row->review_notes,
                        'inspected_by' => $request->user()?->id,
                        'inspected_at' => $row->inspected_at ?: now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('order_returns', 'restocked_at') && empty($row->restocked_at)) {
                        $processingUpdates['restocked_at'] = now();
                    }
                    DB::table('order_returns')->where('id', $row->id)->update($processingUpdates);

                    return [
                        'needs_gateway_refund' => true,
                        'row_id' => (string) $row->id,
                        'rma_number' => (string) $row->rma_number,
                        'order_id' => (string) $row->order_id,
                        'sale_id' => $row->sale_id ? (string) $row->sale_id : null,
                        'refund_amount_paise' => $refundAmountPaise,
                        'refund_ref' => $refundRef,
                    ];
                }

                $refundStatus = 'refunded';
                $nextStatus = 'refunded';
                $walletBalanceAfter = null;

                if ($requestType === 'replacement') {
                    $refundStatus = 'none';
                    $nextStatus = 'closed';
                    $refundAmountPaise = 0;
                } elseif (in_array($refundMethod, ['store_wallet', 'store_credit_khata'], true) && $refundAmountPaise > 0) {
                    $targetCustomerId = $row->customer_id ? (string) $row->customer_id : null;
                    if (! $targetCustomerId && ! empty($row->requester_phone)) {
                        $custObj = $this->customerAuth->findOrCreateByPhone(
                            $tenantId,
                            (string) $row->requester_phone,
                            (string) ($row->requester_name ?: 'Customer'),
                        );
                        $targetCustomerId = (string) $custObj->id;
                        DB::table('order_returns')->where('id', $row->id)->update(['customer_id' => $targetCustomerId]);
                    }

                    if (! $targetCustomerId) {
                        throw new RuntimeException('Cannot credit Store Wallet without a valid customer profile.');
                    }

                    $existingWalletTx = Schema::hasTable('wallet_transactions')
                        ? DB::table('wallet_transactions')
                            ->where('tenant_id', $tenantId)
                            ->where('order_return_id', $row->id)
                            ->where('direction', 'credit')
                            ->first()
                        : null;

                    $existingKhataOffset = ($refundMethod === 'store_credit_khata' && Schema::hasColumn('khata_entries', 'reference'))
                        ? DB::table('khata_entries')
                            ->where('tenant_id', $tenantId)
                            ->where('customer_id', $targetCustomerId)
                            ->where('direction', 'collect')
                            ->where('source', 'order_return')
                            ->where('reference', (string) $row->rma_number)
                            ->first()
                        : null;

                    if ($existingWalletTx || $existingKhataOffset) {
                        $walletBalanceAfter = $this->wallets->balancePaise($tenantId, $targetCustomerId);
                        if ($refundRef === '') {
                            $refundRef = $existingWalletTx
                                ? 'WALLET-'.strtoupper(substr((string) $existingWalletTx->id, 0, 8))
                                : 'KHATA-'.strtoupper(substr((string) $existingKhataOffset->id, 0, 8));
                        }
                    } elseif ($refundMethod === 'store_credit_khata') {
                        $lockedCustomer = DB::table('customers')
                            ->where('id', $targetCustomerId)
                            ->where('tenant_id', $tenantId)
                            ->lockForUpdate()
                            ->first();
                        $khataDuePaise = max(0, (int) ($lockedCustomer->khata_balance_paise ?? 0));
                        $appliedToKhata = min($refundAmountPaise, $khataDuePaise);
                        $surplusToWallet = max(0, $refundAmountPaise - $appliedToKhata);

                        if ($appliedToKhata > 0) {
                            $khataResult = KhataLedger::post($tenantId, $targetCustomerId, 'collect', $appliedToKhata, [
                                'store_id' => $store->id,
                                'sale_id' => $row->sale_id ?: null,
                                'payment_method' => 'adjustment',
                                'reference' => (string) $row->rma_number,
                                'note' => "Return credit applied to Khata for {$row->rma_number}",
                                'source' => 'order_return',
                                'recorded_by' => $request->user()?->id ? (string) $request->user()->id : null,
                                'cap_to_balance' => true,
                            ]);
                            if ($refundRef === '') {
                                $refundRef = 'KHATA-'.strtoupper(substr((string) $khataResult['id'], 0, 8));
                            }
                        }

                        if ($surplusToWallet > 0) {
                            $credited = $this->wallets->credit($tenantId, $targetCustomerId, $surplusToWallet, [
                                'store_id' => $store->id,
                                'order_id' => $row->order_id,
                                'order_return_id' => $row->id,
                                'source' => 'order_return',
                                'reference' => $row->rma_number,
                                'note' => $appliedToKhata > 0
                                    ? "Surplus store credit refund for {$row->rma_number} after Khata offset"
                                    : "Store credit refund for {$row->rma_number}",
                                'actor_user_id' => $request->user()?->id,
                            ]);
                            $walletBalanceAfter = (int) $credited['balance_paise'];
                            if ($refundRef === '') {
                                $refundRef = 'WALLET-'.strtoupper(substr((string) $credited['transaction']->id, 0, 8));
                            }
                        } else {
                            $walletBalanceAfter = $this->wallets->balancePaise($tenantId, $targetCustomerId);
                        }
                    } else {
                        $credited = $this->wallets->credit($tenantId, $targetCustomerId, $refundAmountPaise, [
                            'store_id' => $store->id,
                            'order_id' => $row->order_id,
                            'order_return_id' => $row->id,
                            'source' => 'order_return',
                            'reference' => $row->rma_number,
                            'note' => "Store credit refund for {$row->rma_number}",
                            'actor_user_id' => $request->user()?->id,
                        ]);
                        $walletBalanceAfter = (int) $credited['balance_paise'];
                        if ($refundRef === '') {
                            $refundRef = 'WALLET-'.strtoupper(substr((string) $credited['transaction']->id, 0, 8));
                        }
                    }
                } elseif ($refundAmountPaise > 0) {
                    // Offline manual methods: upi, cash, bank_transfer
                    if ($refundRef === '') {
                        $refundRef = 'MANUAL-'.strtoupper(Str::random(8));
                    }
                } else {
                    $refundStatus = 'none';
                    $nextStatus = 'closed';
                }

                if ($refundStatus === 'refunded' && $row->sale_id && $refundAmountPaise > 0 && ! in_array($refundMethod, ['store_wallet', 'store_credit_khata'], true)) {
                    $sale = DB::table('sales')->where('id', $row->sale_id)->first();
                    if ($sale) {
                        KhataLedger::reverseSaleKhata($sale, $refundAmountPaise, "Khata reversal for {$row->rma_number}");
                    }
                }

                $returnUpdates = [
                    'status' => $nextStatus,
                    'refund_method' => $refundMethod,
                    'refund_status' => $refundStatus,
                    'refund_amount_paise' => $refundAmountPaise,
                    'refund_reference' => $refundRef !== '' ? $refundRef : null,
                    'credit_note_id' => $creditNoteId,
                    'review_notes' => $data['notes'] ?? $row->review_notes,
                    'inspected_by' => $request->user()?->id,
                    'inspected_at' => $row->inspected_at ?: now(),
                    'refunded_at' => $refundStatus === 'refunded' ? now() : null,
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('order_returns', 'restocked_at') && empty($row->restocked_at)) {
                    $returnUpdates['restocked_at'] = now();
                }

                DB::table('order_returns')->where('id', $row->id)->update($returnUpdates);

                if ($refundStatus === 'refunded' && $order && $refundAmountPaise > 0) {
                    $sumFromReturns = (int) DB::table('order_returns')
                        ->where('order_id', $order->id)
                        ->where('refund_status', 'refunded')
                        ->sum('refund_amount_paise');
                    $totalRefunded = min((int) $order->total_paise, max($sumFromReturns, (int) ($order->refunded_paise ?? 0)));
                    DB::table('orders')->where('id', $order->id)->update([
                        'refund_status' => $totalRefunded >= (int) $order->total_paise ? 'refunded' : 'partially_refunded',
                        'refunded_paise' => $totalRefunded,
                        'refunded_at' => now(),
                        'updated_at' => now(),
                    ]);
                }

                $freshReturn = DB::table('order_returns')->where('id', $row->id)->first();
                if ($freshReturn) {
                    $freshReturn->evidence_urls = self::decodeEvidence($freshReturn->evidence_urls ?? null);
                }

                return [
                    'needs_gateway_refund' => false,
                    'result' => [
                        'return' => $freshReturn,
                        'lines' => DB::table('order_return_lines')->where('order_return_id', $row->id)->get(),
                        'wallet_balance_paise' => $walletBalanceAfter,
                        'gateway_error' => null,
                    ],
                ];
            });

            if (! empty($phase1['needs_gateway_refund']) && $capturedGatewayPayment) {
                // Phase 2: External gateway HTTP call strictly OUTSIDE DB::transaction()
                $gwRes = ['success' => false, 'error' => 'Gateway refund failed.'];
                try {
                    $gwRes = $this->gateways->refundPayment(
                        $store,
                        $capturedGatewayPayment,
                        (int) $phase1['refund_amount_paise'],
                        "Return {$phase1['rma_number']}",
                    );
                } catch (\Throwable $gwEx) {
                    $gwRes = ['success' => false, 'error' => $gwEx->getMessage()];
                }

                // Phase 3: Persist gateway outcome atomically
                $result = DB::transaction(function () use ($phase1, $gwRes, $tenantId): array {
                    $row = DB::table('order_returns')
                        ->where('id', $phase1['row_id'])
                        ->where('tenant_id', $tenantId)
                        ->lockForUpdate()
                        ->first();
                    $order = DB::table('orders')->where('id', $phase1['order_id'])->lockForUpdate()->first();

                    $refundRef = (string) ($phase1['refund_ref'] ?? '');
                    $gatewayError = null;
                    if (! empty($gwRes['success'])) {
                        if ($refundRef === '') {
                            $refundRef = (string) ($gwRes['refund_reference'] ?? '');
                        }
                        $refundStatus = 'refunded';
                        $nextStatus = 'refunded';
                    } else {
                        $refundStatus = 'failed';
                        $nextStatus = 'inspected';
                        $gatewayError = (string) ($gwRes['error'] ?? 'Gateway refund failed.');
                    }

                    $refundAmountPaise = (int) $phase1['refund_amount_paise'];
                    if ($refundStatus === 'refunded' && ! empty($phase1['sale_id']) && $refundAmountPaise > 0) {
                        $sale = DB::table('sales')->where('id', $phase1['sale_id'])->first();
                        if ($sale) {
                            KhataLedger::reverseSaleKhata($sale, $refundAmountPaise, "Khata reversal for {$phase1['rma_number']}");
                        }
                    }

                    DB::table('order_returns')->where('id', $phase1['row_id'])->update([
                        'status' => $nextStatus,
                        'refund_status' => $refundStatus,
                        'refund_reference' => $refundRef !== '' ? $refundRef : null,
                        'refunded_at' => $refundStatus === 'refunded' ? now() : null,
                        'updated_at' => now(),
                    ]);

                    if ($refundStatus === 'refunded' && $order && $refundAmountPaise > 0) {
                        $sumFromReturns = (int) DB::table('order_returns')
                            ->where('order_id', $order->id)
                            ->where('refund_status', 'refunded')
                            ->sum('refund_amount_paise');
                        $totalRefunded = min((int) $order->total_paise, max($sumFromReturns, (int) ($order->refunded_paise ?? 0)));
                        DB::table('orders')->where('id', $order->id)->update([
                            'refund_status' => $totalRefunded >= (int) $order->total_paise ? 'refunded' : 'partially_refunded',
                            'refunded_paise' => $totalRefunded,
                            'refunded_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }

                    $freshReturn = DB::table('order_returns')->where('id', $phase1['row_id'])->first();
                    if ($freshReturn) {
                        $freshReturn->evidence_urls = self::decodeEvidence($freshReturn->evidence_urls ?? null);
                    }

                    return [
                        'return' => $freshReturn,
                        'lines' => DB::table('order_return_lines')->where('order_return_id', $phase1['row_id'])->get(),
                        'wallet_balance_paise' => null,
                        'gateway_error' => $gatewayError,
                    ];
                });
            } else {
                $result = $phase1['result'];
            }
        } catch (RuntimeException $e) {
            $code = $e->getMessage() === 'conflict.invalid_status' ? 'conflict.invalid_status' : 'return.invalid';
            $msg = $e->getMessage() === 'conflict.invalid_status' ? 'This return has already been finalized.' : $e->getMessage();

            return ApiResponse::error($code, $msg, 422);
        }

        AuditLog::write(
            $tenantId,
            $request->user()?->id,
            $result['return']->status === 'closed' ? 'order_return.closed' : ('order_return.'.$result['return']->refund_status),
            $initialRow->rma_number,
            [
                'refund_method' => $refundMethod,
                'refund_amount_paise' => (int) ($result['return']->refund_amount_paise ?? 0),
                'refund_status' => (string) ($result['return']->refund_status ?? ''),
            ],
        );

        return ApiResponse::ok($result);
    }

    /**
     * @param  list<object>  $lines
     * @param  array<string, int>|null  $preloadedReturnWindows
     * @return array<string, mixed>
     */
    private function presentEnrichedReturn(object $r, array $lines, int $defaultWindowDays = 7, ?array $preloadedReturnWindows = null): array
    {
        $effectiveWindowDays = max(1, min(90, $defaultWindowDays));
        $lineItemIds = array_values(array_unique(array_filter(array_map(
            static fn ($l): string => (string) ($l->store_item_id ?? ''),
            $lines
        ))));
        if ($lineItemIds !== []) {
            if ($preloadedReturnWindows !== null) {
                $overrides = [];
                foreach ($lineItemIds as $iid) {
                    if (isset($preloadedReturnWindows[$iid])) {
                        $overrides[] = $preloadedReturnWindows[$iid];
                    }
                }
                if ($overrides !== []) {
                    $effectiveWindowDays = min($overrides);
                }
            } elseif (Schema::hasColumn('store_items', 'return_window_days')) {
                $overrides = DB::table('store_items')
                    ->whereIn('id', $lineItemIds)
                    ->whereNotNull('return_window_days')
                    ->pluck('return_window_days')
                    ->map(static fn ($d): int => max(1, min(90, (int) $d)))
                    ->all();
                if ($overrides !== []) {
                    $effectiveWindowDays = min($overrides);
                }
            }
        }

        $deliveredAt = property_exists($r, 'order_delivered_at') ? $r->order_delivered_at : null;
        $withinReturnWindow = true;
        if (! empty($deliveredAt)) {
            try {
                $deliveredTs = Carbon::parse((string) $deliveredAt);
                $requestedTs = ! empty($r->created_at) ? Carbon::parse((string) $r->created_at) : now();
                $withinReturnWindow = ! $requestedTs->greaterThan($deliveredTs->copy()->addDays($effectiveWindowDays));
            } catch (\Throwable) {
                $withinReturnWindow = true;
            }
        }

        return [
            'id' => (string) $r->id,
            'rma_number' => (string) $r->rma_number,
            'tenant_id' => (string) $r->tenant_id,
            'store_id' => (string) $r->store_id,
            'store_name' => $r->store_name ?? null,
            'order_id' => (string) $r->order_id,
            'order_number' => (string) ($r->order_number ?? ''),
            'order_total_paise' => (int) ($r->order_total_paise ?? 0),
            'order_payment_method' => $r->order_payment_method ?? null,
            'order_payment_status' => $r->order_payment_status ?? null,
            'order_delivered_at' => $deliveredAt,
            'return_window_days' => $effectiveWindowDays,
            'within_return_window' => $withinReturnWindow,
            'sale_id' => $r->sale_id,
            'customer_id' => $r->customer_id,
            'requester_name' => (string) $r->requester_name,
            'requester_phone' => (string) $r->requester_phone,
            'request_type' => (string) ($r->request_type ?? 'return_refund'),
            'status' => (string) $r->status,
            'reason_code' => (string) $r->reason_code,
            'customer_notes' => $r->customer_notes,
            'evidence_urls' => self::decodeEvidence($r->evidence_urls ?? null),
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
            'restocked_at' => property_exists($r, 'restocked_at') ? $r->restocked_at : null,
            'refunded_at' => $r->refunded_at,
            'created_at' => $r->created_at,
            'updated_at' => $r->updated_at,
            'lines' => $lines,
        ];
    }

    /**
     * @return list<string>
     */
    private static function decodeEvidence(mixed $raw): array
    {
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);
            $raw = is_array($decoded) ? $decoded : [];
        }
        if (! is_array($raw)) {
            return [];
        }

        return array_values(array_filter($raw, static fn ($u): bool => is_string($u) && trim($u) !== ''));
    }

    private static function nextRmaNumberForTenant(string $tenantId): string
    {
        $existing = DB::table('order_returns')
            ->where('tenant_id', $tenantId)
            ->lockForUpdate()
            ->pluck('rma_number');

        $maxSeq = 0;
        foreach ($existing as $num) {
            if (is_string($num) && preg_match('/^RMA-(\d+)$/', $num, $m)) {
                $maxSeq = max($maxSeq, (int) $m[1]);
            }
        }

        $next = max($maxSeq, $existing->count()) + 1;
        do {
            $candidate = 'RMA-'.str_pad((string) $next, 5, '0', STR_PAD_LEFT);
            $taken = DB::table('order_returns')
                ->where('tenant_id', $tenantId)
                ->where('rma_number', $candidate)
                ->exists();
            if (! $taken) {
                return $candidate;
            }
            $next++;
        } while (true);
    }

    private function nextCreditNoteNumberForTenant(string $tenantId): string
    {
        $existing = DB::table('sale_credit_notes')
            ->where('tenant_id', $tenantId)
            ->lockForUpdate()
            ->pluck('number');

        $maxSeq = 0;
        foreach ($existing as $num) {
            if (is_string($num) && preg_match('/^CN-(\d+)$/', $num, $m)) {
                $maxSeq = max($maxSeq, (int) $m[1]);
            }
        }

        $next = max($maxSeq, $existing->count()) + 1;
        do {
            $candidate = 'CN-'.str_pad((string) $next, 5, '0', STR_PAD_LEFT);
            $taken = DB::table('sale_credit_notes')
                ->where('tenant_id', $tenantId)
                ->where('number', $candidate)
                ->exists();
            if (! $taken) {
                return $candidate;
            }
            $next++;
        } while (true);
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
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }

    private function resolveStoreForPolicy(Request $request, string $tenantId): ?object
    {
        $storeId = (string) ($request->query('store_id')
            ?: ($request->hasSession() ? ($request->session()->get('active_store_id') ?: '') : ''));

        if ($storeId !== '') {
            $store = DB::table('stores')->where('id', $storeId)->where('tenant_id', $tenantId)->first();
            if ($store) {
                return $store;
            }
        }

        return DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
    }

    /**
     * F-21: Compute total exclusive GST + Cess on an order (0 when tax-inclusive).
     */
    private static function resolveExclusiveTaxPaise(object $order, int $orderGrossSubtotal, int $orderDiscountPaise): int
    {
        $snapshot = is_string($order->address_snapshot ?? null)
            ? (json_decode($order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);

        if (($snapshot['is_tax_inclusive'] ?? true) !== false) {
            return 0;
        }

        $snapTax = (int) ($snapshot['cgst_paise'] ?? 0)
            + (int) ($snapshot['sgst_paise'] ?? 0)
            + (int) ($snapshot['igst_paise'] ?? 0)
            + (int) ($snapshot['cess_paise'] ?? 0);
        if ($snapTax > 0) {
            return $snapTax;
        }

        $deliveryFee = max(0, (int) ($order->delivery_fee_paise ?? 0));
        $packagingFee = max(0, (int) ($snapshot['packaging_fee_paise'] ?? 0));
        $tipPaise = max(0, (int) ($order->tip_paise ?? ($snapshot['tip_paise'] ?? 0)));
        $goodsPaid = max(0, (int) ($order->total_paise ?? 0) - $deliveryFee - $packagingFee - $tipPaise);
        $netGoodsPreTax = max(0, $orderGrossSubtotal - $orderDiscountPaise);

        return max(0, $goodsPaid - $netGoodsPreTax);
    }

    /**
     * F-21: Compute line refund including prorated exclusive GST + Cess (using invoiced sale_line_total_paise when present).
     */
    private static function computeTaxAwareLineRefundPaise(
        ?object $saleLine,
        int $unitPricePaise,
        float $qty,
        int $orderGrossSubtotal,
        int $orderDiscountPaise,
        int $orderExclusiveTaxPaise,
    ): int {
        if ($saleLine !== null && (float) ($saleLine->qty ?? 0) > 0 && (int) ($saleLine->line_total_paise ?? 0) > 0) {
            return max(0, (int) round(((int) $saleLine->line_total_paise) * ($qty / (float) $saleLine->qty)));
        }

        $grossLinePaise = (int) round($qty * $unitPricePaise);
        $share = $orderGrossSubtotal > 0 ? ($grossLinePaise / $orderGrossSubtotal) : 0.0;
        $proratedDiscount = $orderDiscountPaise > 0 ? (int) round($orderDiscountPaise * $share) : 0;
        $proratedExclusiveTax = $orderExclusiveTaxPaise > 0 ? (int) round($orderExclusiveTaxPaise * $share) : 0;

        return max(0, $grossLinePaise - $proratedDiscount + $proratedExclusiveTax);
    }
}
