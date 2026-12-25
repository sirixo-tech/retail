<?php

namespace App\Modules\Inventory\Actions;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Orders\Actions\CancelUnpaidOrderAction;
use App\Services\BatchManagementService;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use App\Support\TenantSettings;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class ReserveStock
{
    /** @var array<string, int> */
    private array $hours = [];

    public function __construct(private PostStock $stock) {}

    public function releaseExpired(): void
    {
        // 1. Cancel expired unpaid awaiting_payment orders (15-min default checkout window)
        //    so abandoned prepaid checkouts release stock, coupons, loyalty, and delivery slots cleanly.
        $expiredUnpaidIds = DB::table('orders')
            ->where('status', 'awaiting_payment')
            ->where('payment_status', 'unpaid')
            ->where(function ($q): void {
                if (Schema::hasColumn('orders', 'payment_expires_at')) {
                    $q->where(function ($q2): void {
                        $q2->whereNotNull('payment_expires_at')->where('payment_expires_at', '<=', now());
                    })->orWhere(function ($q2): void {
                        $q2->whereNull('payment_expires_at')->where('created_at', '<=', now()->subMinutes(15));
                    });
                } else {
                    $q->where('created_at', '<=', now()->subMinutes(15));
                }
            })
            ->orderBy('created_at')
            ->limit(100)
            ->pluck('id')
            ->all();

        if ($expiredUnpaidIds !== []) {
            $canceller = app(CancelUnpaidOrderAction::class);
            foreach ($expiredUnpaidIds as $unpaidOrderId) {
                try {
                    $canceller->execute((string) $unpaidOrderId, 'Payment session expired', 'payment_expired', true);
                } catch (\Throwable) {
                }
            }
        }

        // 2. Release expired stock reservations ONLY for awaiting_payment or unpaid failed/cancelled orders.
        // NEVER release active COD (placed/accepted/packing/...) or paid prepaid orders!
        $eligibleFilter = static function ($q): void {
            $q->whereExists(function ($sub): void {
                $sub->selectRaw('1')
                    ->from('orders')
                    ->whereColumn('orders.id', 'stock_reservations.order_id')
                    ->where(function ($oq): void {
                        $oq->where(function ($awaiting): void {
                            $awaiting->where('orders.status', 'awaiting_payment')
                                ->whereNotIn('orders.payment_status', ['captured', 'paid']);
                        })->orWhereIn('orders.status', ['cancelled', 'rejected'])
                            ->orWhere(function ($failedPay): void {
                                $failedPay->whereIn('orders.payment_status', ['failed', 'cancelled'])
                                    ->whereNotIn('orders.status', ['delivered', 'picked_up']);
                            });
                    });
            });
        };

        $candidates = DB::table('stock_reservations')
            ->where('status', 'reserved')
            ->tap($eligibleFilter)
            ->orderBy('reserved_at')
            ->limit(100)
            ->get(['id', 'store_id', 'reserved_at']);
        if ($candidates->isEmpty()) {
            return;
        }
        $hasExpired = false;
        foreach ($candidates as $candidate) {
            if ($this->isExpired($candidate)) {
                $hasExpired = true;
                break;
            }
        }
        if (! $hasExpired) {
            return;
        }

        DB::transaction(function () use ($eligibleFilter): void {
            $lockQuery = DB::table('stock_reservations')
                ->where('status', 'reserved')
                ->tap($eligibleFilter)
                ->orderBy('reserved_at')
                ->limit(100);
            if (DB::getDriverName() === 'pgsql') {
                $lockQuery->lock('for update skip locked');
            } else {
                $lockQuery->lockForUpdate();
            }
            $rows = $lockQuery->get();

            $expiredRows = [];
            foreach ($rows as $row) {
                if ($this->isExpired($row)) {
                    $expiredRows[] = $row;
                }
            }
            usort($expiredRows, static fn (object $a, object $b): int => strcmp((string) $a->store_item_id, (string) $b->store_item_id));

            foreach ($expiredRows as $row) {
                $this->decreaseReserved((string) $row->store_id, (string) $row->store_item_id, (float) $row->qty);
                DB::table('stock_reservations')->where('id', $row->id)->where('status', 'reserved')->update([
                    'status' => 'released',
                    'updated_at' => now(),
                ]);
            }
        });
    }

    public function reserve(object $order): void
    {
        $isCrossTenant = ! empty($order->fulfilling_tenant_id) && (string) $order->fulfilling_tenant_id !== (string) $order->tenant_id;
        $run = function () use ($order, $isCrossTenant): void {
            DB::transaction(function () use ($order, $isCrossTenant): void {
                $lockedOrder = DB::table('orders')->where('id', $order->id)->lockForUpdate()->first();
                if (! $lockedOrder) {
                    return;
                }

                // CRIT-11: Prepaid/already-invoiced orders already converted stock reservations into sales/ledger deductions.
                // Short-circuit idempotently so accepted -> packing never double-reserves or throws 422 insufficient stock.
                if (! empty($lockedOrder->sale_id)) {
                    return;
                }

                $heldOrConverted = DB::table('stock_reservations')
                    ->where('order_id', $order->id)
                    ->whereIn('status', ['reserved', 'converted'])
                    ->lockForUpdate()
                    ->exists();
                if ($heldOrConverted) {
                    return;
                }

                $ledgerAlreadyPosted = DB::table('stock_ledger_entries')
                    ->where('reference_type', 'order')
                    ->where('reference_id', (string) $order->id)
                    ->where('reason', 'sale')
                    ->exists();
                if ($ledgerAlreadyPosted) {
                    return;
                }

                $lines = DB::table('order_lines')->where('order_id', $order->id)->get();
                $targetStoreId = ! empty($lockedOrder->allocated_store_id) ? (string) $lockedOrder->allocated_store_id : (string) $lockedOrder->store_id;
                $reservationTenantId = $isCrossTenant ? (string) $lockedOrder->fulfilling_tenant_id : (string) $lockedOrder->tenant_id;
                $comboStock = app(ComboStockService::class);

                $effectiveLineEntries = [];
                foreach ($lines as $line) {
                    $pickResult = property_exists($line, 'pick_result') ? strtolower(trim((string) ($line->pick_result ?? ''))) : '';
                    $subDecision = property_exists($line, 'substitution_decision') ? strtolower(trim((string) ($line->substitution_decision ?? ''))) : '';
                    if (in_array($pickResult, ['unavailable', 'damaged'], true)) {
                        continue;
                    }
                    if ($pickResult === 'substituted' && $subDecision === 'removed') {
                        continue;
                    }
                    $effectiveItemId = ($pickResult === 'substituted' && $subDecision === 'accepted' && ! empty($line->substitute_item_id))
                        ? (string) $line->substitute_item_id
                        : (string) $line->store_item_id;
                    $effectiveLineEntries[] = [
                        'item_id' => $effectiveItemId,
                        'qty' => (float) $line->qty,
                    ];
                }

                $lineIds = array_values(array_unique(array_filter(array_column($effectiveLineEntries, 'item_id'))));
                $lineModels = $lineIds === []
                    ? collect()
                    : StoreItem::query()
                        ->withoutGlobalScope(TenantScope::class)
                        ->whereIn('id', $lineIds)
                        ->get()
                        ->keyBy('id');

                /** @var array<string, float> $qtyByItem */
                $qtyByItem = [];
                /** @var array<string, string> $comboSourceLabelByItem */
                $comboSourceLabelByItem = [];
                foreach ($effectiveLineEntries as $entry) {
                    $itemId = $entry['item_id'];
                    $lineQty = $entry['qty'];
                    $lineModel = $lineModels->get($itemId);
                    if ($lineModel && $comboStock->isCombo($lineModel)) {
                        $comboStoreId = ! empty($lockedOrder->is_split_order) && ! empty($lineModel->store_id)
                            ? (string) $lineModel->store_id
                            : $targetStoreId;
                        $components = $comboStock->resolveComponents($lineModel, $comboStoreId);
                        foreach ($components as $comp) {
                            $cid = (string) $comp['item']->id;
                            $qtyByItem[$cid] = ($qtyByItem[$cid] ?? 0.0) + ($lineQty * $comp['qty_per_combo']);
                            $comboSourceLabelByItem[$cid] = trim((string) ($comp['item']->name_override ?: $comp['item']->sku)).' ('.$comp['item']->sku.')';
                        }
                    } else {
                        $qtyByItem[$itemId] = ($qtyByItem[$itemId] ?? 0.0) + $lineQty;
                    }
                }
                if ($qtyByItem === []) {
                    return;
                }

                // Sort deterministically by store_item_id ascending to prevent AB/BA lock deadlocks.
                ksort($qtyByItem);

                $itemMeta = DB::table('store_items')
                    ->whereIn('id', array_keys($qtyByItem))
                    ->get(['id', 'track_stock', 'enable_batch_tracking', 'details'])
                    ->keyBy('id');
                $hasBatchesTable = Schema::hasTable('stock_batches');
                $todayDate = now()->toDateString();

                /** @var array<string, object> $balances */
                $balances = [];
                foreach ($qtyByItem as $itemId => $qty) {
                    $meta = $itemMeta->get($itemId);
                    if ($meta) {
                        $details = is_string($meta->details) ? (json_decode($meta->details, true) ?: []) : (is_array($meta->details) ? $meta->details : []);
                        $alwaysInStock = ! (bool) $meta->track_stock
                            || ! empty($details['always_in_stock'])
                            || in_array(strtolower((string) ($details['type'] ?? '')), ['service', 'service product'], true);
                        if ($alwaysInStock) {
                            unset($qtyByItem[$itemId]);

                            continue;
                        }
                    }

                    $balance = DB::table('stock_balances')
                        ->where('store_id', $targetStoreId)
                        ->where('store_item_id', $itemId)
                        ->lockForUpdate()
                        ->first();
                    $onHand = $balance ? (float) $balance->on_hand : 0.0;
                    $reserved = $balance ? (float) $balance->reserved : 0.0;
                    if (! $balance || $onHand - $reserved + 0.0001 < $qty) {
                        if (isset($comboSourceLabelByItem[$itemId])) {
                            $avail = max(0.0, $onHand - $reserved);
                            throw new RuntimeException(
                                "stock.insufficient:Insufficient stock for combo component {$comboSourceLabelByItem[$itemId]}: need {$qty}, available {$avail}."
                            );
                        }
                        throw new RuntimeException('conflict.insufficient_stock');
                    }

                    // Enforce unexpired batch sellable stock on online reservation when batches exist or batch tracking is enabled
                    if ($hasBatchesTable) {
                        $hasAnyBatchRows = DB::table('stock_batches')
                            ->where('store_item_id', $itemId)
                            ->where('qty_remaining', '>', 0)
                            ->exists();
                        if ($hasAnyBatchRows || ! empty($meta?->enable_batch_tracking)) {
                            $hasRecalled = DB::table('stock_batches')
                                ->where('store_item_id', $itemId)
                                ->where('status', 'recalled')
                                ->where('qty_remaining', '>', 0)
                                ->exists();
                            $sellableBatchQty = (float) DB::table('stock_batches')
                                ->where('store_item_id', $itemId)
                                ->where('status', 'active')
                                ->where('qty_remaining', '>', 0)
                                ->where(function ($q) use ($todayDate): void {
                                    $q->whereNull('expiry_date')
                                        ->orWhere('expiry_date', '>=', $todayDate);
                                })
                                ->sum('qty_remaining');
                            if ($hasAnyBatchRows && ($sellableBatchQty - $reserved + 0.0001 < $qty)) {
                                if ($sellableBatchQty <= 0.0001 && $hasRecalled) {
                                    throw new RuntimeException('batch.recalled');
                                }
                                $hasExpired = DB::table('stock_batches')
                                    ->where('store_item_id', $itemId)
                                    ->where('qty_remaining', '>', 0)
                                    ->where(function ($q) use ($todayDate): void {
                                        $q->where('status', 'expired')
                                            ->orWhere(function ($sub) use ($todayDate): void {
                                                $sub->where('status', 'active')
                                                    ->whereNotNull('expiry_date')
                                                    ->where('expiry_date', '<', $todayDate);
                                            });
                                    })
                                    ->exists();
                                if ($hasExpired) {
                                    throw new RuntimeException('conflict.expired_batch_only');
                                }
                                throw new RuntimeException('conflict.insufficient_stock');
                            }
                        }
                    }

                    $balances[$itemId] = $balance;
                }

                foreach ($qtyByItem as $itemId => $qty) {
                    $balance = $balances[$itemId];
                    DB::table('stock_balances')->where('id', $balance->id)->update([
                        'reserved' => (float) $balance->reserved + $qty,
                        'updated_at' => now(),
                    ]);
                    DB::table('stock_reservations')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $reservationTenantId,
                        'store_id' => $targetStoreId,
                        'store_item_id' => $itemId,
                        'order_id' => $order->id,
                        'qty' => $qty,
                        'status' => 'reserved',
                        'reserved_at' => now(),
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            });
        };

        if ($isCrossTenant) {
            app(TenantContext::class)->withoutTenantScope($run);
        } else {
            $run();
        }
    }

    public function release(string $orderId): void
    {
        app(TenantContext::class)->withoutTenantScope(function () use ($orderId): void {
            DB::transaction(function () use ($orderId): void {
                $rows = DB::table('stock_reservations')
                    ->where('order_id', $orderId)
                    ->where('status', 'reserved')
                    ->orderBy('store_item_id')
                    ->lockForUpdate()
                    ->get();
                foreach ($rows as $row) {
                    $this->decreaseReserved((string) $row->store_id, (string) $row->store_item_id, (float) $row->qty);
                    DB::table('stock_reservations')->where('id', $row->id)->where('status', 'reserved')->update([
                        'status' => 'released',
                        'updated_at' => now(),
                    ]);
                }
            });
        });
    }

    public function convert(object $order): void
    {
        $isCrossTenant = ! empty($order->fulfilling_tenant_id) && (string) $order->fulfilling_tenant_id !== (string) $order->tenant_id;
        $run = function () use ($order, $isCrossTenant): void {
            DB::transaction(function () use ($order, $isCrossTenant): void {
                DB::table('orders')->where('id', $order->id)->lockForUpdate()->first();

                // Idempotency guard: if already converted or sale ledger entry already posted for this order, skip.
                $alreadyConverted = DB::table('stock_reservations')
                    ->where('order_id', $order->id)
                    ->where('status', 'converted')
                    ->exists();
                $ledgerPosted = DB::table('stock_ledger_entries')
                    ->where('reference_type', 'order')
                    ->where('reference_id', (string) $order->id)
                    ->where('reason', 'sale')
                    ->exists();
                if ($alreadyConverted || $ledgerPosted) {
                    return;
                }

                $rows = DB::table('stock_reservations')
                    ->where('order_id', $order->id)
                    ->where('status', 'reserved')
                    ->orderBy('store_item_id')
                    ->lockForUpdate()
                    ->get();

                $targetStoreId = ! empty($order->allocated_store_id) ? (string) $order->allocated_store_id : (string) $order->store_id;
                $comboStock = app(ComboStockService::class);
                $lines = DB::table('order_lines')->where('order_id', $order->id)->get();

                $effectiveLines = [];
                foreach ($lines as $line) {
                    $pickResult = property_exists($line, 'pick_result') ? strtolower(trim((string) ($line->pick_result ?? ''))) : '';
                    $subDecision = property_exists($line, 'substitution_decision') ? strtolower(trim((string) ($line->substitution_decision ?? ''))) : '';
                    if (in_array($pickResult, ['unavailable', 'damaged'], true)) {
                        continue;
                    }
                    if ($pickResult === 'substituted' && $subDecision === 'removed') {
                        continue;
                    }
                    $effectiveItemId = ($pickResult === 'substituted' && $subDecision === 'accepted' && ! empty($line->substitute_item_id))
                        ? (string) $line->substitute_item_id
                        : (string) $line->store_item_id;
                    $effectiveLines[] = [
                        'item_id' => $effectiveItemId,
                        'qty' => (float) $line->qty,
                    ];
                }

                $lineIds = array_values(array_unique(array_filter(array_column($effectiveLines, 'item_id'))));
                $lineModels = $lineIds === []
                    ? collect()
                    : StoreItem::withTrashed()
                        ->withoutGlobalScope(TenantScope::class)
                        ->whereIn('id', $lineIds)
                        ->get()
                        ->keyBy('id');

                /** @var array<string, float> $needed */
                $needed = [];
                /** @var array<string, string> $comboNotesByItem */
                $comboNotesByItem = [];
                foreach ($effectiveLines as $entry) {
                    $itemId = $entry['item_id'];
                    $lineQty = $entry['qty'];
                    $lineModel = $lineModels->get($itemId);
                    if ($lineModel && $comboStock->isCombo($lineModel)) {
                        // B-CRIT-14: Resolve split-order combo components against the line's own fulfilling store_id.
                        $comboStoreId = ! empty($lineModel->store_id) ? (string) $lineModel->store_id : $targetStoreId;
                        $components = $comboStock->resolveComponents($lineModel, $comboStoreId, withTrashed: true);
                        $comboSku = (string) ($lineModel->sku ?: $lineModel->id);
                        foreach ($components as $comp) {
                            $cid = (string) $comp['item']->id;
                            $needed[$cid] = ($needed[$cid] ?? 0.0) + ($lineQty * $comp['qty_per_combo']);
                            $comboNotesByItem[$cid] = "Combo component deduction for {$comboSku}";
                        }
                    } else {
                        $needed[$itemId] = ($needed[$itemId] ?? 0.0) + $lineQty;
                    }
                }
                ksort($needed);

                $hasBatchesTable = Schema::hasTable('stock_batches');
                $hasSaleLineBatchesTable = Schema::hasTable('sale_line_batches');
                $batchService = app(BatchManagementService::class);
                $rawPickRule = strtoupper(trim((string) (TenantSettings::forTenant((string) $order->tenant_id)['pick_rule'] ?? 'FEFO')));
                $pickStrategy = in_array($rawPickRule, ['FEFO', 'FIFO'], true) ? $rawPickRule : 'FEFO';

                $orderSaleId = DB::table('sales')->where('order_id', $order->id)->value('id');
                $saleLinesByItemId = $orderSaleId
                    ? DB::table('sale_lines')
                        ->where('sale_id', $orderSaleId)
                        ->whereNotNull('store_item_id')
                        ->get(['id', 'store_item_id', 'qty'])
                        ->groupBy('store_item_id')
                    : collect();

                $recordSaleLineBatches = function (string $itemId, array $allocated) use ($saleLinesByItemId, $hasSaleLineBatchesTable): void {
                    if ($allocated === [] || ! $hasSaleLineBatchesTable) {
                        return;
                    }
                    $matchingLines = $saleLinesByItemId->get($itemId);
                    if (! $matchingLines || $matchingLines->isEmpty()) {
                        return;
                    }
                    $primaryLine = $matchingLines->first();
                    $primaryLineId = (string) $primaryLine->id;
                    foreach ($allocated as $batch) {
                        DB::table('sale_line_batches')->insert([
                            'id' => (string) Str::uuid7(),
                            'sale_line_id' => $primaryLineId,
                            'batch_id' => $batch['batch_id'],
                            'qty' => $batch['qty'],
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                    $first = $allocated[0];
                    $lineUpdate = [];
                    if (Schema::hasColumn('sale_lines', 'batch_number') && ! empty($first['batch_number'])) {
                        $lineUpdate['batch_number'] = (string) $first['batch_number'];
                    }
                    if (Schema::hasColumn('sale_lines', 'expires_on') && ! empty($first['expiry_date'])) {
                        $lineUpdate['expires_on'] = (string) $first['expiry_date'];
                    }
                    if ($lineUpdate !== []) {
                        DB::table('sale_lines')->where('id', $primaryLineId)->update($lineUpdate);
                    }
                };

                /** @var array<string, float> $covered */
                $covered = [];
                foreach ($rows as $row) {
                    $qty = (float) $row->qty;
                    $this->decreaseReserved((string) $row->store_id, (string) $row->store_item_id, $qty);
                    $item = $isCrossTenant
                        ? StoreItem::withTrashed()->withoutGlobalScope(TenantScope::class)->find($row->store_item_id)
                        : StoreItem::withTrashed()->find($row->store_item_id);
                    if (! $item) {
                        throw new RuntimeException('conflict.insufficient_stock');
                    }
                    $itemDetails = is_array($item->details) ? $item->details : [];
                    if ($hasBatchesTable && (! empty($item->enable_batch_tracking) || ! empty($itemDetails['track_expiry']) || $batchService->hasBatchesForItem((string) $item->id))) {
                        $allocated = $batchService->allocateBatch($item, $qty, $pickStrategy);
                        $recordSaleLineBatches((string) $item->id, $allocated);
                    }
                    $unitCost = (int) ($item->cost_paise ?? 0);
                    $comboNote = $comboNotesByItem[(string) $row->store_item_id] ?? null;
                    $this->stock->post(
                        $item,
                        -1 * $qty,
                        'sale',
                        $unitCost > 0 ? $unitCost : null,
                        false,
                        'order',
                        (string) $order->id,
                        null,
                        null,
                        $comboNote !== null ? 'combo_deduction' : null,
                        $comboNote,
                    );
                    DB::table('stock_reservations')->where('id', $row->id)->update([
                        'status' => 'converted',
                        'updated_at' => now(),
                    ]);
                    $covered[(string) $row->store_item_id] = ($covered[(string) $row->store_item_id] ?? 0) + $qty;
                }

                foreach ($needed as $itemId => $qty) {
                    $rest = $qty - ($covered[$itemId] ?? 0);
                    if ($rest <= 0.0001) {
                        continue;
                    }
                    $item = $isCrossTenant
                        ? StoreItem::withTrashed()->withoutGlobalScope(TenantScope::class)->find($itemId)
                        : StoreItem::withTrashed()->find($itemId);
                    if (! $item) {
                        throw new RuntimeException('conflict.insufficient_stock');
                    }
                    if (! (bool) $item->track_stock) {
                        continue;
                    }
                    $itemDetails = is_array($item->details) ? $item->details : [];
                    if ($hasBatchesTable && (! empty($item->enable_batch_tracking) || ! empty($itemDetails['track_expiry']) || $batchService->hasBatchesForItem((string) $item->id))) {
                        $allocated = $batchService->allocateBatch($item, $rest, $pickStrategy);
                        $recordSaleLineBatches((string) $item->id, $allocated);
                    }
                    $unitCost = (int) ($item->cost_paise ?? 0);
                    $comboNote = $comboNotesByItem[$itemId] ?? null;
                    $this->stock->post(
                        $item,
                        -1 * $rest,
                        'sale',
                        $unitCost > 0 ? $unitCost : null,
                        false,
                        'order',
                        (string) $order->id,
                        null,
                        null,
                        $comboNote !== null ? 'combo_deduction' : null,
                        $comboNote,
                    );
                }
            });
        };

        if ($isCrossTenant) {
            app(TenantContext::class)->withoutTenantScope($run);
        } else {
            $run();
        }
    }

    private function isExpired(object $row): bool
    {
        return Carbon::parse($row->reserved_at)->lte(now()->subMinutes($this->ttlMinutesFor($row->store_id)));
    }

    private function ttlMinutesFor(string $storeId): int
    {
        if (isset($this->hours[$storeId])) {
            return $this->hours[$storeId];
        }
        $store = DB::table('stores')->where('id', $storeId)->first(['settings', 'tenant_id']);
        $decoded = is_string($store?->settings) ? json_decode($store->settings, true) : (array) ($store?->settings ?? []);

        // 1. Per-store custom TTL minutes (highest priority)
        $ttlMin = (int) ($decoded['reservation_ttl_minutes'] ?? 0);
        if ($ttlMin > 0) {
            return $this->hours[$storeId] = $ttlMin;
        }

        // 2. Tenant default reservation_ttl_minutes or profile.reservation_expiry (minutes)
        if ($store?->tenant_id) {
            $tSettings = DB::table('tenants')->where('id', $store->tenant_id)->value('settings');
            $tDecoded = is_string($tSettings) ? json_decode($tSettings, true) : (array) $tSettings;
            $tMin = (int) (
                $tDecoded['reservation_ttl_minutes']
                ?? $tDecoded['profile']['reservation_ttl_minutes']
                ?? $tDecoded['profile']['reservation_expiry']
                ?? 0
            );
            if ($tMin > 0) {
                return $this->hours[$storeId] = $tMin;
            }
        }

        // 3. Legacy reservation_hours fallback (default 15 minutes for quick-commerce safety if unset)
        $hours = (int) ($decoded['reservation_hours'] ?? 0);
        $this->hours[$storeId] = $hours > 0 ? ($hours * 60) : 15;

        return $this->hours[$storeId];
    }

    private function decreaseReserved(string $storeId, string $itemId, float $qty): void
    {
        $balance = DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->where('store_item_id', $itemId)
            ->lockForUpdate()
            ->first();
        if (! $balance) {
            return;
        }
        $next = (float) $balance->reserved - $qty;
        if ($next < 0) {
            $next = 0;
        }
        DB::table('stock_balances')->where('id', $balance->id)->update([
            'reserved' => $next,
            'updated_at' => now(),
        ]);
    }
}
