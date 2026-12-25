<?php

namespace App\Modules\Reporting\Http\Controllers;

use App\Modules\Reporting\Support\ReportingContext;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Retail POS Reports Controller (Part G).
 * Provides the 8 approved retail-only reports (no restaurant/dine-in entries)
 * with exact date+time range, customer filter, exclude-invalid toggle, and
 * 100% reconciliation against source sales/payments/credit-notes tables.
 */
class PosReportController
{
    public const ALLOWED_TYPES = [
        'sales-summary',
        'terminal-consolidated',
        'item-wise',
        'category-wise',
        'sales-channel',
        'tax-summary',
        'shift-report',
        'returns-voids',
    ];

    public function show(Request $request, string $type): JsonResponse
    {
        if (! in_array($type, self::ALLOWED_TYPES, true)) {
            return ApiResponse::error('validation.failed', 'Unsupported POS report type.', 422);
        }

        $ctx = ReportingContext::fromRequest($request, 'today');
        $excludeInvalid = $request->boolean('exclude_invalid', true);
        $customerId = trim((string) $request->query('customer_id', ''));
        $storeIds = $ctx->storeIds;

        $baseSales = function () use ($ctx, $excludeInvalid, $customerId, $storeIds) {
            $q = DB::table('sales')
                ->where('sales.tenant_id', $ctx->tenantId)
                ->whereBetween('sales.created_at', [$ctx->from, $ctx->to]);
            if ($storeIds !== []) {
                $q->whereIn('sales.store_id', $storeIds);
            }
            if ($excludeInvalid) {
                $q->whereNotIn('sales.status', ['voided', 'cancelled', 'failed', 'draft', 'abandoned']);
            }
            if ($customerId !== '') {
                $q->where('sales.customer_id', $customerId);
            }

            return $q;
        };

        $payload = match ($type) {
            'sales-summary' => $this->salesSummary($baseSales, $ctx, $storeIds, $customerId),
            'terminal-consolidated' => $this->terminalConsolidated($baseSales),
            'item-wise' => $this->itemWise($baseSales),
            'category-wise' => $this->categoryWise($baseSales),
            'sales-channel' => $this->salesChannel($ctx, $storeIds, $excludeInvalid, $customerId),
            'tax-summary' => $this->taxSummary($baseSales),
            'shift-report' => $this->shiftReport($ctx, $storeIds),
            'returns-voids' => $this->returnsVoids($ctx, $storeIds, $customerId),
        };

        return ApiResponse::ok([
            'type' => $type,
            'from' => $ctx->from->toIso8601String(),
            'to' => $ctx->to->toIso8601String(),
            'timezone' => $ctx->timezone,
            'exclude_invalid' => $excludeInvalid,
            'customer_id' => $customerId !== '' ? $customerId : null,
            'generated_at' => now($ctx->timezone)->toIso8601String(),
            'report' => $payload,
        ]);
    }

