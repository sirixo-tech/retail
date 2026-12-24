<?php

namespace App\Modules\Pos\Actions;

use App\Modules\Customers\Actions\PostLoyalty;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Promotions\Services\GiftCardService;
use App\Support\AuditLog;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use RuntimeException;

class VoidSale
{
    public function __construct(private PostStock $stock, private PostLoyalty $loyalty) {}

    /**
     * @return array<string, mixed>
     */
    public function handle(string $tenantId, string $saleId, string $reason): array
    {
        return DB::transaction(function () use ($tenantId, $saleId, $reason) {
            $sale = DB::table('sales')->where('id', $saleId)->where('tenant_id', $tenantId)->lockForUpdate()->first();
            if (! $sale) {
                throw new RuntimeException('resource.not_found');
            }
            if (DB::table('sale_credit_notes')->where('sale_id', $sale->id)->exists()) {
                throw new RuntimeException('conflict.returned');
            }
            if ($sale->status !== 'completed') {
                throw new RuntimeException('conflict.void');
            }
            if ($sale->order_id) {
                throw new RuntimeException('conflict.online');
            }
            // R2-M03: Allow voiding a shiftless sale when the store explicitly has requireOpenShift = false.
            if ($sale->shift_id) {
                $shiftOpen = DB::table('shifts')->where('id', $sale->shift_id)->where('status', 'open')->exists();
                if (! $shiftOpen) {
                    throw new RuntimeException('conflict.shift_closed');
                }
            } else {
                $rawStoreSettings = DB::table('stores')->where('id', $sale->store_id)->value('settings');
                $storeSettings = is_string($rawStoreSettings)
                    ? (json_decode($rawStoreSettings, true) ?: [])
                    : (is_array($rawStoreSettings) ? $rawStoreSettings : []);
                $posSettings = is_array($storeSettings['pos'] ?? null) ? $storeSettings['pos'] : [];
                $requireOpenShift = ($posSettings['requireOpenShift'] ?? ($posSettings['require_open_shift'] ?? ($storeSettings['require_open_shift'] ?? true))) !== false;
                if ($requireOpenShift) {
                    throw new RuntimeException('conflict.shift_closed');
                }
            }

            $comboStock = app(ComboStockService::class);
            $actorId = auth()->id() ? (string) auth()->id() : null;
            $lines = DB::table('sale_lines')->where('sale_id', $sale->id)->get();
            foreach ($lines as $line) {
                if (! $line->store_item_id) {
                    continue;
                }
                // DB-23 / FLOW-19: Use withTrashed() so voids of recently soft-deleted products still restock.
                $item = StoreItem::withTrashed()->find($line->store_item_id);
                if ($item) {
                    $qty = (float) $line->qty;
                    if ($comboStock->isCombo($item)) {
                        $comboStock->restoreComponents(
                            comboItem: $item,
                            storeId: (string) $sale->store_id,
                            comboQty: $qty,
                            reason: 'void',
                            referenceType: 'sale',
                            referenceId: (string) $sale->id,
                            saleLineId: (string) $line->id,
                            actorId: $actorId,
                        );
                    } else {
                        $voidUnitCost = (isset($line->unit_cost_paise) && (int) $line->unit_cost_paise > 0)
                            ? (int) $line->unit_cost_paise
                            : ((int) ($item->cost_paise ?? 0) ?: null);
                        $this->stock->post(
                            $item,
                            $qty,
                            'void',
                            $voidUnitCost,
                            false,
                            'sale',
                            (string) $sale->id,
                            $actorId,
                        );
                        $this->restoreBatchesAndBins($tenantId, (string) $sale->store_id, (string) $line->id, (string) $item->id, $qty);
                    }
                }
            }

            if (Schema::hasTable('coupon_redemptions')) {
                $redemption = DB::table('coupon_redemptions')
                    ->where('order_id', $sale->id)
                    ->whereIn('status', ['reserved', 'applied'])
                    ->lockForUpdate()
                    ->first();
                if ($redemption) {
                    DB::table('coupon_redemptions')->where('id', $redemption->id)->delete();
                    $coupon = DB::table('coupons')->where('id', $redemption->coupon_id)->lockForUpdate()->first();
                    if ($coupon && (int) $coupon->redeemed_count > 0) {
                        DB::table('coupons')->where('id', $coupon->id)->update([
                            'redeemed_count' => max(0, (int) $coupon->redeemed_count - 1),
                            'updated_at' => now(),
                        ]);
                    }
                }
            }

            $this->loyalty->reverseSale($sale->id);

            // R2-C05: Atomically credit back any wallet tender paid on this sale.
            $walletRefundedPaise = 0;
            if (! empty($sale->customer_id) && Schema::hasTable('customer_wallets')) {
                $walletPaidPaise = (int) DB::table('sale_payments')
                    ->where('sale_id', $sale->id)
                    ->where('method', 'wallet')
                    ->get(['amount_paise', 'change_paise'])
                    ->sum(static fn ($p): int => max(0, (int) $p->amount_paise - (int) ($p->change_paise ?? 0)));
                if ($walletPaidPaise > 0) {
                    app(CustomerWalletService::class)->credit(
                        $tenantId,
                        (string) $sale->customer_id,
                        $walletPaidPaise,
                        [
                            'store_id' => $sale->store_id ? (string) $sale->store_id : null,
                            'source' => 'sale_void',
                            'reference' => (string) ($sale->number ?? $sale->id),
                            'note' => 'Voided sale refund: '.$reason,
                            'actor_user_id' => auth()->id() ? (string) auth()->id() : null,
                        ],
                    );
                    $walletRefundedPaise = $walletPaidPaise;
                }
            }

            // Pack 3: Atomically restore any Gift Card balance redeemed on this sale.
            $giftCardRestoredPaise = app(GiftCardService::class)->restoreForSaleOrOrder(
                $tenantId,
                saleId: (string) $sale->id,
                orderId: null,
                actorId: auth()->id() ? (string) auth()->id() : null,
                note: 'Voided sale gift card restore: '.$reason,
            );

            DB::table('sales')->where('id', $sale->id)->update([
                'status' => 'voided',
                'updated_at' => now(),
            ]);

            AuditLog::write(
                $tenantId,
                auth()->id() ? (string) auth()->id() : null,
                'sale.voided',
                (string) $sale->id,
                [
                    'number' => $sale->number,
                    'reason' => $reason,
                    'total_paise' => (int) ($sale->total_paise ?? 0),
                    'wallet_refunded_paise' => $walletRefundedPaise,
                ]
            );

            return [
                'id' => $sale->id,
                'number' => $sale->number,
                'status' => 'voided',
                'reason' => $reason,
                'wallet_refunded_paise' => $walletRefundedPaise,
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
