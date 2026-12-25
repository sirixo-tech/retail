<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Identity\Support\PermissionResolver;
use App\Services\InventoryReportService;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * W5.3 (D9): Enterprise Procurement Controls:
 * - PO Price Lock enforcement after quotation acceptance (409 conflict.po_price_locked)
 * - Supplier GST Invoices & 3-Way Match (PO Expected vs GRN Received vs Supplier Invoice)
 * - Payment gate blocking over-tolerance invoice variance unless Owner/Manager overrides with reason
 * - Smart Reorder PO suggestions grouped by preferred supplier
 * - Multi-supplier Quotation Comparison Matrix
 */
class ProcurementThreeWayMatchController extends Controller
{
    public const DEFAULT_TOLERANCE_PAISE = 5000; // ₹50 or 1%

    public function __construct(private PermissionResolver $permissions) {}

    public function reorderSuggestions(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $requestedStoreId = trim((string) $request->query('store_id', ''));
        $assignedStoreIds = $this->permissions->assignedStoreIdsForRequest($request, $tenantId);

        if ($requestedStoreId !== '' && strtolower($requestedStoreId) !== 'all') {
            if ($denied = $this->permissions->assertStoreAllowed($request, $requestedStoreId, $tenantId)) {
                return $denied;
            }
            $storeId = $requestedStoreId;
        } else {
            $sessionStoreId = trim((string) ($request->session()->get('active_store_id') ?: ''));
            if ($assignedStoreIds !== null) {
                $storeId = ($sessionStoreId !== '' && in_array($sessionStoreId, $assignedStoreIds, true))
                    ? $sessionStoreId
                    : '';
            } else {
                $storeId = strtolower($requestedStoreId) === 'all' ? '' : $sessionStoreId;
            }
        }

        $invClassificationFilter = trim((string) $request->query('inventory_classification', ''));
        $hasClassCols = Schema::hasColumn('store_items', 'inventory_classification');

        $selectCols = [
            'si.id as store_item_id',
            'si.store_id',
            'si.sku',
            'si.name_override as name',
            'si.cost_paise',
            'si.reorder_point',
            'si.reorder_qty',
            'si.max_stock',
            DB::raw('COALESCE(sb.on_hand, 0) as on_hand'),
            DB::raw('COALESCE(sb.reserved, 0) as reserved'),
        ];
        if ($hasClassCols) {
            $selectCols[] = 'si.inventory_classification';
            $selectCols[] = 'si.shelf_life_value';
            $selectCols[] = 'si.shelf_life_unit';
            $selectCols[] = 'si.preferred_supplier_id';
        }

        $rows = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($join): void {
                $join->on('sb.store_item_id', '=', 'si.id')->on('sb.store_id', '=', 'si.store_id');
            })
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at')
            ->where('si.track_stock', true)
            ->when($storeId !== '', fn ($q) => $q->where('si.store_id', $storeId))
            ->when($storeId === '' && $assignedStoreIds !== null, fn ($q) => $q->whereIn('si.store_id', $assignedStoreIds))
            ->when($hasClassCols && in_array($invClassificationFilter, ['company_perishable', 'company_non_food'], true), fn ($q) => $q->where('si.inventory_classification', $invClassificationFilter))
            ->whereNotNull('si.reorder_point')
            ->where('si.reorder_point', '>', 0)
            ->get($selectCols);

        $lowItems = $rows->filter(function ($r): bool {
            $available = (float) $r->on_hand - (float) $r->reserved;

            return $available <= (float) $r->reorder_point;
        });

