<?php

declare(strict_types=1);

namespace App\Modules\Organizations\Services;

use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Modules\Warehouse\Services\FulfillmentWarehouseResolver;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Production Engine for Organization Central Warehouses, Departments & Per-Store Opt-In Supply:
 *  - Phase 1A: Org Central WH, Org Catalog Mapping, Per-Store Opt-In Enrollment, GST Auto-Classification
 *              (Delivery Challan vs Distinct-Person IGST vs Inter-Entity B2B Invoice), Dual-Ledger Indents
 *  - Phase 1B: Direct-to-Customer Online Order Fulfillment from Enrolled Org Central WH with Cross-Tenant
 *              Stock Reservation, Org-Tenant Department Pick Slips, and Bill-to-Ship-to Settlement!
 */
class OrganizationCentralSupplyService
{
    public function __construct(
        private PostStock $stock,
        private FulfillmentWarehouseResolver $resolver,
        private TenantContext $tenantContext,
    ) {}

    /**
     * Classify the Indian GST supply regime between an Organization Central Warehouse and a Member Store.
     *
     * @return array{classification: string, label: string, tax_mode: string, interstate: bool}
     */
    public function classifySupply(?object $orgWh, ?object $orgTenant, ?object $memberStore, ?object $memberTenant): array
    {
        $orgGstin = strtoupper(trim((string) ($orgWh?->gstin ?: $orgTenant?->gstin ?: '')));
        $memGstin = strtoupper(trim((string) ($memberStore?->gstin ?: $memberTenant?->gstin ?: '')));
        $orgState = strtoupper(trim((string) ($orgWh?->state_code ?: (strlen($orgGstin) >= 2 ? substr($orgGstin, 0, 2) : 'KA'))));
        $memState = strtoupper(trim((string) ($memberStore?->state_code ?: (strlen($memGstin) >= 2 ? substr($memGstin, 0, 2) : $orgState))));
        $interstate = $orgState !== '' && $memState !== '' && $orgState !== $memState;

        // Regime 1: Identical GSTIN (same legal entity, same state) -> Non-taxable Delivery Challan (Rule 55 CGST)
        if (($orgGstin !== '' && $orgGstin === $memGstin) || ($orgGstin === '' && $memGstin === '' && ! $interstate)) {
            return [
                'classification' => 'delivery_challan',
                'label' => 'Delivery Challan (0% GST · Rule 55)',
                'tax_mode' => 'none',
                'interstate' => false,
            ];
        }

        // Regime 2: Same 10-char PAN (GSTIN chars 3..12), different state/GSTIN -> Distinct Persons IGST (Sec 25(4))
        $orgPan = strlen($orgGstin) >= 12 ? substr($orgGstin, 2, 10) : '';
        $memPan = strlen($memGstin) >= 12 ? substr($memGstin, 2, 10) : '';
        if ($orgPan !== '' && $orgPan === $memPan) {
            return [
                'classification' => 'distinct_person_igst',
                'label' => 'Distinct Person IGST Invoice (Sec 25(4))',
                'tax_mode' => 'igst',
                'interstate' => true,
            ];
        }

        // Regime 3: Different legal entities (different PANs / franchisee / mall tenant) -> Commercial B2B GST Invoice
        return [
            'classification' => 'inter_entity_b2b',
            'label' => $interstate ? 'Inter-State B2B Tax Invoice (IGST)' : 'Intra-State B2B Tax Invoice (CGST + SGST)',
            'tax_mode' => $interstate ? 'igst' : 'cgst_sgst',
            'interstate' => $interstate,
        ];
    }

    /**
     * Compute unit transfer price in paise according to enrollment pricing mode.
     */
    public function computeTransferPrice(object $orgItem, object $enrollment): int
    {
        $cost = max(0, (int) ($orgItem->cost_paise ?? 0));
        $wholesale = max(0, (int) ($orgItem->wholesale_price_paise ?? 0));
        $mode = (string) ($enrollment->pricing_mode ?? 'at_cost');
        $markupBps = max(0, (int) ($enrollment->markup_bps ?? 0));

        return match ($mode) {
            'wholesale_price' => $wholesale > 0 ? $wholesale : $cost,
            'cost_plus_markup' => (int) round($cost * (1 + ($markupBps / 10000))),
            default => $cost > 0 ? $cost : $wholesale,
        };
    }