    private function salesSummary(callable $baseSales, ReportingContext $ctx, array $storeIds, string $customerId): array
    {
        $row = $baseSales()->selectRaw(
            'count(*) as bills_count, '
            .'coalesce(sum(subtotal_paise), 0) as subtotal_paise, '
            .'coalesce(sum(discount_paise), 0) as discount_paise, '
            .'coalesce(sum(cgst_paise), 0) as cgst_paise, '
            .'coalesce(sum(sgst_paise), 0) as sgst_paise, '
            .'coalesce(sum(igst_paise), 0) as igst_paise, '
            .'coalesce(sum(cess_paise), 0) as cess_paise, '
            .'coalesce(sum(round_off_paise), 0) as round_off_paise, '
            .'coalesce(sum(total_paise), 0) as total_paise'
        )->first();

        $itemsSold = (float) $baseSales()
            ->join('sale_lines', 'sale_lines.sale_id', '=', 'sales.id')
            ->sum('sale_lines.qty');

        $returnsQ = DB::table('sale_credit_notes')
            ->join('sales', 'sales.id', '=', 'sale_credit_notes.sale_id')
            ->where('sale_credit_notes.tenant_id', $ctx->tenantId)
            ->whereBetween('sale_credit_notes.created_at', [$ctx->from, $ctx->to]);
        if ($storeIds !== []) {
            $returnsQ->whereIn('sales.store_id', $storeIds);
        }
        if ($customerId !== '') {
            $returnsQ->where('sales.customer_id', $customerId);
        }
        $returnsPaise = (int) $returnsQ->sum('sale_credit_notes.total_paise');

        $bills = (int) ($row->bills_count ?? 0);
        $grossTotal = (int) ($row->total_paise ?? 0);
        $cessPaise = (int) ($row->cess_paise ?? 0);
        $taxTotal = (int) ($row->cgst_paise ?? 0) + (int) ($row->sgst_paise ?? 0) + (int) ($row->igst_paise ?? 0) + $cessPaise;

        return [
            'bills_count' => $bills,
            'items_sold_qty' => $itemsSold,
            'subtotal_paise' => (int) ($row->subtotal_paise ?? 0),
            'discount_paise' => (int) ($row->discount_paise ?? 0),
            'tax_paise' => $taxTotal,
            'cgst_paise' => (int) ($row->cgst_paise ?? 0),
            'sgst_paise' => (int) ($row->sgst_paise ?? 0),
            'igst_paise' => (int) ($row->igst_paise ?? 0),
            'cess_paise' => $cessPaise,
            'round_off_paise' => (int) ($row->round_off_paise ?? 0),
            'gross_sales_paise' => $grossTotal,
            'returns_paise' => $returnsPaise,
            'net_sales_paise' => $grossTotal - $returnsPaise,
            'avg_ticket_paise' => $bills > 0 ? (int) round($grossTotal / $bills) : 0,
        ];
    }

    private function terminalConsolidated(callable $baseSales): array
    {
        $rows = $baseSales()
            ->join('sale_payments', 'sale_payments.sale_id', '=', 'sales.id')
            ->groupBy('sale_payments.method')
            ->orderByDesc(DB::raw('sum(sale_payments.amount_paise - sale_payments.change_paise)'))
            ->get([
                'sale_payments.method',
                DB::raw('count(*) as count'),
                DB::raw('sum(sale_payments.amount_paise - sale_payments.change_paise) as net_paise'),
            ])
            ->map(fn ($r) => [
                'method' => (string) $r->method,
                'count' => (int) $r->count,
                'amount_paise' => max(0, (int) $r->net_paise),
            ])
            ->values();

        return [
            'methods' => $rows,
            'grand_total_paise' => (int) $rows->sum('amount_paise'),
        ];
    }

