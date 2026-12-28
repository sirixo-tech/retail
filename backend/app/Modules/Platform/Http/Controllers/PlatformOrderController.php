<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\IsoTime;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Strictly read-only cross-tenant Orders & POS Sales browser for Super Admin.
 * - Customer PII is masked by default.
 * - Unmasking requires explicit `orders.reveal_pii` permission and writes an audit entry.
 * - Every list, detail, and CSV export is audit-logged.
 * - No destructive delete endpoint exists.
 */
class PlatformOrderController
{
    public function index(Request $request): JsonResponse
    {
        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(100, max(1, (int) $request->query('per_page', 25)));
        $sort = $request->query('sort', 'created_at');
        $dir = strtolower((string) $request->query('dir', 'desc')) === 'asc' ? 'asc' : 'desc';

        $filters = [
            'q' => trim((string) $request->query('q', '')),
            'payment_status' => trim((string) $request->query('payment_status', '')),
            'status' => trim((string) $request->query('status', '')),
            'tenant_id' => trim((string) $request->query('tenant_id', '')),
            'source' => trim((string) $request->query('source', '')),
            'from' => trim((string) $request->query('from', '')),
            'to' => trim((string) $request->query('to', '')),
        ];

        $rows = $this->collectUnifiedRows($filters);

        // Sort safely
        usort($rows, function (array $a, array $b) use ($sort, $dir): int {
            $cmp = match ($sort) {
                'total_paise' => $a['total_paise'] <=> $b['total_paise'],
                default => strcmp((string) ($a['created_at'] ?? ''), (string) ($b['created_at'] ?? '')),
            };

            return $dir === 'asc' ? $cmp : -$cmp;
        });

        $total = count($rows);
        $paidCount = 0;
        $pendingPaymentCount = 0;
        $onlineCount = 0;
        foreach ($rows as $r) {
            if ($r['payment_status'] === 'paid') {
                $paidCount++;
            } elseif (in_array($r['payment_status'], ['pending', 'unpaid', 'partial'], true)) {
                $pendingPaymentCount++;
            }
            if ($r['source'] !== 'POS') {
                $onlineCount++;
            }
        }

        $slice = array_slice($rows, ($page - 1) * $perPage, $perPage);

        $tenants = Schema::hasTable('tenants')
            ? DB::table('tenants')->orderBy('name')->get(['id', 'name', 'slug'])
            : collect();

        $this->writeAudit($request, 'platform.orders.viewed', null, [
            'filters' => array_filter($filters, fn ($v) => $v !== ''),
            'page' => $page,
            'per_page' => $perPage,
            'matching' => $total,
        ]);

        return ApiResponse::ok([
            'items' => $slice,
            'meta' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'total_pages' => max(1, (int) ceil($total / $perPage)),
            ],
            'summary' => [
                'matching' => $total,
                'paid' => $paidCount,
                'pending_payment' => $pendingPaymentCount,
                'online' => $onlineCount,
            ],
            'tenants' => $tenants,
        ]);
    }

    public function show(Request $request, string $source, string $id): JsonResponse
    {
        $detail = $this->loadDetail($source, $id, false);
        if (! $detail) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $this->writeAudit($request, 'platform.orders.detail_viewed', $id, [
            'source' => $source,
            'tenant_id' => $detail['tenant_id'],
            'order_number' => $detail['number'],
        ]);

        return ApiResponse::ok($detail);
    }

    public function revealPii(Request $request, string $source, string $id): JsonResponse
    {
        $detail = $this->loadDetail($source, $id, true);
        if (! $detail) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $this->writeAudit($request, 'platform.orders.pii_revealed', $id, [
            'source' => $source,
            'tenant_id' => $detail['tenant_id'],
            'order_number' => $detail['number'],
            'ip' => $request->ip(),
        ]);

        return ApiResponse::ok([
            'customer_name' => $detail['customer_name'],
            'customer_phone' => $detail['customer_phone'],
            'customer_email' => $detail['customer_email'],
            'address' => $detail['address'],
            'address_snapshot' => $detail['address_snapshot'],
            'delivery' => $detail['delivery'],
            'pii_masked' => false,
        ]);
    }

    public function export(Request $request): StreamedResponse
    {
        $filters = [
            'q' => trim((string) $request->query('q', '')),
            'payment_status' => trim((string) $request->query('payment_status', '')),
            'status' => trim((string) $request->query('status', '')),
            'tenant_id' => trim((string) $request->query('tenant_id', '')),
            'source' => trim((string) $request->query('source', '')),
            'from' => trim((string) $request->query('from', '')),
            'to' => trim((string) $request->query('to', '')),
        ];

        $rows = array_slice($this->collectUnifiedRows($filters), 0, 5000);

        $this->writeAudit($request, 'platform.orders.exported', null, [
            'filters' => array_filter($filters, fn ($v) => $v !== ''),
            'exported_count' => count($rows),
        ]);

        $filename = 'platform-orders-'.IsoTime::nowLocal()->format('Y-m-d-His').'.csv';

        return response()->streamDownload(function () use ($rows): void {
            $out = fopen('php://output', 'w');
            if (! $out) {
                return;
            }
            fputcsv($out, ['Order Number', 'Created At (IST)', 'Tenant', 'Location', 'Source', 'Status', 'Payment Status', 'Customer (Masked)', 'Total (INR)']);
            foreach ($rows as $r) {
                fputcsv($out, [
                    $r['number'],
                    IsoTime::formatLocal($r['created_at'], 'Y-m-d H:i:s', IsoTime::DEFAULT_TZ),
                    $r['tenant_name'],
                    $r['store_name'],
                    $r['source'],
                    $r['status'],
                    $r['payment_status'],
                    $r['customer_name'],
                    number_format(((int) $r['total_paise']) / 100, 2, '.', ''),
                ]);
            }
            fclose($out);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
        ]);
    }

    /**
     * @param  array<string, string>  $filters
     * @return array<int, array<string, mixed>>
     */
    private function collectUnifiedRows(array $filters): array
    {
        $tenants = Schema::hasTable('tenants')
            ? DB::table('tenants')->pluck('name', 'id')->all()
            : [];
        $stores = Schema::hasTable('stores')
            ? DB::table('stores')->pluck('name', 'id')->all()
            : [];

        $dateRange = IsoTime::dateRangeToUtc(
            $filters['from'] !== '' ? $filters['from'] : null,
            $filters['to'] !== '' ? $filters['to'] : null,
            IsoTime::DEFAULT_TZ
        );

        $out = [];
        $sourceFilter = strtolower($filters['source']);

        // 1. Online / Kiosk / Delivery Orders
        if (Schema::hasTable('orders') && ($sourceFilter === '' || $sourceFilter !== 'pos')) {
            $orderCols = [
                'id', 'tenant_id', 'store_id', 'number', 'status', 'fulfillment',
                'customer_name', 'customer_phone', 'total_paise', 'payment_status', 'created_at',
            ];
            if (Schema::hasColumn('orders', 'channel')) {
                $orderCols[] = 'channel';
            }
            if (Schema::hasColumn('orders', 'payment_method')) {
                $orderCols[] = 'payment_method';
            }
            if (Schema::hasColumn('orders', 'is_split_order')) {
                $orderCols[] = 'is_split_order';
            }
            if (Schema::hasColumn('orders', 'fulfillment_count')) {
                $orderCols[] = 'fulfillment_count';
            }
            $oq = DB::table('orders')->select($orderCols);
            if ($filters['tenant_id'] !== '') {
                $oq->where('tenant_id', $filters['tenant_id']);
            }
            if ($dateRange['from'] !== null) {
                $oq->where('created_at', '>=', $dateRange['from']->toDateTimeString());
            }
            if ($dateRange['to'] !== null) {
                $oq->where('created_at', '<=', $dateRange['to']->toDateTimeString());
            }
            foreach ($oq->orderByDesc('created_at')->limit(2000)->get() as $o) {
                $src = strtolower((string) ($o->channel ?? '')) === 'kiosk' ? 'Kiosk' : 'Online';
                $pay = $this->normalizePaymentStatus((string) $o->payment_status);
                $row = [
                    'id' => (string) $o->id,
                    'record_type' => 'order',
                    'number' => (string) $o->number,
                    'tenant_id' => (string) $o->tenant_id,
                    'tenant_name' => (string) ($tenants[$o->tenant_id] ?? 'Unknown Tenant'),
                    'store_id' => (string) $o->store_id,
                    'store_name' => (string) ($stores[$o->store_id] ?? 'Main'),
                    'source' => $src,
                    'status' => (string) $o->status,
                    'fulfillment' => (string) ($o->fulfillment ?? 'delivery'),
                    'payment_status' => $pay,
                    'payment_method' => property_exists($o, 'payment_method') ? ($o->payment_method ?: null) : null,
                    'is_split_order' => (bool) ($o->is_split_order ?? false),
                    'fulfillment_count' => (int) ($o->fulfillment_count ?? 1),
                    'customer_name' => $this->maskName((string) $o->customer_name),
                    'customer_phone' => $this->maskPhone((string) $o->customer_phone),
                    'total_paise' => (int) $o->total_paise,
                    'created_at' => IsoTime::toIso($o->created_at),
                ];
                if ($this->matchesFilters($row, $filters)) {
                    $out[] = $row;
                }
            }
        }

        // 2. Standalone POS Counter Sales (order_id IS NULL)
        if (Schema::hasTable('sales') && ($sourceFilter === '' || $sourceFilter === 'pos')) {
            $sq = DB::table('sales as s')
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->whereNull('s.order_id')
                ->select([
                    's.id', 's.tenant_id', 's.store_id', 's.number', 's.status', 's.total_paise', 's.created_at',
                    'c.name as customer_name', 'c.phone_e164 as customer_phone',
                ]);
            if ($filters['tenant_id'] !== '') {
                $sq->where('s.tenant_id', $filters['tenant_id']);
            }
            if ($dateRange['from'] !== null) {
                $sq->where('s.created_at', '>=', $dateRange['from']->toDateTimeString());
            }
            if ($dateRange['to'] !== null) {
                $sq->where('s.created_at', '<=', $dateRange['to']->toDateTimeString());
            }
            foreach ($sq->orderByDesc('s.created_at')->limit(2000)->get() as $s) {
                $status = (string) $s->status;
                $pay = match ($status) {
                    'voided', 'cancelled' => 'refunded',
                    'completed' => 'paid',
                    default => 'pending',
                };
                $custName = ! empty($s->customer_name) ? $this->maskName((string) $s->customer_name) : 'Walk-in';
                $custPhone = ! empty($s->customer_phone) ? $this->maskPhone((string) $s->customer_phone) : null;
                $row = [
                    'id' => (string) $s->id,
                    'record_type' => 'sale',
                    'number' => (string) $s->number,
                    'tenant_id' => (string) $s->tenant_id,
                    'tenant_name' => (string) ($tenants[$s->tenant_id] ?? 'Unknown Tenant'),
                    'store_id' => (string) $s->store_id,
                    'store_name' => (string) ($stores[$s->store_id] ?? 'Main'),
                    'source' => 'POS',
                    'status' => $status,
                    'fulfillment' => 'counter',
                    'payment_status' => $pay,
                    'payment_method' => null,
                    'is_split_order' => false,
                    'fulfillment_count' => 1,
                    'customer_name' => $custName,
                    'customer_phone' => $custPhone,
                    'total_paise' => (int) $s->total_paise,
                    'created_at' => IsoTime::toIso($s->created_at),
                ];
                if ($this->matchesFilters($row, $filters)) {
                    $out[] = $row;
                }
            }
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $row
     * @param  array<string, string>  $filters
     */
    private function matchesFilters(array $row, array $filters): bool
    {
        if ($filters['payment_status'] !== '' && $filters['payment_status'] !== 'all') {
            if ($row['payment_status'] !== strtolower($filters['payment_status'])) {
                return false;
            }
        }
        if ($filters['status'] !== '' && $filters['status'] !== 'all') {
            if (strtolower((string) $row['status']) !== strtolower($filters['status'])) {
                return false;
            }
        }
        if ($filters['source'] !== '' && $filters['source'] !== 'all') {
            if (strtolower((string) $row['source']) !== strtolower($filters['source'])) {
                return false;
            }
        }
        if ($filters['q'] !== '') {
            $q = strtolower($filters['q']);
            $haystack = strtolower(
                $row['number'].' '.$row['tenant_name'].' '.$row['store_name'].' '.($row['customer_name'] ?? '')
            );
            if (! str_contains($haystack, $q)) {
                return false;
            }
        }

        return true;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function loadDetail(string $source, string $id, bool $unmasked): ?array
    {
        if (DB::getDriverName() === 'pgsql' && ! Str::isUuid($id)) {
            return null;
        }

        $type = strtolower($source);
        if ($type === 'order' && Schema::hasTable('orders')) {
            return $this->loadOrderDetail($id, $unmasked);
        }

        if ($type === 'sale' && Schema::hasTable('sales')) {
            return $this->loadSaleDetail($id, $unmasked);
        }

        return null;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function loadOrderDetail(string $id, bool $unmasked): ?array
    {
        $o = DB::table('orders')->where('id', $id)->first();
        if (! $o) {
            return null;
        }

        $tenantName = Schema::hasTable('tenants')
            ? (string) (DB::table('tenants')->where('id', $o->tenant_id)->value('name') ?? 'Unknown Tenant')
            : 'Unknown Tenant';

        // Load selling store + allocated store metadata
        $storeMap = $this->loadStoreMap([(string) $o->store_id, (string) ($o->allocated_store_id ?? '')]);
        $sellingStore = $storeMap[(string) $o->store_id] ?? null;
        $storeName = $sellingStore['name'] ?? 'Main';

        $allocatedStoreId = ! empty($o->allocated_store_id) ? (string) $o->allocated_store_id : (string) $o->store_id;
        $allocatedStore = $storeMap[$allocatedStoreId] ?? $sellingStore;
        $allocatedStoreName = $allocatedStore['name'] ?? $storeName;
        $allocatedStoreRole = $allocatedStore['role'] ?? 'store';

        // Linked sale (for invoice_number and fallback GST/round-off/payments)
        $linkedSale = null;
        $saleId = ! empty($o->sale_id) ? (string) $o->sale_id : null;
        if ($saleId !== null && Schema::hasTable('sales')) {
            $linkedSale = DB::table('sales')->where('id', $saleId)->first();
        }
        $invoiceNumber = $linkedSale && ! empty($linkedSale->number) ? (string) $linkedSale->number : null;

        // Decode address_snapshot safely
        $rawSnapshot = $this->decodeJsonArray($o->address_snapshot ?? null);

        // Customer record for email fallback
        $customerEmailRaw = trim((string) ($rawSnapshot['email'] ?? ''));
        if ($customerEmailRaw === '' && ! empty($o->customer_id) && Schema::hasTable('customers')) {
            $customerEmailRaw = trim((string) (DB::table('customers')->where('id', $o->customer_id)->value('email') ?? ''));
        }
        $customerEmail = $customerEmailRaw !== ''
            ? ($unmasked ? $customerEmailRaw : $this->maskEmail($customerEmailRaw))
            : null;

        // Fulfillments (split-order legs)
        $fulfillments = [];
        $fulfillmentStoreById = [];
        if (Schema::hasTable('order_fulfillments')) {
            $fRows = DB::table('order_fulfillments')
                ->where('order_id', $o->id)
                ->orderBy('leg_index')
                ->get();
            $fStoreIds = $fRows->pluck('store_id')->filter()->map(fn ($v) => (string) $v)->all();
            $fStoreMap = $this->loadStoreMap($fStoreIds);
            foreach ($fRows as $f) {
                $fStoreId = (string) $f->store_id;
                $fStoreInfo = $fStoreMap[$fStoreId] ?? ($storeMap[$fStoreId] ?? ['name' => 'Store', 'role' => 'store']);
                $fulfillmentStoreById[(string) $f->id] = $fStoreInfo['name'];
                $fulfillments[] = [
                    'id' => (string) $f->id,
                    'fulfillment_number' => (string) ($f->fulfillment_number ?? ''),
                    'leg_index' => (int) ($f->leg_index ?? 1),
                    'store_id' => $fStoreId,
                    'store_name' => $fStoreInfo['name'],
                    'store_role' => $fStoreInfo['role'],
                    'status' => (string) ($f->status ?? 'pending'),
                    'subtotal_paise' => (int) ($f->subtotal_paise ?? 0),
                    'tax_paise' => (int) ($f->tax_paise ?? 0),
                    'total_paise' => (int) ($f->total_paise ?? 0),
                    'distance_km' => isset($f->distance_km) ? (float) $f->distance_km : null,
                    'eta_minutes' => isset($f->eta_minutes) ? (int) $f->eta_minutes : null,
                    'routing_meta' => $this->decodeJsonArray($f->routing_meta ?? null),
                    'printed_at' => IsoTime::toIso($f->printed_at ?? null),
                    'created_at' => IsoTime::toIso($f->created_at ?? null),
                ];
            }
        }

        // Enriched line items
        $lines = [];
        if (Schema::hasTable('order_lines')) {
            $hasStoreItems = Schema::hasTable('store_items');
            $lq = DB::table('order_lines as ol')->where('ol.order_id', $o->id);
            $select = ['ol.*'];
            if ($hasStoreItems) {
                $lq->leftJoin('store_items as si', 'si.id', '=', 'ol.store_item_id');
                $select[] = 'si.sku as item_sku';
                if (Schema::hasColumn('store_items', 'hsn_code')) {
                    $select[] = 'si.hsn_code as item_hsn_code';
                }
                if (Schema::hasColumn('store_items', 'gst_bps')) {
                    $select[] = 'si.gst_bps as item_gst_bps';
                }
                if (Schema::hasColumn('store_items', 'cess_bps')) {
                    $select[] = 'si.cess_bps as item_cess_bps';
                }
            }
            foreach ($lq->orderBy('ol.created_at')->get($select) as $l) {
                $qtyNum = is_numeric($l->qty) && (float) $l->qty == (int) $l->qty ? (int) $l->qty : (float) $l->qty;
                $unitPaise = (int) ($l->unit_price_paise ?? 0);
                $lineTotalPaise = (int) round($unitPaise * (float) $l->qty);
                $fId = ! empty($l->order_fulfillment_id) ? (string) $l->order_fulfillment_id : null;
                $fStoreName = $fId !== null
                    ? ($fulfillmentStoreById[$fId] ?? $allocatedStoreName)
                    : $allocatedStoreName;
                $hsn = trim((string) ($l->hsn_snapshot ?? ($l->item_hsn_code ?? ''))) ?: null;
                $gstBps = isset($l->gst_bps) ? (int) $l->gst_bps : (isset($l->item_gst_bps) ? (int) $l->item_gst_bps : 0);
                $cessBps = isset($l->cess_bps) ? (int) $l->cess_bps : (isset($l->item_cess_bps) ? (int) $l->item_cess_bps : 0);

                $lines[] = [
                    'id' => (string) $l->id,
                    'name' => (string) ($l->name_snapshot ?? 'Item'),
                    'sku' => ! empty($l->item_sku) ? (string) $l->item_sku : null,
                    'hsn_snapshot' => $hsn,
                    'qty' => $qtyNum,
                    'unit_price_paise' => $unitPaise,
                    'line_total_paise' => $lineTotalPaise,
                    'gst_bps' => $gstBps,
                    'cess_bps' => $cessBps,
                    'fulfillment_id' => $fId,
                    'fulfillment_store_name' => $fStoreName,
                ];
            }
        }

        // Full pricing, fees, discounts & GST breakdown
        $subtotalPaise = (int) ($o->subtotal_paise ?? 0);
        $discountPaise = (int) ($o->discount_paise ?? 0);
        $promoDiscountPaise = (int) ($o->promo_discount_paise ?? ($rawSnapshot['promo_discount_paise'] ?? 0));
        $loyaltyDiscountPaise = (int) ($rawSnapshot['loyalty_discount_paise'] ?? 0);
        $giftCardDiscountPaise = (int) ($o->gift_card_discount_paise ?? ($rawSnapshot['gift_card_discount_paise'] ?? 0));
        $commercialDiscountPaise = array_key_exists('commercial_discount_paise', $rawSnapshot)
            ? (int) $rawSnapshot['commercial_discount_paise']
            : max(0, $discountPaise - $loyaltyDiscountPaise - $promoDiscountPaise - $giftCardDiscountPaise);
        $couponCode = trim((string) ($o->coupon_code ?? ($rawSnapshot['coupon_code'] ?? ''))) ?: null;
        $loyaltyPointsRedeemed = (int) ($o->loyalty_points_redeemed ?? 0);
        $packagingFeePaise = (int) ($rawSnapshot['packaging_fee_paise'] ?? 0);
        $deliveryFeePaise = (int) ($o->delivery_fee_paise ?? 0);
        $codFeePaise = (int) ((property_exists($o, 'cod_fee_paise') && $o->cod_fee_paise !== null)
            ? $o->cod_fee_paise
            : ($rawSnapshot['cod_fee_paise'] ?? 0));
        $tipPaise = (int) ((property_exists($o, 'tip_paise') && $o->tip_paise !== null)
            ? $o->tip_paise
            : ($rawSnapshot['tip_paise'] ?? 0));

        $cgstPaise = array_key_exists('cgst_paise', $rawSnapshot)
            ? (int) $rawSnapshot['cgst_paise']
            : (int) ($linkedSale->cgst_paise ?? 0);
        $sgstPaise = array_key_exists('sgst_paise', $rawSnapshot)
            ? (int) $rawSnapshot['sgst_paise']
            : (int) ($linkedSale->sgst_paise ?? 0);
        $igstPaise = array_key_exists('igst_paise', $rawSnapshot)
            ? (int) $rawSnapshot['igst_paise']
            : (int) ($linkedSale->igst_paise ?? 0);
        $cessPaise = array_key_exists('cess_paise', $rawSnapshot)
            ? (int) $rawSnapshot['cess_paise']
            : (int) ($linkedSale->cess_paise ?? 0);
        $taxPaise = $cgstPaise + $sgstPaise + $igstPaise + $cessPaise;
        $isInterstate = array_key_exists('is_interstate', $rawSnapshot)
            ? (bool) $rawSnapshot['is_interstate']
            : ($igstPaise > 0);
        $isTaxInclusive = array_key_exists('is_tax_inclusive', $rawSnapshot)
            ? (bool) $rawSnapshot['is_tax_inclusive']
            : (strtolower((string) ($linkedSale->gst_pricing_mode ?? 'inclusive')) !== 'exclusive');
        $roundOffPaise = array_key_exists('round_off_paise', $rawSnapshot)
            ? (int) $rawSnapshot['round_off_paise']
            : (int) ($linkedSale->round_off_paise ?? 0);
        $totalPaise = (int) ($o->total_paise ?? 0);

        // Real payments[] from `payments` table (with sale_payments fallback for POS-settled orders)
        $payments = [];
        if (Schema::hasTable('payments')) {
            $pRows = DB::table('payments')
                ->where('order_id', $o->id)
                ->orderBy('created_at')
                ->get();
            foreach ($pRows as $p) {
                $providerRef = ! empty($p->provider_reference)
                    ? (string) $p->provider_reference
                    : (! empty($p->provider_payment_id) ? (string) $p->provider_payment_id : null);
                $mode = ! empty($p->mode) ? (string) $p->mode : null;
                $provider = ! empty($p->provider) ? (string) $p->provider : null;
                $payments[] = [
                    'id' => (string) $p->id,
                    'provider' => $provider,
                    'mode' => $mode,
                    'method' => $mode ?? $provider ?? ((string) ($o->payment_method ?? 'online')),
                    'amount_paise' => (int) ($p->amount_paise ?? 0),
                    'status' => (string) ($p->status ?? 'pending'),
                    'provider_reference' => $providerRef,
                    'reference' => $providerRef,
                    'failure_code' => ! empty($p->failure_code) ? (string) $p->failure_code : null,
                    'failure_reason' => ! empty($p->failure_reason) ? (string) $p->failure_reason : null,
                    'created_at' => IsoTime::toIso($p->created_at ?? null),
                ];
            }
        }
        if ($payments === [] && $saleId !== null && Schema::hasTable('sale_payments')) {
            $spRows = DB::table('sale_payments')
                ->where('sale_id', $saleId)
                ->orderBy('created_at')
                ->get();
            foreach ($spRows as $sp) {
                $payments[] = [
                    'id' => (string) $sp->id,
                    'provider' => 'pos',
                    'mode' => (string) $sp->method,
                    'method' => (string) $sp->method,
                    'amount_paise' => (int) ($sp->amount_paise ?? 0),
                    'status' => 'captured',
                    'provider_reference' => ! empty($sp->reference) ? (string) $sp->reference : null,
                    'reference' => ! empty($sp->reference) ? (string) $sp->reference : null,
                    'failure_code' => null,
                    'failure_reason' => null,
                    'created_at' => IsoTime::toIso($sp->created_at ?? null),
                ];
            }
        }

        // Returns / RMAs
        $returns = $this->loadReturns($o->id, $saleId);

        // Real delivery object
        $deliveryRow = Schema::hasTable('deliveries')
            ? DB::table('deliveries')->where('order_id', $o->id)->orderByDesc('created_at')->first()
            : null;
        $driverId = ! empty($o->delivery_staff_id) ? (string) $o->delivery_staff_id : null;
        $driverName = trim((string) ($o->delivery_staff_name ?? '')) ?: null;
        $driverPhoneRaw = trim((string) ($o->delivery_staff_phone ?? '')) ?: null;
        if ($driverId !== null && ($driverName === null || $driverPhoneRaw === null) && Schema::hasTable('users')) {
            $driverUser = DB::table('users')->where('id', $driverId)->first(['name', 'phone_e164']);
            if (! $driverUser && Schema::hasTable('staff_profiles')) {
                $staffUserId = DB::table('staff_profiles')->where('id', $driverId)->value('user_id');
                if ($staffUserId) {
                    $driverUser = DB::table('users')->where('id', $staffUserId)->first(['name', 'phone_e164']);
                }
            }
            if ($driverUser) {
                $driverName = $driverName ?: ($driverUser->name ?: null);
                $driverPhoneRaw = $driverPhoneRaw ?: ($driverUser->phone_e164 ?: null);
            }
        }
        $delivery = [
            'fulfillment' => (string) ($o->fulfillment ?? 'delivery'),
            'delivery_status' => (string) ($o->delivery_status ?? ($deliveryRow->status ?? 'not_applicable')),
            'driver_id' => $driverId,
            'driver_name' => $driverName,
            'driver_phone' => $driverPhoneRaw !== null ? ($unmasked ? $driverPhoneRaw : $this->maskPhone($driverPhoneRaw)) : null,
            'otp_required' => (bool) ($o->otp_required ?? ($deliveryRow !== null && ! empty($deliveryRow->otp_hash))),
            'otp_attempts' => (int) ($deliveryRow->otp_attempts ?? 0),
            'proof_photo_url' => $deliveryRow && ! empty($deliveryRow->proof_photo_url) ? (string) $deliveryRow->proof_photo_url : null,
            'proof_note' => $deliveryRow && ! empty($deliveryRow->proof_note) ? (string) $deliveryRow->proof_note : null,
            'delivery_slot_date' => ! empty($o->delivery_slot_date) ? (string) $o->delivery_slot_date : null,
            'delivery_slot_label' => ! empty($rawSnapshot['delivery_slot']) ? (string) $rawSnapshot['delivery_slot'] : null,
            'estimated_delivery_label' => ! empty($o->estimated_delivery_label)
                ? (string) $o->estimated_delivery_label
                : (! empty($rawSnapshot['estimated_delivery_label']) ? (string) $rawSnapshot['estimated_delivery_label'] : null),
            'delivered_at' => IsoTime::toIso($o->delivered_at ?? null),
            'pickup_qr' => ! empty($o->pickup_qr) ? (string) $o->pickup_qr : null,
            'qr_validated_at' => IsoTime::toIso($o->qr_validated_at ?? null),
        ];

        // Fulfillment & smart routing object
        $routingDecisionLog = $this->decodeJsonValue($o->routing_decision_log ?? null);
        $orgInvoiceNo = property_exists($o, 'org_settlement_invoice_no')
            ? ($o->org_settlement_invoice_no ?: null)
            : (property_exists($o, 'org_supply_invoice_no') ? ($o->org_supply_invoice_no ?: null) : null);
        $orgTotalPaise = property_exists($o, 'org_settlement_total_paise') && $o->org_settlement_total_paise !== null
            ? (int) $o->org_settlement_total_paise
            : (property_exists($o, 'org_supply_total_paise') && $o->org_supply_total_paise !== null
                ? (int) $o->org_supply_total_paise
                : null);

        $fulfillmentRouting = [
            'store_id' => (string) $o->store_id,
            'store_name' => $storeName,
            'allocated_store_id' => $allocatedStoreId,
            'allocated_store_name' => $allocatedStoreName,
            'allocated_store_role' => $allocatedStoreRole,
            'is_split_order' => (bool) ($o->is_split_order ?? (count($fulfillments) > 1)),
            'fulfillment_count' => (int) ($o->fulfillment_count ?? max(1, count($fulfillments))),
            'fulfillments' => $fulfillments,
            'routing_decision_log' => $routingDecisionLog,
            'org_supply_settlement_type' => ! empty($o->org_supply_settlement_type) ? (string) $o->org_supply_settlement_type : null,
            'org_supply_invoice_no' => $orgInvoiceNo,
            'org_supply_total_paise' => $orgTotalPaise,
        ];

        // Structured address (zero raw financial/promo JSON blob)
        $structuredAddress = $this->buildStructuredAddress($rawSnapshot, $unmasked, $o);
        $addressSnapshotCompat = $this->buildAddressSnapshotCompat($structuredAddress, $unmasked);

        // Timeline with actor names
        $timeline = [];
        if (Schema::hasTable('order_status_events')) {
            $eq = DB::table('order_status_events as e')->where('e.order_id', $o->id);
            $eCols = ['e.id', 'e.from_status', 'e.to_status', 'e.actor_id', 'e.note', 'e.created_at'];
            if (Schema::hasTable('users')) {
                $eq->leftJoin('users as u', 'u.id', '=', 'e.actor_id');
                $eCols[] = 'u.name as actor_name';
                $eCols[] = 'u.email as actor_email';
            }
            foreach ($eq->orderBy('e.created_at')->get($eCols) as $ev) {
                $timeline[] = [
                    'id' => (string) $ev->id,
                    'from_status' => $ev->from_status !== null ? (string) $ev->from_status : null,
                    'to_status' => (string) $ev->to_status,
                    'actor_id' => ! empty($ev->actor_id) ? (string) $ev->actor_id : null,
                    'actor_name' => ! empty($ev->actor_name) ? (string) $ev->actor_name : (! empty($ev->actor_id) ? 'Staff' : 'System'),
                    'note' => $ev->note !== null ? (string) $ev->note : null,
                    'created_at' => IsoTime::toIso($ev->created_at ?? null),
                ];
            }
        }

        // Audit trail (includes PII reveal events & views)
        $subjectIds = array_values(array_filter([(string) $o->id, $saleId]));
        $auditTrail = $this->loadAuditTrail($subjectIds);

        return [
            'id' => (string) $o->id,
            'record_type' => 'order',
            'number' => (string) $o->number,
            'tenant_id' => (string) $o->tenant_id,
            'tenant_name' => $tenantName,
            'store_id' => (string) $o->store_id,
            'store_name' => $storeName,
            'source' => strtolower((string) ($o->channel ?? '')) === 'kiosk' ? 'Kiosk' : 'Online',
            'status' => (string) $o->status,
            'sale_id' => $saleId,
            'invoice_number' => $invoiceNumber,
            'order_notes' => trim((string) ($o->order_notes ?? ($rawSnapshot['special_instructions'] ?? ''))) ?: null,

            // Pricing, Fees, Discounts & GST
            'subtotal_paise' => $subtotalPaise,
            'discount_paise' => $discountPaise,
            'promo_discount_paise' => $promoDiscountPaise,
            'commercial_discount_paise' => $commercialDiscountPaise,
            'coupon_code' => $couponCode,
            'loyalty_points_redeemed' => $loyaltyPointsRedeemed,
            'loyalty_discount_paise' => $loyaltyDiscountPaise,
            'gift_card_discount_paise' => $giftCardDiscountPaise,
            'packaging_fee_paise' => $packagingFeePaise,
            'delivery_fee_paise' => $deliveryFeePaise,
            'cod_fee_paise' => $codFeePaise,
            'tip_paise' => $tipPaise,
            'tax_paise' => $taxPaise,
            'cgst_paise' => $cgstPaise,
            'sgst_paise' => $sgstPaise,
            'igst_paise' => $igstPaise,
            'cess_paise' => $cessPaise,
            'is_interstate' => $isInterstate,
            'is_tax_inclusive' => $isTaxInclusive,
            'round_off_paise' => $roundOffPaise,
            'total_paise' => $totalPaise,

            // Payment & Refund state
            'payment_method' => ! empty($o->payment_method) ? (string) $o->payment_method : null,
            'payment_status' => $this->normalizePaymentStatus((string) $o->payment_status),
            'payment_expires_at' => IsoTime::toIso($o->payment_expires_at ?? null),
            'refund_status' => ! empty($o->refund_status) ? (string) $o->refund_status : null,
            'refunded_paise' => (int) ($o->refunded_paise ?? 0),
            'refunded_at' => IsoTime::toIso($o->refunded_at ?? null),

            // Cancellation
            'cancel_reason' => ! empty($o->cancel_reason) ? (string) $o->cancel_reason : null,
            'cancel_comments' => ! empty($o->cancel_comments) ? (string) $o->cancel_comments : null,
            'cancelled_at' => IsoTime::toIso($o->cancelled_at ?? null),

            // Customer & Address
            'customer_name' => $unmasked ? (string) $o->customer_name : $this->maskName((string) $o->customer_name),
            'customer_phone' => $unmasked ? (string) $o->customer_phone : $this->maskPhone((string) $o->customer_phone),
            'customer_email' => $customerEmail,
            'address' => $structuredAddress,
            'address_snapshot' => $addressSnapshotCompat,
            'pii_masked' => ! $unmasked,

            // Rich nested sections
            'lines' => $lines,
            'payments' => $payments,
            'returns' => $returns,
            'delivery' => $delivery,
            'fulfillment_routing' => $fulfillmentRouting,
            'timeline' => $timeline,
            'events' => $timeline,
            'audit_trail' => $auditTrail,

            // Canonical ISO-8601 UTC timestamps
            'delivered_at' => IsoTime::toIso($o->delivered_at ?? null),
            'qr_validated_at' => IsoTime::toIso($o->qr_validated_at ?? null),
            'created_at' => IsoTime::toIso($o->created_at ?? null),
            'updated_at' => IsoTime::toIso($o->updated_at ?? null),
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    private function loadSaleDetail(string $id, bool $unmasked): ?array
    {
        $saleQuery = DB::table('sales as s')->where('s.id', $id);
        if (Schema::hasTable('customers')) {
            $s = $saleQuery
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->first([
                    's.*',
                    'c.name as customer_name',
                    'c.phone_e164 as customer_phone',
                    'c.email as customer_email',
                ]);
        } else {
            $s = $saleQuery->first();
        }
        if (! $s) {
            return null;
        }

        $tenantName = Schema::hasTable('tenants')
            ? (string) (DB::table('tenants')->where('id', $s->tenant_id)->value('name') ?? 'Unknown Tenant')
            : 'Unknown Tenant';

        $fulfillingStoreId = ! empty($s->fulfilling_store_id) ? (string) $s->fulfilling_store_id : (string) $s->store_id;
        $storeMap = $this->loadStoreMap([(string) $s->store_id, $fulfillingStoreId]);
        $sellingStore = $storeMap[(string) $s->store_id] ?? ['name' => 'Main', 'role' => 'store'];
        $allocStore = $storeMap[$fulfillingStoreId] ?? $sellingStore;
        $storeName = $sellingStore['name'];

        // Enriched sale lines
        $lines = [];
        if (Schema::hasTable('sale_lines')) {
            $hasStoreItems = Schema::hasTable('store_items');
            $lq = DB::table('sale_lines as sl')->where('sl.sale_id', $s->id);
            $select = ['sl.*'];
            if ($hasStoreItems) {
                $lq->leftJoin('store_items as si', 'si.id', '=', 'sl.store_item_id');
                $select[] = 'si.sku as item_sku';
            }
            foreach ($lq->orderBy('sl.created_at')->get($select) as $l) {
                $qtyNum = is_numeric($l->qty) && (float) $l->qty == (int) $l->qty ? (int) $l->qty : (float) $l->qty;
                $lines[] = [
                    'id' => (string) $l->id,
                    'name' => (string) ($l->description_snapshot ?? 'Item'),
                    'sku' => ! empty($l->item_sku) ? (string) $l->item_sku : null,
                    'hsn_snapshot' => ! empty($l->hsn_snapshot) ? (string) $l->hsn_snapshot : null,
                    'qty' => $qtyNum,
                    'unit_price_paise' => (int) ($l->unit_price_paise ?? 0),
                    'line_total_paise' => (int) ($l->line_total_paise ?? round(((int) $l->unit_price_paise) * (float) $l->qty)),
                    'gst_bps' => (int) ($l->gst_bps ?? 0),
                    'cess_bps' => (int) ($l->cess_bps ?? 0),
                    'fulfillment_id' => null,
                    'fulfillment_store_name' => $allocStore['name'],
                ];
            }
        }

        // Sale payments
        $payments = [];
        if (Schema::hasTable('sale_payments')) {
            $spRows = DB::table('sale_payments')
                ->where('sale_id', $s->id)
                ->orderBy('created_at')
                ->get();
            foreach ($spRows as $sp) {
                $payments[] = [
                    'id' => (string) $sp->id,
                    'provider' => 'pos',
                    'mode' => (string) $sp->method,
                    'method' => (string) $sp->method,
                    'amount_paise' => (int) ($sp->amount_paise ?? 0),
                    'status' => in_array((string) $s->status, ['voided', 'cancelled'], true) ? 'refunded' : 'captured',
                    'provider_reference' => ! empty($sp->reference) ? (string) $sp->reference : null,
                    'reference' => ! empty($sp->reference) ? (string) $sp->reference : null,
                    'failure_code' => null,
                    'failure_reason' => null,
                    'created_at' => IsoTime::toIso($sp->created_at ?? null),
                ];
            }
        }

        $returns = $this->loadReturns(null, (string) $s->id);

        $rawName = property_exists($s, 'customer_name') ? trim((string) ($s->customer_name ?? '')) : '';
        $rawPhone = property_exists($s, 'customer_phone') ? trim((string) ($s->customer_phone ?? '')) : '';
        $rawEmail = property_exists($s, 'customer_email') ? trim((string) ($s->customer_email ?? '')) : '';
        $hasCustomer = $rawName !== '' || $rawPhone !== '' || $rawEmail !== '';

        $cgstPaise = (int) ($s->cgst_paise ?? 0);
        $sgstPaise = (int) ($s->sgst_paise ?? 0);
        $igstPaise = (int) ($s->igst_paise ?? 0);
        $cessPaise = (int) ($s->cess_paise ?? 0);
        $taxPaise = $cgstPaise + $sgstPaise + $igstPaise + $cessPaise;

        $paymentMethod = $payments !== []
            ? (count($payments) > 1 ? 'split' : (string) $payments[0]['mode'])
            : 'pos';

        // Synthesize timeline for POS sales with cashier / canceller names
        $actorIds = array_values(array_filter([
            ! empty($s->cashier_id) ? (string) $s->cashier_id : null,
            ! empty($s->cancelled_by) ? (string) $s->cancelled_by : null,
        ]));
        $actorNames = ($actorIds !== [] && Schema::hasTable('users'))
            ? DB::table('users')->whereIn('id', $actorIds)->pluck('name', 'id')->all()
            : [];
        $timeline = [
            [
                'id' => (string) $s->id.'-created',
                'from_status' => null,
                'to_status' => (string) ($s->status === 'voided' || $s->status === 'cancelled' ? 'completed' : $s->status),
                'actor_id' => ! empty($s->cashier_id) ? (string) $s->cashier_id : null,
                'actor_name' => ! empty($s->cashier_id) ? (string) ($actorNames[$s->cashier_id] ?? 'Cashier') : 'POS Terminal',
                'note' => 'POS counter bill created',
                'created_at' => IsoTime::toIso($s->created_at ?? null),
            ],
        ];
        if (! empty($s->cancelled_at) || in_array((string) $s->status, ['voided', 'cancelled'], true)) {
            $timeline[] = [
                'id' => (string) $s->id.'-cancelled',
                'from_status' => 'completed',
                'to_status' => (string) $s->status,
                'actor_id' => ! empty($s->cancelled_by) ? (string) $s->cancelled_by : null,
                'actor_name' => ! empty($s->cancelled_by) ? (string) ($actorNames[$s->cancelled_by] ?? 'Staff') : 'Staff',
                'note' => trim((string) ($s->cancel_reason ?? $s->cancel_comments ?? 'Sale voided/cancelled')) ?: null,
                'created_at' => IsoTime::toIso($s->cancelled_at ?? $s->updated_at ?? null),
            ];
        }

        $auditTrail = $this->loadAuditTrail([(string) $s->id]);

        return [
            'id' => (string) $s->id,
            'record_type' => 'sale',
            'number' => (string) $s->number,
            'tenant_id' => (string) $s->tenant_id,
            'tenant_name' => $tenantName,
            'store_id' => (string) $s->store_id,
            'store_name' => $storeName,
            'source' => 'POS',
            'status' => (string) $s->status,
            'sale_id' => (string) $s->id,
            'invoice_number' => (string) $s->number,
            'order_notes' => null,

            // Pricing, Fees, Discounts & GST
            'subtotal_paise' => (int) ($s->subtotal_paise ?? 0),
            'discount_paise' => (int) ($s->discount_paise ?? 0),
            'promo_discount_paise' => 0,
            'commercial_discount_paise' => (int) ($s->discount_paise ?? 0),
            'coupon_code' => null,
            'loyalty_points_redeemed' => 0,
            'loyalty_discount_paise' => 0,
            'gift_card_discount_paise' => 0,
            'packaging_fee_paise' => 0,
            'delivery_fee_paise' => (int) ($s->shipping_paise ?? 0),
            'cod_fee_paise' => 0,
            'tip_paise' => 0,
            'tax_paise' => $taxPaise,
            'cgst_paise' => $cgstPaise,
            'sgst_paise' => $sgstPaise,
            'igst_paise' => $igstPaise,
            'cess_paise' => $cessPaise,
            'is_interstate' => $igstPaise > 0,
            'is_tax_inclusive' => strtolower((string) ($s->gst_pricing_mode ?? 'inclusive')) !== 'exclusive',
            'round_off_paise' => (int) ($s->round_off_paise ?? 0),
            'total_paise' => (int) ($s->total_paise ?? 0),

            // Payment & Refund state
            'payment_method' => $paymentMethod,
            'payment_status' => $s->status === 'completed' ? 'paid' : (in_array((string) $s->status, ['voided', 'cancelled'], true) ? 'refunded' : 'pending'),
            'payment_expires_at' => null,
            'refund_status' => ! empty($s->refund_status) ? (string) $s->refund_status : null,
            'refunded_paise' => (int) ($s->refunded_paise ?? 0),
            'refunded_at' => IsoTime::toIso($s->refunded_at ?? null),

            // Cancellation
            'cancel_reason' => ! empty($s->cancel_reason) ? (string) $s->cancel_reason : null,
            'cancel_comments' => ! empty($s->cancel_comments) ? (string) $s->cancel_comments : null,
            'cancelled_at' => IsoTime::toIso($s->cancelled_at ?? null),

            // Customer & Address
            'customer_name' => $rawName !== '' ? ($unmasked ? $rawName : $this->maskName($rawName)) : 'Walk-in',
            'customer_phone' => $rawPhone !== '' ? ($unmasked ? $rawPhone : $this->maskPhone($rawPhone)) : null,
            'customer_email' => $rawEmail !== '' ? ($unmasked ? $rawEmail : $this->maskEmail($rawEmail)) : null,
            'address' => null,
            'address_snapshot' => null,
            'pii_masked' => $hasCustomer ? ! $unmasked : false,

            // Rich nested sections
            'lines' => $lines,
            'payments' => $payments,
            'returns' => $returns,
            'delivery' => null,
            'fulfillment_routing' => [
                'store_id' => (string) $s->store_id,
                'store_name' => $storeName,
                'allocated_store_id' => $fulfillingStoreId,
                'allocated_store_name' => $allocStore['name'],
                'allocated_store_role' => $allocStore['role'],
                'is_split_order' => false,
                'fulfillment_count' => 1,
                'fulfillments' => [],
                'routing_decision_log' => null,
                'org_supply_settlement_type' => null,
                'org_supply_invoice_no' => null,
                'org_supply_total_paise' => null,
            ],
            'timeline' => $timeline,
            'events' => $timeline,
            'audit_trail' => $auditTrail,

            // Canonical ISO-8601 UTC timestamps
            'delivered_at' => null,
            'qr_validated_at' => null,
            'created_at' => IsoTime::toIso($s->created_at ?? null),
            'updated_at' => IsoTime::toIso($s->updated_at ?? null),
        ];
    }

    /**
     * @param  array<int, string>  $storeIds
     * @return array<string, array{name: string, role: string}>
     */
    private function loadStoreMap(array $storeIds): array
    {
        $ids = array_values(array_unique(array_filter($storeIds, static fn (string $v): bool => $v !== '')));
        if ($ids === [] || ! Schema::hasTable('stores')) {
            return [];
        }

        $cols = ['id', 'name'];
        if (Schema::hasColumn('stores', 'location_role')) {
            $cols[] = 'location_role';
        }
        if (Schema::hasColumn('stores', 'warehouse_type')) {
            $cols[] = 'warehouse_type';
        }

        $map = [];
        foreach (DB::table('stores')->whereIn('id', $ids)->get($cols) as $st) {
            $role = trim((string) ($st->location_role ?? ($st->warehouse_type ?? ''))) ?: 'store';
            $map[(string) $st->id] = [
                'name' => (string) ($st->name ?? 'Store'),
                'role' => $role,
            ];
        }

        return $map;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function loadReturns(?string $orderId, ?string $saleId): array
    {
        if (! Schema::hasTable('order_returns')) {
            return [];
        }

        $q = DB::table('order_returns');
        if ($orderId !== null && $saleId !== null) {
            $q->where(function ($sub) use ($orderId, $saleId): void {
                $sub->where('order_id', $orderId)->orWhere('sale_id', $saleId);
            });
        } elseif ($orderId !== null) {
            $q->where('order_id', $orderId);
        } elseif ($saleId !== null) {
            $q->where('sale_id', $saleId);
        } else {
            return [];
        }

        $rows = [];
        foreach ($q->orderByDesc('created_at')->get() as $r) {
            $reason = trim((string) ($r->reason_code ?? '')) ?: (trim((string) ($r->customer_notes ?? '')) ?: null);
            $rows[] = [
                'id' => (string) $r->id,
                'rma_number' => ! empty($r->rma_number) ? (string) $r->rma_number : null,
                'status' => (string) ($r->status ?? 'requested'),
                'refund_status' => ! empty($r->refund_status) ? (string) $r->refund_status : null,
                'refund_amount_paise' => (int) ($r->refund_amount_paise ?? 0),
                'reason' => $reason,
                'reason_code' => ! empty($r->reason_code) ? (string) $r->reason_code : null,
                'customer_notes' => ! empty($r->customer_notes) ? (string) $r->customer_notes : null,
                'refunded_at' => IsoTime::toIso($r->refunded_at ?? null),
                'created_at' => IsoTime::toIso($r->created_at ?? null),
            ];
        }

        return $rows;
    }

    /**
     * @param  array<int, string>  $subjectIds
     * @return array<int, array<string, mixed>>
     */
    private function loadAuditTrail(array $subjectIds): array
    {
        if (! Schema::hasTable('audit_logs')) {
            return [];
        }

        $validIds = array_values(array_unique(array_filter(
            $subjectIds,
            static fn (string $id): bool => DB::getDriverName() !== 'pgsql' || Str::isUuid($id)
        )));
        if ($validIds === []) {
            return [];
        }

        $hasPayload = Schema::hasColumn('audit_logs', 'payload');
        $hasMetadata = Schema::hasColumn('audit_logs', 'metadata');
        $hasIp = Schema::hasColumn('audit_logs', 'ip_address');

        $cols = ['al.id', 'al.action', 'al.actor_id', 'al.subject_id', 'al.created_at'];
        if ($hasPayload) {
            $cols[] = 'al.payload';
        }
        if ($hasMetadata) {
            $cols[] = 'al.metadata';
        }
        if ($hasIp) {
            $cols[] = 'al.ip_address';
        }

        $aq = DB::table('audit_logs as al')->whereIn('al.subject_id', $validIds);
        if (Schema::hasTable('users')) {
            $aq->leftJoin('users as u', 'u.id', '=', 'al.actor_id');
            $cols[] = 'u.name as actor_name';
            $cols[] = 'u.email as actor_email';
        }

        $trail = [];
        foreach ($aq->orderByDesc('al.created_at')->limit(50)->get($cols) as $row) {
            $meta = $this->decodeJsonArray($row->metadata ?? ($row->payload ?? null));
            $ip = $hasIp && ! empty($row->ip_address)
                ? (string) $row->ip_address
                : (is_string($meta['_ip'] ?? null) ? $meta['_ip'] : (is_string($meta['ip'] ?? null) ? $meta['ip'] : null));
            $trail[] = [
                'id' => (string) $row->id,
                'action' => (string) $row->action,
                'actor_id' => ! empty($row->actor_id) ? (string) $row->actor_id : null,
                'actor_name' => ! empty($row->actor_name) ? (string) $row->actor_name : (! empty($row->actor_id) ? 'Admin' : 'System'),
                'actor_email' => ! empty($row->actor_email) ? (string) $row->actor_email : null,
                'subject_id' => ! empty($row->subject_id) ? (string) $row->subject_id : null,
                'ip_address' => $ip,
                'meta' => $meta !== [] ? $meta : null,
                'created_at' => IsoTime::toIso($row->created_at ?? null),
            ];
        }

        return $trail;
    }

    /**
     * Extract clean structured address fields (strictly excluding financial/pricing/promo keys).
     *
     * @param  array<string, mixed>  $raw
     * @return array<string, mixed>|null
     */
    private function buildStructuredAddress(array $raw, bool $unmasked, object $order): ?array
    {
        $city = $this->cleanString($raw['city'] ?? null);
        $state = $this->cleanString($raw['state'] ?? ($raw['state_code'] ?? null));
        $pincode = $this->cleanString($raw['pincode'] ?? ($raw['postal_code'] ?? ($raw['zip'] ?? null)));
        $area = $this->cleanString($raw['area'] ?? ($raw['locality'] ?? ($raw['neighborhood'] ?? null)));

        $line1 = $this->cleanString($raw['line1'] ?? ($raw['address'] ?? ($raw['address_line'] ?? ($raw['street'] ?? null))));
        $line2 = $this->cleanString($raw['line2'] ?? ($raw['address_line_2'] ?? null));
        $street = $this->cleanString($raw['street'] ?? $line1);
        $landmark = $this->cleanString($raw['landmark'] ?? null);
        $phone = $this->cleanString($raw['phone'] ?? null);
        $recipientName = $this->cleanString($raw['name'] ?? null);
        $lat = $raw['latitude'] ?? ($order->latitude ?? null);
        $lng = $raw['longitude'] ?? ($order->longitude ?? null);
        $liveLoc = $this->cleanString($raw['live_location_url'] ?? ($order->live_location_url ?? null));

        $hasAnyAddress = $city !== null
            || $state !== null
            || $pincode !== null
            || $area !== null
            || $line1 !== null
            || $line2 !== null
            || $landmark !== null
            || $lat !== null
            || $lng !== null;

        if (! $hasAnyAddress) {
            return null;
        }

        return [
            // Non-PII delivery area always visible
            'city' => $city,
            'state' => $state,
            'pincode' => $pincode,
            'area' => $area,
            // PII street & contact details gated behind pii_masked
            'line1' => $unmasked ? $line1 : null,
            'line2' => $unmasked ? $line2 : null,
            'street' => $unmasked ? $street : null,
            'landmark' => $unmasked ? $landmark : null,
            'phone' => $phone !== null ? ($unmasked ? $phone : $this->maskPhone($phone)) : null,
            'recipient_name' => $recipientName !== null ? ($unmasked ? $recipientName : $this->maskName($recipientName)) : null,
            'latitude' => $unmasked && is_numeric($lat) ? (float) $lat : null,
            'longitude' => $unmasked && is_numeric($lng) ? (float) $lng : null,
            'live_location_url' => $unmasked ? $liveLoc : null,
            'pii_masked' => ! $unmasked,
        ];
    }

    /**
     * Backward-compatible clean address_snapshot without financial/pricing/promo keys.
     *
     * @param  array<string, mixed>|null  $structured
     * @return array<string, mixed>|null
     */
    private function buildAddressSnapshotCompat(?array $structured, bool $unmasked): ?array
    {
        if ($structured === null) {
            return null;
        }

        if (! $unmasked) {
            return array_filter([
                'redacted' => true,
                'area' => $structured['area'],
                'city' => $structured['city'],
                'state' => $structured['state'],
                'pincode' => $structured['pincode'],
            ], static fn ($v): bool => $v !== null);
        }

        return array_filter([
            'line1' => $structured['line1'],
            'line2' => $structured['line2'],
            'street' => $structured['street'],
            'landmark' => $structured['landmark'],
            'area' => $structured['area'],
            'city' => $structured['city'],
            'state' => $structured['state'],
            'pincode' => $structured['pincode'],
            'phone' => $structured['phone'],
            'recipient_name' => $structured['recipient_name'],
            'latitude' => $structured['latitude'],
            'longitude' => $structured['longitude'],
            'live_location_url' => $structured['live_location_url'],
        ], static fn ($v): bool => $v !== null);
    }

    /**
     * @return array<string, mixed>
     */
    private function decodeJsonArray(mixed $value): array
    {
        if (is_array($value)) {
            return $value;
        }
        if (is_string($value) && trim($value) !== '') {
            $decoded = json_decode($value, true);

            return is_array($decoded) ? $decoded : [];
        }

        return [];
    }

    private function decodeJsonValue(mixed $value): mixed
    {
        if (is_array($value)) {
            return $value;
        }
        if (is_string($value) && trim($value) !== '') {
            $decoded = json_decode($value, true);

            return json_last_error() === JSON_ERROR_NONE ? $decoded : null;
        }

        return null;
    }

    private function cleanString(mixed $value): ?string
    {
        if (! is_string($value) && ! is_numeric($value)) {
            return null;
        }
        $trimmed = trim((string) $value);

        return $trimmed !== '' ? $trimmed : null;
    }

    private function normalizePaymentStatus(string $raw): string
    {
        return match (strtolower($raw)) {
            'paid', 'captured', 'settled' => 'paid',
            'unpaid', 'pending', 'authorized' => 'pending',
            'partial', 'partially_paid' => 'partial',
            'refunded', 'partially_refunded' => 'refunded',
            'failed', 'declined' => 'failed',
            default => 'pending',
        };
    }

    private function maskName(string $name): string
    {
        $parts = preg_split('/\s+/', trim($name)) ?: [];
        if ($parts === [] || $parts[0] === '') {
            return 'Customer';
        }

        return implode(' ', array_map(static function (string $p): string {
            if (mb_strlen($p) <= 1) {
                return '*';
            }

            return mb_substr($p, 0, 1).str_repeat('*', min(4, mb_strlen($p) - 1));
        }, $parts));
    }

    private function maskPhone(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if (strlen($digits) < 4) {
            return '******';
        }

        return str_repeat('*', max(4, strlen($digits) - 4)).substr($digits, -4);
    }

    private function maskEmail(string $email): string
    {
        $trimmed = trim($email);
        if (! str_contains($trimmed, '@')) {
            return '***';
        }
        [$local, $domain] = explode('@', $trimmed, 2);
        $prefix = mb_strlen($local) > 0 ? mb_substr($local, 0, 1) : '*';

        return $prefix.'***@'.$domain;
    }

    /**
     * @param  array<string, mixed>  $meta
     */
    private function writeAudit(Request $request, string $action, ?string $subjectId, array $meta): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }
        AuditLog::write(
            null,
            $request->user()?->id ? (string) $request->user()->id : null,
            $action,
            $subjectId,
            $meta
        );
    }
}
