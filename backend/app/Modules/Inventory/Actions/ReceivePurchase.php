<?php

namespace App\Modules\Inventory\Actions;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Inventory\Support\PurchaseLifecycleStateMachine;
use App\Modules\Tenancy\Models\Store;
use App\Services\BatchManagementService;
use App\Support\ActivityLogger;
use App\Support\AuditLog;
use App\Support\TenantSettings;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class ReceivePurchase
{
    public function __construct(private PostStock $stock) {}

    /**
     * @param  list<array{store_item_id: string, qty: float|int|string, cost_paise: int}>  $lines
     * @return array<string, mixed>
     */
    public function createAndReceive(Store $store, string $supplierName, array $lines, bool $updateItemCosts = true): array
    {
        return DB::transaction(function () use ($store, $supplierName, $lines, $updateItemCosts) {
            $supplierId = (string) Str::uuid7();
            DB::table('suppliers')->insert([
                'id' => $supplierId,
                'tenant_id' => $store->tenant_id,
                'name' => $supplierName,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $this->receiveExisting($store, $supplierId, $lines, $updateItemCosts);
        });
    }

    /**
     * @param  list<array{store_item_id: string, qty: float|int|string, cost_paise: int}>  $lines
     * @return array<string, mixed>
     */
    public function receiveExisting(Store $store, string $supplierId, array $lines, bool $updateItemCosts = true): array
    {
        return DB::transaction(function () use ($store, $supplierId, $lines, $updateItemCosts): array {
            $supplier = DB::table('suppliers')->where('id', $supplierId)->where('tenant_id', $store->tenant_id)->first();
            if (! $supplier) {
                throw new RuntimeException('resource.not_found');
            }

            $count = DB::table('purchase_orders')->where('tenant_id', $store->tenant_id)->count() + 1;
            $orderId = (string) Str::uuid7();
            $receiptId = (string) Str::uuid7();
            $payable = 0;

            $poNumber = 'PO-'.str_pad((string) $count, 6, '0', STR_PAD_LEFT);
            $poInsert = [
                'id' => $orderId,
                'tenant_id' => $store->tenant_id,
                'supplier_id' => $supplierId,
                'store_id' => $store->id,
                'number' => $poNumber,
                'status' => 'received',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('purchase_orders', 'lifecycle_stage')) {
                $poInsert['lifecycle_stage'] = 'payment_clearance';
            }
            DB::table('purchase_orders')->insert($poInsert);

            $grnRow = [
                'id' => $receiptId,
                'tenant_id' => $store->tenant_id,
                'purchase_order_id' => $orderId,
                'store_id' => $store->id,
                'status' => 'posted',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            DB::table('goods_receipts')->insert($grnRow);

            $actorId = auth()->id() ? (string) auth()->id() : null;
            $hasBatchesTable = Schema::hasTable('stock_batches');

            foreach ($lines as $line) {
                $item = StoreItem::query()->where('store_id', $store->id)->find($line['store_item_id']);
                if (! $item) {
                    throw new RuntimeException('Unknown item.');
                }
                $qty = (float) $line['qty'];
                $cost = (int) $line['cost_paise'];
                if ($qty <= 0 || $cost < 0) {
                    throw new RuntimeException('Quantity and cost must be valid.');
                }
                $payable += (int) round($qty * $cost);
                DB::table('purchase_order_lines')->insert([
                    'id' => (string) Str::uuid7(),
                    'purchase_order_id' => $orderId,
                    'store_item_id' => $item->id,
                    'qty' => $qty,
                    'cost_paise' => $cost,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                $mfgDate = ! empty($line['manufacturing_date'])
                    ? (string) $line['manufacturing_date']
                    : (! empty($line['mfg_date']) ? (string) $line['mfg_date'] : null);
                $expiresOn = ! empty($line['expires_on'])
                    ? (string) $line['expires_on']
                    : (! empty($line['expiry_date']) ? (string) $line['expiry_date'] : null);
                if ($expiresOn === null && $mfgDate !== null) {
                    $expiresOn = BatchManagementService::computeExpiryDate(
                        $mfgDate,
                        $item->shelf_life_value ?? null,
                        $item->shelf_life_unit ?? null,
                    );
                }

                $grnLineInsert = [
                    'id' => (string) Str::uuid7(),
                    'goods_receipt_id' => $receiptId,
                    'store_item_id' => $item->id,
                    'qty' => $qty,
                    'cost_paise' => $cost,
                    'expires_on' => $expiresOn,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('goods_receipt_lines', 'manufacturing_date')) {
                    $grnLineInsert['manufacturing_date'] = $mfgDate;
                }
                if (Schema::hasColumn('goods_receipt_lines', 'batch_number') && ! empty($line['batch_number'])) {
                    $grnLineInsert['batch_number'] = trim((string) $line['batch_number']);
                }
                DB::table('goods_receipt_lines')->insert($grnLineInsert);

                $prevOnHand = max(0.0, (float) (DB::table('stock_balances')->where('store_item_id', $item->id)->where('store_id', $store->id)->value('on_hand') ?? 0));
                $this->stock->post($item, $qty, 'receipt', $cost, false, 'goods_receipt', $receiptId, $actorId);
                if ($updateItemCosts) {
                    $this->updateWeightedAverageCost($item, $prevOnHand, $qty, $cost);
                }

                if ($hasBatchesTable) {
                    $this->upsertStockBatch(
                        (string) $store->tenant_id,
                        (string) $item->id,
                        $supplierId,
                        $orderId,
                        $receiptId,
                        $qty,
                        $cost,
                        trim((string) ($line['batch_number'] ?? '')),
                        $expiresOn,
                        now(),
                        $mfgDate,
                    );
                }
            }

            if (Schema::hasColumn('purchase_orders', 'total_paise')) {
                DB::table('purchase_orders')->where('id', $orderId)->update([
                    'total_paise' => $payable,
                    'due_paise' => $payable,
                    'updated_at' => now(),
                ]);
            }

            DB::table('supplier_ledger_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'supplier_id' => $supplierId,
                'direction' => 'credit',
                'amount_paise' => $payable,
                'reference_type' => 'goods_receipt',
                'reference_id' => $receiptId,
                'created_at' => now(),
            ]);

            ActivityLogger::record(
                tenantId: (string) $store->tenant_id,
                actorId: $actorId,
                module: 'purchases',
                action: 'purchase.received',
                entityType: 'purchase_order',
                entityId: $orderId,
                entityLabel: $poNumber,
                after: [
                    'number' => $poNumber,
                    'status' => 'received',
                    'lifecycle_stage' => 'payment_clearance',
                    'supplier_id' => $supplierId,
                    'payable_paise' => $payable,
                    'lines_count' => count($lines),
                ],
                storeId: (string) $store->id,
            );

            return [
                'purchase_order_id' => $orderId,
                'number' => $poNumber,
                'supplier_id' => $supplierId,
                'payable_paise' => $payable,
            ];
        });
    }

    /**
    /**
     * @param  list<array{store_item_id: string, qty: float|int}>|null  $multipleLines
     * @return array<string, mixed>
     */
    public function transfer(Store $from, string $toStoreId, string $storeItemId, float $qty, bool $autoReceive = false, ?array $multipleLines = null): array
    {
        $itemsToTransfer = $multipleLines ?? [['store_item_id' => $storeItemId, 'qty' => $qty]];
        if (empty($itemsToTransfer)) {
            throw new RuntimeException('Quantity must be positive.');
        }

        $to = Store::query()->where('id', $toStoreId)->where('tenant_id', $from->tenant_id)->first();
        if (! $to || $to->id === $from->id) {
            throw new RuntimeException('resource.not_found');
        }

        return DB::transaction(function () use ($from, $to, $itemsToTransfer, $autoReceive) {
            $transferId = (string) Str::uuid7();
            $count = DB::table('stock_transfers')->where('tenant_id', $from->tenant_id)->count() + 1;
            $transferNumber = 'TR-'.str_pad((string) $count, 5, '0', STR_PAD_LEFT);
            $status = $autoReceive ? 'received' : 'in_transit';

            $actorId = auth()->id() ? (string) auth()->id() : null;
            $toSettings = is_array($to->settings) ? $to->settings : [];
            $fromSettings = is_array($from->settings) ? $from->settings : [];
            $autoApproved = (bool) (
                ($to->auto_approve_transfers ?? false)
                || ($toSettings['warehouse']['auto_approve_transfers'] ?? false)
                || ($toSettings['auto_approve_transfers'] ?? false)
                || ($from->auto_approve_transfers ?? false)
                || ($fromSettings['warehouse']['auto_approve_transfers'] ?? false)
                || ($fromSettings['auto_approve_transfers'] ?? false)
            );

            $transferRow = [
                'id' => $transferId,
                'tenant_id' => $from->tenant_id,
                'from_store_id' => $from->id,
                'to_store_id' => $to->id,
                'transfer_number' => $transferNumber,
                'status' => $status,
                'dispatched_at' => now(),
                'received_at' => $autoReceive ? now() : null,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if ($autoApproved && Schema::hasColumn('stock_transfers', 'approved_at')) {
                $transferRow['approved_at'] = now();
                if (Schema::hasColumn('stock_transfers', 'approved_by')) {
                    $transferRow['approved_by'] = $actorId;
                }
            }
            DB::table('stock_transfers')->insert($transferRow);

            $provisioner = app(OpeningStockService::class);
            $hasDispatchedQtyCol = Schema::hasColumn('stock_transfer_lines', 'dispatched_qty');
            $hasBatchAllocsCol = Schema::hasColumn('stock_transfer_lines', 'batch_allocations_json');
            $hasBatchesTable = Schema::hasTable('stock_batches');
            $todayDate = now()->toDateString();

            foreach ($itemsToTransfer as $line) {
                $transferQty = (float) $line['qty'];
                if ($transferQty <= 0) {
                    continue;
                }
                $source = StoreItem::query()->where('store_id', $from->id)->find($line['store_item_id']);
                if (! $source) {
                    throw new RuntimeException('resource.not_found');
                }

                // Provision full destination StoreItem (metadata + active prices + store-scoped barcodes) (TRF-06)
                $destination = $provisioner->resolveOrProvisionItem($to, $source);

                // Carry over unexpired FEFO stock_batches from source to destination (matching Quick Restock & Staged Transfers)
                $batchAllocations = [];
                if ($hasBatchesTable) {
                    $sourceBatches = DB::table('stock_batches')
                        ->where('tenant_id', $from->tenant_id)
                        ->where('store_item_id', $source->id)
                        ->where('status', 'active')
                        ->where('qty_remaining', '>', 0)
                        ->where(function ($q) use ($todayDate): void {
                            $q->whereNull('expiry_date')->orWhere('expiry_date', '>=', $todayDate);
                        })
                        ->orderByRaw('expiry_date ASC NULLS LAST, created_at ASC')
                        ->lockForUpdate()
                        ->get();

                    $remainingToMove = $transferQty;
                    foreach ($sourceBatches as $srcBatch) {
                        if ($remainingToMove <= 0.0001) {
                            break;
                        }
                        $srcRem = (float) $srcBatch->qty_remaining;
                        $take = min($srcRem, $remainingToMove);
                        if ($take <= 0.0001) {
                            continue;
                        }

                        $nextSrcRem = max(0.0, $srcRem - $take);
                        $srcUpd = [
                            'qty_remaining' => $nextSrcRem <= 0.0001 ? 0.0 : $nextSrcRem,
                            'updated_at' => now(),
                        ];
                        if ($nextSrcRem <= 0.0001) {
                            $srcUpd['status'] = 'depleted';
                        }
                        DB::table('stock_batches')->where('id', $srcBatch->id)->update($srcUpd);

                        $bNum = (string) $srcBatch->batch_number;
                        if ($autoReceive) {
                            BatchManagementService::upsertBatch(
                                tenantId: (string) $to->tenant_id,
                                storeItemId: (string) $destination->id,
                                batchNumber: $bNum,
                                qty: $take,
                                manufacturingDate: $srcBatch->manufacturing_date ?? null,
                                expiryDate: $srcBatch->expiry_date ?? null,
                                costPaise: (int) ($srcBatch->cost_paise ?? $source->cost_paise ?? 0),
                                supplierId: $srcBatch->supplier_id ?? null,
                            );
                        }

                        $batchAllocations[] = [
                            'batch_id' => (string) $srcBatch->id,
                            'batch_number' => $bNum,
                            'qty' => $take,
                            'expiry_date' => $srcBatch->expiry_date ?? null,
                            'manufacturing_date' => $srcBatch->manufacturing_date ?? null,
                            'cost_paise' => (int) ($srcBatch->cost_paise ?? $source->cost_paise ?? 0),
                        ];
                        $remainingToMove -= $take;
                    }
                }

                $lineInsert = [
                    'id' => (string) Str::uuid7(),
                    'transfer_id' => $transferId,
                    'store_item_id' => $source->id,
                    'qty' => $transferQty,
                    'received_qty' => $autoReceive ? $transferQty : 0,
                    'variance_qty' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasDispatchedQtyCol) {
                    $lineInsert['dispatched_qty'] = $transferQty;
                }
                if ($hasBatchAllocsCol && $batchAllocations !== []) {
                    $lineInsert['batch_allocations_json'] = json_encode($batchAllocations);
                }
                DB::table('stock_transfer_lines')->insert($lineInsert);

                $unitCost = $source->cost_paise ? (int) $source->cost_paise : null;
                // Debit source store inventory with full audit reference (TRF-10)
                $this->stock->post($source, -1 * $transferQty, 'transfer_out', $unitCost, false, 'stock_transfer', $transferId, $actorId);

                if ($autoReceive) {
                    $prevDestOnHand = max(0.0, (float) (DB::table('stock_balances')->where('store_item_id', $destination->id)->where('store_id', $to->id)->value('on_hand') ?? 0));
                    $this->stock->post($destination, $transferQty, 'transfer_in', $unitCost, false, 'stock_transfer', $transferId, $actorId);
                    if ($unitCost !== null && $unitCost > 0) {
                        $this->updateWeightedAverageCost($destination, $prevDestOnHand, $transferQty, $unitCost);
                    }
                }
            }

            return [
                'id' => $transferId,
                'transfer_number' => $transferNumber,
                'status' => $status,
                'auto_approved' => $autoApproved,
            ];
        });
    }

    /**
     * W5.2 (D10): Cancel an in-transit / dispatched transfer, restoring exact source on_hand
     * via compensating `transfer_cancel_return` ledger entries and carried-over stock_batches.
     *
     * @return array<string, mixed>
     */
    public function cancelTransferInTransit(Store $store, string $transferId, string $reason, ?string $actorId = null): array
    {
        return DB::transaction(function () use ($store, $transferId, $reason, $actorId): array {
            $transfer = DB::table('stock_transfers')
                ->where('id', $transferId)
                ->where('tenant_id', $store->tenant_id)
                ->where(function ($q) use ($store): void {
                    $q->where('from_store_id', $store->id)->orWhere('to_store_id', $store->id);
                })
                ->lockForUpdate()
                ->first();

            if (! $transfer) {
                throw new RuntimeException('resource.not_found');
            }

            if (in_array((string) $transfer->status, ['received', 'closed', 'cancelled', 'rejected'], true)) {
                throw new RuntimeException('transfer.cannot_cancel');
            }

            // Include discrepancy_open and restore exact unreceived, undamaged remainder (TRF-07)
            $wasDispatched = in_array((string) $transfer->status, ['in_transit', 'dispatched', 'sent', 'partially_received', 'discrepancy_open'], true);
            $lines = DB::table('stock_transfer_lines')
                ->where('transfer_id', $transfer->id)
                ->lockForUpdate()
                ->get();
            $restoredTotal = 0.0;

            if ($wasDispatched) {
                foreach ($lines as $line) {
                    $dispatchedQty = (float) ($line->dispatched_qty ?? $line->qty);
                    $alreadyReceived = (float) ($line->received_qty ?? 0);
                    $alreadyDamaged = (float) ($line->damaged_qty ?? 0);
                    $qtyToRestore = max(0.0, $dispatchedQty - $alreadyReceived - $alreadyDamaged);
                    if ($qtyToRestore <= 0.0001) {
                        continue;
                    }

                    $sourceItem = StoreItem::query()
                        ->where('id', $line->store_item_id)
                        ->where('store_id', $transfer->from_store_id)
                        ->first();
                    if ($sourceItem) {
                        $this->stock->post(
                            item: $sourceItem,
                            qtyDelta: $qtyToRestore,
                            reason: 'transfer_cancel_return',
                            unitCostPaise: $sourceItem->cost_paise ? (int) $sourceItem->cost_paise : null,
                            allowNegative: true,
                            referenceType: 'stock_transfer',
                            referenceId: (string) $transfer->id,
                            actorId: $actorId,
                            warehouseHubId: null,
                            reasonCode: 'transfer_cancel_return',
                            notes: trim($reason),
                        );

                        // Restore carried-over batch quantity from batch_allocations_json or batch_id
                        if (Schema::hasTable('stock_batches')) {
                            $restoredBatches = false;
                            if (! empty($line->batch_allocations_json) && is_string($line->batch_allocations_json)) {
                                $allocs = json_decode($line->batch_allocations_json, true);
                                if (is_array($allocs)) {
                                    $remainingRestore = $qtyToRestore;
                                    foreach ($allocs as $alloc) {
                                        if ($remainingRestore <= 0.0001) {
                                            break;
                                        }
                                        $allocQty = min((float) ($alloc['qty'] ?? $remainingRestore), $remainingRestore);
                                        if ($allocQty <= 0.0001) {
                                            continue;
                                        }
                                        $bQuery = DB::table('stock_batches')->where('store_item_id', $sourceItem->id);
                                        if (! empty($alloc['batch_id'])) {
                                            $bQuery->where('id', $alloc['batch_id']);
                                        } elseif (! empty($alloc['batch_number'])) {
                                            $bQuery->where('batch_number', $alloc['batch_number']);
                                        } else {
                                            continue;
                                        }
                                        $bRow = $bQuery->lockForUpdate()->first();
                                        if ($bRow) {
                                            DB::table('stock_batches')->where('id', $bRow->id)->update([
                                                'qty_remaining' => (float) $bRow->qty_remaining + $allocQty,
                                                'status' => $bRow->status === 'depleted' ? 'active' : $bRow->status,
                                                'updated_at' => now(),
                                            ]);
                                            $remainingRestore -= $allocQty;
                                            $restoredBatches = true;
                                        }
                                    }
                                }
                            }
                            if (! $restoredBatches && ! empty($line->batch_id)) {
                                $bRow = DB::table('stock_batches')->where('id', $line->batch_id)->lockForUpdate()->first();
                                if ($bRow) {
                                    DB::table('stock_batches')->where('id', $bRow->id)->update([
                                        'qty_remaining' => (float) $bRow->qty_remaining + $qtyToRestore,
                                        'status' => $bRow->status === 'depleted' ? 'active' : $bRow->status,
                                        'updated_at' => now(),
                                    ]);
                                }
                            }
                        }
                        $restoredTotal += $qtyToRestore;
                    }
                }
            }

            DB::table('stock_transfers')->where('id', $transfer->id)->update([
                'status' => 'cancelled',
                'variance_notes' => trim(($transfer->variance_notes ? $transfer->variance_notes.' | ' : '').'Cancelled: '.trim($reason)),
                'updated_at' => now(),
            ]);

            ActivityLogger::record(
                tenantId: $store->tenant_id,
                actorId: $actorId,
                module: 'inventory',
                action: 'transfer.cancelled_in_transit',
                entityType: 'stock_transfer',
                entityId: (string) $transfer->id,
                entityLabel: (string) ($transfer->transfer_number ?? $transfer->id),
                severity: 'warning',
                after: [
                    'previous_status' => $transfer->status,
                    'restored_qty' => $restoredTotal,
                    'reason' => trim($reason),
                ],
            );

            return [
                'id' => (string) $transfer->id,
                'status' => 'cancelled',
                'restored_qty' => $restoredTotal,
            ];
        });
    }

    /**
     * Acknowledge and receive an inter-branch transfer at the destination branch with variance auditing.
     *
     * @param  list<array{line_id: string, received_qty: float|int}>  $lines
     * @return array<string, mixed>
     */
    public function receiveTransfer(Store $toStore, string $transferId, array $lines, ?string $varianceNotes = null, ?string $clientUuid = null): array
    {
        return DB::transaction(function () use ($toStore, $transferId, $lines, $varianceNotes, $clientUuid) {
            $transfer = DB::table('stock_transfers')
                ->where('id', $transferId)
                ->where('to_store_id', $toStore->id)
                ->lockForUpdate()
                ->first();

            if (! $transfer) {
                throw new RuntimeException('resource.not_found');
            }

            // Honor client_uuid idempotency before status check so retries after receive return cleanly (TRF-01 / DB-25)
            if ($clientUuid !== null && $clientUuid !== '' && (string) ($transfer->client_uuid ?? '') === $clientUuid) {
                return [
                    'id' => $transfer->id,
                    'status' => (string) $transfer->status,
                    'total_variance' => 0.0,
                    'has_discrepancy' => (string) ($transfer->discrepancy_status ?? '') === 'open',
                    'repeated' => true,
                ];
            }

            // Strictly allow receive ONLY when transfer has been dispatched (blocks draft/requested/approved/picking/rejected/discrepancy_open/received/closed/cancelled) (TRF-01)
            if (! in_array((string) $transfer->status, ['in_transit', 'dispatched', 'sent', 'partially_received'], true)) {
                throw new RuntimeException('Transfer cannot be received in status '.$transfer->status.'.');
            }

            $provisioner = app(OpeningStockService::class);
            $actorId = auth()->id() ? (string) auth()->id() : null;
            $hasDiscrepancyCols = Schema::hasColumn('stock_transfer_lines', 'short_qty');

            $totalVariance = 0.0;
            $totalDeltaReceived = 0.0;
            $hasDiscrepancy = false;

            foreach ($lines as $lineInput) {
                $transferLine = DB::table('stock_transfer_lines')
                    ->where('id', $lineInput['line_id'])
                    ->where('transfer_id', $transfer->id)
                    ->lockForUpdate()
                    ->first();

                if (! $transferLine) {
                    continue;
                }

                $sourceItem = StoreItem::query()->find($transferLine->store_item_id);
                if (! $sourceItem) {
                    continue;
                }

                // Provision full destination item (metadata, active store_item_prices, store-scoped barcodes) (TRF-06)
                $destination = $provisioner->resolveOrProvisionItem($toStore, $sourceItem);

                $dispatchedQty = (float) ($transferLine->dispatched_qty ?? $transferLine->qty);
                $prevReceived = (float) ($transferLine->received_qty ?? 0);
                $prevDamaged = (float) ($transferLine->damaged_qty ?? 0);
                $deltaReceived = max(0.0, (float) $lineInput['received_qty']);
                $deltaDamaged = max(0.0, (float) ($lineInput['damaged_qty'] ?? 0));

                $cumulativeReceived = $prevReceived + $deltaReceived;
                $cumulativeDamaged = $prevDamaged + $deltaDamaged;

                if (($cumulativeReceived + $cumulativeDamaged) > ($dispatchedQty + 0.0001)) {
                    throw new RuntimeException('Received and damaged quantity cannot exceed dispatched quantity.');
                }

                // CRIT-16 / TRF-02: Strictly bound short_qty <= max(0, dispatched_qty - received_qty - damaged_qty) so restock_source can never mint phantom stock
                $maxShortQty = max(0.0, $dispatchedQty - $cumulativeReceived - $cumulativeDamaged);
                if (array_key_exists('short_qty', $lineInput) && $lineInput['short_qty'] !== null) {
                    $requestedShort = (float) $lineInput['short_qty'];
                    if ($requestedShort < 0.0 || $requestedShort > ($maxShortQty + 0.0001)) {
                        throw new RuntimeException('Short quantity cannot exceed remaining unreceived dispatched quantity.');
                    }
                    $shortQty = min($requestedShort, $maxShortQty);
                } else {
                    $shortQty = $maxShortQty;
                }
                $excessQty = 0.0;
                $variance = $dispatchedQty - $cumulativeReceived;

                $totalVariance += $variance;
                $totalDeltaReceived += $deltaReceived;
                if ($cumulativeDamaged > 0.0001 || $shortQty > 0.0001 || abs($variance) > 0.0001) {
                    $hasDiscrepancy = true;
                }

                $lineUpdate = [
                    'received_qty' => $cumulativeReceived,
                    'variance_qty' => $variance,
                    'updated_at' => now(),
                ];
                if ($hasDiscrepancyCols) {
                    $lineUpdate['short_qty'] = $shortQty;
                    $lineUpdate['excess_qty'] = $excessQty;
                    $lineUpdate['damaged_qty'] = $cumulativeDamaged;
                    $lineUpdate['discrepancy_reason'] = $lineInput['discrepancy_reason'] ?? ($transferLine->discrepancy_reason ?? null);
                }
                DB::table('stock_transfer_lines')->where('id', $transferLine->id)->update($lineUpdate);

                if ($deltaReceived > 0.0001) {
                    $incomingUnitCost = (int) ($sourceItem->cost_paise ?? 0);
                    $prevDestOnHand = max(0.0, (float) (DB::table('stock_balances')
                        ->where('store_item_id', $destination->id)
                        ->where('store_id', $toStore->id)
                        ->value('on_hand') ?? 0));
                    $this->stock->post($destination, $deltaReceived, 'transfer_in', $incomingUnitCost, false, 'stock_transfer', (string) $transfer->id, $actorId);
                    if ($incomingUnitCost > 0) {
                        $this->updateWeightedAverageCost($destination, $prevDestOnHand, $deltaReceived, $incomingUnitCost);
                    }

                    // Carry over batch & expiry metadata from source picking/dispatch to destination stock_batches (FEFO preservation)
                    if (Schema::hasTable('stock_batches')) {
                        $rawAllocs = isset($transferLine->batch_allocations_json) && is_string($transferLine->batch_allocations_json)
                            ? json_decode($transferLine->batch_allocations_json, true)
                            : null;
                        $allocs = is_array($rawAllocs) ? $rawAllocs : [];
                        if ($allocs === [] && ! empty($transferLine->batch_number ?? null)) {
                            $allocs = [[
                                'batch_number' => (string) $transferLine->batch_number,
                                'qty' => $deltaReceived,
                                'expiry_date' => $transferLine->expiry_date ?? null,
                                'manufacturing_date' => $transferLine->manufacturing_date ?? null,
                                'cost_paise' => (int) ($sourceItem->cost_paise ?? 0),
                            ]];
                        }
                        if ($allocs !== []) {
                            $remainingToAssign = $deltaReceived;
                            $batchSvc = app(BatchManagementService::class);
                            foreach ($allocs as $alloc) {
                                if ($remainingToAssign <= 0.0001) {
                                    break;
                                }
                                $bNum = trim((string) ($alloc['batch_number'] ?? ''));
                                if ($bNum === '') {
                                    continue;
                                }
                                $takeQty = min((float) ($alloc['qty'] ?? $remainingToAssign), $remainingToAssign);
                                if ($takeQty <= 0.0001) {
                                    continue;
                                }
                                // Match any existing batch row (incl. depleted) so idx_batches_item_number never crashes (DB-25)
                                $existingDestBatch = DB::table('stock_batches')
                                    ->where('tenant_id', $toStore->tenant_id)
                                    ->where('store_item_id', $destination->id)
                                    ->where('batch_number', $bNum)
                                    ->lockForUpdate()
                                    ->first();
                                if ($existingDestBatch) {
                                    DB::table('stock_batches')->where('id', $existingDestBatch->id)->update([
                                        'qty_purchased' => (float) $existingDestBatch->qty_purchased + $takeQty,
                                        'qty_remaining' => (float) $existingDestBatch->qty_remaining + $takeQty,
                                        'expiry_date' => $existingDestBatch->expiry_date ?: ($alloc['expiry_date'] ?? null),
                                        'status' => $existingDestBatch->status === 'depleted' ? 'active' : $existingDestBatch->status,
                                        'updated_at' => now(),
                                    ]);
                                } else {
                                    $batchSvc->createBatch($destination, [
                                        'batch_number' => $bNum,
                                        'manufacturing_date' => $alloc['manufacturing_date'] ?? null,
                                        'expiry_date' => $alloc['expiry_date'] ?? null,
                                        'qty' => $takeQty,
                                        'cost_paise' => (int) ($alloc['cost_paise'] ?? $sourceItem->cost_paise ?? 0),
                                    ]);
                                }
                                $remainingToAssign -= $takeQty;
                            }
                        }
                    }
                }

                if ($deltaDamaged > 0.0001 && Schema::hasTable('stock_condition_buckets')) {
                    DB::table('stock_condition_buckets')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $toStore->tenant_id,
                        'store_id' => $toStore->id,
                        'store_item_id' => $destination->id,
                        'condition' => 'damaged',
                        'qty' => $deltaDamaged,
                        'reason' => trim((string) ($lineInput['discrepancy_reason'] ?? 'Transfer receipt damage')),
                        'reference_type' => 'transfer_receipt',
                        'reference_id' => $transfer->id,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }

            // Re-evaluate completion across ALL lines of the transfer
            $allLines = DB::table('stock_transfer_lines')->where('transfer_id', $transfer->id)->get();
            $allLinesFullyReceived = $allLines->isNotEmpty();
            $anyReceived = false;
            $anyLineDiscrepancy = false;
            foreach ($allLines as $al) {
                $dQty = (float) ($al->dispatched_qty ?? $al->qty);
                $rQty = (float) ($al->received_qty ?? 0);
                $dmgQty = (float) ($al->damaged_qty ?? 0);
                if ($rQty > 0.0001) {
                    $anyReceived = true;
                }
                if ($rQty + 0.0001 < $dQty || $dmgQty > 0.0001) {
                    $allLinesFullyReceived = false;
                    $anyLineDiscrepancy = true;
                }
            }
            $hasDiscrepancy = $hasDiscrepancy || $anyLineDiscrepancy;

            $finalStatus = $allLinesFullyReceived
                ? 'received'
                : ($anyReceived ? 'partially_received' : 'discrepancy_open');

            $headerUpdate = [
                'status' => $finalStatus,
                'received_at' => now(),
                'variance_notes' => $varianceNotes,
                'client_uuid' => $clientUuid,
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('stock_transfers', 'discrepancy_status')) {
                $headerUpdate['discrepancy_status'] = $hasDiscrepancy ? 'open' : 'none';
                $headerUpdate['discrepancy_notes'] = $hasDiscrepancy ? $varianceNotes : null;
            }
            DB::table('stock_transfers')->where('id', $transfer->id)->update($headerUpdate);

            return [
                'id' => $transfer->id,
                'status' => $finalStatus,
                'total_variance' => $totalVariance,
                'has_discrepancy' => $hasDiscrepancy,
                'repeated' => false,
            ];
        });
    }

    /**
     * Automated Purchase Order generator based on low-stock alerts and reorder levels.
     *
     * @return array<string, mixed>
     */
    public function generateAutoPo(Store $store): array
    {
        $items = StoreItem::query()
            ->where('store_id', $store->id)
            ->where('track_stock', true)
            ->get();

        $suppliers = DB::table('suppliers')
            ->where('tenant_id', $store->tenant_id)
            ->whereNull('deleted_at')
            ->orderBy('name')
            ->get(['id', 'name', 'phone', 'email'])
            ->keyBy('id');

        $primarySupplier = $suppliers->first();

        $supplierProductMappings = Schema::hasTable('supplier_products')
            ? DB::table('supplier_products')
                ->where('tenant_id', $store->tenant_id)
                ->orderByDesc('is_preferred')
                ->get(['supplier_id', 'store_item_id', 'purchase_price_paise', 'moq', 'is_preferred'])
            : collect();

        $byStoreItem = $supplierProductMappings->whereNotNull('store_item_id')->keyBy('store_item_id');

        $itemIds = $items->pluck('id')->all();

        $lastPoCosts = $itemIds === []
            ? collect()
            : DB::table('purchase_order_lines as pol')
                ->join('purchase_orders as po', 'po.id', '=', 'pol.purchase_order_id')
                ->where('po.tenant_id', $store->tenant_id)
                ->whereIn('pol.store_item_id', $itemIds)
                ->orderByDesc('po.created_at')
                ->get(['pol.store_item_id', 'pol.cost_paise', 'po.supplier_id'])
                ->unique('store_item_id')
                ->keyBy('store_item_id');

        // R2-M05: Bulk load available stock (on_hand - reserved, floored at 0) in a single query
        $availableByItem = $itemIds === []
            ? []
            : DB::table('stock_balances')
                ->where('store_id', $store->id)
                ->whereIn('store_item_id', $itemIds)
                ->select([
                    'store_item_id',
                    DB::raw('CASE WHEN (on_hand - COALESCE(reserved, 0)) > 0 THEN (on_hand - COALESCE(reserved, 0)) ELSE 0 END as available_qty'),
                ])
                ->pluck('available_qty', 'store_item_id')
                ->map(static fn ($v): float => (float) $v)
                ->all();

        $poLines = [];
        $totalEstimatedCostPaise = 0;

        foreach ($items as $item) {
            $onHand = (float) ($availableByItem[$item->id] ?? 0.0);
            $reorderPoint = (float) $item->reorder_point;

            if ($onHand <= $reorderPoint) {
                $mapped = $byStoreItem->get($item->id);
                $lastPo = $lastPoCosts->get($item->id);
                $minBatch = (int) ($mapped?->moq ?? 10);
                $targetStock = max($minBatch, $reorderPoint > 0 ? $reorderPoint * 2 : 10);
                $suggestedQty = (int) ceil(max(1, $targetStock - $onHand));

                $estCostPaise = (int) ($mapped?->purchase_price_paise ?: ($lastPo?->cost_paise ?: ($item->cost_paise ?: round($item->selling_price_paise * 0.7))));
                $lineTotal = $estCostPaise * $suggestedQty;
                $totalEstimatedCostPaise += $lineTotal;

                $supId = $mapped?->supplier_id ?? ($lastPo?->supplier_id ?? $primarySupplier?->id);
                $supRow = $supId ? $suppliers->get($supId) : null;

                $poLines[] = [
                    'store_item_id' => $item->id,
                    'name' => $item->name_override ?: $item->sku,
                    'sku' => $item->sku,
                    'on_hand' => $onHand,
                    'reorder_point' => $reorderPoint,
                    'suggested_qty' => $suggestedQty,
                    'estimated_cost_paise' => $estCostPaise,
                    'line_total_paise' => $lineTotal,
                    'suggested_supplier_id' => $supRow?->id,
                    'suggested_supplier_name' => $supRow?->name,
                ];
            }
        }

        return [
            'store_id' => $store->id,
            'store_name' => $store->name,
            'supplier' => $primarySupplier ? [
                'id' => $primarySupplier->id,
                'name' => $primarySupplier->name,
                'phone' => $primarySupplier->phone ?? null,
                'email' => $primarySupplier->email ?? null,
            ] : null,
            'items_count' => count($poLines),
            'total_estimated_paise' => $totalEstimatedCostPaise,
            'lines' => $poLines,
            'generated_at' => now()->toISOString(),
        ];
    }

    /**
     * @param  list<array{store_item_id: string, counted_qty: float|int|string}>  $lines
     * @return array<string, mixed>
     */
    public function count(
        Store $store,
        array $lines,
        ?string $actorId = null,
        ?bool $canManualReceive = null,
        ?bool $canAdjust = null,
        ?string $notes = null,
    ): array {
        $resolvedActorId = $actorId ?? (auth()->id() ? (string) auth()->id() : null);

        return DB::transaction(function () use ($store, $lines, $resolvedActorId, $canManualReceive, $canAdjust, $notes) {
            $prepared = [];
            $hasAnyDelta = false;
            $hasPositiveDelta = false;

            foreach ($lines as $line) {
                $item = StoreItem::query()->where('store_id', $store->id)->find($line['store_item_id']);
                if (! $item) {
                    throw new RuntimeException('Unknown item.');
                }
                $counted = (float) $line['counted_qty'];
                if ($counted < 0) {
                    throw new RuntimeException('A count cannot be negative.');
                }
                $balance = DB::table('stock_balances')
                    ->where('store_id', $store->id)
                    ->where('store_item_id', $item->id)
                    ->lockForUpdate()
                    ->first();
                $onHand = $balance ? (float) $balance->on_hand : 0.0;
                $reserved = $balance ? (float) $balance->reserved : 0.0;
                if ($counted + 0.0001 < $reserved) {
                    throw new RuntimeException('conflict.insufficient_stock');
                }
                $delta = $counted - $onHand;
                if (abs($delta) > 0.0001) {
                    $hasAnyDelta = true;
                }
                if ($delta > 0.0001) {
                    $hasPositiveDelta = true;
                }
                $prepared[] = [
                    'item' => $item,
                    'counted' => $counted,
                    'on_hand' => $onHand,
                    'delta' => $delta,
                ];
            }

            // Governance check: non-zero count requires inventory.adjust; positive count delta requires inventory.manual_receive
            if ($resolvedActorId !== null && $hasAnyDelta) {
                $isImpersonating = app()->bound('request') && request()->hasSession()
                    ? (bool) request()->session()->get('impersonator_id')
                    : false;
                $permResolver = app(PermissionResolver::class);

                $allowedAdjust = $canAdjust ?? $permResolver->hasAny(
                    $resolvedActorId,
                    (string) $store->tenant_id,
                    ['inventory.adjust'],
                    (string) $store->id,
                    $isImpersonating,
                );
                if (! $allowedAdjust) {
                    throw new RuntimeException('permission.denied:inventory.adjust');
                }

                if ($hasPositiveDelta) {
                    $allowedReceive = $canManualReceive ?? $permResolver->hasAny(
                        $resolvedActorId,
                        (string) $store->tenant_id,
                        ['inventory.manual_receive'],
                        (string) $store->id,
                        $isImpersonating,
                    );
                    if (! $allowedReceive) {
                        throw new RuntimeException('permission.denied:inventory.manual_receive');
                    }
                }
            }

            $countId = (string) Str::uuid7();
            $countRow = [
                'id' => $countId,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'status' => 'posted',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('stock_counts', 'created_by')) {
                $countRow['created_by'] = $resolvedActorId;
            }
            if (Schema::hasColumn('stock_counts', 'notes') && $notes !== null && trim($notes) !== '') {
                $countRow['notes'] = trim($notes);
            }
            DB::table('stock_counts')->insert($countRow);

            $adjustments = 0;
            $warehouseHubId = in_array((string) ($store->location_role ?? 'store'), ['warehouse', 'dark_store'], true)
                ? (string) $store->id
                : null;
            $cleanNotes = ($notes !== null && trim($notes) !== '')
                ? trim($notes)
                : 'Physical stock count reconciliation';

            foreach ($prepared as $entry) {
                /** @var StoreItem $item */
                $item = $entry['item'];
                $counted = $entry['counted'];
                $onHand = $entry['on_hand'];
                $delta = $entry['delta'];

                if (abs($delta) > 0.0001) {
                    $unitCost = $item->cost_paise ? (int) $item->cost_paise : null;
                    $this->stock->post(
                        item: $item,
                        qtyDelta: $delta,
                        reason: 'correction',
                        unitCostPaise: $unitCost,
                        allowNegative: false,
                        referenceType: 'stock_count',
                        referenceId: $countId,
                        actorId: $resolvedActorId,
                        warehouseHubId: $warehouseHubId,
                        reasonCode: 'count_correction',
                        notes: $cleanNotes,
                    );
                    $adjustments++;
                }
                DB::table('stock_count_lines')->insert([
                    'id' => (string) Str::uuid7(),
                    'stock_count_id' => $countId,
                    'store_item_id' => $item->id,
                    'counted_qty' => $counted,
                    'on_hand_qty' => $onHand,
                    'delta_qty' => $delta,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            AuditLog::write((string) $store->tenant_id, $resolvedActorId, 'inventory.stock_count', $countId, [
                'store_id' => (string) $store->id,
                'lines_count' => count($prepared),
                'adjustments' => $adjustments,
                'notes' => $cleanNotes,
            ]);

            ActivityLogger::record(
                tenantId: (string) $store->tenant_id,
                actorId: $resolvedActorId,
                module: 'inventory',
                action: 'stock_count.posted',
                entityType: 'stock_count',
                entityId: $countId,
                entityLabel: $store->name,
                after: [
                    'store_id' => (string) $store->id,
                    'lines_count' => count($prepared),
                    'adjustments' => $adjustments,
                ],
            );

            return ['id' => $countId, 'adjustments' => $adjustments];
        });
    }

    /**
     * @return array<string, mixed>
     */
    public function returnToSupplier(Store $store, string $supplierId, string $storeItemId, float $qty, int $costPaise, array $meta = []): array
    {
        if ($qty <= 0 || $costPaise < 0) {
            throw new RuntimeException('Quantity and cost must be valid.');
        }

        return DB::transaction(function () use ($store, $supplierId, $storeItemId, $qty, $costPaise, $meta) {
            $supplier = DB::table('suppliers')->where('id', $supplierId)->where('tenant_id', $store->tenant_id)->first();
            $item = StoreItem::query()->where('store_id', $store->id)->find($storeItemId);
            if (! $supplier || ! $item) {
                throw new RuntimeException('resource.not_found');
            }

            $sourceCondition = strtolower((string) ($meta['source_condition'] ?? 'saleable'));
            if ($sourceCondition === 'saleable') {
                $balance = DB::table('stock_balances')
                    ->where('store_id', $store->id)
                    ->where('store_item_id', $item->id)
                    ->lockForUpdate()
                    ->first();
                $available = $balance ? (float) $balance->on_hand - (float) $balance->reserved : 0.0;
                if ($available + 0.0001 < $qty) {
                    throw new RuntimeException('conflict.insufficient_stock');
                }
            } elseif (Schema::hasTable('stock_condition_buckets')) {
                $buckets = DB::table('stock_condition_buckets')
                    ->where('store_id', $store->id)
                    ->where('store_item_id', $item->id)
                    ->where('condition', $sourceCondition)
                    ->where('qty', '>', 0)
                    ->orderBy('created_at')
                    ->lockForUpdate()
                    ->get();
                $bucketAvailable = (float) $buckets->sum('qty');
                if ($bucketAvailable + 0.0001 < $qty) {
                    throw new RuntimeException('conflict.insufficient_stock');
                }
                $rem = $qty;
                foreach ($buckets as $bucket) {
                    if ($rem <= 0.0001) {
                        break;
                    }
                    $bQty = (float) $bucket->qty;
                    $deduct = min($bQty, $rem);
                    DB::table('stock_condition_buckets')->where('id', $bucket->id)->update([
                        'qty' => max(0, $bQty - $deduct),
                        'updated_at' => now(),
                    ]);
                    $rem -= $deduct;
                }
            }

            $taxPaise = max(0, (int) ($meta['tax_paise'] ?? 0));
            $subAmount = (int) round($qty * $costPaise);
            $totalAmount = $subAmount + $taxPaise;

            $seq = DB::table('purchase_returns')->where('tenant_id', $store->tenant_id)->count() + 1;
            $debitNoteNumber = 'DN-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);
            $poId = ! empty($meta['purchase_order_id']) ? (string) $meta['purchase_order_id'] : null;
            if ($poId !== null) {
                $po = DB::table('purchase_orders')
                    ->where('id', $poId)
                    ->where('tenant_id', $store->tenant_id)
                    ->where('supplier_id', $supplierId)
                    ->lockForUpdate()
                    ->first();
                if (! $po) {
                    throw new RuntimeException('Linked purchase order not found for this supplier.');
                }

                // SUP-12: Cap return qty to received_qty - already_returned_qty on this PO
                $grnReceivedQty = (float) DB::table('goods_receipt_lines as grl')
                    ->join('goods_receipts as gr', 'gr.id', '=', 'grl.goods_receipt_id')
                    ->where('gr.purchase_order_id', $poId)
                    ->where('grl.store_item_id', $item->id)
                    ->sum('grl.qty');
                if ($grnReceivedQty <= 0.0001 && in_array((string) $po->status, ['received', 'fully_received'], true)) {
                    $grnReceivedQty = (float) DB::table('purchase_order_lines')
                        ->where('purchase_order_id', $poId)
                        ->where('store_item_id', $item->id)
                        ->sum('qty');
                }
                $alreadyReturnedQty = Schema::hasColumn('purchase_returns', 'purchase_order_id')
                    ? (float) DB::table('purchase_returns')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('purchase_order_id', $poId)
                        ->where('store_item_id', $item->id)
                        ->sum('qty')
                    : 0.0;
                $maxReturnable = max(0.0, $grnReceivedQty - $alreadyReturnedQty);
                if ($qty > $maxReturnable + 0.0001) {
                    throw new RuntimeException("Return quantity ({$qty}) exceeds remaining returnable quantity ({$maxReturnable}) for this purchase order.");
                }

                $newDue = max(0, (int) $po->due_paise - $totalAmount);
                $paymentStatus = $newDue === 0
                    ? ((int) $po->paid_paise > 0 ? 'paid' : 'returned')
                    : ((int) $po->paid_paise > 0 ? 'partial' : 'unpaid');
                $poUpdate = [
                    'due_paise' => $newDue,
                    'payment_status' => $paymentStatus,
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('purchase_orders', 'debit_note_paise')) {
                    $poUpdate['debit_note_paise'] = (int) ($po->debit_note_paise ?? 0) + $totalAmount;
                }
                DB::table('purchase_orders')->where('id', $poId)->update($poUpdate);
            }

            $id = (string) Str::uuid7();
            $insert = [
                'id' => $id,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'supplier_id' => $supplierId,
                'store_item_id' => $item->id,
                'qty' => $qty,
                'cost_paise' => $costPaise,
                'amount_paise' => $totalAmount,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('purchase_returns', 'debit_note_number')) {
                $insert['purchase_order_id'] = $poId;
                $insert['debit_note_number'] = $debitNoteNumber;
                $insert['reason'] = $meta['reason'] ?? null;
                $insert['notes'] = $meta['notes'] ?? null;
                $insert['tax_paise'] = $taxPaise;
                $insert['batch_number'] = $meta['batch_number'] ?? null;
                $insert['source_condition'] = $sourceCondition;
                $insert['created_by'] = $meta['created_by'] ?? null;
            }
            DB::table('purchase_returns')->insert($insert);

            if ($sourceCondition === 'saleable') {
                $actorId = ! empty($meta['created_by']) ? (string) $meta['created_by'] : (auth()->id() ? (string) auth()->id() : null);
                $this->stock->post($item, -1 * $qty, 'purchase_return', $costPaise, false, 'purchase_return', $id, $actorId);

                // SUP-12: Deduct stock_batches on return to supplier
                if (Schema::hasTable('stock_batches')) {
                    $remBatch = $qty;
                    $batchQuery = DB::table('stock_batches')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('store_item_id', $item->id)
                        ->where('status', 'active')
                        ->where('qty_remaining', '>', 0);
                    if (! empty($meta['batch_number'])) {
                        $batchQuery->orderByRaw('CASE WHEN batch_number = ? THEN 0 ELSE 1 END, expiry_date ASC NULLS LAST', [trim((string) $meta['batch_number'])]);
                    } else {
                        $batchQuery->orderByRaw('expiry_date ASC NULLS LAST');
                    }
                    $batches = $batchQuery->lockForUpdate()->get();
                    foreach ($batches as $b) {
                        if ($remBatch <= 0.0001) {
                            break;
                        }
                        $take = min((float) $b->qty_remaining, $remBatch);
                        $newRem = max(0.0, (float) $b->qty_remaining - $take);
                        DB::table('stock_batches')->where('id', $b->id)->update([
                            'qty_remaining' => $newRem,
                            'status' => $newRem <= 0.0001 ? 'depleted' : $b->status,
                            'updated_at' => now(),
                        ]);
                        $remBatch -= $take;
                    }
                }
            }

            DB::table('supplier_ledger_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'supplier_id' => $supplierId,
                'direction' => 'debit',
                'amount_paise' => $totalAmount,
                'reference_type' => 'purchase_return',
                'reference_id' => $id,
                'created_at' => now(),
            ]);

            return [
                'id' => $id,
                'debit_note_number' => $debitNoteNumber,
                'amount_paise' => $totalAmount,
                'tax_paise' => $taxPaise,
                'purchase_order_id' => $poId,
                'source_condition' => $sourceCondition,
            ];
        });
    }

    /**
     * @return array<string, mixed>
     */
    public function paySupplier(Store $store, string $supplierId, int $amountPaise, ?string $note, string $method = 'bank_transfer'): array
    {
        if ($amountPaise < 1) {
            throw new RuntimeException('The payment must be at least one paisa.');
        }

        return DB::transaction(function () use ($store, $supplierId, $amountPaise, $note, $method) {
            $supplier = DB::table('suppliers')
                ->where('id', $supplierId)
                ->where('tenant_id', $store->tenant_id)
                ->lockForUpdate()
                ->first();
            if (! $supplier) {
                throw new RuntimeException('resource.not_found');
            }
            $credit = (int) DB::table('supplier_ledger_entries')->where('supplier_id', $supplierId)->where('direction', 'credit')->sum('amount_paise');
            $debit = (int) DB::table('supplier_ledger_entries')->where('supplier_id', $supplierId)->where('direction', 'debit')->sum('amount_paise');
            $due = $credit - $debit;
            if ($amountPaise > $due) {
                throw new RuntimeException('supplier.overpay');
            }
            $id = (string) Str::uuid7();
            DB::table('supplier_payments')->insert([
                'id' => $id,
                'tenant_id' => $store->tenant_id,
                'supplier_id' => $supplierId,
                'amount_paise' => $amountPaise,
                'note' => trim(($note ? $note.' · ' : '').'Paid via '.strtoupper(str_replace('_', ' ', $method))),
                'created_at' => now(),
            ]);
            DB::table('supplier_ledger_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'supplier_id' => $supplierId,
                'direction' => 'debit',
                'amount_paise' => $amountPaise,
                'reference_type' => 'supplier_payment',
                'reference_id' => $id,
                'created_at' => now(),
            ]);

            // Allocate payment FIFO onto unpaid POs for accurate payable tracking
            $remaining = $amountPaise;
            $openPos = DB::table('purchase_orders')
                ->where('tenant_id', $store->tenant_id)
                ->where('supplier_id', $supplierId)
                ->where('due_paise', '>', 0)
                ->orderBy('created_at')
                ->lockForUpdate()
                ->get();
            foreach ($openPos as $po) {
                if ($remaining <= 0) {
                    break;
                }
                $apply = min($remaining, (int) $po->due_paise);
                $newPaid = (int) $po->paid_paise + $apply;
                $newDue = max(0, (int) $po->due_paise - $apply);
                DB::table('purchase_orders')->where('id', $po->id)->update([
                    'paid_paise' => $newPaid,
                    'due_paise' => $newDue,
                    'payment_status' => $newDue === 0 ? 'paid' : 'partial',
                    'updated_at' => now(),
                ]);
                $remaining -= $apply;
            }

            return ['id' => $id, 'due_paise' => $due - $amountPaise];
        });
    }

    /**
     * Record a real bank/UPI/cheque/cash payout to a supplier (zero supplier credit balance; cannot overpay).
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public function paySupplierBank(string $tenantId, string $supplierId, array $data, ?string $userId = null): array
    {
        $amountPaise = (int) ($data['amount_paise'] ?? 0);
        if ($amountPaise < 1) {
            throw new RuntimeException('The payment must be at least ₹0.01.');
        }

        $mode = strtolower((string) ($data['payment_mode'] ?? 'bank_transfer'));
        $utr = trim((string) ($data['utr_reference'] ?? ''));

        return DB::transaction(function () use ($tenantId, $supplierId, $data, $amountPaise, $mode, $utr, $userId) {
            $supplier = DB::table('suppliers')
                ->where('id', $supplierId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->lockForUpdate()
                ->first();
            if (! $supplier) {
                throw new RuntimeException('resource.not_found');
            }

            if (in_array($mode, ['bank_transfer', 'neft', 'rtgs', 'imps'], true)) {
                if (empty($supplier->bank_account_number) || empty($supplier->bank_ifsc)) {
                    throw new RuntimeException('supplier.bank_details_required');
                }
                if ($utr === '') {
                    throw new RuntimeException('UTR / bank transaction reference is required for bank transfers.');
                }
            } elseif ($mode === 'upi') {
                if (empty($supplier->upi_id) && (empty($supplier->bank_account_number) || empty($supplier->bank_ifsc))) {
                    throw new RuntimeException('supplier.bank_details_required');
                }
                if ($utr === '') {
                    throw new RuntimeException('UTR / UPI reference number is required for UPI payouts.');
                }
            }

            $credit = (int) DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId)->where('supplier_id', $supplierId)->where('direction', 'credit')->sum('amount_paise');
            $debit = (int) DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId)->where('supplier_id', $supplierId)->where('direction', 'debit')->sum('amount_paise');
            $ledgerDue = max(0, $credit - $debit);
            $poDue = (int) DB::table('purchase_orders')->where('tenant_id', $tenantId)->where('supplier_id', $supplierId)->sum('due_paise');
            $due = max($ledgerDue, $poDue);

            if ($due <= 0) {
                throw new RuntimeException('No payable balance due to this supplier.');
            }
            if ($amountPaise > $due) {
                throw new RuntimeException('supplier.overpay');
            }

            $bankSnapshot = [
                'account_holder' => $supplier->bank_account_holder ?? $supplier->legal_name ?? $supplier->name,
                'bank_name' => $supplier->bank_name ?? null,
                'bank_branch' => $supplier->bank_branch ?? null,
                'account_number_masked' => ! empty($supplier->bank_account_number)
                    ? str_repeat('*', max(0, strlen((string) $supplier->bank_account_number) - 4)).substr((string) $supplier->bank_account_number, -4)
                    : null,
                'ifsc' => $supplier->bank_ifsc ?? null,
                'account_type' => $supplier->bank_account_type ?? null,
                'upi_id' => $supplier->upi_id ?? null,
            ];

            $paidAt = ! empty($data['paid_at']) ? $data['paid_at'] : now();
            $note = trim((string) ($data['notes'] ?? ''));
            $id = (string) Str::uuid7();

            $paymentRow = [
                'id' => $id,
                'tenant_id' => $tenantId,
                'supplier_id' => $supplierId,
                'amount_paise' => $amountPaise,
                'note' => trim(($note !== '' ? $note.' · ' : '').strtoupper(str_replace('_', ' ', $mode)).($utr !== '' ? ' · UTR '.$utr : '')),
                'created_at' => now(),
            ];
            if (Schema::hasColumn('supplier_payments', 'payment_mode')) {
                $paymentRow['payment_mode'] = $mode;
                $paymentRow['utr_reference'] = $utr !== '' ? $utr : null;
                $paymentRow['paid_from_account'] = $data['paid_from_account'] ?? null;
                $paymentRow['bank_snapshot_json'] = json_encode($bankSnapshot);
                $paymentRow['paid_at'] = $paidAt;
                $paymentRow['purchase_order_id'] = $data['purchase_order_id'] ?? null;
                $paymentRow['goods_receipt_id'] = $data['goods_receipt_id'] ?? null;
                $paymentRow['debit_note_id'] = $data['debit_note_id'] ?? null;
                $paymentRow['notes'] = $note !== '' ? $note : null;
                $paymentRow['created_by'] = $userId;
            }
            DB::table('supplier_payments')->insert($paymentRow);

            DB::table('supplier_ledger_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'supplier_id' => $supplierId,
                'direction' => 'debit',
                'amount_paise' => $amountPaise,
                'reference_type' => 'supplier_payment',
                'reference_id' => $id,
                'created_at' => now(),
            ]);

            $remaining = $amountPaise;
            $poQuery = DB::table('purchase_orders')
                ->where('tenant_id', $tenantId)
                ->where('supplier_id', $supplierId)
                ->where('due_paise', '>', 0);
            if (! empty($data['purchase_order_id'])) {
                $poQuery->orderByRaw('CASE WHEN id = ? THEN 0 ELSE 1 END, created_at ASC', [$data['purchase_order_id']]);
            } else {
                $poQuery->orderBy('created_at');
            }
            $openPos = $poQuery->lockForUpdate()->get();
            foreach ($openPos as $po) {
                if ($remaining <= 0) {
                    break;
                }
                $apply = min($remaining, (int) $po->due_paise);
                $newPaid = (int) $po->paid_paise + $apply;
                $newDue = max(0, (int) $po->due_paise - $apply);
                DB::table('purchase_orders')->where('id', $po->id)->update([
                    'paid_paise' => $newPaid,
                    'due_paise' => $newDue,
                    'payment_status' => $newDue === 0 ? 'paid' : 'partial',
                    'updated_at' => now(),
                ]);
                $remaining -= $apply;
            }

            AuditLog::write($tenantId, $userId, 'supplier.bank_payment', $id);

            return [
                'id' => $id,
                'supplier_id' => $supplierId,
                'amount_paise' => $amountPaise,
                'payment_mode' => $mode,
                'utr_reference' => $utr !== '' ? $utr : null,
                'bank_snapshot' => $bankSnapshot,
                'due_paise' => max(0, $due - $amountPaise),
            ];
        });
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public function createPurchase(Store $store, array $data): array
    {
        return DB::transaction(function () use ($store, $data) {
            $supplierId = $data['supplier_id'];
            $supplier = DB::table('suppliers')->where('id', $supplierId)->where('tenant_id', $store->tenant_id)->first();
            if (! $supplier) {
                throw new RuntimeException('Supplier not found.');
            }

            $targetStoreId = $data['store_id'] ?? $store->id;
            $targetStore = Store::query()->where('id', $targetStoreId)->where('tenant_id', $store->tenant_id)->first() ?? $store;

            $count = DB::table('purchase_orders')->where('tenant_id', $store->tenant_id)->count() + 1;
            $orderId = (string) Str::uuid7();
            $poPrefix = trim((string) ($targetStore->settings['tenant']['purchaseOrderPrefix'] ?? ($store->settings['tenant']['purchaseOrderPrefix'] ?? 'PO-')));
            if ($poPrefix === '') {
                $poPrefix = 'PO-';
            }
            if (! str_ends_with($poPrefix, '-')) {
                $poPrefix .= '-';
            }
            $poNumber = $poPrefix.str_pad((string) $count, 6, '0', STR_PAD_LEFT);

            $aliases = ['received' => 'fully_received', 'pending' => 'submitted', 'ordered' => 'sent'];
            $status = $aliases[$data['status'] ?? 'draft'] ?? ($data['status'] ?? 'draft');
            $allowed = ['draft', 'submitted', 'approved', 'sent', 'partially_received', 'fully_received', 'closed', 'cancelled'];
            if (! in_array($status, $allowed, true)) {
                throw new RuntimeException('Unknown purchase status.');
            }
            $orderTaxRate = (float) ($data['order_tax_rate'] ?? 0);
            $orderTaxPaise = (int) ($data['order_tax_paise'] ?? 0);
            $discountPaise = (int) ($data['discount_paise'] ?? 0);
            $shippingPaise = (int) ($data['shipping_paise'] ?? 0);
            $notes = $data['notes'] ?? null;
            $createdAt = ! empty($data['date']) ? $data['date'].' '.now()->toTimeString() : now();

            $linesBaseSubtotal = 0;
            $linesTaxTotal = 0;
            $linesSubtotal = 0;
            $linesToInsert = [];

            foreach ($data['lines'] as $line) {
                $item = StoreItem::query()->where('store_id', $targetStore->id)->find($line['store_item_id']);
                if (! $item) {
                    $item = StoreItem::query()->where('id', $line['store_item_id'])->where('tenant_id', $store->tenant_id)->first();
                    if (! $item) {
                        throw new RuntimeException('Item not found: '.($line['store_item_id'] ?? ''));
                    }
                }
                $qty = (float) $line['qty'];
                // Cost hierarchy:
                // 1) Accepted supplier quotation price when converting a quotation to PO
                // 2) Explicitly negotiated unit_cost_paise (or positive cost_paise on Draft POs)
                // 3) Mapped supplier purchase_price_paise in supplier_products
                // 4) Configured catalog cost_paise in store_items
                // 5) Submitted line cost_paise fallback
                $negotiatedCost = (int) ($line['unit_cost_paise'] ?? 0);
                $submittedCost = (int) ($line['cost_paise'] ?? 0);
                if (! empty($data['quotation_id']) && ($negotiatedCost > 0 || $submittedCost > 0)) {
                    $cost = $negotiatedCost > 0 ? $negotiatedCost : $submittedCost;
                } elseif ($negotiatedCost > 0) {
                    $cost = $negotiatedCost;
                } elseif ($status === 'draft' && $submittedCost > 0) {
                    $cost = $submittedCost;
                } else {
                    $supplierMappedCost = 0;
                    if (Schema::hasTable('supplier_products')) {
                        $supplierMappedCost = (int) (DB::table('supplier_products')
                            ->where('tenant_id', $store->tenant_id)
                            ->where('supplier_id', $supplierId)
                            ->where('store_item_id', $item->id)
                            ->value('purchase_price_paise') ?? 0);
                    }
                    $catalogCost = (int) ($item->cost_paise ?? 0);
                    $cost = $supplierMappedCost > 0
                        ? $supplierMappedCost
                        : ($catalogCost > 0 ? $catalogCost : $submittedCost);
                }
                if ($qty <= 0) {
                    throw new RuntimeException('Quantity must be greater than zero.');
                }
                $lineDiscount = (int) ($line['discount_paise'] ?? 0);
                $taxBps = (int) ($line['tax_bps'] ?? 0);

                $baseLine = max(0, (int) round($qty * $cost) - $lineDiscount);
                $lineTax = (int) round($baseLine * ($taxBps / 10000));
                $lineSubtotal = $baseLine + $lineTax;

                $linesBaseSubtotal += $baseLine;
                $linesTaxTotal += $lineTax;
                $linesSubtotal += $lineSubtotal;

                $lineId = (string) Str::uuid7();
                $linesToInsert[] = [
                    'id' => $lineId,
                    'purchase_order_id' => $orderId,
                    'store_item_id' => $item->id,
                    'qty' => $qty,
                    'cost_paise' => $cost,
                    'discount_paise' => $lineDiscount,
                    'tax_bps' => $taxBps,
                    'subtotal_paise' => $lineSubtotal,
                    'batch_number' => $line['batch_number'] ?? null,
                    'expires_on' => $line['expires_on'] ?? null,
                    'created_at' => $createdAt,
                    'updated_at' => $createdAt,
                    '_item' => $item,
                ];
            }

            // Avoid tax-on-tax compounding: apply order_tax_rate only on taxable base (before line GST) (SUP-08)
            $taxableBase = max(0, $linesBaseSubtotal - $discountPaise);
            if ($orderTaxRate > 0 && $orderTaxPaise === 0 && $linesTaxTotal === 0) {
                $orderTaxPaise = (int) round($taxableBase * ($orderTaxRate / 100));
            }
            $totalPaise = $taxableBase + $linesTaxTotal + $orderTaxPaise + $shippingPaise;

            // Strict Rule: PO creation does NOT create payable or add stock unless explicitly legacy 'fully_received'.
            // When created directly as 'fully_received', atomically post GRN + stock + weighted avg cost + supplier CREDIT (SUP-05).
            if ($status === 'fully_received') {
                $paidPaise = (int) ($data['paid_paise'] ?? 0);
                if ($paidPaise > $totalPaise) {
                    $paidPaise = $totalPaise;
                }
                $duePaise = max(0, $totalPaise - $paidPaise);
                $paymentStatus = 'unpaid';
                if ($duePaise === 0 && $totalPaise > 0) {
                    $paymentStatus = 'paid';
                } elseif ($paidPaise > 0) {
                    $paymentStatus = 'partial';
                }
            } else {
                $paidPaise = 0;
                $duePaise = 0;
                $paymentStatus = 'unpaid';
            }

            $poInsert = [
                'id' => $orderId,
                'tenant_id' => $store->tenant_id,
                'supplier_id' => $supplierId,
                'store_id' => $targetStore->id,
                'number' => $poNumber,
                'status' => $status,
                'order_tax_rate' => $orderTaxRate,
                'order_tax_paise' => $orderTaxPaise,
                'discount_paise' => $discountPaise,
                'shipping_paise' => $shippingPaise,
                'total_paise' => $totalPaise,
                'paid_paise' => $paidPaise,
                'due_paise' => $duePaise,
                'payment_status' => $paymentStatus,
                'notes' => $notes,
                'created_at' => $createdAt,
                'updated_at' => $createdAt,
            ];
            if (Schema::hasColumn('purchase_orders', 'requisition_id')) {
                $poInsert['requisition_id'] = $data['requisition_id'] ?? null;
                $poInsert['quotation_id'] = $data['quotation_id'] ?? null;
                $poInsert['rfq_id'] = $data['rfq_id'] ?? null;
                $poInsert['expected_delivery_date'] = $data['expected_delivery_date'] ?? null;
                $poInsert['supplier_status'] = $status === 'fully_received' ? 'delivered' : 'pending_acceptance';
                $poInsert['good_received_paise'] = $status === 'fully_received' ? $totalPaise : 0;
            }
            DB::table('purchase_orders')->insert($poInsert);

            $provisioner = app(OpeningStockService::class);
            $actorId = auth()->id() ? (string) auth()->id() : null;
            $directReceiptId = null;
            if ($status === 'fully_received') {
                $directReceiptId = (string) Str::uuid7();
                $grnSeq = DB::table('goods_receipts')->where('tenant_id', $store->tenant_id)->count() + 1;
                $grnRow = [
                    'id' => $directReceiptId,
                    'tenant_id' => $store->tenant_id,
                    'purchase_order_id' => $orderId,
                    'store_id' => $targetStore->id,
                    'status' => 'posted',
                    'created_at' => $createdAt,
                    'updated_at' => $createdAt,
                ];
                if (Schema::hasColumn('goods_receipts', 'grn_number')) {
                    $grnRow['grn_number'] = 'GRN-'.str_pad((string) $grnSeq, 6, '0', STR_PAD_LEFT);
                }
                if (Schema::hasColumn('goods_receipts', 'good_total_paise')) {
                    $grnRow['good_total_paise'] = $totalPaise;
                    $grnRow['damaged_total_paise'] = 0;
                    $grnRow['approved_at'] = $createdAt;
                }
                DB::table('goods_receipts')->insert($grnRow);
            }

            $hasGrnBatchCol = Schema::hasColumn('goods_receipt_lines', 'batch_number');
            $hasBatchesTable = Schema::hasTable('stock_batches');
            foreach ($linesToInsert as $l) {
                $item = $l['_item'];
                unset($l['_item']);
                DB::table('purchase_order_lines')->insert($l);

                if ($status === 'fully_received' && $directReceiptId !== null) {
                    $stockItem = $provisioner->resolveOrProvisionItem($targetStore, $item);
                    $grnLineRow = [
                        'id' => (string) Str::uuid7(),
                        'goods_receipt_id' => $directReceiptId,
                        'store_item_id' => $stockItem->id,
                        'qty' => (float) $l['qty'],
                        'cost_paise' => (int) $l['cost_paise'],
                        'expires_on' => $l['expires_on'] ?? null,
                        'created_at' => $createdAt,
                        'updated_at' => $createdAt,
                    ];
                    if ($hasGrnBatchCol) {
                        $grnLineRow['batch_number'] = $l['batch_number'] ?? null;
                    }
                    DB::table('goods_receipt_lines')->insert($grnLineRow);

                    $lineQty = (float) $l['qty'];
                    $lineNetBase = max(0, (int) round($lineQty * (int) $l['cost_paise']) - (int) ($l['discount_paise'] ?? 0));
                    $shareOfPo = $linesBaseSubtotal > 0 ? ($lineNetBase / $linesBaseSubtotal) : 0.0;
                    $proratedOrderDisc = (int) round($discountPaise * $shareOfPo);
                    $proratedFreight = (int) round(($shippingPaise + (int) ($data['other_charges_paise'] ?? 0)) * $shareOfPo);
                    $effectiveLineCostTotal = max(0, $lineNetBase - $proratedOrderDisc + $proratedFreight);
                    $effectiveUnitCost = $lineQty > 0.0001
                        ? (int) round($effectiveLineCostTotal / $lineQty)
                        : (int) $l['cost_paise'];

                    $prevOnHand = max(0.0, (float) (DB::table('stock_balances')->where('store_item_id', $stockItem->id)->where('store_id', $stockItem->store_id)->value('on_hand') ?? 0));
                    $this->stock->post($stockItem, $lineQty, 'receipt', $effectiveUnitCost, false, 'goods_receipt', $directReceiptId, $actorId);
                    $shouldUpdateCosts = ! array_key_exists('update_item_costs', $data) || (bool) $data['update_item_costs'];
                    if ($shouldUpdateCosts) {
                        $this->updateWeightedAverageCost($stockItem, $prevOnHand, $lineQty, $effectiveUnitCost);
                    }

                    if ($hasBatchesTable) {
                        $this->upsertStockBatch(
                            (string) $store->tenant_id,
                            (string) $stockItem->id,
                            $supplierId,
                            $orderId,
                            $directReceiptId,
                            $lineQty,
                            $effectiveUnitCost,
                            trim((string) ($l['batch_number'] ?? '')),
                            ! empty($l['expires_on']) ? (string) $l['expires_on'] : null,
                            $createdAt,
                        );
                    }
                }
            }

            if ($status === 'fully_received' && $directReceiptId !== null && $totalPaise > 0) {
                DB::table('supplier_ledger_entries')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $store->tenant_id,
                    'supplier_id' => $supplierId,
                    'direction' => 'credit',
                    'amount_paise' => $totalPaise,
                    'reference_type' => 'goods_receipt',
                    'reference_id' => $directReceiptId,
                    'created_at' => $createdAt,
                ]);
            }

            if ($paidPaise > 0) {
                $payId = (string) Str::uuid7();
                DB::table('supplier_payments')->insert([
                    'id' => $payId,
                    'tenant_id' => $store->tenant_id,
                    'supplier_id' => $supplierId,
                    'amount_paise' => $paidPaise,
                    'note' => 'Initial payment on '.$poNumber,
                    'created_at' => $createdAt,
                ]);
                DB::table('supplier_ledger_entries')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $store->tenant_id,
                    'supplier_id' => $supplierId,
                    'direction' => 'debit',
                    'amount_paise' => $paidPaise,
                    'reference_type' => 'supplier_payment',
                    'reference_id' => $payId,
                    'created_at' => $createdAt,
                ]);
            }

            $role = (string) ($targetStore->location_role ?: 'store');
            $direct = TenantSettings::flag($store->tenant_id, 'direct_store_purchasing');

            return [
                'id' => $orderId,
                'number' => $poNumber,
                'supplier_id' => $supplierId,
                'store_id' => $targetStore->id,
                'total_paise' => $totalPaise,
                'paid_paise' => $paidPaise,
                'due_paise' => $duePaise,
                'status' => $status,
                'payment_status' => $paymentStatus,
                'warehouse_routing_required' => (! $direct && $role === 'store'),
            ];
        });
    }

    /**
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listPurchases(string $tenantId, array $filters = []): array
    {
        $query = DB::table('purchase_orders')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'purchase_orders.supplier_id')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->where('purchase_orders.tenant_id', $tenantId);

        if (! empty($filters['store_id'])) {
            $query->where('purchase_orders.store_id', $filters['store_id']);
        }
        if (! empty($filters['supplier_id'])) {
            $query->where('purchase_orders.supplier_id', $filters['supplier_id']);
        }
        if (! empty($filters['status']) && $filters['status'] !== 'all') {
            $query->where('purchase_orders.status', $filters['status']);
        }
        if (! empty($filters['payment_status']) && $filters['payment_status'] !== 'all') {
            $query->where('purchase_orders.payment_status', $filters['payment_status']);
        }
        if (! empty($filters['date_from'])) {
            $query->where('purchase_orders.created_at', '>=', $filters['date_from'].' 00:00:00');
        }
        if (! empty($filters['date_to'])) {
            $query->where('purchase_orders.created_at', '<=', $filters['date_to'].' 23:59:59');
        }
        if (! empty($filters['search'])) {
            $search = '%'.trim($filters['search']).'%';
            $query->where(function ($q) use ($search) {
                $q->where('purchase_orders.number', 'like', $search)
                    ->orWhere('suppliers.name', 'like', $search);
            });
        }

        $kpiQuery = DB::table('purchase_orders')->where('tenant_id', $tenantId);
        if (! empty($filters['store_id'])) {
            $kpiQuery->where('store_id', $filters['store_id']);
        }
        $totalCount = (int) $kpiQuery->count();
        $totalAmountPaise = (int) $kpiQuery->sum('total_paise');
        $totalPaidPaise = (int) $kpiQuery->sum('paid_paise');
        $totalDuePaise = (int) $kpiQuery->sum('due_paise');

        $rows = $query->select([
            'purchase_orders.id',
            'purchase_orders.number',
            'purchase_orders.order_reference',
            'purchase_orders.status',
            'purchase_orders.quotation_status',
            'purchase_orders.supplier_stage',
            'purchase_orders.lifecycle_stage',
            'purchase_orders.expected_delivery_date',
            'purchase_orders.supplier_delivery_date',
            'purchase_orders.delivery_qr_token',
            'purchase_orders.grn_accepted_at',
            'purchase_orders.payment_clearance_at',
            'purchase_orders.payment_status',
            'purchase_orders.order_tax_rate',
            'purchase_orders.order_tax_paise',
            'purchase_orders.discount_paise',
            'purchase_orders.shipping_paise',
            'purchase_orders.total_paise',
            'purchase_orders.paid_paise',
            'purchase_orders.due_paise',
            'purchase_orders.notes',
            'purchase_orders.created_at',
            'purchase_orders.supplier_id',
            'suppliers.name as supplier_name',
            'suppliers.phone as supplier_phone',
            'suppliers.gstin as supplier_gstin',
            'purchase_orders.store_id',
            'stores.name as store_name',
        ])
            ->orderByDesc('purchase_orders.created_at')
            ->limit(200)
            ->get();

        $poIds = $rows->pluck('id')->all();
        $latestQuotes = [];
        if (! empty($poIds) && Schema::hasTable('supplier_quotations')) {
            $qRows = DB::table('supplier_quotations')
                ->where('tenant_id', $tenantId)
                ->whereIn('purchase_order_id', $poIds)
                ->orderByDesc('created_at')
                ->get(['id', 'purchase_order_id', 'quote_number', 'status']);
            foreach ($qRows as $qr) {
                if (! isset($latestQuotes[$qr->purchase_order_id])) {
                    $latestQuotes[$qr->purchase_order_id] = $qr;
                }
            }
        }

        $rows = $rows->map(function ($row) use ($latestQuotes) {
            $stage = (string) ($row->lifecycle_stage ?? 'po_created');
            $row->retailer_status_label = PurchaseLifecycleStateMachine::retailerLabel($stage);
            $row->supplier_status_label = PurchaseLifecycleStateMachine::supplierLabel($stage);
            $lq = $latestQuotes[$row->id] ?? null;
            $row->latest_quotation_id = $lq->id ?? null;
            $row->latest_quotation_number = $lq->quote_number ?? null;
            $row->latest_quotation_status = $lq->status ?? null;

            return $row;
        });

        return [
            'kpis' => [
                'total_count' => $totalCount,
                'total_amount_paise' => $totalAmountPaise,
                'total_paid_paise' => $totalPaidPaise,
                'total_due_paise' => $totalDuePaise,
            ],
            'purchases' => $rows,
        ];
    }

    public function getPurchaseDetails(string $tenantId, string $purchaseOrderId): ?array
    {
        $po = DB::table('purchase_orders')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'purchase_orders.supplier_id')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->where('purchase_orders.id', $purchaseOrderId)
            ->where('purchase_orders.tenant_id', $tenantId)
            ->select([
                'purchase_orders.*',
                'suppliers.name as supplier_name',
                'suppliers.phone as supplier_phone',
                'suppliers.email as supplier_email',
                'suppliers.gstin as supplier_gstin',
                'suppliers.address as supplier_address',
                'stores.name as store_name',
            ])
            ->first();

        if (! $po) {
            return null;
        }

        $lines = DB::table('purchase_order_lines')
            ->leftJoin('store_items', 'store_items.id', '=', 'purchase_order_lines.store_item_id')
            ->where('purchase_order_lines.purchase_order_id', $purchaseOrderId)
            ->select([
                'purchase_order_lines.*',
                'store_items.sku',
                'store_items.name_override',
                'store_items.master_product_id',
            ])
            ->get();

        $masterIds = $lines->pluck('master_product_id')->filter()->unique();
        $masterNames = ! $masterIds->isEmpty()
            ? Product::query()->whereIn('id', $masterIds)->pluck('name', 'id')
            : collect();

        $receivedByItem = DB::table('goods_receipt_lines as grl')
            ->join('goods_receipts as gr', 'gr.id', '=', 'grl.goods_receipt_id')
            ->where('gr.purchase_order_id', $purchaseOrderId)
            ->groupBy('grl.store_item_id')
            ->selectRaw('grl.store_item_id, COALESCE(SUM(grl.qty), 0) as qty_sum')
            ->pluck('qty_sum', 'store_item_id')
            ->map(static fn ($v): float => (float) $v)
            ->all();

        $mappedLines = $lines->map(function ($l) use ($masterNames, $receivedByItem) {
            $masterName = $l->master_product_id ? ($masterNames[$l->master_product_id] ?? null) : null;
            $orderedQty = (float) $l->qty;
            $recQty = (float) ($receivedByItem[$l->store_item_id] ?? 0.0);

            return [
                'id' => $l->id,
                'store_item_id' => $l->store_item_id,
                'name' => $l->name_override ?: ($masterName ?: $l->sku),
                'sku' => $l->sku,
                'qty' => $orderedQty,
                'received_qty' => $recQty,
                'remaining_qty' => max(0.0, $orderedQty - $recQty),
                'cost_paise' => (int) $l->cost_paise,
                'discount_paise' => (int) ($l->discount_paise ?? 0),
                'tax_bps' => (int) ($l->tax_bps ?? 0),
                'subtotal_paise' => (int) ($l->subtotal_paise ?? (round($l->qty * $l->cost_paise))),
                'batch_number' => $l->batch_number,
                'expires_on' => $l->expires_on,
            ];
        });

        $statusLogs = Schema::hasTable('purchase_order_status_logs')
            ? DB::table('purchase_order_status_logs as l')
                ->leftJoin('users as u', 'u.id', '=', 'l.actor_user_id')
                ->where('l.purchase_order_id', $purchaseOrderId)
                ->where('l.tenant_id', $tenantId)
                ->orderByDesc('l.created_at')
                ->get([
                    'l.*',
                    'u.name as actor_name',
                ])
            : collect();

        $goodsReceiptsRaw = DB::table('goods_receipts')
            ->where('purchase_order_id', $purchaseOrderId)
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->get();

        $grnIds = $goodsReceiptsRaw->pluck('id')->filter()->values()->all();
        $grnLinesByGrn = empty($grnIds)
            ? collect()
            : DB::table('goods_receipt_lines as grl')
                ->leftJoin('store_items as si', 'si.id', '=', 'grl.store_item_id')
                ->whereIn('grl.goods_receipt_id', $grnIds)
                ->orderBy('grl.created_at')
                ->get([
                    'grl.*',
                    'si.sku',
                    'si.name_override',
                    'si.master_product_id',
                ])
                ->groupBy('goods_receipt_id');

        $goodsReceipts = $goodsReceiptsRaw->map(function ($gr) use ($grnLinesByGrn, $masterNames) {
            $gr->lines = ($grnLinesByGrn->get($gr->id) ?? collect())->map(function ($gl) use ($masterNames): array {
                $masterName = $gl->master_product_id ? ($masterNames[$gl->master_product_id] ?? null) : null;

                return [
                    'id' => (string) $gl->id,
                    'store_item_id' => (string) $gl->store_item_id,
                    'name' => (string) ($gl->name_override ?: ($masterName ?: ($gl->sku ?: 'Item'))),
                    'sku' => (string) ($gl->sku ?? ''),
                    'qty' => (float) $gl->qty,
                    'cost_paise' => (int) ($gl->cost_paise ?? 0),
                    'exception' => $gl->exception ?? null,
                    'exception_qty' => $gl->exception_qty !== null ? (float) $gl->exception_qty : null,
                    'batch_number' => $gl->batch_number ?? null,
                    'expires_on' => $gl->expires_on ?? null,
                ];
            })->values()->all();

            return $gr;
        })->values();

        return [
            'purchase' => $po,
            'lines' => $mappedLines,
            'status_logs' => $statusLogs,
            'goods_receipts' => $goodsReceipts,
        ];
    }

    public function recordPurchasePayment(string $tenantId, string $purchaseOrderId, int $amountPaise, string $method = 'cash', ?string $note = null): array
    {
        return DB::transaction(function () use ($tenantId, $purchaseOrderId, $amountPaise, $method, $note) {
            $po = DB::table('purchase_orders')
                ->where('id', $purchaseOrderId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if (! $po) {
                throw new RuntimeException('Purchase order not found.');
            }

            if ($amountPaise <= 0) {
                throw new RuntimeException('Payment amount must be greater than zero.');
            }

            $currentDue = (int) $po->due_paise;
            if ($currentDue <= 0) {
                throw new RuntimeException('This purchase order is already fully paid.');
            }

            if ($amountPaise > $currentDue) {
                throw new RuntimeException('Payment amount exceeds current due amount of ₹'.number_format($currentDue / 100, 2));
            }

            $newPaid = (int) $po->paid_paise + $amountPaise;
            $newDue = max(0, $currentDue - $amountPaise);
            $newStatus = $newDue === 0 ? 'paid' : 'partial';

            DB::table('purchase_orders')->where('id', $purchaseOrderId)->update([
                'paid_paise' => $newPaid,
                'due_paise' => $newDue,
                'payment_status' => $newStatus,
                'updated_at' => now(),
            ]);

            $paymentId = (string) Str::uuid7();
            DB::table('supplier_payments')->insert([
                'id' => $paymentId,
                'tenant_id' => $tenantId,
                'supplier_id' => $po->supplier_id,
                'amount_paise' => $amountPaise,
                'note' => ($note ? $note.' - ' : '').'Paid via '.ucfirst($method).' for '.$po->number,
                'created_at' => now(),
            ]);

            DB::table('supplier_ledger_entries')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'supplier_id' => $po->supplier_id,
                'direction' => 'debit',
                'amount_paise' => $amountPaise,
                'reference_type' => 'supplier_payment',
                'reference_id' => $paymentId,
                'created_at' => now(),
            ]);

            return [
                'id' => $purchaseOrderId,
                'paid_paise' => $newPaid,
                'due_paise' => $newDue,
                'payment_status' => $newStatus,
            ];
        });
    }

    public function deletePurchase(string $tenantId, string $purchaseOrderId): bool
    {
        return DB::transaction(function () use ($tenantId, $purchaseOrderId) {
            $po = DB::table('purchase_orders')
                ->where('id', $purchaseOrderId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if (! $po) {
                throw new RuntimeException('Purchase order not found.');
            }

            // SUP-05 / SUP-11: Forbid hard-deleting POs with posted GRNs or payments (use return / debit note workflow)
            $hasGrn = DB::table('goods_receipts')
                ->where('purchase_order_id', $purchaseOrderId)
                ->exists();
            if ($hasGrn || (int) ($po->paid_paise ?? 0) > 0 || in_array((string) $po->status, ['received', 'fully_received', 'partially_received'], true)) {
                throw new RuntimeException('conflict.cannot_delete_po:Cannot delete a purchase order that has posted goods receipts or payments. Use Purchase Return / Debit Note instead.');
            }

            DB::table('purchase_order_lines')->where('purchase_order_id', $purchaseOrderId)->delete();
            DB::table('purchase_orders')->where('id', $purchaseOrderId)->delete();

            return true;
        });
    }

    /**
     * @param  list<array{store_item_id?: string, line_id?: string, received_qty: float|int|string, exception?: string|null, exception_qty?: float|int|string|null}>  $lines
     * @return array<string, mixed>
     */
    public function postGoodsReceipt(Store $store, string $purchaseId, string $clientUuid, array $lines, bool $updateItemCosts = true): array
    {
        $existing = DB::table('goods_receipts')
            ->where('tenant_id', $store->tenant_id)
            ->where('client_uuid', $clientUuid)
            ->first();
        if ($existing) {
            return [
                'id' => $existing->id,
                'purchase_order_id' => $existing->purchase_order_id,
                'status' => $existing->status,
                'repeated' => true,
            ];
        }

        $role = (string) ($store->location_role ?: 'store');
        $direct = TenantSettings::flag($store->tenant_id, 'direct_store_purchasing');
        if (! $direct && $role === 'store') {
            throw new RuntimeException('purchase.warehouse_required');
        }

        try {
            return DB::transaction(function () use ($store, $purchaseId, $clientUuid, $lines, $role, $updateItemCosts) {
                $again = DB::table('goods_receipts')->where('tenant_id', $store->tenant_id)->where('client_uuid', $clientUuid)->first();
                if ($again) {
                    return [
                        'id' => $again->id,
                        'purchase_order_id' => $again->purchase_order_id,
                        'status' => $again->status,
                        'repeated' => true,
                    ];
                }

                $po = DB::table('purchase_orders')->where('id', $purchaseId)->where('tenant_id', $store->tenant_id)->lockForUpdate()->first();
                if (! $po) {
                    throw new RuntimeException('resource.not_found');
                }
                if ((string) $po->store_id !== (string) $store->id) {
                    throw new RuntimeException('purchase.warehouse_required');
                }
                if (in_array((string) $po->status, ['draft', 'cancelled', 'closed', 'fully_received', 'received'], true)) {
                    throw new RuntimeException('conflict.po_cannot_receive:Purchase order cannot receive goods while status is '.$po->status.'.');
                }

                // Lock all purchase_order_lines for this PO to prevent concurrent over-GRN races (DB-24 / SUP-03)
                $lockedPoLines = DB::table('purchase_order_lines')
                    ->where('purchase_order_id', $po->id)
                    ->lockForUpdate()
                    ->get();
                $poLinesById = $lockedPoLines->keyBy('id');
                $poLinesByItem = $lockedPoLines->keyBy('store_item_id');

                // Compute prior received quantities per store_item_id on this PO
                $priorReceivedByItem = DB::table('goods_receipt_lines as grl')
                    ->join('goods_receipts as gr', 'gr.id', '=', 'grl.goods_receipt_id')
                    ->where('gr.purchase_order_id', $po->id)
                    ->groupBy('grl.store_item_id')
                    ->selectRaw('grl.store_item_id, COALESCE(SUM(grl.qty), 0) as qty_sum')
                    ->pluck('qty_sum', 'store_item_id')
                    ->map(static fn ($v): float => (float) $v)
                    ->all();

                // Read optional over-delivery tolerance percent from store settings (defaults to 0%)
                $storeSettings = is_array($store->settings) ? $store->settings : [];
                $overTolerancePct = max(0.0, (float) ($storeSettings['procurement']['over_delivery_tolerance_pct'] ?? 0));

                $receiptId = (string) Str::uuid7();
                $grnSeq = DB::table('goods_receipts')->where('tenant_id', $store->tenant_id)->count() + 1;
                $grnNumber = 'GRN-'.str_pad((string) $grnSeq, 6, '0', STR_PAD_LEFT);

                // Part A4 invariant: GRN ALWAYS posts stock into the destination warehouse itself.
                $targetStockStore = $store;
                $warehouseHubId = $role === 'warehouse' ? (string) $store->id : null;
                $actorId = auth()->id() ? (string) auth()->id() : null;
                $provisioner = app(OpeningStockService::class);

                $grnInsert = [
                    'id' => $receiptId,
                    'tenant_id' => $store->tenant_id,
                    'purchase_order_id' => $po->id,
                    'store_id' => $targetStockStore->id,
                    'client_uuid' => $clientUuid,
                    'status' => 'posted',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('goods_receipts', 'grn_number')) {
                    $grnInsert['grn_number'] = $grnNumber;
                }
                if (Schema::hasColumn('goods_receipts', 'warehouse_hub_id')) {
                    $grnInsert['warehouse_hub_id'] = $warehouseHubId;
                }
                DB::table('goods_receipts')->insert($grnInsert);

                // Precompute PO lines total (net base & with line GST) for pro-rating order-level adjustments & landed WAC (SUP-06)
                $poLinesNetBase = 0;
                $poLinesGrossWithTax = 0;
                foreach ($lockedPoLines as $pl) {
                    $plBase = max(0, (int) round((float) $pl->qty * (int) $pl->cost_paise) - (int) ($pl->discount_paise ?? 0));
                    $plTax = (int) round($plBase * ((int) ($pl->tax_bps ?? 0) / 10000));
                    $poLinesNetBase += $plBase;
                    $poLinesGrossWithTax += ($plBase + $plTax);
                }
                $poOrderDiscountPaise = max(0, (int) ($po->discount_paise ?? 0));
                $poFreightChargesPaise = max(0, (int) ($po->shipping_paise ?? 0))
                    + max(0, (int) ($po->freight_paise ?? 0))
                    + max(0, (int) ($po->other_charges_paise ?? 0));

                $linesPayableWithTax = 0;
                $damagedTotalPaise = 0;
                $hasGrnBatch = Schema::hasColumn('goods_receipt_lines', 'batch_number');
                $hasBatchesTable = Schema::hasTable('stock_batches');
                $hasBucketsTable = Schema::hasTable('stock_condition_buckets');
                $receivedInThisGrnByPoLine = [];

                foreach ($lines as $line) {
                    $poLine = null;
                    if (! empty($line['line_id'])) {
                        $poLine = $poLinesById->get((string) $line['line_id']);
                    } elseif (! empty($line['store_item_id'])) {
                        $poLine = $poLinesByItem->get((string) $line['store_item_id']);
                    }
                    if (! $poLine) {
                        throw new RuntimeException('Unknown purchase line.');
                    }
                    $sourceItem = StoreItem::query()->where('tenant_id', $store->tenant_id)->find($poLine->store_item_id);
                    if (! $sourceItem) {
                        throw new RuntimeException('Unknown item.');
                    }
                    $item = $provisioner->resolveOrProvisionItem($targetStockStore, $sourceItem);
                    $qty = (float) $line['received_qty'];
                    if ($qty < 0) {
                        throw new RuntimeException('Received qty cannot be negative.');
                    }
                    $exception = $line['exception'] ?? null;
                    if ($exception !== null && ! in_array($exception, ['short', 'excess', 'damaged', 'rejected', 'substituted'], true)) {
                        throw new RuntimeException('Unknown receipt exception.');
                    }

                    // Enforce per-line ordered_qty bound (DB-24 / SUP-03)
                    $orderedQty = (float) $poLine->qty;
                    $maxAllowedForLine = $orderedQty * (1 + ($overTolerancePct / 100));
                    $alreadyForLine = ($priorReceivedByItem[(string) $item->id] ?? 0.0)
                        + ((string) $item->id !== (string) $poLine->store_item_id ? ($priorReceivedByItem[(string) $poLine->store_item_id] ?? 0.0) : 0.0)
                        + ($receivedInThisGrnByPoLine[(string) $poLine->id] ?? 0.0);
                    if (($alreadyForLine + $qty) > ($maxAllowedForLine + 0.0001)) {
                        $remainingAllowed = max(0.0, $maxAllowedForLine - $alreadyForLine);
                        throw new RuntimeException("conflict.over_grn:Received quantity ({$qty}) exceeds remaining ordered quantity ({$remainingAllowed}) for line item {$sourceItem->sku}.");
                    }
                    $receivedInThisGrnByPoLine[(string) $poLine->id] = ($receivedInThisGrnByPoLine[(string) $poLine->id] ?? 0.0) + $qty;

                    $batchNumber = trim((string) ($line['batch_number'] ?? ($poLine->batch_number ?? '')));
                    $mfgDate = ! empty($line['manufacturing_date'])
                        ? (string) $line['manufacturing_date']
                        : (! empty($line['mfg_date']) ? (string) $line['mfg_date'] : null);
                    $expiresOn = ! empty($line['expires_on'])
                        ? (string) $line['expires_on']
                        : (! empty($line['expiry_date'])
                            ? (string) $line['expiry_date']
                            : ($poLine->expires_on ?? null));
                    if (($expiresOn === null || $expiresOn === '') && $mfgDate !== null) {
                        $expiresOn = BatchManagementService::computeExpiryDate(
                            $mfgDate,
                            $item->shelf_life_value ?? ($sourceItem->shelf_life_value ?? null),
                            $item->shelf_life_unit ?? ($sourceItem->shelf_life_unit ?? null),
                        );
                    }
                    $exceptionQty = isset($line['exception_qty']) ? (float) $line['exception_qty'] : null;

                    $grnLineRow = [
                        'id' => (string) Str::uuid7(),
                        'goods_receipt_id' => $receiptId,
                        'store_item_id' => $item->id,
                        'qty' => $qty,
                        'cost_paise' => (int) $poLine->cost_paise,
                        'exception' => $exception,
                        'exception_qty' => $exceptionQty,
                        'expires_on' => $expiresOn ?: null,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if ($hasGrnBatch) {
                        $grnLineRow['batch_number'] = $batchNumber !== '' ? $batchNumber : null;
                    }
                    if (Schema::hasColumn('goods_receipt_lines', 'manufacturing_date')) {
                        $grnLineRow['manufacturing_date'] = $mfgDate;
                    }
                    DB::table('goods_receipt_lines')->insert($grnLineRow);

                    if ($qty > 0) {
                        // Compute line payable & landed effective unit cost including pro-rata line discount, order discount, and freight/other charges (SUP-06 / INV-11)
                        $lineRatio = $orderedQty > 0 ? min(1.0, $qty / $orderedQty) : 0.0;
                        $proRataLineDisc = (int) round(((int) ($poLine->discount_paise ?? 0)) * $lineRatio);
                        $lineBase = max(0, (int) round($qty * (int) $poLine->cost_paise) - $proRataLineDisc);
                        $lineTax = (int) round($lineBase * ((int) ($poLine->tax_bps ?? 0) / 10000));
                        $linesPayableWithTax += ($lineBase + $lineTax);

                        $shareOfPo = $poLinesNetBase > 0 ? ($lineBase / $poLinesNetBase) : 0.0;
                        $proratedOrderDiscForWac = (int) round($poOrderDiscountPaise * $shareOfPo);
                        $proratedFreightForWac = (int) round($poFreightChargesPaise * $shareOfPo);
                        $effectiveLandedTotal = max(0, $lineBase - $proratedOrderDiscForWac + $proratedFreightForWac);
                        $effectiveUnitCostPaise = (int) round($effectiveLandedTotal / $qty);

                        $prevOnHand = max(0.0, (float) (DB::table('stock_balances')->where('store_item_id', $item->id)->where('store_id', $item->store_id)->value('on_hand') ?? 0));
                        $this->stock->post(
                            $item,
                            $qty,
                            'receipt',
                            $effectiveUnitCostPaise,
                            false,
                            'goods_receipt',
                            $receiptId,
                            $actorId,
                            $warehouseHubId,
                        );
                        // Moving Weighted Average Cost on every GRN including line discounts & prorated freight/other charges (INV-11)
                        if ($updateItemCosts) {
                            $this->updateWeightedAverageCost($item, $prevOnHand, $qty, $effectiveUnitCostPaise);
                        }

                        if ($hasBatchesTable && ($batchNumber !== '' || ! empty($expiresOn) || $mfgDate !== null)) {
                            $resolvedBatchNum = $batchNumber !== '' ? $batchNumber : BatchManagementService::generateBatchNumber($mfgDate);
                            $existingBatch = DB::table('stock_batches')
                                ->where('tenant_id', $store->tenant_id)
                                ->where('store_item_id', $item->id)
                                ->where('batch_number', $resolvedBatchNum)
                                ->lockForUpdate()
                                ->first();
                            if ($existingBatch) {
                                DB::table('stock_batches')->where('id', $existingBatch->id)->update([
                                    'qty_purchased' => (float) $existingBatch->qty_purchased + $qty,
                                    'qty_remaining' => (float) $existingBatch->qty_remaining + $qty,
                                    'manufacturing_date' => $existingBatch->manufacturing_date ?: $mfgDate,
                                    'expiry_date' => $existingBatch->expiry_date ?: ($expiresOn ?: null),
                                    'cost_paise' => $effectiveUnitCostPaise ?: (int) $existingBatch->cost_paise,
                                    'status' => $existingBatch->status === 'depleted' ? 'active' : $existingBatch->status,
                                    'updated_at' => now(),
                                ]);
                            } else {
                                DB::table('stock_batches')->insert([
                                    'id' => (string) Str::uuid7(),
                                    'tenant_id' => $store->tenant_id,
                                    'store_item_id' => $item->id,
                                    'batch_number' => $resolvedBatchNum,
                                    'manufacturing_date' => $mfgDate,
                                    'expiry_date' => $expiresOn ?: null,
                                    'supplier_id' => $po->supplier_id,
                                    'purchase_id' => $po->id,
                                    'qty_purchased' => $qty,
                                    'qty_remaining' => $qty,
                                    'cost_paise' => $effectiveUnitCostPaise,
                                    'status' => 'active',
                                    'created_at' => now(),
                                    'updated_at' => now(),
                                ]);
                            }
                        }
                    }

                    if ($exception === 'damaged' && $exceptionQty !== null && $exceptionQty > 0 && $hasBucketsTable) {
                        $damagedTotalPaise += (int) round($exceptionQty * (int) $poLine->cost_paise);
                        DB::table('stock_condition_buckets')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $store->tenant_id,
                            'store_id' => $targetStockStore->id,
                            'store_item_id' => $item->id,
                            'condition' => 'damaged',
                            'qty' => $exceptionQty,
                            'reason' => trim((string) ($line['notes'] ?? ('GRN damaged variance on '.$po->number))),
                            'reference_type' => 'goods_receipt',
                            'reference_id' => $receiptId,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }

                // Include pro-rata order-level discount, order tax, and shipping in GRN payable (SUP-06)
                $orderRatio = $poLinesGrossWithTax > 0 ? min(1.0, $linesPayableWithTax / $poLinesGrossWithTax) : 0.0;
                $proRataOrderDisc = (int) round(((int) ($po->discount_paise ?? 0)) * $orderRatio);
                $proRataOrderTax = (int) round(((int) ($po->order_tax_paise ?? 0)) * $orderRatio);
                $proRataShipping = (int) round(((int) ($po->shipping_paise ?? 0)) * $orderRatio);
                $payable = max(0, $linesPayableWithTax - $proRataOrderDisc + $proRataOrderTax + $proRataShipping);

                ActivityLogger::record(
                    tenantId: (string) $store->tenant_id,
                    actorId: $actorId,
                    module: 'procurement',
                    action: 'grn.verified',
                    entityType: 'goods_receipt',
                    entityId: $receiptId,
                    entityLabel: $grnNumber.' ('.$po->number.')',
                    after: [
                        'purchase_order_id' => $po->id,
                        'po_store_id' => $store->id,
                        'posted_store_id' => $targetStockStore->id,
                        'location_role' => $role ?: 'store',
                        'payable_paise' => $payable,
                        'damaged_paise' => $damagedTotalPaise,
                    ],
                );

                if (Schema::hasColumn('goods_receipts', 'good_total_paise')) {
                    DB::table('goods_receipts')->where('id', $receiptId)->update([
                        'good_total_paise' => $payable,
                        'damaged_total_paise' => $damagedTotalPaise,
                        'approved_at' => now(),
                        'updated_at' => now(),
                    ]);
                }

                if ($payable > 0) {
                    DB::table('supplier_ledger_entries')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $store->tenant_id,
                        'supplier_id' => $po->supplier_id,
                        'direction' => 'credit',
                        'amount_paise' => $payable,
                        'reference_type' => 'goods_receipt',
                        'reference_id' => $receiptId,
                        'created_at' => now(),
                    ]);
                }

                // Compute PO completion strictly PER-LINE (over-receiving line A must never mark line B complete!) (SUP-03)
                $totalReceivedByItem = DB::table('goods_receipt_lines as grl')
                    ->join('goods_receipts as gr', 'gr.id', '=', 'grl.goods_receipt_id')
                    ->where('gr.purchase_order_id', $po->id)
                    ->groupBy('grl.store_item_id')
                    ->selectRaw('grl.store_item_id, COALESCE(SUM(grl.qty), 0) as qty_sum')
                    ->pluck('qty_sum', 'store_item_id')
                    ->map(static fn ($v): float => (float) $v)
                    ->all();

                $allLinesComplete = $lockedPoLines->isNotEmpty();
                foreach ($lockedPoLines as $pl) {
                    $plOrdered = (float) $pl->qty;
                    $plItemId = (string) $pl->store_item_id;
                    $plRec = (float) ($totalReceivedByItem[$plItemId] ?? 0.0);
                    if ($plRec <= 0.0001) {
                        // Also check provisioned destination store_item matching same SKU on target store
                        $srcSku = DB::table('store_items')->where('id', $plItemId)->value('sku');
                        if ($srcSku) {
                            $destItemId = DB::table('store_items')
                                ->where('tenant_id', $store->tenant_id)
                                ->where('store_id', $targetStockStore->id)
                                ->where('sku', $srcSku)
                                ->value('id');
                            if ($destItemId && isset($totalReceivedByItem[(string) $destItemId])) {
                                $plRec = (float) $totalReceivedByItem[(string) $destItemId];
                            }
                        }
                    }
                    if ($plRec + 0.0001 < $plOrdered) {
                        $allLinesComplete = false;
                        break;
                    }
                }

                $newGoodReceived = (int) ($po->good_received_paise ?? 0) + $payable;
                $debitNotes = (int) ($po->debit_note_paise ?? 0);
                $newDue = max(0, $newGoodReceived - (int) $po->paid_paise - $debitNotes);
                $newPayStatus = $newDue === 0 && $newGoodReceived > 0 ? 'paid' : ((int) $po->paid_paise > 0 ? 'partial' : 'unpaid');

                $nextLifecycleStage = $allLinesComplete ? 'payment_clearance' : 'partially_received';
                $poUpdate = [
                    'status' => $allLinesComplete ? 'fully_received' : 'partially_received',
                    'due_paise' => $newDue,
                    'payment_status' => $newPayStatus,
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('purchase_orders', 'good_received_paise')) {
                    $poUpdate['good_received_paise'] = $newGoodReceived;
                    $poUpdate['supplier_status'] = 'delivered';
                }
                if (Schema::hasColumn('purchase_orders', 'lifecycle_stage')) {
                    $poUpdate['lifecycle_stage'] = $nextLifecycleStage;
                    if ($allLinesComplete) {
                        $poUpdate['grn_accepted_at'] = now();
                        $poUpdate['payment_clearance_at'] = now();
                    }
                }
                if ($allLinesComplete && Schema::hasColumn('purchase_orders', 'delivery_qr_token')) {
                    $poUpdate['delivery_qr_token'] = null;
                }
                DB::table('purchase_orders')->where('id', $po->id)->update($poUpdate);

                PurchaseLifecycleStateMachine::recordLog(
                    (string) $store->tenant_id,
                    (string) $po->id,
                    (string) ($po->lifecycle_stage ?? 'order_delivered'),
                    $nextLifecycleStage,
                    null,
                    'retailer',
                    $allLinesComplete
                        ? "GRN {$grnNumber} accepted; moved to payment clearance."
                        : "Partial GRN {$grnNumber} accepted; awaiting remaining delivery."
                );
                $freshPo = DB::table('purchase_orders')->where('id', $po->id)->first();
                if ($freshPo) {
                    PurchaseLifecycleStateMachine::dispatchNotifications(
                        $freshPo,
                        $nextLifecycleStage,
                        $allLinesComplete
                            ? "GRN {$grnNumber} accepted."
                            : "Partial GRN {$grnNumber} recorded."
                    );
                }

                AuditLog::write($store->tenant_id, null, 'purchase.goods_receipt', $receiptId);

                return [
                    'id' => $receiptId,
                    'grn_number' => $grnNumber,
                    'purchase_order_id' => $po->id,
                    'status' => 'posted',
                    'good_total_paise' => $payable,
                    'damaged_total_paise' => $damagedTotalPaise,
                    'po_due_paise' => $newDue,
                    'repeated' => false,
                ];
            });
        } catch (QueryException $e) {
            // Handle concurrent duplicate client_uuid unique constraint cleanly as idempotent replay (DB-24)
            $replay = DB::table('goods_receipts')
                ->where('tenant_id', $store->tenant_id)
                ->where('client_uuid', $clientUuid)
                ->first();
            if ($replay) {
                return [
                    'id' => $replay->id,
                    'purchase_order_id' => $replay->purchase_order_id,
                    'status' => $replay->status,
                    'repeated' => true,
                ];
            }
            throw $e;
        }
    }

    /**
     * Recalculate Moving Weighted Average Cost on every goods receipt (INV-11):
     * new_cost = (old_on_hand * old_cost + received_qty * grn_cost) / (old_on_hand + received_qty)
     */
    private function updateWeightedAverageCost(StoreItem $item, float $prevOnHand, float $receivedQty, int $unitCostPaise): void
    {
        if ($unitCostPaise <= 0 || $receivedQty <= 0.0001) {
            return;
        }
        $prevCost = (int) ($item->cost_paise ?? 0);
        if ($prevOnHand <= 0.0001 || $prevCost <= 0) {
            $newAvgCost = $unitCostPaise;
        } else {
            $newAvgCost = (int) round((($prevOnHand * $prevCost) + ($receivedQty * $unitCostPaise)) / ($prevOnHand + $receivedQty));
        }
        DB::table('store_items')->where('id', $item->id)->update([
            'cost_paise' => $newAvgCost,
            'updated_at' => now(),
        ]);
        $item->cost_paise = $newAvgCost;
    }

    /**
     * Upsert a stock_batches row when batch_number or expires_on is provided on direct-received POs (R2-M05).
     */
    private function upsertStockBatch(
        string $tenantId,
        string $storeItemId,
        string $supplierId,
        string $purchaseId,
        string $receiptId,
        float $qty,
        int $costPaise,
        string $batchNumber,
        ?string $expiresOn,
        mixed $timestamp,
        ?string $manufacturingDate = null,
    ): void {
        if ($qty <= 0.0001 || ($batchNumber === '' && ($expiresOn === null || $expiresOn === '') && ($manufacturingDate === null || $manufacturingDate === ''))) {
            return;
        }
        $resolvedBatchNum = $batchNumber !== '' ? $batchNumber : BatchManagementService::generateBatchNumber($manufacturingDate);
        $existingBatch = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $storeItemId)
            ->where('batch_number', $resolvedBatchNum)
            ->lockForUpdate()
            ->first();
        if ($existingBatch) {
            DB::table('stock_batches')->where('id', $existingBatch->id)->update([
                'qty_purchased' => (float) $existingBatch->qty_purchased + $qty,
                'qty_remaining' => (float) $existingBatch->qty_remaining + $qty,
                'manufacturing_date' => $existingBatch->manufacturing_date ?: ($manufacturingDate ?: null),
                'expiry_date' => $existingBatch->expiry_date ?: ($expiresOn ?: null),
                'cost_paise' => $costPaise ?: (int) $existingBatch->cost_paise,
                'status' => $existingBatch->status === 'depleted' ? 'active' : $existingBatch->status,
                'updated_at' => now(),
            ]);
        } else {
            DB::table('stock_batches')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_item_id' => $storeItemId,
                'batch_number' => $resolvedBatchNum,
                'manufacturing_date' => $manufacturingDate ?: null,
                'expiry_date' => $expiresOn ?: null,
                'supplier_id' => $supplierId,
                'purchase_id' => $purchaseId,
                'qty_purchased' => $qty,
                'qty_remaining' => $qty,
                'cost_paise' => $costPaise,
                'status' => 'active',
                'created_at' => $timestamp,
                'updated_at' => $timestamp,
            ]);
        }
    }
}
