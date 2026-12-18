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
                        })->orWhereIn('orders.status', ['cancelled', 'rejected', 'failed'])
                            ->orWhere(function ($failedPay): void {
                                $failedPay->whereIn('orders.payment_status', ['failed', 'cancelled'])
                                    ->whereNotIn('orders.status', ['delivered', 'completed']);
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
                DB::table('orders')->where('id', $order->id)->lockForUpdate()->first();

                $held = DB::table('stock_reservations')
                    ->where('order_id', $order->id)
                    ->where('status', 'reserved')
                    ->lockForUpdate()
                    ->exists();
                if ($held) {
                    return;
                }

                $lines = DB::table('order_lines')->where('order_id', $order->id)->get();
                $targetStoreId = ! empty($order->allocated_store_id) ? (string) $order->allocated_store_id : (string) $order->store_id;
                $reservationTenantId = $isCrossTenant ? (string) $order->fulfilling_tenant_id : (string) $order->tenant_id;
                $comboStock = app(ComboStockService::class);

                $lineIds = $lines->pluck('store_item_id')->filter()->unique()->values()->all();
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
                foreach ($lines as $line) {
                    $itemId = (string) $line->store_item_id;
                    $lineQty = (float) $line->qty;
                    $lineModel = $lineModels->get($itemId);
                    if ($lineModel && $comboStock->isCombo($lineModel)) {
                        $components = $comboStock->resolveComponents($lineModel, $targetStoreId);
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
                    ->get(['id', 'track_stock', 'details'])
                    ->keyBy('id');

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
                $lineIds = $lines->pluck('store_item_id')->filter()->unique()->values()->all();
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
                foreach ($lines as $line) {
                    $itemId = (string) $line->store_item_id;
                    $lineQty = (float) $line->qty;
                    $lineModel = $lineModels->get($itemId);
                    if ($lineModel && $comboStock->isCombo($lineModel)) {
                        $components = $comboStock->resolveComponents($lineModel, $targetStoreId, withTrashed: true);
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
                $rawPickRule = strtoupper(trim((string) (TenantSettings::forTenant((string) $order->tenant_id)['pick_rule'] ?? '')));
                $pickStrategy = in_array($rawPickRule, ['FEFO', 'FIFO'], true) ? $rawPickRule : 'FEFO';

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
                    if ($hasBatchesTable && (! empty($item->enable_batch_tracking) || ! empty($itemDetails['track_expiry']))) {
                        app(BatchManagementService::class)->allocateBatch($item, $qty, $pickStrategy);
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
                    if ($hasBatchesTable && (! empty($item->enable_batch_tracking) || ! empty($itemDetails['track_expiry']))) {
                        app(BatchManagementService::class)->allocateBatch($item, $rest, $pickStrategy);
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
