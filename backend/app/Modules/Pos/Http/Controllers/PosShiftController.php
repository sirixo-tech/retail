<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreScope;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class PosShiftController
{
    use ResolvesStoreScope;

    private function resolveOpenShiftForStore(string $storeId, ?string $terminalId = null, bool $lock = false): ?object
    {
        $query = DB::table('shifts')
            ->where('store_id', $storeId)
            ->where('status', 'open');

        // HIGH-06: When a specific terminal/counter is requested, scope strictly to that counter
        // so Counter 2 never reads, mutates, or closes Counter 1's shift.
        if ($terminalId !== null && trim($terminalId) !== '') {
            $scoped = (clone $query)
                ->where('counter_id', trim($terminalId))
                ->orderByDesc('opened_at');
            if ($lock) {
                $scoped->lockForUpdate();
            }

            return $scoped->first();
        }

        $query->orderByDesc('opened_at');
        if ($lock) {
            $query->lockForUpdate();
        }

        return $query->first();
    }

    public function openShift(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'opening_cash_paise' => ['required', 'integer', 'min:0'],
            'terminal_id' => ['nullable', 'uuid'],
            'counter_id' => ['nullable', 'uuid'],
        ]);

        $explicitTerminalId = $data['terminal_id'] ?? $data['counter_id'] ?? null;
        $activeTerminalId = $explicitTerminalId
            ?? $request->attributes->get('token_counter_id')
            ?? ($request->hasSession() ? $request->session()->get('active_terminal_id') : null);

        // DB-15 + FLOW-18: Atomic openShift with lockForUpdate + terminal/counter scoping
        $result = DB::transaction(function () use ($model, $request, $data, $explicitTerminalId, $activeTerminalId): array {
            DB::table('stores')->where('id', $model->id)->lockForUpdate()->first();

            $counter = $activeTerminalId
                ? DB::table('counters')->where('store_id', $model->id)->where('id', $activeTerminalId)->first()
                : null;
            if (! $counter) {
                $counter = DB::table('counters')->where('store_id', $model->id)->where('code', 'C1')->first()
                    ?? DB::table('counters')->where('store_id', $model->id)->where('kind', 'pos')->orderBy('code')->first()
                    ?? DB::table('counters')->where('store_id', $model->id)->orderBy('code')->first();
            }
            $resolvedCounterId = $counter?->id ?? (is_string($explicitTerminalId) ? $explicitTerminalId : null);

            $openQuery = DB::table('shifts')
                ->where('store_id', $model->id)
                ->where('status', 'open')
                ->lockForUpdate();
            // HIGH-06: Scope open-shift uniqueness per resolved counter so multiple counters can operate concurrently.
            if ($resolvedCounterId !== null && trim((string) $resolvedCounterId) !== '') {
                $openQuery->where('counter_id', trim((string) $resolvedCounterId));
            }
            $open = $openQuery->first();
            if ($open) {
                return ['id' => $open->id, 'counter_id' => $open->counter_id ?? $resolvedCounterId, 'status' => 'open', 'created' => false];
            }

            $id = (string) Str::uuid7();
            $finalCounterId = $resolvedCounterId ?? (string) Str::uuid7();
            DB::table('shifts')->insert([
                'id' => $id,
                'tenant_id' => $model->tenant_id,
                'store_id' => $model->id,
                'counter_id' => $finalCounterId,
                'user_id' => $request->user()->id,
                'opened_at' => now(),
                'opening_cash_paise' => $data['opening_cash_paise'],
                'status' => 'open',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return ['id' => $id, 'counter_id' => $finalCounterId, 'status' => 'open', 'created' => true];
        });

        if ($result['created']) {
            ActivityLogger::record(
                tenantId: (string) $model->tenant_id,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'pos',
                action: 'shift.opened',
                entityType: 'shift',
                entityId: (string) $result['id'],
                entityLabel: 'POS Shift',
                after: [
                    'counter_id' => $result['counter_id'] ?? null,
                    'opening_cash_paise' => (int) $data['opening_cash_paise'],
                    'status' => 'open',
                ],
                request: $request,
                storeId: (string) $model->id,
            );
        }

        return ApiResponse::ok(
            ['id' => $result['id'], 'counter_id' => $result['counter_id'] ?? null, 'status' => 'open'],
            $result['created'] ? 201 : 200
        );
    }

    public function currentShift(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $terminalId = $request->query('terminal_id')
            ?: $request->query('counter_id')
            ?: $request->attributes->get('token_counter_id')
            ?: ($request->hasSession() ? $request->session()->get('active_terminal_id') : null);
        $open = $this->resolveOpenShiftForStore((string) $model->id, is_string($terminalId) ? $terminalId : null);

        return ApiResponse::ok($open ? $this->shiftSummaryPayload($open) : null);
    }

    public function closeShift(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'actual_cash_paise' => ['required', 'integer', 'min:0'],
            'terminal_id' => ['nullable', 'uuid'],
            'counter_id' => ['nullable', 'uuid'],
            'denominations' => ['nullable', 'array'],
            'denominations.*.value_paise' => ['required', 'integer', 'in:200000,50000,20000,10000,5000,2000,1000,500,200,100'],
            'denominations.*.count' => ['required', 'integer', 'min:0', 'max:10000'],
            'client_print_mode' => ['nullable', 'string', 'in:direct_local,cloud_agent'],
            'agent_id' => ['nullable', 'string', 'max:120'],
            'paper_width_mm' => ['nullable', 'integer', 'in:56,58,80,112'],
        ]);
        if (! empty($data['denominations'])) {
            $counted = 0;
            foreach ($data['denominations'] as $note) {
                $counted += (int) $note['value_paise'] * (int) $note['count'];
            }
            if ($counted !== (int) $data['actual_cash_paise']) {
                return ApiResponse::error('conflict.cash_count', 'The notes do not add up to the counted cash.', 422);
            }
        }

        $terminalId = $data['terminal_id']
            ?? $data['counter_id']
            ?? $request->attributes->get('token_counter_id')
            ?? ($request->hasSession() ? $request->session()->get('active_terminal_id') : null);

        // DB-15 + FLOW-18: Atomic closeShift with lockForUpdate
        $closed = DB::transaction(function () use ($model, $data, $terminalId): ?array {
            $open = $this->resolveOpenShiftForStore((string) $model->id, is_string($terminalId) ? $terminalId : null, true);
            if (! $open) {
                return null;
            }

            $summaryBeforeClose = $this->shiftSummaryPayload($open);
            $expected = $this->expectedCash($open);
            $closedAt = now();

            DB::table('shifts')->where('id', $open->id)->update([
                'status' => 'closed',
                'closed_at' => $closedAt,
                'expected_cash_paise' => $expected['expected_paise'],
                'actual_cash_paise' => $data['actual_cash_paise'],
                'updated_at' => $closedAt,
            ]);
            foreach ($data['denominations'] ?? [] as $note) {
                if ((int) $note['count'] === 0) {
                    continue;
                }
                DB::table('denomination_counts')->insert([
                    'id' => (string) Str::uuid7(),
                    'shift_id' => $open->id,
                    'value_paise' => (int) $note['value_paise'],
                    'count' => (int) $note['count'],
                    'created_at' => now(),
                ]);
            }

            return [
                'open' => $open,
                'summary' => $summaryBeforeClose,
                'expected' => $expected,
                'closed_at' => $closedAt,
            ];
        });

        if (! $closed) {
            return ApiResponse::error('conflict.shift_open', 'There is no open shift.', 409);
        }

        $open = $closed['open'];
        $summaryBeforeClose = $closed['summary'];
        $expected = $closed['expected'];
        $closedAt = $closed['closed_at'];

        $storeTz = $this->resolveStoreTimezone((string) $model->id, $model->timezone ?? null);
        $closePayload = [
            'id' => $open->id,
            'status' => 'closed',
            'opened_at' => ! empty($open->opened_at)
                ? Carbon::parse((string) $open->opened_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                : null,
            'closed_at' => $closedAt->copy()->utc()->toIso8601String(),
            'opening_cash_paise' => (int) $open->opening_cash_paise,
            'cash_sales_paise' => $expected['sales_paise'],
            'expected_cash_paise' => $expected['expected_paise'],
            'actual_cash_paise' => $data['actual_cash_paise'],
            'difference_paise' => $data['actual_cash_paise'] - $expected['expected_paise'],
        ];

        $closePayload['print_jobs'] = [];
        try {
            $zJobs = app(ReceiptDispatch::class)->forShiftClose(
                storeId: (string) $model->id,
                shiftPayload: array_merge($closePayload, [
                    'counter_id' => $open->counter_id ?? null,
                    'opened_at' => ! empty($open->opened_at)
                        ? Carbon::parse((string) $open->opened_at, config('app.timezone', 'UTC'))->timezone($storeTz)->format('d M Y, h:i A')
                        : '',
                    'closed_at' => $closedAt->copy()->timezone($storeTz)->format('d M Y, h:i A'),
                    'cashier_name' => $summaryBeforeClose['opened_by_name'] ?? ($request->user()?->name ?? 'Staff'),
                    'paid_in_paise' => $expected['paid_in_paise'],
                    'paid_out_paise' => $expected['paid_out_paise'],
                    'sales_this_shift_paise' => $summaryBeforeClose['sales_this_shift_paise'] ?? $expected['sales_paise'],
                    'paid_orders_count' => $summaryBeforeClose['paid_orders_count'] ?? 0,
                    'by_payment_method' => $summaryBeforeClose['by_payment_method'] ?? [],
                    'discount_paise' => $summaryBeforeClose['breakdown']['discount_paise'] ?? 0,
                    'refunds_count' => $summaryBeforeClose['breakdown']['refunds_count'] ?? 0,
                    'refunds_paise' => $summaryBeforeClose['breakdown']['refunds_paise'] ?? 0,
                ]),
                force: false,
                clientPrintMode: (string) ($data['client_print_mode'] ?? 'cloud_agent'),
                claimedByAgent: isset($data['agent_id']) && trim((string) $data['agent_id']) !== '' ? trim((string) $data['agent_id']) : null,
                paperWidthMm: isset($data['paper_width_mm']) ? (int) $data['paper_width_mm'] : null,
            );
            if ($zJobs !== []) {
                $closePayload['print_job_ids'] = array_map(fn ($j) => (string) $j->id, $zJobs);
                $closePayload['print_jobs'] = ReceiptDispatch::serializePrintJobs($zJobs);
            }
        } catch (\Throwable $e) {
            Log::warning('Shift close Z-report print dispatch failed', [
                'shift_id' => $open->id,
                'store_id' => $model->id,
                'error' => $e->getMessage(),
            ]);
        }

        $variancePaise = (int) $data['actual_cash_paise'] - (int) $expected['expected_paise'];
        ActivityLogger::record(
            tenantId: (string) $model->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'pos',
            action: 'shift.closed',
            entityType: 'shift',
            entityId: (string) $open->id,
            entityLabel: 'POS Shift',
            before: ['status' => 'open', 'opening_cash_paise' => (int) $open->opening_cash_paise],
            after: [
                'status' => 'closed',
                'expected_cash_paise' => (int) $expected['expected_paise'],
                'actual_cash_paise' => (int) $data['actual_cash_paise'],
                'variance_paise' => $variancePaise,
                'cash_sales_paise' => (int) $expected['sales_paise'],
                'paid_in_paise' => (int) $expected['paid_in_paise'],
                'paid_out_paise' => (int) $expected['paid_out_paise'],
            ],
            severity: $variancePaise !== 0 ? 'warning' : 'info',
            request: $request,
            storeId: (string) $model->id,
        );

        return ApiResponse::ok($closePayload);
    }

    public function reading(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $terminalId = $request->query('terminal_id')
            ?: $request->query('counter_id')
            ?: $request->attributes->get('token_counter_id')
            ?: ($request->hasSession() ? $request->session()->get('active_terminal_id') : null);
        $open = $this->resolveOpenShiftForStore((string) $model->id, is_string($terminalId) ? $terminalId : null);
        if (! $open) {
            return ApiResponse::error('conflict.shift_open', 'There is no open shift.', 409);
        }

        return ApiResponse::ok($this->shiftSummaryPayload($open));
    }

    public function cashMovement(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'direction' => ['required', 'in:in,out'],
            'amount_paise' => ['required', 'integer', 'min:1'],
            'reason' => ['required', 'string', 'max:160'],
            'terminal_id' => ['nullable', 'uuid'],
            'counter_id' => ['nullable', 'uuid'],
        ]);

        $terminalId = $data['terminal_id']
            ?? $data['counter_id']
            ?? $request->attributes->get('token_counter_id')
            ?? ($request->hasSession() ? $request->session()->get('active_terminal_id') : null);

        // DB-15: Atomic cashMovement with lockForUpdate on shift row to prevent drawer overdraw race
        $tx = DB::transaction(function () use ($model, $request, $data, $terminalId): array {
            $open = $this->resolveOpenShiftForStore((string) $model->id, is_string($terminalId) ? $terminalId : null, true);
            if (! $open) {
                return ['error' => 'shift_open'];
            }
            $drawer = $this->expectedCash($open);
            if ($data['direction'] === 'out' && $data['amount_paise'] > $drawer['expected_paise']) {
                return ['error' => 'cash_short'];
            }
            $id = (string) Str::uuid7();
            DB::table('shift_cash_movements')->insert([
                'id' => $id,
                'tenant_id' => $model->tenant_id,
                'shift_id' => $open->id,
                'user_id' => $request->user()->id,
                'direction' => $data['direction'],
                'amount_paise' => $data['amount_paise'],
                'reason' => $data['reason'],
                'created_at' => now(),
            ]);

            return [
                'id' => $id,
                'shift_id' => (string) $open->id,
                'expected_paise' => $this->expectedCash($open)['expected_paise'],
            ];
        });

        if (($tx['error'] ?? null) === 'shift_open') {
            return ApiResponse::error('conflict.shift_open', 'There is no open shift.', 409);
        }
        if (($tx['error'] ?? null) === 'cash_short') {
            return ApiResponse::error('conflict.cash_short', 'The drawer does not have that much cash.', 422);
        }

        ActivityLogger::record(
            tenantId: (string) $model->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'pos',
            action: $data['direction'] === 'in' ? 'shift.cash_in' : 'shift.cash_out',
            entityType: 'shift',
            entityId: (string) ($tx['shift_id'] ?? $tx['id']),
            entityLabel: ($data['direction'] === 'in' ? 'Cash In' : 'Cash Out').': '.$data['reason'],
            after: [
                'movement_id' => $tx['id'],
                'direction' => $data['direction'],
                'amount_paise' => (int) $data['amount_paise'],
                'reason' => $data['reason'],
                'expected_paise' => $tx['expected_paise'],
            ],
            severity: $data['direction'] === 'out' ? 'warning' : 'info',
            request: $request,
            storeId: (string) $model->id,
        );

        return ApiResponse::ok([
            'id' => $tx['id'],
            'expected_paise' => $tx['expected_paise'],
        ], 201);
    }

    /**
     * Scoped refunds (credit notes) for this store & shift window (FLOW-18).
     *
     * @return array{count: int, total_paise: int, cash_refunds_paise: int}
     */
    private function shiftRefundMetrics(object $open): array
    {
        if (! Schema::hasTable('sale_credit_notes')) {
            return ['count' => 0, 'total_paise' => 0, 'cash_refunds_paise' => 0];
        }

        $q = DB::table('sale_credit_notes as cn')
            ->join('sales as s', 's.id', '=', 'cn.sale_id')
            ->where('cn.tenant_id', $open->tenant_id)
            ->where('s.store_id', $open->store_id);

        if (Schema::hasColumn('sale_credit_notes', 'status')) {
            $q->where(function ($st): void {
                $st->whereNull('cn.status')->orWhere('cn.status', '!=', 'voided');
            });
        }

        $q->where(function ($w) use ($open): void {
            $w->where('s.shift_id', $open->id)
                ->orWhere(function ($window) use ($open): void {
                    $window->where('cn.created_at', '>=', $open->opened_at);
                    if (! empty($open->closed_at)) {
                        $window->where('cn.created_at', '<=', $open->closed_at);
                    }
                    // Scope window refunds to this counter's shifts (or unshifted sales) so multi-counter shifts never double-count.
                    if (! empty($open->counter_id)) {
                        $window->where(function ($counterScope) use ($open): void {
                            $counterScope->whereNull('s.shift_id')
                                ->orWhereIn('s.shift_id', function ($sub) use ($open): void {
                                    $sub->select('id')
                                        ->from('shifts')
                                        ->where('store_id', $open->store_id)
                                        ->where('counter_id', $open->counter_id);
                                });
                        });
                    }
                });
        });

        $notes = $q->get(['cn.id', 'cn.sale_id', 'cn.total_paise']);
        if ($notes->isEmpty()) {
            return ['count' => 0, 'total_paise' => 0, 'cash_refunds_paise' => 0];
        }

        $saleIds = $notes->pluck('sale_id')->unique()->values()->all();
        $cashSaleIds = DB::table('sale_payments')
            ->whereIn('sale_id', $saleIds)
            ->where('method', 'cash')
            ->pluck('sale_id')
            ->flip()
            ->all();

        $totalPaise = 0;
        $cashRefundsPaise = 0;
        foreach ($notes as $n) {
            $amt = (int) ($n->total_paise ?? 0);
            $totalPaise += $amt;
            if (isset($cashSaleIds[$n->sale_id])) {
                $cashRefundsPaise += $amt;
            }
        }

        return [
            'count' => $notes->count(),
            'total_paise' => $totalPaise,
            'cash_refunds_paise' => $cashRefundsPaise,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function shiftSummaryPayload(object $open): array
    {
        $cashier = DB::table('users')->where('id', $open->user_id)->value('name') ?: 'Staff';

        // All non-voided sales in this shift
        $sales = DB::table('sales')
            ->where('shift_id', $open->id)
            ->where('status', '!=', 'voided')
            ->get();

        $saleIds = $sales->pluck('id')->all();

        // Payment methods breakdown
        $payments = DB::table('sale_payments')
            ->whereIn('sale_id', $saleIds)
            ->get();

        $byMethodMap = [];
        $cashSalesPaise = 0;
        foreach ($payments as $p) {
            $method = strtolower($p->method ?: 'cash');
            $net = (int) $p->amount_paise - (int) ($p->change_paise ?? 0);
            if ($method === 'cash') {
                $cashSalesPaise += $net;
            }
            if (! isset($byMethodMap[$method])) {
                $byMethodMap[$method] = [
                    'method' => $method,
                    'label' => ucfirst($method),
                    'count' => 0,
                    'amount_paise' => 0,
                    'total_paise' => 0,
                ];
            }
            $byMethodMap[$method]['count']++;
            $byMethodMap[$method]['amount_paise'] += $net;
            $byMethodMap[$method]['total_paise'] += $net;
        }

        // If no cash payments recorded yet, still show Cash (0)
        if (! isset($byMethodMap['cash'])) {
            $byMethodMap['cash'] = [
                'method' => 'cash',
                'label' => 'Cash',
                'count' => 0,
                'amount_paise' => 0,
                'total_paise' => 0,
            ];
        }

        $totalSalesPaise = (int) $sales->sum('total_paise');
        $discountPaise = (int) $sales->sum('discount_paise');
        // FLOW-18: Include igst_paise + cess_paise in Z-report tax_paise
        $taxPaise = (int) $sales->sum('cgst_paise')
            + (int) $sales->sum('sgst_paise')
            + (int) $sales->sum('igst_paise')
            + (int) $sales->sum('cess_paise');

        // Cash drawer movements
        $in = (int) DB::table('shift_cash_movements')->where('shift_id', $open->id)->where('direction', 'in')->sum('amount_paise');
        $out = (int) DB::table('shift_cash_movements')->where('shift_id', $open->id)->where('direction', 'out')->sum('amount_paise');

        // Returns / Refunds scoped strictly to this store & shift window (FLOW-18)
        $refundMetrics = $this->shiftRefundMetrics($open);
        $refundsCount = $refundMetrics['count'];
        $refundsPaise = $refundMetrics['total_paise'];
        $cashRefundsPaise = $refundMetrics['cash_refunds_paise'];

        $expectedCash = (int) $open->opening_cash_paise + $cashSalesPaise + $in - $out - $cashRefundsPaise;

        // Unpaid / hold tickets for this store in the store's local calendar day (F-30)
        $storeTz = $this->resolveStoreTimezone((string) $open->store_id);
        $dayStartUtc = now($storeTz)->startOfDay()->utc();
        $dayEndUtc = now($storeTz)->endOfDay()->utc();
        $unpaidCount = Schema::hasTable('orders')
            ? DB::table('orders')->where('store_id', $open->store_id)->where('payment_status', 'unpaid')->whereBetween('created_at', [$dayStartUtc, $dayEndUtc])->count()
            : 0;
        $unpaidPaise = Schema::hasTable('orders')
            ? (int) DB::table('orders')->where('store_id', $open->store_id)->where('payment_status', 'unpaid')->whereBetween('created_at', [$dayStartUtc, $dayEndUtc])->sum('total_paise')
            : 0;

        return [
            'id' => $open->id,
            'counter_id' => $open->counter_id ?? null,
            'status' => $open->status,
            'opened_at' => ! empty($open->opened_at)
                ? Carbon::parse((string) $open->opened_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                : null,
            'opened_by_name' => $cashier,
            'opening_cash_paise' => (int) $open->opening_cash_paise,
            'sales_this_shift_paise' => $totalSalesPaise,
            'paid_orders_count' => $sales->count(),
            'unpaid_orders_count' => $unpaidCount,
            'unpaid_orders_paise' => $unpaidPaise,
            'by_payment_method' => array_values($byMethodMap),
            'breakdown' => [
                'discount_paise' => $discountPaise,
                'tax_paise' => $taxPaise,
                'service_charge_paise' => 0,
                'delivery_count' => 0,
                'delivery_paise' => 0,
                'refunds_count' => $refundsCount,
                'refunds_paise' => $refundsPaise,
            ],
            'cash_drawer' => [
                'opening_paise' => (int) $open->opening_cash_paise,
                'cash_sales_paise' => $cashSalesPaise,
                'cash_refunds_paise' => $cashRefundsPaise,
                'paid_in_paise' => $in,
                'paid_out_paise' => $out,
                'expected_paise' => $expectedCash,
            ],
            // Backwards compatibility
            'opening_paise' => (int) $open->opening_cash_paise,
            'sales_paise' => $cashSalesPaise,
            'cash_refunds_paise' => $cashRefundsPaise,
            'paid_in_paise' => $in,
            'paid_out_paise' => $out,
            'expected_paise' => $expectedCash,
        ];
    }

    /**
     * @return array{opening_paise: int, sales_paise: int, cash_refunds_paise: int, paid_in_paise: int, paid_out_paise: int, expected_paise: int}
     */
    private function expectedCash(object $open): array
    {
        $payments = DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.shift_id', $open->id)
            ->where('sales.status', '!=', 'voided')
            ->where('sale_payments.method', 'cash')
            ->get(['sale_payments.amount_paise', 'sale_payments.change_paise']);
        $sales = (int) $payments->sum(fn ($row) => (int) $row->amount_paise - (int) $row->change_paise);
        $in = (int) DB::table('shift_cash_movements')->where('shift_id', $open->id)->where('direction', 'in')->sum('amount_paise');
        $out = (int) DB::table('shift_cash_movements')->where('shift_id', $open->id)->where('direction', 'out')->sum('amount_paise');
        $cashRefunds = $this->shiftRefundMetrics($open)['cash_refunds_paise'];

        return [
            'opening_paise' => (int) $open->opening_cash_paise,
            'sales_paise' => $sales,
            'cash_refunds_paise' => $cashRefunds,
            'paid_in_paise' => $in,
            'paid_out_paise' => $out,
            'expected_paise' => (int) $open->opening_cash_paise + $sales + $in - $out - $cashRefunds,
        ];
    }

    private function resolveStoreTimezone(string $storeId, ?string $knownTimezone = null): string
    {
        $tz = trim((string) ($knownTimezone ?? ''));
        if ($tz === '' && Schema::hasColumn('stores', 'timezone')) {
            $tz = trim((string) (DB::table('stores')->where('id', $storeId)->value('timezone') ?? ''));
        }
        if ($tz === '') {
            return 'Asia/Kolkata';
        }
        try {
            new \DateTimeZone($tz);

            return $tz;
        } catch (\Throwable) {
            return 'Asia/Kolkata';
        }
    }
}