        // Resolve 30-day sales velocity + preferred / last supplier per item
        $itemIds = $lowItems->pluck('store_item_id')->all();
        $velocity30dByItem = [];
        $preferredSupplierByItem = [];
        $lastSupplierByItem = [];
        if ($itemIds !== []) {
            $since30d = now()->subDays(30);
            $salesAgg = DB::table('sale_lines as sl')
                ->join('sales as s', 's.id', '=', 'sl.sale_id')
                ->where('s.tenant_id', $tenantId)
                ->whereIn('sl.store_item_id', $itemIds)
                ->where('s.created_at', '>=', $since30d)
                ->whereNotIn('s.status', ['voided', 'cancelled'])
                ->groupBy('sl.store_item_id')
                ->selectRaw('sl.store_item_id, COALESCE(SUM(sl.qty), 0) as qty_sold')
                ->pluck('qty_sold', 'store_item_id');
            foreach ($salesAgg as $iid => $qSold) {
                $velocity30dByItem[(string) $iid] = ((float) $qSold) / 30.0;
            }

            if (Schema::hasTable('supplier_products')) {
                $prefRows = DB::table('supplier_products as sp')
                    ->join('suppliers as sup', 'sup.id', '=', 'sp.supplier_id')
                    ->where('sp.tenant_id', $tenantId)
                    ->whereIn('sp.store_item_id', $itemIds)
                    ->where('sp.is_preferred', true)
                    ->whereNull('sup.deleted_at')
                    ->get(['sp.store_item_id', 'sp.supplier_id', 'sup.name as supplier_name', 'sp.purchase_price_paise']);
                foreach ($prefRows as $pr) {
                    $preferredSupplierByItem[(string) $pr->store_item_id] = [
                        'supplier_id' => (string) $pr->supplier_id,
                        'supplier_name' => (string) $pr->supplier_name,
                        'last_unit_cost_paise' => $pr->purchase_price_paise !== null ? (int) $pr->purchase_price_paise : null,
                    ];
                }
            }

            $poSuppliers = DB::table('purchase_order_lines as pol')
                ->join('purchase_orders as po', 'po.id', '=', 'pol.purchase_order_id')
                ->leftJoin('suppliers as sup', 'sup.id', '=', 'po.supplier_id')
                ->where('po.tenant_id', $tenantId)
                ->whereIn('pol.store_item_id', $itemIds)
                ->orderByDesc('po.created_at')
                ->get(['pol.store_item_id', 'po.supplier_id', 'sup.name as supplier_name', 'pol.cost_paise']);
            foreach ($poSuppliers as $ps) {
                $k = (string) $ps->store_item_id;
                if (! isset($lastSupplierByItem[$k]) && $ps->supplier_id) {
                    $lastSupplierByItem[$k] = [
                        'supplier_id' => (string) $ps->supplier_id,
                        'supplier_name' => (string) ($ps->supplier_name ?? 'Supplier'),
                        'last_unit_cost_paise' => (int) ($ps->cost_paise ?? 0),
                    ];
                }
            }
        }

        $suggestions = $lowItems->map(function ($r) use ($preferredSupplierByItem, $lastSupplierByItem, $velocity30dByItem) {
            $itemId = (string) $r->store_item_id;
            $available = max(0.0, (float) $r->on_hand - (float) $r->reserved);
            $reorderPt = (float) $r->reorder_point;
            $maxStock = $r->max_stock !== null && (float) $r->max_stock > 0 ? (float) $r->max_stock : null;

            $suggestedQty = $r->reorder_qty !== null && (float) $r->reorder_qty > 0
                ? (float) $r->reorder_qty
                : ($maxStock !== null && $maxStock > $available
                    ? max(1.0, $maxStock - $available)
                    : max(1.0, ceil(($reorderPt * 2) - $available)));

            // Respect max_stock cap (Class #2 Non-Food & all items with max_stock configured)
            if ($maxStock !== null) {
                $maxRoom = max(0.0, $maxStock - $available);
                if ($suggestedQty > $maxRoom) {
                    $suggestedQty = $maxRoom > 0 ? round($maxRoom, 3) : 0.0;
                }
            }

            // Class #1 Perishable Shelf-Life Safety Cap: shelf_life_days * 0.65 * daily_velocity
            $classification = property_exists($r, 'inventory_classification') && $r->inventory_classification
                ? (string) $r->inventory_classification
                : 'company_non_food';
            $dailyVelocity = (float) ($velocity30dByItem[$itemId] ?? 0.0);
            $shelfLifeDays = property_exists($r, 'shelf_life_value')
                ? InventoryReportService::shelfLifeInDays($r->shelf_life_value, $r->shelf_life_unit ?? null)
                : null;
            $shelfLifeCapApplied = false;
            $shelfLifeCapQty = null;

            if ($classification === 'company_perishable' && $shelfLifeDays !== null && $shelfLifeDays > 0 && $dailyVelocity > 0.0) {
                $shelfLifeCapQty = max(1.0, floor($shelfLifeDays * 0.65 * $dailyVelocity));
                if ($suggestedQty > $shelfLifeCapQty) {
                    $suggestedQty = $shelfLifeCapQty;
                    $shelfLifeCapApplied = true;
                }
            }

            $sup = $preferredSupplierByItem[$itemId] ?? ($lastSupplierByItem[$itemId] ?? null);
            $estUnitCost = ($sup['last_unit_cost_paise'] ?? null) !== null && $sup['last_unit_cost_paise'] > 0
                ? (int) $sup['last_unit_cost_paise']
                : (int) ($r->cost_paise ?? 0);

            return [
                'store_item_id' => $itemId,
                'store_id' => (string) $r->store_id,
                'sku' => (string) $r->sku,
                'name' => (string) ($r->name ?: $r->sku),
                'inventory_classification' => $classification,
                'shelf_life_days' => $shelfLifeDays,
                'daily_sales_velocity' => round($dailyVelocity, 3),
                'shelf_life_cap_applied' => $shelfLifeCapApplied,
                'shelf_life_cap_qty' => $shelfLifeCapQty,
                'max_stock' => $maxStock,
                'on_hand' => (float) $r->on_hand,
                'reserved' => (float) $r->reserved,
                'available' => $available,
                'reorder_point' => $reorderPt,
                'suggested_qty' => $suggestedQty,
                'estimated_unit_cost_paise' => $estUnitCost,
                'estimated_total_paise' => (int) round($suggestedQty * $estUnitCost),
                'supplier_id' => $sup['supplier_id'] ?? null,
                'supplier_name' => $sup['supplier_name'] ?? 'Unassigned',
            ];
        })->values()->all();