    private function itemWise(callable $baseSales): array
    {
        $rows = $baseSales()
            ->join('sale_lines', 'sale_lines.sale_id', '=', 'sales.id')
            ->leftJoin('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->groupBy('sale_lines.store_item_id', 'sale_lines.description_snapshot', 'store_items.sku')
            ->orderByDesc(DB::raw('sum(sale_lines.line_total_paise)'))
            ->limit(250)
            ->get([
                'sale_lines.description_snapshot as name',
                'store_items.sku',
                DB::raw('sum(sale_lines.qty) as qty'),
                DB::raw('sum(sale_lines.line_total_paise) as total_paise'),
            ])
            ->map(fn ($r) => [
                'name' => (string) $r->name,
                'sku' => (string) ($r->sku ?? ''),
                'qty' => (float) $r->qty,
                'total_paise' => (int) $r->total_paise,
            ])
            ->values();

        return [
            'items' => $rows,
            'total_qty' => (float) $rows->sum('qty'),
            'total_paise' => (int) $rows->sum('total_paise'),
        ];
    }

    private function categoryWise(callable $baseSales): array
    {
        $rows = $baseSales()
            ->join('sale_lines', 'sale_lines.sale_id', '=', 'sales.id')
            ->leftJoin('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->leftJoin('tenant_categories', 'tenant_categories.id', '=', 'store_items.category_id')
            ->groupBy(DB::raw("coalesce(tenant_categories.name, 'Uncategorized')"))
            ->orderByDesc(DB::raw('sum(sale_lines.line_total_paise)'))
            ->get([
                DB::raw("coalesce(tenant_categories.name, 'Uncategorized') as category"),
                DB::raw('sum(sale_lines.qty) as qty'),
                DB::raw('sum(sale_lines.line_total_paise) as total_paise'),
            ])
            ->map(fn ($r) => [
                'category' => (string) $r->category,
                'qty' => (float) $r->qty,
                'total_paise' => (int) $r->total_paise,
            ])
            ->values();

        return [
            'categories' => $rows,
            'total_paise' => (int) $rows->sum('total_paise'),
        ];
    }

    private function salesChannel(ReportingContext $ctx, array $storeIds, bool $excludeInvalid, string $customerId): array
    {
        // Reconcile 100% with salesSummary by slicing the exact same `sales` ledger via left-join on `orders.channel`
        $salesQ = DB::table('sales')
            ->leftJoin('orders', 'orders.id', '=', 'sales.order_id')
            ->where('sales.tenant_id', $ctx->tenantId)
            ->whereBetween('sales.created_at', [$ctx->from, $ctx->to]);
        if ($storeIds !== []) {
            $salesQ->whereIn('sales.store_id', $storeIds);
        }
        if ($excludeInvalid) {
            $salesQ->whereNotIn('sales.status', ['voided', 'cancelled', 'failed', 'draft', 'abandoned']);
        }
        if ($customerId !== '') {
            $salesQ->where('sales.customer_id', $customerId);
        }
        $rows = $salesQ->get(['sales.order_id', 'sales.total_paise', 'orders.channel as order_channel']);

        $posCount = 0;
        $posTotal = 0;
        $kioskCount = 0;
        $kioskTotal = 0;
        $onlineCount = 0;
        $onlineTotal = 0;

        foreach ($rows as $r) {
            $amt = (int) ($r->total_paise ?? 0);
            if ($r->order_id === null) {
                $posCount++;
                $posTotal += $amt;
            } elseif (strtolower((string) ($r->order_channel ?? '')) === 'kiosk') {
                $kioskCount++;
                $kioskTotal += $amt;
            } else {
                $onlineCount++;
                $onlineTotal += $amt;
            }
        }

        $channels = [
            ['channel' => 'POS Counter', 'orders' => $posCount, 'total_paise' => $posTotal],
            ['channel' => 'Kiosk', 'orders' => $kioskCount, 'total_paise' => $kioskTotal],
            ['channel' => 'Online Store', 'orders' => $onlineCount, 'total_paise' => $onlineTotal],
        ];

        return [
            'channels' => $channels,
            'grand_total_paise' => $posTotal + $kioskTotal + $onlineTotal,
        ];
    }

    private function taxSummary(callable $baseSales): array
    {
        $rows = $baseSales()
            ->join('sale_lines', 'sale_lines.sale_id', '=', 'sales.id')
            ->groupBy('sale_lines.gst_bps', 'sale_lines.hsn_snapshot')
            ->orderBy('sale_lines.gst_bps')
            ->get([
                'sale_lines.gst_bps',
                'sale_lines.hsn_snapshot as hsn',
                DB::raw('sum(sale_lines.taxable_paise) as taxable_paise'),
                DB::raw('sum(sale_lines.cgst_paise) as cgst_paise'),
                DB::raw('sum(sale_lines.sgst_paise) as sgst_paise'),
                DB::raw('sum(sale_lines.igst_paise) as igst_paise'),
                DB::raw('coalesce(sum(sale_lines.cess_paise), 0) as cess_paise'),
            ])
            ->map(fn ($r) => [
                'rate_percent' => round(((int) $r->gst_bps) / 100, 2),
                'hsn' => (string) ($r->hsn ?? ''),
                'taxable_paise' => (int) $r->taxable_paise,
                'cgst_paise' => (int) $r->cgst_paise,
                'sgst_paise' => (int) $r->sgst_paise,
                'igst_paise' => (int) $r->igst_paise,
                'cess_paise' => (int) $r->cess_paise,
                'total_tax_paise' => (int) $r->cgst_paise + (int) $r->sgst_paise + (int) $r->igst_paise + (int) $r->cess_paise,
            ])
            ->values();

        return [
            'slabs' => $rows,
            'total_taxable_paise' => (int) $rows->sum('taxable_paise'),
            'total_cess_paise' => (int) $rows->sum('cess_paise'),
            'total_tax_paise' => (int) $rows->sum('total_tax_paise'),
        ];
    }

    private function shiftReport(ReportingContext $ctx, array $storeIds): array
    {
        $q = DB::table('shifts')->where('tenant_id', $ctx->tenantId);
        if ($storeIds !== []) {
            $q->whereIn('store_id', $storeIds);
        }
        $shift = (clone $q)->where('status', 'open')->orderByDesc('opened_at')->first()
            ?? (clone $q)->where(function ($w) use ($ctx): void {
                $w->whereBetween('opened_at', [$ctx->from, $ctx->to])
                    ->orWhereBetween('closed_at', [$ctx->from, $ctx->to]);
            })->orderByDesc('opened_at')->first();

        if (! $shift) {
            return ['report_kind' => 'NONE', 'shift' => null];
        }

        $reportKind = $shift->status === 'open' ? 'X' : 'Z';
        $saleAgg = DB::table('sales')
            ->where('shift_id', $shift->id)
            ->where('status', '!=', 'voided')
            ->selectRaw('count(*) as bills, coalesce(sum(total_paise), 0) as total_paise, coalesce(sum(discount_paise), 0) as discount_paise, coalesce(sum(cgst_paise + sgst_paise + igst_paise + coalesce(cess_paise, 0)), 0) as tax_paise, coalesce(sum(cess_paise), 0) as cess_paise')
            ->first();

        $payments = DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.shift_id', $shift->id)
            ->where('sales.status', '!=', 'voided')
            ->groupBy('sale_payments.method')
            ->get([
                'sale_payments.method',
                DB::raw('sum(sale_payments.amount_paise - sale_payments.change_paise) as amount_paise'),
            ])
            ->map(fn ($p) => ['method' => (string) $p->method, 'amount_paise' => max(0, (int) $p->amount_paise)])
            ->values();

        $cashSalesPaise = 0;
        foreach ($payments as $p) {
            if ($p['method'] === 'cash') {
                $cashSalesPaise = (int) $p['amount_paise'];
            }
        }
        $cashInPaise = 0;
        $cashOutPaise = 0;
        if (Schema::hasTable('shift_cash_movements')) {
            $cashInPaise = (int) DB::table('shift_cash_movements')
                ->where('shift_id', $shift->id)
                ->where('direction', 'in')
                ->sum('amount_paise');
            $cashOutPaise = (int) DB::table('shift_cash_movements')
                ->where('shift_id', $shift->id)
                ->where('direction', 'out')
                ->sum('amount_paise');
        }
        $cashRefundsPaise = 0;
        if (Schema::hasTable('sale_credit_notes')) {
            $shiftNotes = DB::table('sale_credit_notes as scn')
                ->join('sales as s', 's.id', '=', 'scn.sale_id')
                ->where('s.shift_id', $shift->id)
                ->get(['scn.sale_id', 'scn.total_paise']);
            if ($shiftNotes->isNotEmpty()) {
                $cashSaleIds = DB::table('sale_payments')
                    ->whereIn('sale_id', $shiftNotes->pluck('sale_id')->unique()->values()->all())
                    ->where('method', 'cash')
                    ->pluck('sale_id')
                    ->flip()
                    ->all();
                foreach ($shiftNotes as $note) {
                    if (isset($cashSaleIds[$note->sale_id])) {
                        $cashRefundsPaise += (int) $note->total_paise;
                    }
                }
            }
        }

        $openingCash = (int) ($shift->opening_cash_paise ?? 0);
        $computedExpectedCash = $openingCash + $cashSalesPaise - $cashRefundsPaise + $cashInPaise - $cashOutPaise;
        $expectedCash = (property_exists($shift, 'expected_cash_paise') && $shift->expected_cash_paise !== null)
            ? (int) $shift->expected_cash_paise
            : $computedExpectedCash;
        $actualCash = (property_exists($shift, 'actual_cash_paise') && $shift->actual_cash_paise !== null)
            ? (int) $shift->actual_cash_paise
            : null;
        $variancePaise = $actualCash !== null ? ($actualCash - $expectedCash) : null;

        return [
            'report_kind' => $reportKind,
            'shift' => [
                'id' => $shift->id,
                'status' => $shift->status,
                'opened_at' => $shift->opened_at,
                'closed_at' => $shift->closed_at ?? null,
                'opening_cash_paise' => $openingCash,
                'expected_cash_paise' => $expectedCash,
                'actual_cash_paise' => $actualCash,
                'closing_cash_paise' => $actualCash,
                'variance_paise' => $variancePaise,
                'cash_in_paise' => $cashInPaise,
                'cash_out_paise' => $cashOutPaise,
                'cash_refunds_paise' => $cashRefundsPaise,
                'bills_count' => (int) ($saleAgg->bills ?? 0),
                'total_sales_paise' => (int) ($saleAgg->total_paise ?? 0),
                'discount_paise' => (int) ($saleAgg->discount_paise ?? 0),
                'tax_paise' => (int) ($saleAgg->tax_paise ?? 0),
                'cess_paise' => (int) ($saleAgg->cess_paise ?? 0),
                'payments' => $payments,
            ],
        ];
    }

    private function returnsVoids(ReportingContext $ctx, array $storeIds, string $customerId): array
    {
        $voidQ = DB::table('sales')
            ->where('tenant_id', $ctx->tenantId)
            ->where('status', 'voided')
            ->whereBetween('updated_at', [$ctx->from, $ctx->to]);
        if ($storeIds !== []) {
            $voidQ->whereIn('store_id', $storeIds);
        }
        if ($customerId !== '') {
            $voidQ->where('customer_id', $customerId);
        }
        $voids = $voidQ->get(['id', 'number', 'total_paise', 'updated_at']);

        $retQ = DB::table('sale_credit_notes')
            ->join('sales', 'sales.id', '=', 'sale_credit_notes.sale_id')
            ->where('sale_credit_notes.tenant_id', $ctx->tenantId)
            ->whereBetween('sale_credit_notes.created_at', [$ctx->from, $ctx->to]);
        if ($storeIds !== []) {
            $retQ->whereIn('sales.store_id', $storeIds);
        }
        if ($customerId !== '') {
            $retQ->where('sales.customer_id', $customerId);
        }
        $returns = $retQ->get([
            'sale_credit_notes.id',
            'sales.number as sale_number',
            'sale_credit_notes.total_paise',
            'sale_credit_notes.reason',
            'sale_credit_notes.created_at',
        ]);

        return [
            'voids_count' => $voids->count(),
            'voids_total_paise' => (int) $voids->sum('total_paise'),
            'returns_count' => $returns->count(),
            'returns_total_paise' => (int) $returns->sum('total_paise'),
            'voids' => $voids,
            'returns' => $returns,
        ];
    }
}
