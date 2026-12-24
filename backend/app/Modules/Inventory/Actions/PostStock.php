<?php

namespace App\Modules\Inventory\Actions;

use App\Modules\Inventory\Models\StoreItem;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class PostStock
{
    public function post(
        StoreItem $item,
        float $qtyDelta,
        string $reason,
        ?int $unitCostPaise,
        bool $allowNegative = false,
        ?string $referenceType = null,
        ?string $referenceId = null,
        ?string $actorId = null,
        ?string $warehouseHubId = null,
        ?string $reasonCode = null,
        ?string $notes = null,
    ): void {
        DB::transaction(function () use ($item, $qtyDelta, $reason, $unitCostPaise, $allowNegative, $referenceType, $referenceId, $actorId, $warehouseHubId, $reasonCode, $notes): void {
            DB::table('stock_balances')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'store_id' => $item->store_id,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $balance = DB::table('stock_balances')
                ->where('store_item_id', $item->id)
                ->where('store_id', $item->store_id)
                ->lockForUpdate()
                ->first();

            $details = is_array($item->details) ? $item->details : [];
            $alwaysInStock = ! (bool) $item->track_stock
                || ! empty($details['always_in_stock'])
                || in_array(strtolower((string) ($details['type'] ?? '')), ['service', 'service product'], true);

            $storeSettingsRaw = DB::table('stores')->where('id', $item->store_id)->value('settings');
            $storeSettings = is_string($storeSettingsRaw) ? (json_decode($storeSettingsRaw, true) ?: []) : (is_array($storeSettingsRaw) ? $storeSettingsRaw : []);
            $negPolicy = trim((string) ($storeSettings['inventory']['allow_negative_stock'] ?? ''));
            if ($negPolicy === '') {
                $negPolicy = 'block';
            }

            $isSaleOrTransfer = in_array($reason, ['sale', 'transfer_out', 'org_indent_dispatch', 'purchase_return'], true);
            // Overselling is strictly forbidden on sales, outbound transfers, org indent dispatches, and purchase returns.
            $mustBlockNegative = $isSaleOrTransfer || ($negPolicy === 'block');
            $effectiveAllowNegative = $isSaleOrTransfer ? false : $allowNegative;

            if ($qtyDelta < 0 && $mustBlockNegative && ! $effectiveAllowNegative && ! $alwaysInStock) {
                $onHand = $balance ? (float) $balance->on_hand : 0.0;
                $reserved = $balance ? (float) $balance->reserved : 0.0;
                if ($onHand - $reserved + $qtyDelta < -0.0001) {
                    throw new RuntimeException('conflict.insufficient_stock');
                }
            }

            $safeRefId = ($referenceId !== null && trim($referenceId) !== '' && Str::isUuid(trim($referenceId)))
                ? trim($referenceId)
                : null;
            $effectiveNotes = $notes;
            if ($referenceId !== null && trim($referenceId) !== '' && $safeRefId === null) {
                $refTag = 'ref:'.trim($referenceId);
                $effectiveNotes = ($effectiveNotes !== null && trim($effectiveNotes) !== '')
                    ? (str_contains($effectiveNotes, $refTag) ? $effectiveNotes : $effectiveNotes.' | '.$refTag)
                    : $refTag;
            }

            $entry = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $item->tenant_id,
                'store_id' => $item->store_id,
                'store_item_id' => $item->id,
                'qty_delta' => $qtyDelta,
                'unit_cost_paise' => $unitCostPaise,
                'reason' => $reason,
                'reference_type' => $referenceType,
                'reference_id' => $safeRefId,
                'occurred_at' => now(),
                'created_at' => now(),
            ];
            if (Schema::hasColumn('stock_ledger_entries', 'actor_id')) {
                $entry['actor_id'] = ($actorId !== null && Str::isUuid($actorId)) ? $actorId : null;
                $entry['warehouse_hub_id'] = ($warehouseHubId !== null && Str::isUuid($warehouseHubId)) ? $warehouseHubId : null;
            }
            if (Schema::hasColumn('stock_ledger_entries', 'reason_code')) {
                $entry['reason_code'] = $reasonCode;
                $entry['notes'] = $effectiveNotes;
            }
            DB::table('stock_ledger_entries')->insert($entry);

            if (! $balance) {
                DB::table('stock_balances')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $item->id,
                    'store_id' => $item->store_id,
                    'on_hand' => $qtyDelta,
                    'reserved' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                return;
            }

            DB::table('stock_balances')->where('id', $balance->id)->update([
                'on_hand' => (float) $balance->on_hand + $qtyDelta,
                'updated_at' => now(),
            ]);
        });
    }

    /**
     * Atomically adjust on_hand to an exact target value inside a single lockForUpdate transaction
     * while recording the exact computed delta in stock_ledger_entries.
     */
    public function setExactQty(
        StoreItem $item,
        float $targetOnHand,
        string $reason = 'adjustment',
        ?int $unitCostPaise = null,
        ?string $referenceType = null,
        ?string $referenceId = null,
        ?string $actorId = null,
        ?string $warehouseHubId = null,
        ?string $reasonCode = null,
        ?string $notes = null,
    ): float {
        return DB::transaction(function () use ($item, $targetOnHand, $reason, $unitCostPaise, $referenceType, $referenceId, $actorId, $warehouseHubId, $reasonCode, $notes): float {
            DB::table('stock_balances')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'store_id' => $item->store_id,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $balance = DB::table('stock_balances')
                ->where('store_item_id', $item->id)
                ->where('store_id', $item->store_id)
                ->lockForUpdate()
                ->first();

            $currentOnHand = $balance ? (float) $balance->on_hand : 0.0;
            $reserved = $balance ? (float) $balance->reserved : 0.0;
            if ($targetOnHand < -0.0001 || ($targetOnHand + 0.0001) < $reserved) {
                throw new RuntimeException('conflict.insufficient_stock');
            }

            $delta = $targetOnHand - $currentOnHand;

            if ($balance && abs($delta) < 0.0001) {
                return 0.0;
            }

            $safeRefId = ($referenceId !== null && trim($referenceId) !== '' && Str::isUuid(trim($referenceId)))
                ? trim($referenceId)
                : null;
            $effectiveNotes = $notes;
            if ($referenceId !== null && trim($referenceId) !== '' && $safeRefId === null) {
                $refTag = 'ref:'.trim($referenceId);
                $effectiveNotes = ($effectiveNotes !== null && trim($effectiveNotes) !== '')
                    ? (str_contains($effectiveNotes, $refTag) ? $effectiveNotes : $effectiveNotes.' | '.$refTag)
                    : $refTag;
            }

            $entry = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $item->tenant_id,
                'store_id' => $item->store_id,
                'store_item_id' => $item->id,
                'qty_delta' => $delta,
                'unit_cost_paise' => $unitCostPaise,
                'reason' => $reason,
                'reference_type' => $referenceType,
                'reference_id' => $safeRefId,
                'occurred_at' => now(),
                'created_at' => now(),
            ];
            if (Schema::hasColumn('stock_ledger_entries', 'actor_id')) {
                $entry['actor_id'] = ($actorId !== null && Str::isUuid($actorId)) ? $actorId : null;
                $entry['warehouse_hub_id'] = ($warehouseHubId !== null && Str::isUuid($warehouseHubId)) ? $warehouseHubId : null;
            }
            if (Schema::hasColumn('stock_ledger_entries', 'reason_code')) {
                $entry['reason_code'] = $reasonCode;
                $entry['notes'] = $effectiveNotes;
            }
            DB::table('stock_ledger_entries')->insert($entry);

            if (! $balance) {
                DB::table('stock_balances')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $item->id,
                    'store_id' => $item->store_id,
                    'on_hand' => $targetOnHand,
                    'reserved' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('stock_balances')->where('id', $balance->id)->update([
                    'on_hand' => $targetOnHand,
                    'updated_at' => now(),
                ]);
            }

            return $delta;
        });
    }
}