    /**
     * Phase 1A: Create a cross-tenant Stock Indent from an enrolled Member Store to an Org Central Warehouse.
     *
     * @param  list<array{org_catalog_item_id: string, requested_qty: float|int|string}>  $lines
     * @return array<string, mixed>
     */
    public function createIndent(
        string $organizationId,
        string $orgWarehouseId,
        string $memberTenantId,
        string $memberStoreId,
        array $lines,
        ?string $actorUserId,
        ?string $notes = null
    ): array {
        return $this->tenantContext->withoutTenantScope(function () use (
            $organizationId,
            $orgWarehouseId,
            $memberTenantId,
            $memberStoreId,
            $lines,
            $actorUserId,
            $notes
        ) {
            return DB::transaction(function () use (
                $organizationId,
                $orgWarehouseId,
                $memberTenantId,
                $memberStoreId,
                $lines,
                $actorUserId,
                $notes
            ) {
                $enrollment = DB::table('org_warehouse_enrollments')
                    ->where('organization_id', $organizationId)
                    ->where('org_warehouse_id', $orgWarehouseId)
                    ->where('member_tenant_id', $memberTenantId)
                    ->where('member_store_id', $memberStoreId)
                    ->where('is_active', true)
                    ->whereIn('enrollment_mode', ['org_replenishment', 'both'])
                    ->first();

                if (! $enrollment) {
                    throw new RuntimeException('Store is not enrolled for Organization Central Warehouse replenishment.');
                }

                $orgTenant = DB::table('tenants')->where('id', $organizationId)->first();
                $memberTenant = DB::table('tenants')->where('id', $memberTenantId)->first();
                $orgWh = DB::table('stores')->where('id', $orgWarehouseId)->where('tenant_id', $organizationId)->first();
                $memberStore = DB::table('stores')->where('id', $memberStoreId)->where('tenant_id', $memberTenantId)->first();

                if (! $orgWh || ! $memberStore) {
                    throw new RuntimeException('Organization warehouse or member store not found.');
                }

                $regime = $this->classifySupply($orgWh, $orgTenant, $memberStore, $memberTenant);
                $indentId = (string) Str::uuid7();
                $seq = DB::table('org_stock_indents')->where('organization_id', $organizationId)->count() + 1;
                $indentNumber = 'IND-'.now()->format('ymd').'-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);

                $subtotal = 0;
                $cgst = 0;
                $sgst = 0;
                $igst = 0;
                $builtLines = [];

                foreach ($lines as $row) {
                    $qty = (float) ($row['requested_qty'] ?? 0);
                    if ($qty <= 0) {
                        continue;
                    }
                    $catItem = DB::table('org_catalog_items')
                        ->where('id', $row['org_catalog_item_id'])
                        ->where('organization_id', $organizationId)
                        ->where('org_warehouse_id', $orgWarehouseId)
                        ->first();
                    if (! $catItem) {
                        throw new RuntimeException('One or more requested items do not exist in this Organization Warehouse.');
                    }

                    $unitPrice = $this->computeTransferPrice($catItem, $enrollment);
                    $lineBase = (int) round($unitPrice * $qty);
                    $gstBps = $regime['tax_mode'] === 'none' ? 0 : max(0, (int) ($catItem->gst_bps ?? 0));
                    $lineTax = $gstBps > 0 ? (int) round(($lineBase * $gstBps) / 10000) : 0;

                    if ($regime['tax_mode'] === 'igst') {
                        $igst += $lineTax;
                    } elseif ($regime['tax_mode'] === 'cgst_sgst') {
                        $half = intdiv($lineTax, 2);
                        $cgst += $half;
                        $sgst += $lineTax - $half;
                    }
                    $subtotal += $lineBase;

                    $builtLines[] = [
                        'id' => (string) Str::uuid7(),
                        'indent_id' => $indentId,
                        'org_catalog_item_id' => (string) $catItem->id,
                        'org_store_item_id' => (string) $catItem->org_store_item_id,
                        'member_store_item_id' => null,
                        'sku' => (string) $catItem->canonical_sku,
                        'name_snapshot' => (string) $catItem->name,
                        'hsn_code' => $catItem->hsn_code,
                        'gst_bps' => $gstBps,
                        'requested_qty' => $qty,
                        'dispatched_qty' => 0,
                        'received_qty' => 0,
                        'unit_transfer_price_paise' => $unitPrice,
                        'tax_paise' => $lineTax,
                        'line_total_paise' => $lineBase + $lineTax,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                }

                if ($builtLines === []) {
                    throw new RuntimeException('Add at least one item with positive quantity.');
                }

                $initialStatus = ! empty($enrollment->auto_approve_indents) ? 'approved' : 'requested';
                $total = $subtotal + $cgst + $sgst + $igst;

                DB::table('org_stock_indents')->insert([
                    'id' => $indentId,
                    'organization_id' => $organizationId,
                    'org_warehouse_id' => $orgWarehouseId,
                    'member_tenant_id' => $memberTenantId,
                    'member_store_id' => $memberStoreId,
                    'indent_number' => $indentNumber,
                    'status' => $initialStatus,
                    'supply_classification' => $regime['classification'],
                    'document_number' => null,
                    'eway_bill_no' => null,
                    'subtotal_paise' => $subtotal,
                    'cgst_paise' => $cgst,
                    'sgst_paise' => $sgst,
                    'igst_paise' => $igst,
                    'total_paise' => $total,
                    'requested_by_user_id' => $actorUserId,
                    'approved_by_user_id' => $initialStatus === 'approved' ? $actorUserId : null,
                    'notes' => $notes,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('org_stock_indent_lines')->insert($builtLines);

                return [
                    'id' => $indentId,
                    'indent_number' => $indentNumber,
                    'status' => $initialStatus,
                    'supply_classification' => $regime['classification'],
                    'supply_label' => $regime['label'],
                    'subtotal_paise' => $subtotal,
                    'cgst_paise' => $cgst,
                    'sgst_paise' => $sgst,
                    'igst_paise' => $igst,
                    'total_paise' => $total,
                    'lines' => $builtLines,
                ];
            });
        });
    }

    /**
     * Phase 1A: Advance an Org Stock Indent through workflow stages with atomic dual-tenant stock ledger updates.
     *  - On 'dispatched': debits ORG Central Warehouse stock_balances + immutable stock_ledger_entries + generates DC/B2B document number!
     *  - On 'received': provisions/maps Member Store StoreItem + price + credits MEMBER stock_balances + immutable stock_ledger_entries!
     */
    public function transitionIndent(
        string $indentId,
        string $toStatus,
        string $actorTenantId,
        ?string $actorUserId,
        ?string $ewayBillNo = null
    ): object {
        $allowed = [
            'requested' => ['approved', 'cancelled'],
            'approved' => ['picking', 'dispatched', 'cancelled'],
            'picking' => ['packed', 'dispatched', 'cancelled'],
            'packed' => ['dispatched', 'cancelled'],
            'dispatched' => ['received'],
        ];

        return $this->tenantContext->withoutTenantScope(function () use ($indentId, $toStatus, $actorTenantId, $actorUserId, $ewayBillNo, $allowed) {
            return DB::transaction(function () use ($indentId, $toStatus, $actorTenantId, $actorUserId, $ewayBillNo, $allowed) {
                $indent = DB::table('org_stock_indents')->where('id', $indentId)->lockForUpdate()->first();
                if (! $indent) {
                    throw new RuntimeException('Indent not found.');
                }

                // Authorization: ORG controls approved/picking/packed/dispatched; ONLY MEMBER confirms received; either can cancel before dispatch
                $isOrg = (string) $indent->organization_id === $actorTenantId;
                $isMember = (string) $indent->member_tenant_id === $actorTenantId;
                if (! $isOrg && ! $isMember) {
                    throw new RuntimeException('Not authorized to access this indent.');
                }
                if (in_array($toStatus, ['approved', 'picking', 'packed', 'dispatched'], true) && ! $isOrg) {
                    throw new RuntimeException('Only the Organization warehouse team can approve, pick, pack, or dispatch indents.');
                }
                if ($toStatus === 'received' && ! $isMember) {
                    throw new RuntimeException('Only the receiving Member Store can confirm GRN receipt of a dispatched indent.');
                }

                $validNext = $allowed[$indent->status] ?? [];
                if (! in_array($toStatus, $validNext, true)) {
                    throw new RuntimeException("Cannot transition indent from {$indent->status} to {$toStatus}.");
                }

                $lines = DB::table('org_stock_indent_lines')->where('indent_id', $indent->id)->get();
                $updates = ['status' => $toStatus, 'updated_at' => now()];

                if ($toStatus === 'approved') {
                    $updates['approved_by_user_id'] = $actorUserId;
                }

                // DISPATCH: Debit ORG Central Warehouse stock atomically (strict no-overselling!) + assign Challan / GST B2B Invoice #
                if ($toStatus === 'dispatched') {
                    $sortedLines = $lines->sortBy('org_store_item_id')->values();
                    foreach ($sortedLines as $line) {
                        $qty = (float) $line->requested_qty;
                        $orgItem = StoreItem::withoutGlobalScope(TenantScope::class)->find($line->org_store_item_id);
                        if (! $orgItem) {
                            throw new RuntimeException("Central warehouse item {$line->sku} no longer exists.");
                        }
                        $balRow = DB::table('stock_balances')
                            ->where('store_id', (string) $indent->org_warehouse_id)
                            ->where('store_item_id', (string) $orgItem->id)
                            ->lockForUpdate()
                            ->first();
                        $avail = $balRow ? max(0.0, (float) $balRow->on_hand - (float) ($balRow->reserved ?? 0)) : 0.0;
                        if ($avail + 0.0001 < $qty) {
                            throw new RuntimeException("Insufficient central warehouse stock for {$line->name_snapshot} (available {$avail}, requested {$qty}).");
                        }
                        $this->stock->post(
                            $orgItem,
                            -1 * $qty,
                            'org_indent_dispatch',
                            (int) $line->unit_transfer_price_paise,
                            false,
                            'org_stock_indent',
                            (string) $indent->id,
                            $actorUserId,
                        );

                        DB::table('org_stock_indent_lines')->where('id', $line->id)->update([
                            'dispatched_qty' => $qty,
                            'updated_at' => now(),
                        ]);
                    }

                    $docPrefix = $indent->supply_classification === 'delivery_challan' ? 'DC-ORG' : 'INV-ORG';
                    $updates['document_number'] = $docPrefix.'-'.now()->format('ymd').'-'.strtoupper(Str::random(4));
                    $updates['dispatched_at'] = now();
                    if ($ewayBillNo) {
                        $updates['eway_bill_no'] = trim($ewayBillNo);
                    }
                }

                // RECEIVE (GRN at Member Store): Map/provision member StoreItem + price + credit MEMBER stock_balances & ledger!
                if ($toStatus === 'received') {
                    $memberStore = Store::withoutGlobalScope(TenantScope::class)->find($indent->member_store_id);
                    if (! $memberStore) {
                        throw new RuntimeException('Destination member store not found.');
                    }

                    foreach ($lines as $line) {
                        $qty = (float) ($line->dispatched_qty > 0 ? $line->dispatched_qty : $line->requested_qty);
                        $orgItem = StoreItem::withoutGlobalScope(TenantScope::class)->find($line->org_store_item_id);
                        $catItem = $line->org_catalog_item_id
                            ? DB::table('org_catalog_items')->where('id', $line->org_catalog_item_id)->first()
                            : null;

                        $memberItem = $this->findOrProvisionMemberStoreItem($memberStore, $orgItem, $catItem, $line);
                        $this->stock->post(
                            $memberItem,
                            $qty,
                            'org_indent_receive',
                            (int) $line->unit_transfer_price_paise,
                            true,
                            'org_stock_indent',
                            (string) $indent->id,
                            $actorUserId,
                        );

                        DB::table('org_stock_indent_lines')->where('id', $line->id)->update([
                            'member_store_item_id' => (string) $memberItem->id,
                            'received_qty' => $qty,
                            'updated_at' => now(),
                        ]);
                    }

                    $updates['received_at'] = now();
                }

                DB::table('org_stock_indents')->where('id', $indent->id)->update($updates);

                return DB::table('org_stock_indents')->where('id', $indent->id)->first();
            });
        });
    }

    /**
     * Phase 1B: Check if a Member Store is actively enrolled for Direct-to-Customer Online Fulfillment
     * from an Organization Central Warehouse, and if so, verify full stock and return the fulfilling ORG warehouse + item mapping!
     *
     * Returns null immediately for standalone tenants OR non-enrolled member stores (0 overhead / 100% isolated!).
     *
     * @param  array<int, array{0: StoreItem, 1: float, 2: int, 3: string}>  $built
     * @return array{org_warehouse: Store, organization_id: string, settlement_type: string, settlement_invoice_no: ?string, settlement_total_paise: int, remapped_built: array<int, array{0: StoreItem, 1: float, 2: int, 3: string}>}|null
     */
    public function resolveDirectOnlineFulfillment(Store $memberStore, array $built): ?array
    {
        if (! Schema::hasTable('org_warehouse_enrollments')) {
            return null;
        }

        return $this->tenantContext->withoutTenantScope(function () use ($memberStore, $built) {
            $memberTenant = DB::table('tenants')->where('id', $memberStore->tenant_id)->first();
            if (! $memberTenant || empty($memberTenant->organization_id)) {
                return null;
            }

            $enrollments = DB::table('org_warehouse_enrollments')
                ->where('organization_id', $memberTenant->organization_id)
                ->where('member_tenant_id', $memberStore->tenant_id)
                ->where('member_store_id', $memberStore->id)
                ->where('is_active', true)
                ->whereIn('enrollment_mode', ['org_online_fulfillment', 'both'])
                ->orderBy('priority')
                ->get();

            if ($enrollments->isEmpty()) {
                return null;
            }

            $orgTenant = DB::table('tenants')->where('id', $memberTenant->organization_id)->first();
            $orgSettings = is_string($orgTenant?->settings ?? null) ? (json_decode((string) $orgTenant->settings, true) ?: []) : [];
            if (empty($orgSettings['central_supply_enabled'])) {
                return null;
            }

            foreach ($enrollments as $enr) {
                $orgWh = Store::withoutGlobalScope(TenantScope::class)
                    ->where('id', $enr->org_warehouse_id)
                    ->where('tenant_id', $enr->organization_id)
                    ->where('status', 'active')
                    ->first();
                if (! $orgWh) {
                    continue;
                }

                $remapped = [];
                $settlementSubtotal = 0;
                $allCovered = true;

                // First resolve all mapped items cleanly, then lock stock_balances in deterministic
                // store_item_id order to prevent overselling & deadlocks during central-supply allocation.
                $resolvedEntries = [];
                foreach ($built as [$memberItem, $qty, $unitPrice, $itemName]) {
                    $orgCat = $this->lookupOrgCatalogItem((string) $enr->organization_id, (string) $orgWh->id, $memberItem);

                    $orgItem = $orgCat
                        ? StoreItem::withoutGlobalScope(TenantScope::class)->find($orgCat->org_store_item_id)
                        : $this->findOrgItemWithoutScope((string) $orgWh->id, $memberItem);

                    if (! $orgItem) {
                        $allCovered = false;
                        break;
                    }

                    $resolvedEntries[] = [
                        'member_item' => $memberItem,
                        'org_cat' => $orgCat,
                        'org_item' => $orgItem,
                        'qty' => (float) $qty,
                        'unit_price' => (int) $unitPrice,
                        'item_name' => (string) $itemName,
                    ];
                }

                if ($allCovered && $resolvedEntries !== []) {
                    $requiredByOrgItem = [];
                    foreach ($resolvedEntries as $entry) {
                        if ($entry['member_item']->track_stock) {
                            $oid = (string) $entry['org_item']->id;
                            $requiredByOrgItem[$oid] = ($requiredByOrgItem[$oid] ?? 0.0) + $entry['qty'];
                        }
                    }

                    if ($requiredByOrgItem !== []) {
                        ksort($requiredByOrgItem);
                        $lockedBalances = DB::table('stock_balances')
                            ->where('store_id', (string) $orgWh->id)
                            ->whereIn('store_item_id', array_keys($requiredByOrgItem))
                            ->orderBy('store_item_id')
                            ->lockForUpdate()
                            ->get(['store_item_id', 'on_hand', 'reserved'])
                            ->keyBy('store_item_id');

                        foreach ($requiredByOrgItem as $oid => $neededQty) {
                            $bal = $lockedBalances->get($oid);
                            $avail = $bal ? max(0.0, (float) $bal->on_hand - (float) ($bal->reserved ?? 0)) : 0.0;
                            if ($avail + 0.0001 < $neededQty) {
                                $allCovered = false;
                                break;
                            }
                        }
                    }

                    if ($allCovered) {
                        foreach ($resolvedEntries as $entry) {
                            $transferUnit = $entry['org_cat']
                                ? $this->computeTransferPrice($entry['org_cat'], $enr)
                                : (int) ($entry['org_item']->cost_paise ?? $entry['unit_price']);
                            $settlementSubtotal += (int) round($transferUnit * $entry['qty']);
                            $remapped[] = [$entry['org_item'], $entry['qty'], $entry['unit_price'], $entry['item_name']];
                        }
                    }
                }

                if ($allCovered && $remapped !== []) {
                    $regime = $this->classifySupply($orgWh, $orgTenant, $memberStore, $memberTenant);
                    $settlementType = match ($regime['classification']) {
                        'delivery_challan' => 'same_gstin_direct',
                        'distinct_person_igst' => 'bill_to_ship_to_igst',
                        default => 'bill_to_ship_to_b2b',
                    };
                    $settlementNo = $settlementType === 'same_gstin_direct'
                        ? null
                        : ('BTS-ORG-'.now()->format('ymd').'-'.strtoupper(Str::random(4)));

                    return [
                        'org_warehouse' => $orgWh,
                        'organization_id' => (string) $enr->organization_id,
                        'settlement_type' => $settlementType,
                        'settlement_invoice_no' => $settlementNo,
                        'settlement_total_paise' => $settlementSubtotal,
                        'remapped_built' => $remapped,
                    ];
                }
            }

            return null;
        });
    }

    /**
     * Phase 1B Cart Quote Parity: check available stock for a single member item at any
     * enrolled Org Central Warehouse (`org_online_fulfillment` or `both`).
     * Returns null when the store is NOT enrolled for direct org online fulfillment.
     */
    public function availableDirectOnlineStockForItem(Store $memberStore, StoreItem $memberItem): ?float
    {
        if (! Schema::hasTable('org_warehouse_enrollments')) {
            return null;
        }

        return $this->tenantContext->withoutTenantScope(function () use ($memberStore, $memberItem): ?float {
            $memberTenant = DB::table('tenants')->where('id', $memberStore->tenant_id)->first();
            if (! $memberTenant || empty($memberTenant->organization_id)) {
                return null;
            }

            $orgTenant = DB::table('tenants')->where('id', $memberTenant->organization_id)->first();
            $orgSettings = is_string($orgTenant?->settings ?? null) ? (json_decode((string) $orgTenant->settings, true) ?: []) : [];
            if (empty($orgSettings['central_supply_enabled'])) {
                return null;
            }

            $enrollments = DB::table('org_warehouse_enrollments')
                ->where('organization_id', $memberTenant->organization_id)
                ->where('member_tenant_id', $memberStore->tenant_id)
                ->where('member_store_id', $memberStore->id)
                ->where('is_active', true)
                ->whereIn('enrollment_mode', ['org_online_fulfillment', 'both'])
                ->orderBy('priority')
                ->get();

            if ($enrollments->isEmpty()) {
                return null;
            }

            $bestAvail = 0.0;
            foreach ($enrollments as $enr) {
                $orgCat = $this->lookupOrgCatalogItem((string) $enr->organization_id, (string) $enr->org_warehouse_id, $memberItem);

                $orgItem = $orgCat
                    ? StoreItem::withoutGlobalScope(TenantScope::class)->find($orgCat->org_store_item_id)
                    : $this->findOrgItemWithoutScope((string) $enr->org_warehouse_id, $memberItem);

                if ($orgItem) {
                    $avail = $this->resolver->availableQtyForStoreItem((string) $enr->org_warehouse_id, (string) $orgItem->id);
                    if ($avail > $bestAvail) {
                        $bestAvail = $avail;
                    }
                }
            }

            return $bestAvail;
        });
    }

    private function lookupOrgCatalogItem(string $organizationId, string $orgWarehouseId, StoreItem $memberItem): ?object
    {
        $masterProductId = trim((string) ($memberItem->master_product_id ?? ''));
        $sku = trim((string) ($memberItem->sku ?? ''));
        if ($masterProductId === '' && $sku === '') {
            return null;
        }

        return DB::table('org_catalog_items')
            ->where('organization_id', $organizationId)
            ->where('org_warehouse_id', $orgWarehouseId)
            ->where(function ($q) use ($masterProductId, $sku): void {
                if ($masterProductId !== '') {
                    $q->where('master_product_id', $masterProductId);
                }
                if ($sku !== '') {
                    if ($masterProductId !== '') {
                        $q->orWhereRaw('LOWER(canonical_sku) = ?', [strtolower($sku)]);
                    } else {
                        $q->whereRaw('LOWER(canonical_sku) = ?', [strtolower($sku)]);
                    }
                }
            })
            ->first();
    }

    private function findOrgItemWithoutScope(string $orgWarehouseId, StoreItem $memberItem): ?StoreItem
    {
        $masterProductId = trim((string) ($memberItem->master_product_id ?? ''));
        if ($masterProductId !== '') {
            $byMaster = StoreItem::withoutGlobalScope(TenantScope::class)
                ->where('store_id', $orgWarehouseId)
                ->where('master_product_id', $masterProductId)
                ->first();
            if ($byMaster) {
                return $byMaster;
            }
        }
        $sku = trim((string) ($memberItem->sku ?? ''));
        if ($sku !== '') {
            return StoreItem::withoutGlobalScope(TenantScope::class)
                ->where('store_id', $orgWarehouseId)
                ->whereRaw('LOWER(sku) = ?', [strtolower($sku)])
                ->first();
        }

        return null;
    }

    private function findOrProvisionMemberStoreItem(Store $memberStore, ?StoreItem $orgItem, ?object $catItem, object $indentLine): StoreItem
    {
        $existing = null;
        if ($catItem && ! empty($catItem->master_product_id)) {
            $existing = StoreItem::withoutGlobalScope(TenantScope::class)
                ->where('store_id', $memberStore->id)
                ->where('master_product_id', $catItem->master_product_id)
                ->first();
        }
        if (! $existing && ! empty($indentLine->sku)) {
            $existing = StoreItem::withoutGlobalScope(TenantScope::class)
                ->where('store_id', $memberStore->id)
                ->whereRaw('LOWER(sku) = ?', [strtolower((string) $indentLine->sku)])
                ->first();
        }

        if ($existing) {
            return $existing;
        }

        $created = StoreItem::withoutGlobalScope(TenantScope::class)->create([
            'tenant_id' => $memberStore->tenant_id,
            'store_id' => $memberStore->id,
            'master_product_id' => $catItem?->master_product_id ?? $orgItem?->master_product_id,
            'sku' => (string) $indentLine->sku,
            'name_override' => (string) $indentLine->name_snapshot,
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'status' => 'active',
            'cost_paise' => (int) $indentLine->unit_transfer_price_paise,
            'gst_bps' => (int) ($indentLine->gst_bps ?? 0),
        ]);

        $priceListId = DB::table('price_lists')
            ->where('tenant_id', $memberStore->tenant_id)
            ->orderByDesc('is_default')
            ->value('id');
        $selling = max((int) ($catItem?->mrp_paise ?? 0), (int) $indentLine->unit_transfer_price_paise);
        if ($priceListId && $selling > 0) {
            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $created->id,
                'price_list_id' => $priceListId,
                'mrp_paise' => $selling,
                'selling_price_paise' => $selling,
                'starts_at' => now(),
                'ends_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        DB::table('stock_balances')->insertOrIgnore([
            'id' => (string) Str::uuid7(),
            'store_id' => $memberStore->id,
            'store_item_id' => $created->id,
            'on_hand' => 0,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $created;
    }
}
