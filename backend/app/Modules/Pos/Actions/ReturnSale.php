<?php

namespace App\Modules\Pos\Actions;

use App\Modules\Customers\Actions\PostLoyalty;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Support\AuditLog;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class ReturnSale
{
    public function __construct(private PostStock $stock) {}

    /**
     * @param  list<array{sale_line_id: string, qty: float|int|string, condition?: string|null}>  $lines
     * @return array<string, mixed>
     */
    public function handle(string $tenantId, string $saleId, array $lines, string $reason, ?string $refundMethod = null): array
    {
        return DB::transaction(function () use ($tenantId, $saleId, $lines, $reason, $refundMethod) {
            $sale = DB::table('sales')->where('id', $saleId)->where('tenant_id', $tenantId)->lockForUpdate()->first();
            if (! $sale || $sale->status === 'voided') {
                throw new RuntimeException('resource.not_found');
            }

            // R2-H06: Aggregate requested return quantities per sale_line_id across the payload BEFORE
            // checking against remaining returnable qty so duplicate sale_line_id entries cannot over-return/double-restock.
            $requestedQtyByLine = [];
            foreach ($lines as $line) {
                $lineId = (string) ($line['sale_line_id'] ?? '');
                $qty = (float) ($line['qty'] ?? 0);
                if ($qty <= 0) {
                    throw new RuntimeException('Return quantity is more than was sold.');
                }
                $requestedQtyByLine[$lineId] = ($requestedQtyByLine[$lineId] ?? 0.0) + $qty;
            }

            $soldById = [];
            foreach ($requestedQtyByLine as $lineId => $totalRequestedQty) {
                $sold = DB::table('sale_lines')->where('id', $lineId)->where('sale_id', $sale->id)->first();
                if (! $sold) {
                    throw new RuntimeException('Unknown sale line.');
                }
                $already = (float) DB::table('sale_credit_note_lines')->where('sale_line_id', $sold->id)->sum('qty');
                if ($already + $totalRequestedQty > (float) $sold->qty + 0.0001) {
                    throw new RuntimeException('Return quantity is more than was sold.');
                }
                $soldById[$lineId] = $sold;
            }

            // F-21: Cap total credit-note refunds strictly at ($sale->total_paise - $alreadyRefundedPaise)
            // and prorate post-tax loyalty redemption / negative round-off across lines so returns never over-refund.
            $alreadyRefundedPaise = (int) DB::table('sale_credit_notes')
                ->where('sale_id', $sale->id)
                ->where('status', '!=', 'voided')
                ->sum('total_paise');
            $maxRemainingRefundable = max(0, (int) ($sale->total_paise ?? 0) - $alreadyRefundedPaise);
            $saleLinesGrossTotal = (int) DB::table('sale_lines')
                ->where('sale_id', $sale->id)
                ->sum('line_total_paise');
            $saleNetGoodsPayable = max(0, (int) ($sale->total_paise ?? 0) - (int) ($sale->shipping_paise ?? 0));
            $needsProration = $saleLinesGrossTotal > 0 && $saleNetGoodsPayable < $saleLinesGrossTotal;

            $noteLines = [];
            $total = 0;
            foreach ($lines as $line) {
                $sold = $soldById[(string) $line['sale_line_id']];
                $qty = (float) $line['qty'];
                $rawLineRefund = (int) round(((int) $sold->line_total_paise) * $qty / (float) $sold->qty);
                $refund = $needsProration
                    ? (int) round($rawLineRefund * ($saleNetGoodsPayable / $saleLinesGrossTotal))
                    : $rawLineRefund;
                $total += $refund;
                $condition = (string) ($line['condition'] ?? 'saleable');
                if (! in_array($condition, ['saleable', 'quarantined', 'damaged', 'write_off'], true)) {
                    $condition = 'saleable';
                }
                $noteLines[] = [$sold, $qty, $refund, $condition];
            }

            if ($total > $maxRemainingRefundable) {
                $excess = $total - $maxRemainingRefundable;
                for ($i = count($noteLines) - 1; $i >= 0 && $excess > 0; $i--) {
                    $deduct = min($noteLines[$i][2], $excess);
                    $noteLines[$i][2] -= $deduct;
                    $excess -= $deduct;
                }
                $total = $maxRemainingRefundable;
            }

            // DB-30: Serialize credit note sequence generation per tenant by locking the tenant row.
            DB::table('tenants')->where('id', $tenantId)->lockForUpdate()->first();
            $count = DB::table('sale_credit_notes')->where('tenant_id', $tenantId)->count() + 1;
            $noteId = (string) Str::uuid7();
            $storeSettingsRaw = DB::table('stores')->where('id', $sale->store_id)->value('settings');
            $storeSettings = is_string($storeSettingsRaw) ? (json_decode($storeSettingsRaw, true) ?: []) : [];
            $cnPrefix = trim((string) ($storeSettings['tenant']['creditNotePrefix'] ?? 'CN-'));
            if ($cnPrefix === '') {
                $cnPrefix = 'CN-';
            }
            if (! str_ends_with($cnPrefix, '-')) {
                $cnPrefix .= '-';
            }
            $noteNumber = $cnPrefix.str_pad((string) $count, 6, '0', STR_PAD_LEFT);
            while (DB::table('sale_credit_notes')->where('tenant_id', $tenantId)->where('number', $noteNumber)->exists()) {
                $count++;
                $noteNumber = $cnPrefix.str_pad((string) $count, 6, '0', STR_PAD_LEFT);
            }

            DB::table('sale_credit_notes')->insert([
                'id' => $noteId,
                'tenant_id' => $tenantId,
                'sale_id' => $sale->id,
                'number' => $noteNumber,
                'total_paise' => $total,
                'reason' => $reason,
                'status' => 'issued',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $normalizedRefundMethod = $refundMethod !== null ? strtolower(trim($refundMethod)) : null;

            // R2-C05: Credit customer wallet cleanly when refund_method is wallet or original sale paid via wallet (skip on exchange).
            $walletCreditedPaise = 0;
            if ($normalizedRefundMethod !== 'exchange' && ! empty($sale->customer_id) && $total > 0 && Schema::hasTable('customer_wallets')) {
                $creditToWalletPaise = 0;
                if (in_array($normalizedRefundMethod, ['wallet', 'store_wallet'], true)) {
                    $creditToWalletPaise = $total;
                } elseif ($normalizedRefundMethod === null || $normalizedRefundMethod === '') {
                    $walletPaidOnSale = (int) DB::table('sale_payments')
                        ->where('sale_id', $sale->id)
                        ->where('method', 'wallet')
                        ->get(['amount_paise', 'change_paise'])
                        ->sum(static fn ($p): int => max(0, (int) $p->amount_paise - (int) ($p->change_paise ?? 0)));
                    if ($walletPaidOnSale > 0) {
                        $priorWalletRefunds = Schema::hasTable('wallet_transactions')
                            ? (int) DB::table('wallet_transactions')
                                ->where('tenant_id', $tenantId)
                                ->where('customer_id', (string) $sale->customer_id)
                                ->where('direction', 'credit')
                                ->where('source', 'sale_return')
                                ->where('reference', (string) ($sale->number ?? $sale->id))
                                ->sum('amount_paise')
                            : 0;
                        $remainingWalletRefundable = max(0, $walletPaidOnSale - $priorWalletRefunds);
                        $creditToWalletPaise = min($total, $remainingWalletRefundable);
                    }
                }

                if ($creditToWalletPaise > 0) {
                    app(CustomerWalletService::class)->credit(
                        $tenantId,
                        (string) $sale->customer_id,
                        $creditToWalletPaise,
                        [
                            'store_id' => $sale->store_id ? (string) $sale->store_id : null,
                            'source' => 'sale_return',
                            'reference' => (string) ($sale->number ?? $sale->id),
                            'note' => "Credit note {$noteNumber}: {$reason}",
                            'actor_user_id' => auth()->id() ? (string) auth()->id() : null,
                        ],
                    );
                    $walletCreditedPaise = $creditToWalletPaise;
                }
            }

            $comboStock = app(ComboStockService::class);
            $returnActorId = auth()->id() ? (string) auth()->id() : null;
            foreach ($noteLines as [$sold, $qty, $refund, $condition]) {
                DB::table('sale_credit_note_lines')->insert([
                    'id' => (string) Str::uuid7(),
                    'credit_note_id' => $noteId,
                    'sale_line_id' => $sold->id,
                    'qty' => $qty,
                    'total_paise' => $refund,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                // DB-23 / FLOW-19: Include soft-deleted StoreItems so returns still restock.
                $item = StoreItem::withTrashed()->find($sold->store_item_id);
                if ($item) {
                    if ($condition === 'saleable') {
                        if ($comboStock->isCombo($item)) {
                            $comboStock->restoreComponents(
                                comboItem: $item,
                                storeId: (string) $sale->store_id,
                                comboQty: (float) $qty,
                                reason: 'return',
                                referenceType: 'sale_credit_note',
                                referenceId: $noteId,
                                saleLineId: (string) $sold->id,
                                actorId: $returnActorId,
                            );
                        } else {
                            $returnUnitCost = (isset($sold->unit_cost_paise) && (int) $sold->unit_cost_paise > 0)
                                ? (int) $sold->unit_cost_paise
                                : ((int) ($item->cost_paise ?? 0) ?: null);
                            $this->stock->post(
                                $item,
                                $qty,
                                'return',
                                $returnUnitCost,
                                false,
                                'sale_credit_note',
                                $noteId,
                                $returnActorId,
                            );
                            $this->restoreBatchesAndBins($tenantId, (string) $sale->store_id, (string) $sold->id, (string) $item->id, $qty);
                        }
                    } elseif (Schema::hasTable('stock_condition_buckets')) {
                        DB::table('stock_condition_buckets')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $tenantId,
                            'store_id' => $sale->store_id,
                            'store_item_id' => $item->id,
                            'condition' => $condition,
                            'qty' => $qty,
                            'reason' => $reason,
                            'reference_type' => 'sale_credit_note',
                            'reference_id' => $noteId,
                            'user_id' => auth()->id(),
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }
            }

            // FLOW-19: Reverse proportional earned loyalty points (clamped at 0 so returns are never blocked).
            app(PostLoyalty::class)->reverseProportional(
                (string) $sale->id,
                $total,
                (int) ($sale->total_paise ?? 0),
                "Credit note {$noteNumber}: {$reason}"
            );

            AuditLog::write($tenantId, auth()->id() ? (string) auth()->id() : null, 'sale.returned', $noteId, [
                'sale_id' => $sale->id,
                'total_paise' => $total,
                'reason' => $reason,
            ]);

            $fully = DB::table('sale_lines')->where('sale_id', $sale->id)->get()->every(function ($sold) {
                $returned = (float) DB::table('sale_credit_note_lines')->where('sale_line_id', $sold->id)->sum('qty');

                return $returned + 0.0001 >= (float) $sold->qty;
            });
            DB::table('sales')->where('id', $sale->id)->update([
                'status' => $fully ? 'returned' : 'partially_returned',
                'updated_at' => now(),
            ]);

            return [
                'id' => $noteId,
                'number' => $noteNumber,
                'total_paise' => $total,
                'sale_status' => $fully ? 'returned' : 'partially_returned',
                'wallet_credited_paise' => $walletCreditedPaise,
            ];
        });
    }

    private function restoreBatchesAndBins(string $tenantId, string $storeId, string $saleLineId, string $storeItemId, float $qty): void
    {
        if ($qty <= 0) {
            return;
        }

        if (Schema::hasTable('stock_batches')) {
            $remaining = $qty;
            if (Schema::hasTable('sale_line_batches')) {
                $allocations = DB::table('sale_line_batches')
                    ->where('sale_line_id', $saleLineId)
                    ->orderBy('created_at')
                    ->get();
                foreach ($allocations as $alloc) {
                    if ($remaining <= 0) {
                        break;
                    }
                    $restore = min($remaining, (float) $alloc->qty);
                    $batch = DB::table('stock_batches')->where('id', $alloc->batch_id)->lockForUpdate()->first();
                    if ($batch) {
                        DB::table('stock_batches')->where('id', $batch->id)->update([
                            'qty_remaining' => (float) $batch->qty_remaining + $restore,
                            'status' => $batch->status === 'depleted' ? 'active' : $batch->status,
                            'updated_at' => now(),
                        ]);
                        $remaining -= $restore;
                    }
                }
            }
            if ($remaining > 0.0001) {
                $latestBatch = DB::table('stock_batches')
                    ->where('tenant_id', $tenantId)
                    ->where('store_item_id', $storeItemId)
                    ->whereIn('status', ['active', 'depleted'])
                    ->orderByDesc('created_at')
                    ->lockForUpdate()
                    ->first();
                if ($latestBatch) {
                    DB::table('stock_batches')->where('id', $latestBatch->id)->update([
                        'qty_remaining' => (float) $latestBatch->qty_remaining + $remaining,
                        'status' => 'active',
                        'updated_at' => now(),
                    ]);
                }
            }
        }

        if (Schema::hasTable('warehouse_bin_balances')) {
            $binRow = DB::table('warehouse_bin_balances')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $storeId)
                ->where('store_item_id', $storeItemId)
                ->orderByDesc('updated_at')
                ->lockForUpdate()
                ->first();
            if ($binRow) {
                DB::table('warehouse_bin_balances')->where('id', $binRow->id)->update([
                    'qty' => (float) $binRow->qty + $qty,
                    'updated_at' => now(),
                ]);
            }
        }
    }
}