        return ApiResponse::ok([
            'count' => count($suggestions),
            'suggestions' => $suggestions,
        ]);
    }

    public function listInvoices(Request $request, string $purchaseId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $po = DB::table('purchase_orders')->where('id', $purchaseId)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        $invoices = DB::table('supplier_invoices')
            ->where('tenant_id', $tenantId)
            ->where('purchase_order_id', $po->id)
            ->orderByDesc('created_at')
            ->get();

        return ApiResponse::ok(['invoices' => $invoices]);
    }

    /**
     * Record a Supplier GST Invoice against a Purchase Order and execute automated 3-Way Match
     * comparing PO expected total vs GRN received value vs Supplier billed total.
     */
    public function storeInvoice(Request $request, string $purchaseId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $po = DB::table('purchase_orders')->where('id', $purchaseId)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'invoice_number' => ['required', 'string', 'max:80'],
            'invoice_date' => ['required', 'date_format:Y-m-d'],
            'billed_subtotal_paise' => ['required', 'integer', 'min:0'],
            'billed_tax_paise' => ['sometimes', 'integer', 'min:0'],
            'billed_total_paise' => ['required', 'integer', 'min:0'],
            'goods_receipt_id' => ['nullable', 'uuid'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        if (in_array((string) $po->status, ['draft', 'cancelled'], true)) {
            return ApiResponse::error(
                'validation.po_invalid_status',
                "Cannot record a supplier invoice against a purchase order in '{$po->status}' status.",
                422
            );
        }

        $billedSubtotal = (int) $data['billed_subtotal_paise'];
        $billedTax = (int) ($data['billed_tax_paise'] ?? 0);
        $billedTotal = (int) $data['billed_total_paise'];
        if (($billedSubtotal + $billedTax) !== $billedTotal) {
            return ApiResponse::error(
                'validation.failed',
                'Billed total must equal billed subtotal plus billed tax.',
                422
            );
        }

        if (! empty($data['goods_receipt_id']) && Schema::hasTable('goods_receipts')) {
            $grnBelongs = DB::table('goods_receipts')
                ->where('id', $data['goods_receipt_id'])
                ->where('tenant_id', $tenantId)
                ->where('purchase_order_id', $po->id)
                ->exists();
            if (! $grnBelongs) {
                return ApiResponse::error(
                    'validation.failed',
                    'Selected goods receipt does not belong to this purchase order.',
                    422
                );
            }
        }

        $cleanInvNum = trim($data['invoice_number']);

        try {
            $result = DB::transaction(function () use ($po, $tenantId, $data, $cleanInvNum, $billedSubtotal, $billedTax, $billedTotal, $request): array {
                // CRIT-16 / CRIT-14: Lock PO inside transaction before duplicate check, GRN verification, and cumulative billed cap
                $lockedPo = DB::table('purchase_orders')
                    ->where('id', $po->id)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if (! $lockedPo) {
                    throw new \RuntimeException('resource.not_found:Purchase order not found.');
                }
                if (in_array((string) $lockedPo->status, ['draft', 'cancelled'], true)) {
                    throw new \RuntimeException("validation.po_invalid_status:Cannot record a supplier invoice against a purchase order in '{$lockedPo->status}' status.");
                }

                // SUP-06: Block duplicate invoice numbers per (tenant_id, supplier_id, invoice_number)
                $dupInv = DB::table('supplier_invoices')
                    ->where('tenant_id', $tenantId)
                    ->where('supplier_id', (string) $lockedPo->supplier_id)
                    ->whereRaw('LOWER(invoice_number) = ?', [strtolower($cleanInvNum)])
                    ->exists();
                if ($dupInv) {
                    throw new \RuntimeException("conflict.duplicate_invoice:Invoice number '{$cleanInvNum}' has already been recorded for this supplier.");
                }

                // SUP-06: Include line discount, line GST (tax_bps), and order-level discount/tax/shipping in 3-way match expected totals
                $lines = DB::table('purchase_order_lines')->where('purchase_order_id', $lockedPo->id)->get();
                $poLinesTotalWithTax = 0;
                $grnExpectedPaise = 0;
                $grnReceivedQty = 0.0;
                $poLineByItem = $lines->keyBy('store_item_id');

                foreach ($lines as $ln) {
                    $unitCost = (int) ($ln->cost_paise ?? 0);
                    $ordQty = (float) ($ln->qty ?? 0);
                    $lineDisc = (int) ($ln->discount_paise ?? 0);
                    $taxBps = (int) ($ln->tax_bps ?? 0);
                    $base = max(0, (int) round($ordQty * $unitCost) - $lineDisc);
                    $lineTax = (int) round($base * ($taxBps / 10000));
                    $poLinesTotalWithTax += ($base + $lineTax);
                }

                $orderDiscount = (int) ($lockedPo->discount_paise ?? 0);
                $orderTax = (int) ($lockedPo->order_tax_paise ?? 0);
                $orderShipping = (int) ($lockedPo->shipping_paise ?? 0);
                $poExpectedPaise = max(0, $poLinesTotalWithTax - $orderDiscount + $orderTax + $orderShipping);
                if ($poExpectedPaise === 0 && isset($lockedPo->total_paise)) {
                    $poExpectedPaise = (int) $lockedPo->total_paise;
                }

                if (Schema::hasTable('goods_receipts')) {
                    if (Schema::hasTable('goods_receipt_lines')) {
                        $grnReceivedQty = (float) DB::table('goods_receipt_lines as grl')
                            ->join('goods_receipts as gr', 'gr.id', '=', 'grl.goods_receipt_id')
                            ->where('gr.purchase_order_id', $lockedPo->id)
                            ->sum('grl.qty');
                    }
                    if (Schema::hasColumn('goods_receipts', 'good_total_paise')) {
                        $grnExpectedPaise = (int) DB::table('goods_receipts')
                            ->where('purchase_order_id', $lockedPo->id)
                            ->sum('good_total_paise');
                    }
                    if ($grnExpectedPaise === 0 && $grnReceivedQty > 0.0001 && Schema::hasTable('goods_receipt_lines')) {
                        $grnRows = DB::table('goods_receipt_lines as grl')
                            ->join('goods_receipts as gr', 'gr.id', '=', 'grl.goods_receipt_id')
                            ->where('gr.purchase_order_id', $lockedPo->id)
                            ->get(['grl.store_item_id', 'grl.qty', 'grl.cost_paise']);
                        $grnLinesWithTax = 0;
                        foreach ($grnRows as $gr) {
                            $ln = $poLineByItem->get((string) $gr->store_item_id);
                            $qty = (float) ($gr->qty ?? 0);
                            $cost = (int) ($gr->cost_paise ?? 0);
                            $ratio = ($ln && (float) $ln->qty > 0) ? min(1.0, $qty / (float) $ln->qty) : 0.0;
                            $proDisc = (int) round(((int) ($ln->discount_paise ?? 0)) * $ratio);
                            $taxBps = (int) ($ln->tax_bps ?? 0);
                            $base = max(0, (int) round($qty * $cost) - $proDisc);
                            $grnLinesWithTax += ($base + (int) round($base * ($taxBps / 10000)));
                        }
                        if ($grnLinesWithTax > 0) {
                            $ratioOrder = $poLinesTotalWithTax > 0 ? min(1.0, $grnLinesWithTax / $poLinesTotalWithTax) : 1.0;
                            $grnExpectedPaise = max(
                                0,
                                $grnLinesWithTax
                                    - (int) round($orderDiscount * $ratioOrder)
                                    + (int) round($orderTax * $ratioOrder)
                                    + (int) round($orderShipping * $ratioOrder)
                            );
                        }
                    }
                }

                // CRIT-16 / CRIT-14: Require verified received_qty > 0 AND compare against remaining unbilled GRN value
                $alreadyBilledPaise = (int) DB::table('supplier_invoices')
                    ->where('tenant_id', $tenantId)
                    ->where('purchase_order_id', $lockedPo->id)
                    ->sum('billed_total_paise');

                $hasVerifiedGrn = $grnReceivedQty > 0.0001 && $grnExpectedPaise > 0;
                $remainingUnbilledGrn = $hasVerifiedGrn ? max(0, $grnExpectedPaise - $alreadyBilledPaise) : 0;
                $variancePaise = $hasVerifiedGrn ? ($billedTotal - $remainingUnbilledGrn) : $billedTotal;
                $tolerancePaise = max(self::DEFAULT_TOLERANCE_PAISE, (int) round($remainingUnbilledGrn * 0.01));

                $matchStatus = ($hasVerifiedGrn && $remainingUnbilledGrn > 0 && abs($variancePaise) <= $tolerancePaise)
                    ? 'matched'
                    : 'variance_flagged';

                $id = (string) Str::uuid7();
                $insert = [
                    'id' => $id,
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $lockedPo->store_id,
                    'supplier_id' => (string) $lockedPo->supplier_id,
                    'purchase_order_id' => (string) $lockedPo->id,
                    'goods_receipt_id' => $data['goods_receipt_id'] ?? null,
                    'invoice_number' => $cleanInvNum,
                    'invoice_date' => $data['invoice_date'],
                    'billed_subtotal_paise' => $billedSubtotal,
                    'billed_tax_paise' => $billedTax,
                    'billed_total_paise' => $billedTotal,
                    'grn_expected_paise' => $grnExpectedPaise,
                    'variance_paise' => $variancePaise,
                    'match_status' => $matchStatus,
                    'notes' => $data['notes'] ?? null,
                    'verified_by' => $request->user()?->id ? (string) $request->user()->id : null,
                    'verified_at' => $matchStatus === 'matched' ? now() : null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('supplier_invoices', 'po_expected_paise')) {
                    $insert['po_expected_paise'] = $poExpectedPaise;
                    $insert['payment_status'] = 'unpaid';
                }

                DB::table('supplier_invoices')->insert($insert);

                return [
                    'invoice' => DB::table('supplier_invoices')->where('id', $id)->first(),
                    'three_way_match' => [
                        'po_expected_paise' => $poExpectedPaise,
                        'grn_expected_paise' => $grnExpectedPaise,
                        'grn_received_qty' => $grnReceivedQty,
                        'already_billed_paise' => $alreadyBilledPaise,
                        'remaining_unbilled_grn_paise' => $remainingUnbilledGrn,
                        'billed_total_paise' => $billedTotal,
                        'variance_paise' => $variancePaise,
                        'tolerance_paise' => $tolerancePaise,
                        'match_status' => $matchStatus,
                    ],
                ];
            });
        } catch (\RuntimeException $e) {
            [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());
            if ($code === 'resource.not_found') {
                return ApiResponse::error($code, $msg, 404);
            }
            if (str_starts_with($code, 'conflict.')) {
                return ApiResponse::error($code, $msg, 409);
            }
            if (str_starts_with($code, 'validation.')) {
                return ApiResponse::error($code, $msg, 422);
            }
            throw $e;
        }

        return ApiResponse::ok($result, 201);
    }

    /**
     * Pay a verified supplier invoice. Blocks paying over-tolerance variance invoices unless
     * Owner/Manager supplies an explicit override_reason (audited).
     */
    public function payInvoice(Request $request, string $purchaseId, string $invoiceId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $invoice = DB::table('supplier_invoices')
            ->where('id', $invoiceId)
            ->where('purchase_order_id', $purchaseId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $invoice) {
            return ApiResponse::error('resource.not_found', 'Supplier invoice not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) ($invoice->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'override_reason' => ['nullable', 'string', 'max:300'],
            'payment_reference' => ['nullable', 'string', 'max:120'],
            'payment_mode' => ['nullable', 'string', 'in:bank_transfer,neft,rtgs,imps,upi,cheque,cash'],
        ]);

        if ($invoice->match_status === 'variance_flagged') {
            $overrideReason = trim((string) ($data['override_reason'] ?? ''));
            if ($overrideReason === '') {
                return ApiResponse::error(
                    'conflict.invoice_variance',
                    'Supplier invoice has a 3-way match variance exceeding tolerance. Supply an Owner/Manager override_reason to approve payment.',
                    409,
                    ['variance_paise' => (int) $invoice->variance_paise],
                );
            }
            $role = $this->permissions->roleForUser((string) $request->user()->id, $tenantId);
            if (! in_array($role, ['owner', 'manager', 'platform'], true)) {
                return ApiResponse::error('permission.denied', 'Only Owner or Manager can override a 3-way match invoice variance.', 403);
            }
        }

        // SUP-06 / DB-18 / CRIT-16: Atomic lock + idempotent guard + strict due_paise overpayment cap
        try {
            DB::transaction(function () use ($invoice, $tenantId, $purchaseId, $data, $request): void {
                $lockedInv = DB::table('supplier_invoices')
                    ->where('id', $invoice->id)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if (! $lockedInv) {
                    throw new \RuntimeException('resource.not_found');
                }
                if (property_exists($lockedInv, 'payment_status') && (string) ($lockedInv->payment_status ?? '') === 'paid') {
                    throw new \RuntimeException('conflict.already_paid:This supplier invoice has already been paid.');
                }

                // Lock supplier and PO rows BEFORE checking payable due balance (prevents concurrent double-payout / negative ledger!)
                DB::table('suppliers')
                    ->where('id', (string) $lockedInv->supplier_id)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();

                $lockedPo = DB::table('purchase_orders')
                    ->where('id', $purchaseId)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();

                $amountPaise = (int) ($lockedInv->billed_total_paise ?? 0);
                if ($amountPaise > 0 && $lockedPo) {
                    $goodReceived = (int) ($lockedPo->good_received_paise ?? 0);
                    $paid = (int) ($lockedPo->paid_paise ?? 0);
                    $debitNotes = (int) ($lockedPo->debit_note_paise ?? 0);
                    $poDue = (int) ($lockedPo->due_paise ?? 0);
                    $remainingPoDue = $goodReceived > 0
                        ? max(0, min($poDue > 0 ? $poDue : max(0, $goodReceived - $paid - $debitNotes), max(0, $goodReceived - $paid - $debitNotes)))
                        : max(0, $poDue);

                    $ledgerCredit = 0;
                    $ledgerDue = 0;
                    if (Schema::hasTable('supplier_ledger_entries')) {
                        $ledgerCredit = (int) DB::table('supplier_ledger_entries')
                            ->where('tenant_id', $tenantId)
                            ->where('supplier_id', (string) $lockedInv->supplier_id)
                            ->where('direction', 'credit')
                            ->sum('amount_paise');
                        $ledgerDebit = (int) DB::table('supplier_ledger_entries')
                            ->where('tenant_id', $tenantId)
                            ->where('supplier_id', (string) $lockedInv->supplier_id)
                            ->where('direction', 'debit')
                            ->sum('amount_paise');
                        $ledgerDue = max(0, $ledgerCredit - $ledgerDebit);
                    }

                    $isPreGrnVarianceOverride = $lockedInv->match_status === 'variance_flagged'
                        && trim((string) ($data['override_reason'] ?? '')) !== ''
                        && $goodReceived === 0
                        && $paid === 0
                        && $poDue === 0
                        && $ledgerCredit === 0;

                    if (! $isPreGrnVarianceOverride) {
                        if ($amountPaise > $remainingPoDue) {
                            throw new \RuntimeException(
                                'validation.overpayment:Payment amount (₹'.number_format($amountPaise / 100, 2).') exceeds remaining purchase order due balance (₹'.number_format($remainingPoDue / 100, 2).').'
                            );
                        }
                        if ($ledgerCredit > 0 && $amountPaise > $ledgerDue) {
                            throw new \RuntimeException(
                                'validation.overpayment:Payment amount (₹'.number_format($amountPaise / 100, 2).') exceeds supplier ledger payable balance (₹'.number_format($ledgerDue / 100, 2).').'
                            );
                        }
                    }
                }

                $update = [
                    'match_status' => $lockedInv->match_status === 'variance_flagged' ? 'approved' : $lockedInv->match_status,
                    'verified_by' => $request->user()?->id ? (string) $request->user()->id : null,
                    'verified_at' => now(),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('supplier_invoices', 'payment_status')) {
                    $update['payment_status'] = 'paid';
                    $update['paid_at'] = now();
                    if (! empty($data['override_reason'])) {
                        $update['override_reason'] = trim((string) $data['override_reason']);
                    }
                }
                DB::table('supplier_invoices')->where('id', $lockedInv->id)->update($update);

                if ($amountPaise > 0) {
                    $payId = (string) Str::uuid7();
                    $mode = (string) ($data['payment_mode'] ?? 'bank_transfer');
                    $ref = trim((string) ($data['payment_reference'] ?? ''));
                    $payRow = [
                        'id' => $payId,
                        'tenant_id' => $tenantId,
                        'supplier_id' => (string) $lockedInv->supplier_id,
                        'amount_paise' => $amountPaise,
                        'note' => trim("Invoice {$lockedInv->invoice_number}".($ref !== '' ? " · Ref {$ref}" : '')),
                        'created_at' => now(),
                    ];
                    if (Schema::hasColumn('supplier_payments', 'payment_mode')) {
                        $payRow['payment_mode'] = $mode;
                        $payRow['utr_reference'] = $ref !== '' ? $ref : null;
                        $payRow['purchase_order_id'] = $purchaseId;
                        $payRow['goods_receipt_id'] = $lockedInv->goods_receipt_id ?? null;
                        $payRow['paid_at'] = now();
                        $payRow['created_by'] = $request->user()?->id ? (string) $request->user()->id : null;
                    }
                    DB::table('supplier_payments')->insert($payRow);

                    if (Schema::hasTable('supplier_ledger_entries')) {
                        DB::table('supplier_ledger_entries')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $tenantId,
                            'supplier_id' => (string) $lockedInv->supplier_id,
                            'direction' => 'debit',
                            'amount_paise' => $amountPaise,
                            'reference_type' => 'supplier_payment',
                            'reference_id' => $payId,
                            'created_at' => now(),
                        ]);
                    }

                    if ($lockedPo) {
                        $newPaid = (int) ($lockedPo->paid_paise ?? 0) + $amountPaise;
                        $goodReceived = (int) ($lockedPo->good_received_paise ?? 0);
                        $basePayable = $goodReceived > 0 ? $goodReceived : (int) ($lockedPo->total_paise ?? 0);
                        $debitNotes = (int) ($lockedPo->debit_note_paise ?? 0);
                        $newDue = max(0, $basePayable - $newPaid - $debitNotes);
                        $newPayStatus = $newDue === 0 ? 'paid' : ($newPaid > 0 ? 'partial' : 'unpaid');
                        DB::table('purchase_orders')->where('id', $lockedPo->id)->update([
                            'paid_paise' => $newPaid,
                            'due_paise' => $newDue,
                            'payment_status' => $newPayStatus,
                            'updated_at' => now(),
                        ]);
                    }
                }
            });
        } catch (\RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            if (str_starts_with($e->getMessage(), 'validation.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 422);
            }
            throw $e;
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'procurement',
            action: 'supplier_invoice.paid',
            entityType: 'supplier_invoice',
            entityId: (string) $invoice->id,
            entityLabel: (string) $invoice->invoice_number,
            severity: $invoice->match_status === 'variance_flagged' ? 'warning' : 'info',
            after: [
                'billed_total_paise' => (int) $invoice->billed_total_paise,
                'variance_paise' => (int) $invoice->variance_paise,
                'override_reason' => $data['override_reason'] ?? null,
                'payment_reference' => $data['payment_reference'] ?? null,
            ],
            request: $request,
        );

        return ApiResponse::ok(DB::table('supplier_invoices')->where('id', $invoice->id)->first());
    }

    /**
     * PO Line Cost Edit with Price Lock Guard: once a supplier quotation is accepted,
     * price_locked_at blocks direct unit_cost edits (409 conflict.po_price_locked) without explicit amendment.
     */
    public function updatePoLine(Request $request, string $purchaseId, string $lineId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $po = DB::table('purchase_orders')->where('id', $purchaseId)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        // SUP-09: Block mutating PO lines on confirmed, dispatched, delivered, received, closed, or cancelled POs
        $poStatus = (string) ($po->status ?? '');
        $poStage = (string) ($po->lifecycle_stage ?? '');
        if (
            in_array($poStatus, ['sent', 'dispatched', 'delivered', 'partially_received', 'fully_received', 'received', 'closed', 'cancelled'], true)
            || in_array($poStage, ['order_confirmed', 'delivery_date_set', 'order_delivered', 'payment_clearance', 'cancelled'], true)
        ) {
            return ApiResponse::error(
                'conflict.po_locked',
                "Purchase order lines cannot be modified once the order is in status '{$poStatus}' / stage '{$poStage}'.",
                409
            );
        }

        $line = DB::table('purchase_order_lines')
            ->where('id', $lineId)
            ->where('purchase_order_id', $po->id)
            ->first();
        if (! $line) {
            return ApiResponse::error('resource.not_found', 'Purchase order line not found.', 404);
        }

        $data = $request->validate([
            'unit_cost_paise' => ['required', 'integer', 'min:0'],
            'qty' => ['sometimes', 'numeric', 'gt:0'],
            'amendment_reason' => ['nullable', 'string', 'max:300'],
        ]);

        $isLocked = ! empty($po->price_locked_at)
            || in_array((string) ($po->quotation_status ?? ''), ['accepted'], true)
            || in_array((string) ($po->supplier_status ?? ''), ['accepted'], true);

        if ($isLocked && (int) $data['unit_cost_paise'] !== (int) $line->cost_paise) {
            $reason = trim((string) ($data['amendment_reason'] ?? ''));
            if ($reason === '') {
                return ApiResponse::error(
                    'conflict.po_price_locked',
                    'PO unit cost is price-locked after supplier quotation acceptance. Submit a formal amendment_reason to modify.',
                    409
                );
            }
        }

        DB::transaction(function () use ($po, $line, $data): void {
            $newCost = (int) $data['unit_cost_paise'];
            $newQty = isset($data['qty']) ? (float) $data['qty'] : (float) $line->qty;
            $lineDisc = (int) ($line->discount_paise ?? 0);
            $taxBps = (int) ($line->tax_bps ?? 0);
            $base = max(0, (int) round($newQty * $newCost) - $lineDisc);
            $newSubtotal = $base + (int) round($base * ($taxBps / 10000));

            $update = [
                'cost_paise' => $newCost,
                'qty' => $newQty,
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('purchase_order_lines', 'subtotal_paise')) {
                $update['subtotal_paise'] = $newSubtotal;
            }
            DB::table('purchase_order_lines')->where('id', $line->id)->update($update);

            // SUP-09: Recalculate PO header total_paise and due_paise atomically
            $allLines = DB::table('purchase_order_lines')->where('purchase_order_id', $po->id)->get();
            $linesBase = 0;
            $linesTax = 0;
            foreach ($allLines as $ln) {
                $b = max(0, (int) round(((float) $ln->qty) * ((int) $ln->cost_paise)) - (int) ($ln->discount_paise ?? 0));
                $linesBase += $b;
                $linesTax += (int) round($b * (((int) ($ln->tax_bps ?? 0)) / 10000));
            }
            $orderDisc = (int) ($po->discount_paise ?? 0);
            $orderTaxRate = (float) ($po->order_tax_rate ?? 0);
            $shipping = (int) ($po->shipping_paise ?? 0);
            $taxable = max(0, $linesBase - $orderDisc);
            $orderTax = ($orderTaxRate > 0 && $linesTax === 0) ? (int) round($taxable * ($orderTaxRate / 100)) : (int) ($po->order_tax_paise ?? 0);
            $newTotal = max(0, $taxable + $linesTax + $orderTax + $shipping);

            $poUpdate = [
                'total_paise' => $newTotal,
                'updated_at' => now(),
            ];
            if ((int) ($po->good_received_paise ?? 0) === 0 && (int) ($po->due_paise ?? 0) > 0) {
                $poUpdate['due_paise'] = max(0, $newTotal - (int) ($po->paid_paise ?? 0) - (int) ($po->debit_note_paise ?? 0));
            }
            DB::table('purchase_orders')->where('id', $po->id)->update($poUpdate);
        });

        return ApiResponse::ok(DB::table('purchase_order_lines')->where('id', $line->id)->first());
    }

    public function compareQuotations(Request $request, string $purchaseId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $po = DB::table('purchase_orders')->where('id', $purchaseId)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        $quotes = DB::table('supplier_quotations as sq')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'sq.supplier_id')
            ->where('sq.tenant_id', $tenantId)
            ->where('sq.purchase_order_id', $po->id)
            ->orderBy('sq.total_paise')
            ->get([
                'sq.id',
                'sq.quote_number',
                'sq.supplier_id',
                'sup.name as supplier_name',
                'sq.status',
                'sq.freight_paise',
                'sq.shipping_paise',
                'sq.discount_paise',
                'sq.tax_paise',
                'sq.total_paise',
                'sq.valid_until',
                'sq.lead_time_days',
                'sq.created_at',
            ]);

        $lowestTotal = $quotes->min('total_paise');
        $matrix = $quotes->map(function ($q) use ($lowestTotal) {
            $total = (int) ($q->total_paise ?? 0);
            $tax = (int) ($q->tax_paise ?? 0);
            $shipping = (int) ($q->shipping_paise ?? $q->freight_paise ?? 0);
            $discount = (int) ($q->discount_paise ?? 0);
            $subtotal = max(0, $total - $tax - $shipping + $discount);

            return [
                'id' => (string) $q->id,
                'quotation_number' => (string) ($q->quote_number ?? ''),
                'quote_number' => (string) ($q->quote_number ?? ''),
                'supplier_id' => (string) $q->supplier_id,
                'supplier_name' => (string) ($q->supplier_name ?? 'Supplier'),
                'status' => (string) $q->status,
                'subtotal_paise' => $subtotal,
                'tax_paise' => $tax,
                'total_paise' => $total,
                'is_lowest_landed_cost' => $lowestTotal !== null && $total === (int) $lowestTotal,
                'valid_until' => $q->valid_until,
                'lead_time_days' => $q->lead_time_days !== null ? (int) $q->lead_time_days : null,
            ];
        })->values()->all();

        return ApiResponse::ok([
            'purchase_order_id' => (string) $po->id,
            'price_locked_at' => $po->price_locked_at ?? null,
            'quotations' => $matrix,
        ]);
    }
}
