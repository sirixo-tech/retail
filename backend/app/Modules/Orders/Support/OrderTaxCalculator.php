<?php

declare(strict_types=1);

namespace App\Modules\Orders\Support;

use App\Modules\Tenancy\Models\Store;
use App\Support\IndianStates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * R2-H15: Single canonical Indian GST + Cess + Interstate IGST calculator shared across
 * StorefrontCartQuoteAction, PlaceOrder, and InvoiceOrder so Cart Quote === PlaceOrder === Final Tax Invoice
 * with zero round_off_paise drift.
 */
class OrderTaxCalculator
{
    /**
     * @param  list<array{
     *     item?: ?object,
     *     tax_class_id?: ?string,
     *     tax_class?: ?object,
     *     qty: float|int|string,
     *     unit_price_paise: int,
     *     gross_paise?: ?int,
     *     gst_bps?: ?int,
     *     cess_bps?: ?int,
     * }>  $lines
     * @param  array<string, mixed>|null  $addressSnapshot
     * @return array{
     *     is_composition: bool,
     *     is_tax_inclusive: bool,
     *     is_interstate: bool,
     *     dispatch_state: string,
     *     buyer_state: string,
     *     gross_subtotal_paise: int,
     *     discount_paise: int,
     *     taxable_subtotal_paise: int,
     *     cgst_paise: int,
     *     sgst_paise: int,
     *     igst_paise: int,
     *     cess_paise: int,
     *     gst_paise: int,
     *     total_tax_paise: int,
     *     round_off_paise: int,
     *     goods_total_paise: int,
     *     delivery_fee_paise: int,
     *     packaging_fee_paise: int,
     *     grand_total_paise: int,
     *     lines: list<array{
     *         gross_paise: int,
     *         discount_paise: int,
     *         net_gross_paise: int,
     *         gst_bps: int,
     *         cess_bps: int,
     *         hsn: ?string,
     *         taxable_paise: int,
     *         cgst_paise: int,
     *         sgst_paise: int,
     *         igst_paise: int,
     *         cess_paise: int,
     *         gst_paise: int,
     *         round_off_paise: int,
     *         line_total_paise: int,
     *     }>
     * }
     */
    public function calculate(
        Store $store,
        array $lines,
        int $discountPaise = 0,
        int $deliveryFeePaise = 0,
        int $packagingFeePaise = 0,
        ?Store $dispatchStore = null,
        ?array $addressSnapshot = null,
        ?string $buyerState = null,
        ?string $buyerGstin = null,
    ): array {
        $effectiveDispatch = $dispatchStore ?? $store;
        $storeSettings = is_array($store->settings) ? $store->settings : [];
        $dispatchSettings = is_array($effectiveDispatch->settings) ? $effectiveDispatch->settings : [];
        $isComposition = (bool) ($store->is_composition_dealer ?? false)
            || (bool) ($storeSettings['tenant']['isCompositionDealer'] ?? false);
        $taxConfig = $this->storeTaxConfig($store);
        $taxEnabled = $taxConfig['tax_enabled'];
        $taxScope = $taxConfig['tax_scope'];
        $globalRates = $taxConfig['global_tax_rates'];
        $useGlobalRates = $taxEnabled && ! $isComposition && $taxScope === 'global' && $globalRates !== [];
        $inclusive = $this->isTaxInclusive($store, $addressSnapshot);

        $dispatchState = $this->normalizeStateCode(
            (string) ($effectiveDispatch->state_code ?: ($dispatchSettings['tenant']['stateCode'] ?? '')),
            (string) ($effectiveDispatch->gstin ?? ''),
        );
        if ($dispatchState === '' && (string) $effectiveDispatch->id !== (string) $store->id) {
            $dispatchState = $this->normalizeStateCode(
                (string) ($store->state_code ?: ($storeSettings['tenant']['stateCode'] ?? '')),
                (string) ($store->gstin ?? ''),
            );
        }
        $buyerStateCode = $this->normalizeStateCode(
            (string) ($buyerState ?? ($addressSnapshot['state_code'] ?? $addressSnapshot['state'] ?? '')),
            (string) ($buyerGstin ?? ($addressSnapshot['gstin'] ?? '')),
        );
        $interstate = $dispatchState !== '' && $buyerStateCode !== '' && $dispatchState !== $buyerStateCode;

        // Batch-load missing master_products -> tax_class_id and catalog tax_classes in <= 2 queries.
        $masterIdsToLoad = [];
        $taxClassIdsToLoad = [];
        foreach ($lines as $line) {
            if (! empty($line['tax_class'])) {
                continue;
            }
            if (! empty($line['tax_class_id'])) {
                $taxClassIdsToLoad[(string) $line['tax_class_id']] = true;

                continue;
            }
            $item = $line['item'] ?? null;
            $masterId = $this->readAttr($item, 'master_product_id');
            if (is_string($masterId) && $masterId !== '') {
                $masterIdsToLoad[$masterId] = true;
            }
        }

        $masterTaxClassByMasterId = [];
        if ($masterIdsToLoad !== []) {
            $rows = DB::table($this->catalog('products'))
                ->whereIn('id', array_keys($masterIdsToLoad))
                ->get(['id', 'tax_class_id']);
            foreach ($rows as $row) {
                if (! empty($row->tax_class_id)) {
                    $tcId = (string) $row->tax_class_id;
                    $masterTaxClassByMasterId[(string) $row->id] = $tcId;
                    $taxClassIdsToLoad[$tcId] = true;
                }
            }
        }

        $taxClassesById = [];
        if ($taxClassIdsToLoad !== []) {
            $rows = DB::table($this->catalog('tax_classes'))
                ->whereIn('id', array_keys($taxClassIdsToLoad))
                ->get(['id', 'hsn', 'gst_bps', 'cess_bps']);
            foreach ($rows as $row) {
                $taxClassesById[(string) $row->id] = $row;
            }
        }

        $prepared = [];
        $totalGrossPaise = 0;
        foreach ($lines as $line) {
            $qty = (float) ($line['qty'] ?? 0);
            $unitPaise = (int) ($line['unit_price_paise'] ?? 0);
            $grossPaise = isset($line['gross_paise']) && $line['gross_paise'] !== null
                ? (int) $line['gross_paise']
                : (int) round($unitPaise * $qty);
            $grossPaise = max(0, $grossPaise);
            $totalGrossPaise += $grossPaise;

            $item = $line['item'] ?? null;
            $taxClass = $line['tax_class'] ?? null;
            if (! $taxClass) {
                $tcId = ! empty($line['tax_class_id']) ? (string) $line['tax_class_id'] : null;
                if ($tcId === null) {
                    $masterId = $this->readAttr($item, 'master_product_id');
                    if (is_string($masterId) && isset($masterTaxClassByMasterId[$masterId])) {
                        $tcId = $masterTaxClassByMasterId[$masterId];
                    }
                }
                if ($tcId !== null && isset($taxClassesById[$tcId])) {
                    $taxClass = $taxClassesById[$tcId];
                }
            }

            $rates = $this->resolveLineRates(
                $store,
                $item,
                $taxClass,
                $isComposition,
                array_key_exists('gst_bps', $line) ? $line['gst_bps'] : null,
                array_key_exists('cess_bps', $line) ? $line['cess_bps'] : null,
            );

            $itemHsn = $this->readAttr($item, 'hsn_code');
            $explicitHsn = isset($line['hsn_snapshot']) && is_string($line['hsn_snapshot']) && trim($line['hsn_snapshot']) !== ''
                ? trim($line['hsn_snapshot'])
                : (isset($line['hsn']) && is_string($line['hsn']) && trim($line['hsn']) !== ''
                    ? trim($line['hsn'])
                    : null);
            $hsn = $explicitHsn
                ?? (is_string($itemHsn) && trim($itemHsn) !== ''
                    ? trim($itemHsn)
                    : (($taxClass && ! empty($taxClass->hsn)) ? (string) $taxClass->hsn : null));

            $prepared[] = [
                'gross_paise' => $grossPaise,
                'gst_bps' => $rates['gst_bps'],
                'cess_bps' => $rates['cess_bps'],
                'hsn' => $hsn,
            ];
        }

        // Section 15(3) CGST Act: distribute commercial discounts (promo + coupon) proportionally across product lines BEFORE tax.
        // Loyalty point redemptions are applied post-tax on BOTH POS & Online channels (Q2 = Option A).
        $effectiveDiscount = min(max(0, $discountPaise), $totalGrossPaise);
        $remainingDiscount = $effectiveDiscount;
        $lastIndex = count($prepared) - 1;

        $taxableSubtotalPaise = 0;
        $cgstPaise = 0;
        $sgstPaise = 0;
        $igstPaise = 0;
        $cessPaise = 0;
        $roundOffPaise = 0;
        $goodsTotalPaise = 0;
        $computedLines = [];
        $aggregatedBreakdown = [];

        foreach ($prepared as $idx => $entry) {
            $gross = $entry['gross_paise'];
            $lineDiscount = 0;
            if ($effectiveDiscount > 0 && $totalGrossPaise > 0) {
                if ($idx === $lastIndex) {
                    $lineDiscount = min($remainingDiscount, $gross);
                } else {
                    $share = (int) round(($gross / $totalGrossPaise) * $effectiveDiscount);
                    $lineDiscount = min($share, $remainingDiscount, $gross);
                }
                $remainingDiscount -= $lineDiscount;
            }

            $netGross = max(0, $gross - $lineDiscount);
            $lineBreakdown = [];
            if (! $taxEnabled || $isComposition) {
                $split = [
                    'taxable_paise' => $netGross,
                    'gst_paise' => 0,
                    'cgst_paise' => 0,
                    'sgst_paise' => 0,
                    'igst_paise' => 0,
                    'cess_paise' => 0,
                    'round_off_paise' => 0,
                    'line_total_paise' => $netGross,
                ];
            } elseif ($useGlobalRates) {
                $globalSplit = $this->splitGlobalAmount($netGross, $globalRates, $inclusive, $interstate);
                $split = $globalSplit;
                $lineBreakdown = $globalSplit['tax_breakdown'];
            } else {
                $split = $this->splitAmount($netGross, $entry['gst_bps'], $entry['cess_bps'], $inclusive, $interstate);
                $lineBreakdown = $this->buildStandardLineBreakdown(
                    $entry['gst_bps'],
                    $entry['cess_bps'],
                    $split,
                    $inclusive ? 'inclusive' : 'exclusive',
                    $interstate,
                );
            }

            foreach ($lineBreakdown as $bk) {
                $bKey = strtolower($bk['name']).':'.$bk['rate_bps'].':'.$bk['mode'];
                if (! isset($aggregatedBreakdown[$bKey])) {
                    $aggregatedBreakdown[$bKey] = [
                        'name' => $bk['name'],
                        'rate_bps' => $bk['rate_bps'],
                        'amount_paise' => 0,
                        'mode' => $bk['mode'],
                    ];
                }
                $aggregatedBreakdown[$bKey]['amount_paise'] += $bk['amount_paise'];
            }

            $computedLines[] = [
                'gross_paise' => $gross,
                'discount_paise' => $lineDiscount,
                'net_gross_paise' => $netGross,
                'gst_bps' => $entry['gst_bps'],
                'cess_bps' => $entry['cess_bps'],
                'hsn' => $entry['hsn'],
                'taxable_paise' => $split['taxable_paise'],
                'cgst_paise' => $split['cgst_paise'],
                'sgst_paise' => $split['sgst_paise'],
                'igst_paise' => $split['igst_paise'],
                'cess_paise' => $split['cess_paise'],
                'gst_paise' => $split['gst_paise'],
                'round_off_paise' => $split['round_off_paise'],
                'line_total_paise' => $split['line_total_paise'],
                'tax_breakdown' => $lineBreakdown,
            ];

            $taxableSubtotalPaise += $split['taxable_paise'];
            $cgstPaise += $split['cgst_paise'];
            $sgstPaise += $split['sgst_paise'];
            $igstPaise += $split['igst_paise'];
            $cessPaise += $split['cess_paise'];
            $roundOffPaise += $split['round_off_paise'];
            $goodsTotalPaise += $split['line_total_paise'];
        }

        $cleanDelivery = max(0, $deliveryFeePaise);
        $cleanPackaging = max(0, $packagingFeePaise);
        $totalGstPaise = $cgstPaise + $sgstPaise + $igstPaise;
        $totalTaxPaise = $totalGstPaise + $cessPaise;
        $grandTotalPaise = max(0, $goodsTotalPaise + $cleanDelivery + $cleanPackaging);

        return [
            'tax_enabled' => $taxEnabled,
            'tax_scope' => $taxScope,
            'is_composition' => $isComposition,
            'is_tax_inclusive' => $inclusive,
            'is_interstate' => $interstate,
            'dispatch_state' => $dispatchState,
            'buyer_state' => $buyerStateCode,
            'gross_subtotal_paise' => $totalGrossPaise,
            'discount_paise' => $effectiveDiscount,
            'taxable_subtotal_paise' => $taxableSubtotalPaise,
            'cgst_paise' => $cgstPaise,
            'sgst_paise' => $sgstPaise,
            'igst_paise' => $igstPaise,
            'cess_paise' => $cessPaise,
            'gst_paise' => $totalGstPaise,
            'total_tax_paise' => $totalTaxPaise,
            'round_off_paise' => $roundOffPaise,
            'goods_total_paise' => $goodsTotalPaise,
            'delivery_fee_paise' => $cleanDelivery,
            'packaging_fee_paise' => $cleanPackaging,
            'grand_total_paise' => $grandTotalPaise,
            'tax_breakdown' => array_values($aggregatedBreakdown),
            'lines' => $computedLines,
        ];
    }

    /**
     * Split a net line amount into taxable value, CGST/SGST or IGST, Cess, and Decision D5 symmetric round-off.
     *
     * Decision D5: For intra-state supplies (`$interstate === false`), CGST and SGST are always strictly equal
     * (`cgst_paise === sgst_paise`) for GSTN GSTR-1 `camt == samt` compliance:
     *  - Inclusive pricing absorbs any 1-paise parity adjustment into `taxable_paise` so MRP `line_total_paise` stays exact (`round_off_paise === 0`).
     *  - Exclusive pricing rounds CGST & SGST symmetrically (`round($rawGst / 2)` each) and places the ±1 paise parity adjustment into `round_off_paise` so `taxable + cgst + sgst + cess + round_off === line_total`.
     *
     * @return array{taxable_paise: int, gst_paise: int, cgst_paise: int, sgst_paise: int, igst_paise: int, cess_paise: int, round_off_paise: int, line_total_paise: int}
     */
    public function splitAmount(int $netAmountPaise, int $gstBps, int $cessBps, bool $inclusive, bool $interstate): array
    {
        $netAmountPaise = max(0, $netAmountPaise);
        $gstBps = max(0, $gstBps);
        $cessBps = max(0, $cessBps);
        $roundOff = 0;

        if ($inclusive) {
            $combinedBps = $gstBps + $cessBps;
            if ($combinedBps <= 0 || $netAmountPaise === 0) {
                $taxable = $netAmountPaise;
                $cess = 0;
                $rawGst = 0;
            } elseif ($gstBps === 0) {
                // TAX-06: 0% GST + >0% Cess must never spill a rounding paise into GST.
                $taxable = (int) round($netAmountPaise * 10000 / (10000 + $cessBps));
                $cess = max(0, $netAmountPaise - $taxable);
                $rawGst = 0;
            } else {
                $taxable = (int) round($netAmountPaise * 10000 / (10000 + $combinedBps));
                $cess = $cessBps > 0 ? (int) round($taxable * $cessBps / 10000) : 0;
                $cess = min($cess, $netAmountPaise);
                $rawGst = max(0, $netAmountPaise - $taxable - $cess);
            }

            if ($interstate) {
                $gst = $rawGst;
                $cgst = 0;
                $sgst = 0;
                $igst = $gst;
            } else {
                if (($rawGst % 2) === 1) {
                    $roundedUp = $rawGst + 1;
                    $gst = ($roundedUp + $cess <= $netAmountPaise) ? $roundedUp : max(0, $rawGst - 1);
                    $taxable = max(0, $netAmountPaise - $gst - $cess);
                } else {
                    $gst = $rawGst;
                }
                $cgst = intdiv($gst, 2);
                $sgst = $cgst;
                $igst = 0;
            }
            $lineTotal = $taxable + $gst + $cess;
        } else {
            $taxable = $netAmountPaise;
            $rawGst = $gstBps > 0 ? (int) round($taxable * $gstBps / 10000) : 0;
            $cess = $cessBps > 0 ? (int) round($taxable * $cessBps / 10000) : 0;

            if ($interstate) {
                $gst = $rawGst;
                $cgst = 0;
                $sgst = 0;
                $igst = $gst;
            } else {
                if (($rawGst % 2) === 1) {
                    $half = (int) round($rawGst / 2);
                    $cgst = $half;
                    $sgst = $half;
                    $gst = $cgst + $sgst;
                    $roundOff = $rawGst - $gst;
                } else {
                    $cgst = intdiv($rawGst, 2);
                    $sgst = $cgst;
                    $gst = $rawGst;
                }
                $igst = 0;
            }
            $lineTotal = $taxable + $gst + $cess + $roundOff;
        }

        return [
            'taxable_paise' => $taxable,
            'gst_paise' => $gst,
            'cgst_paise' => $cgst,
            'sgst_paise' => $sgst,
            'igst_paise' => $igst,
            'cess_paise' => $cess,
            'round_off_paise' => $roundOff,
            'line_total_paise' => $lineTotal,
        ];
    }

    /**
     * Resolve effective GST & Cess bps for a line:
     *   - tax_enabled === false or Composition Dealer -> 0 / 0
     *   - tax_scope === 'global' with non-empty global_tax_rates -> aggregated global GST & Cess bps (overrides per-product slabs)
     *   - tax_scope === 'per_product' (default) -> explicit line snapshot -> store_items.gst_bps (when non-null, incl. explicit 0%) -> catalog.tax_classes.gst_bps -> stores.default_gst_bps.
     *
     * @return array{gst_bps: int, cess_bps: int}
     */
    public function resolveLineRates(
        Store $store,
        ?object $item,
        ?object $taxClass,
        bool $isComposition,
        ?int $explicitGstBps = null,
        ?int $explicitCessBps = null,
    ): array {
        $taxConfig = $this->storeTaxConfig($store);
        if ($isComposition || ! $taxConfig['tax_enabled']) {
            return ['gst_bps' => 0, 'cess_bps' => 0];
        }

        if ($taxConfig['tax_scope'] === 'global' && $taxConfig['global_tax_rates'] !== []) {
            $gstBps = 0;
            $cessBps = 0;
            foreach ($taxConfig['global_tax_rates'] as $rate) {
                if ($this->classifyGlobalTaxBucket($rate['name']) === 'cess') {
                    $cessBps += $rate['rate_bps'];
                } else {
                    $gstBps += $rate['rate_bps'];
                }
            }

            return [
                'gst_bps' => min(10000, max(0, $gstBps)),
                'cess_bps' => min(10000, max(0, $cessBps)),
            ];
        }

        [$hasItemGst, $itemGst] = $this->readOptionalIntAttr($item, 'gst_bps');
        [$hasItemCess, $itemCess] = $this->readOptionalIntAttr($item, 'cess_bps');

        if ($explicitGstBps !== null) {
            $gstBps = max(0, $explicitGstBps);
        } elseif ($hasItemGst) {
            // HIGH-10: store_items.gst_bps (when non-null, including explicit 0% exempt) takes precedence over catalog tax_class & store default.
            $gstBps = $itemGst;
        } elseif ($taxClass !== null && isset($taxClass->gst_bps)) {
            $gstBps = max(0, (int) $taxClass->gst_bps);
        } else {
            $gstBps = max(0, (int) ($store->default_gst_bps ?? 0));
        }

        if ($explicitCessBps !== null) {
            $cessBps = max(0, $explicitCessBps);
        } else {
            $tcCess = $taxClass !== null ? max(0, (int) ($taxClass->cess_bps ?? 0)) : 0;
            $cessBps = ($hasItemCess && $itemCess > 0) ? $itemCess : $tcCess;
        }

        return [
            'gst_bps' => $gstBps,
            'cess_bps' => $cessBps,
        ];
    }

    /**
     * Read and normalize additive store tax settings from `stores.settings['tax']` with backwards-compatible defaults.
     *
     * @return array{
     *     tax_enabled: bool,
     *     tax_scope: 'global'|'per_product',
     *     global_tax_rates: list<array{name: string, rate_bps: int, mode: 'inclusive'|'exclusive'|'inherit'}>
     * }
     */
    public function storeTaxConfig(Store $store): array
    {
        $storeSettings = is_array($store->settings) ? $store->settings : [];
        $rawTax = is_array($storeSettings['tax'] ?? null) ? $storeSettings['tax'] : [];

        $taxEnabled = array_key_exists('tax_enabled', $rawTax) ? (bool) $rawTax['tax_enabled'] : true;
        $rawScope = strtolower(trim((string) ($rawTax['tax_scope'] ?? 'per_product')));
        $taxScope = $rawScope === 'global' ? 'global' : 'per_product';
        $globalRates = self::normalizeGlobalTaxRates($rawTax['global_tax_rates'] ?? []);

        return [
            'tax_enabled' => $taxEnabled,
            'tax_scope' => $taxScope,
            'global_tax_rates' => $globalRates,
        ];
    }

    /**
     * Format normalized global tax rates for API responses (includes both `rate_bps` and `rate_percent`).
     *
     * @param  list<array{name: string, rate_bps: int, mode: 'inclusive'|'exclusive'|'inherit'}>  $rates
     * @return list<array{name: string, rate_bps: int, rate_percent: float, mode: 'inclusive'|'exclusive'|'inherit'}>
     */
    public static function formatGlobalTaxRatesForApi(array $rates): array
    {
        return array_map(static fn (array $r): array => [
            'name' => $r['name'],
            'rate_bps' => $r['rate_bps'],
            'rate_percent' => round($r['rate_bps'] / 100, 2),
            'mode' => $r['mode'],
        ], $rates);
    }

    /**
     * Sanitize and clamp incoming global_tax_rates rows (max 10 rows, rate_bps 0..10000).
     *
     * @return list<array{name: string, rate_bps: int, mode: 'inclusive'|'exclusive'|'inherit'}>
     */
    public static function normalizeGlobalTaxRates(mixed $raw): array
    {
        if (! is_array($raw)) {
            return [];
        }

        $out = [];
        foreach ($raw as $entry) {
            if (! is_array($entry)) {
                continue;
            }
            $name = Str::limit(trim((string) ($entry['name'] ?? '')), 40, '');
            if ($name === '') {
                continue;
            }

            if (array_key_exists('rate_bps', $entry) && $entry['rate_bps'] !== null && is_numeric($entry['rate_bps'])) {
                $rateBps = max(0, min(10000, (int) round((float) $entry['rate_bps'])));
            } elseif (array_key_exists('rate_percent', $entry) && $entry['rate_percent'] !== null && is_numeric($entry['rate_percent'])) {
                $rateBps = max(0, min(10000, (int) round(((float) $entry['rate_percent']) * 100)));
            } else {
                $rateBps = 0;
            }

            $rawMode = strtolower(trim((string) ($entry['mode'] ?? 'inherit')));
            $mode = in_array($rawMode, ['inclusive', 'exclusive', 'inherit'], true) ? $rawMode : 'inherit';

            $out[] = [
                'name' => $name,
                'rate_bps' => $rateBps,
                'mode' => $mode,
            ];

            if (count($out) >= 10) {
                break;
            }
        }

        return $out;
    }

    /**
     * Determine whether prices are tax-inclusive using the exact same priority across Quote, PlaceOrder, and InvoiceOrder.
     *
     * @param  array<string, mixed>|null  $addressSnapshot
     */
    public function isTaxInclusive(Store $store, ?array $addressSnapshot = null): bool
    {
        if (is_array($addressSnapshot) && array_key_exists('is_tax_inclusive', $addressSnapshot)) {
            return (bool) $addressSnapshot['is_tax_inclusive'];
        }

        $taxConfig = $this->storeTaxConfig($store);
        if ($taxConfig['tax_scope'] === 'global' && $taxConfig['global_tax_rates'] !== []) {
            $modes = [];
            foreach ($taxConfig['global_tax_rates'] as $rate) {
                if ($rate['mode'] === 'inclusive' || $rate['mode'] === 'exclusive') {
                    $modes[$rate['mode']] = true;
                }
            }
            if (count($modes) === 1) {
                return isset($modes['inclusive']);
            }
        }

        return $store->gst_pricing_mode !== 'exclusive';
    }

    public function normalizeStateCode(string $rawState, string $gstin = ''): string
    {
        return IndianStates::normalizeCode($rawState, $gstin);
    }

    /**
     * Split a net line amount using store-level `global_tax_rates`, preserving Decision D5 symmetric CGST == SGST,
     * automatic inter-state CGST+SGST -> IGST conversion, and exact integer paise reconciliation.
     *
     * @param  list<array{name: string, rate_bps: int, mode: 'inclusive'|'exclusive'|'inherit'}>  $globalRates
     * @return array{
     *     taxable_paise: int,
     *     gst_paise: int,
     *     cgst_paise: int,
     *     sgst_paise: int,
     *     igst_paise: int,
     *     cess_paise: int,
     *     round_off_paise: int,
     *     line_total_paise: int,
     *     tax_breakdown: list<array{name: string, rate_bps: int, amount_paise: int, mode: 'inclusive'|'exclusive'}>
     * }
     */
    private function splitGlobalAmount(int $netAmountPaise, array $globalRates, bool $storeInclusive, bool $interstate): array
    {
        $netAmountPaise = max(0, $netAmountPaise);
        $incRows = [];
        $excRows = [];

        foreach ($globalRates as $row) {
            $rowInclusive = match ($row['mode']) {
                'inclusive' => true,
                'exclusive' => false,
                default => $storeInclusive,
            };
            $bucket = $this->classifyGlobalTaxBucket($row['name']);
            $entry = [
                'name' => $row['name'],
                'rate_bps' => $row['rate_bps'],
                'bucket' => $bucket,
                'mode' => $rowInclusive ? 'inclusive' : 'exclusive',
            ];
            if ($rowInclusive) {
                $incRows[] = $entry;
            } else {
                $excRows[] = $entry;
            }
        }

        // 1. Inclusive global rows (extracted from netAmountPaise)
        $taxable = $netAmountPaise;
        $incCgst = 0;
        $incSgst = 0;
        $incIgst = 0;
        $incCess = 0;
        $incBreakdown = [];

        if ($incRows !== [] && $netAmountPaise > 0) {
            $incBuckets = $this->sumRateBuckets($incRows);
            $incTotalBps = $incBuckets['gst_bps'] + $incBuckets['cess_bps'];
            $isSymmetricOrInterstate = $interstate || ($incBuckets['igst_bps'] === 0 && $incBuckets['cgst_bps'] === $incBuckets['sgst_bps']);

            if ($incTotalBps > 0) {
                if ($isSymmetricOrInterstate) {
                    $incSplit = $this->splitAmount($netAmountPaise, $incBuckets['gst_bps'], $incBuckets['cess_bps'], true, $interstate);
                    $taxable = $incSplit['taxable_paise'];
                    $incCgst = $incSplit['cgst_paise'];
                    $incSgst = $incSplit['sgst_paise'];
                    $incIgst = $incSplit['igst_paise'];
                    $incCess = $incSplit['cess_paise'];
                } else {
                    $taxable = (int) round($netAmountPaise * 10000 / (10000 + $incTotalBps));
                    $totalIncTax = max(0, $netAmountPaise - $taxable);
                    $weights = [
                        'cgst' => $incBuckets['cgst_bps'] * 2 + $incBuckets['custom_bps'],
                        'sgst' => $incBuckets['sgst_bps'] * 2 + $incBuckets['custom_bps'],
                        'igst' => $incBuckets['igst_bps'] * 2,
                        'cess' => $incBuckets['cess_bps'] * 2,
                    ];
                    $alloc = $this->allocateByWeights($totalIncTax, $weights);
                    $incCgst = $alloc['cgst'];
                    $incSgst = $alloc['sgst'];
                    $incIgst = $alloc['igst'];
                    $incCess = $alloc['cess'];
                }
            }

            $incBreakdown = $this->buildGroupBreakdown($incRows, $incCgst, $incSgst, $incIgst, $incCess, 'inclusive', $interstate);
        }

        // 2. Exclusive global rows (added on top of extracted taxable base)
        $excCgst = 0;
        $excSgst = 0;
        $excIgst = 0;
        $excCess = 0;
        $excRoundOff = 0;
        $excBreakdown = [];

        if ($excRows !== [] && $taxable > 0) {
            $excBuckets = $this->sumRateBuckets($excRows);
            $excTotalBps = $excBuckets['gst_bps'] + $excBuckets['cess_bps'];
            $isSymmetricOrInterstate = $interstate || ($excBuckets['igst_bps'] === 0 && $excBuckets['cgst_bps'] === $excBuckets['sgst_bps']);

            if ($excTotalBps > 0) {
                if ($isSymmetricOrInterstate) {
                    $excSplit = $this->splitAmount($taxable, $excBuckets['gst_bps'], $excBuckets['cess_bps'], false, $interstate);
                    $excCgst = $excSplit['cgst_paise'];
                    $excSgst = $excSplit['sgst_paise'];
                    $excIgst = $excSplit['igst_paise'];
                    $excCess = $excSplit['cess_paise'];
                    $excRoundOff = $excSplit['round_off_paise'];
                } else {
                    $customHalfRaw = $excBuckets['custom_bps'] > 0 ? (int) round($taxable * $excBuckets['custom_bps'] / 10000) : 0;
                    $customHalf = intdiv($customHalfRaw, 2);
                    $customRem = $customHalfRaw - ($customHalf * 2);
                    $excCgst = ($excBuckets['cgst_bps'] > 0 ? (int) round($taxable * $excBuckets['cgst_bps'] / 10000) : 0) + $customHalf;
                    $excSgst = ($excBuckets['sgst_bps'] > 0 ? (int) round($taxable * $excBuckets['sgst_bps'] / 10000) : 0) + $customHalf + $customRem;
                    $excIgst = $excBuckets['igst_bps'] > 0 ? (int) round($taxable * $excBuckets['igst_bps'] / 10000) : 0;
                    $excCess = $excBuckets['cess_bps'] > 0 ? (int) round($taxable * $excBuckets['cess_bps'] / 10000) : 0;
                }
            }

            $excBreakdown = $this->buildGroupBreakdown($excRows, $excCgst, $excSgst, $excIgst, $excCess, 'exclusive', $interstate);
        }

        $cgst = $incCgst + $excCgst;
        $sgst = $incSgst + $excSgst;
        $igst = $incIgst + $excIgst;
        $cess = $incCess + $excCess;
        $gst = $cgst + $sgst + $igst;
        $lineTotal = $taxable + $gst + $cess + $excRoundOff;

        return [
            'taxable_paise' => $taxable,
            'gst_paise' => $gst,
            'cgst_paise' => $cgst,
            'sgst_paise' => $sgst,
            'igst_paise' => $igst,
            'cess_paise' => $cess,
            'round_off_paise' => $excRoundOff,
            'line_total_paise' => $lineTotal,
            'tax_breakdown' => array_merge($incBreakdown, $excBreakdown),
        ];
    }

    /**
     * Classify a global tax rate row name into its canonical Indian GST bucket.
     *
     * @return 'cgst'|'sgst'|'igst'|'cess'|'custom'
     */
    private function classifyGlobalTaxBucket(string $name): string
    {
        $lower = strtolower(trim($name));
        if (str_contains($lower, 'cgst')) {
            return 'cgst';
        }
        if (str_contains($lower, 'sgst') || str_contains($lower, 'utgst')) {
            return 'sgst';
        }
        if (str_contains($lower, 'igst')) {
            return 'igst';
        }
        if (str_contains($lower, 'cess')) {
            return 'cess';
        }

        return 'custom';
    }

    /**
     * @param  list<array{name: string, rate_bps: int, bucket: string, mode: 'inclusive'|'exclusive'}>  $rows
     * @return array{cgst_bps: int, sgst_bps: int, igst_bps: int, cess_bps: int, custom_bps: int, gst_bps: int}
     */
    private function sumRateBuckets(array $rows): array
    {
        $cgstBps = 0;
        $sgstBps = 0;
        $igstBps = 0;
        $cessBps = 0;
        $customBps = 0;

        foreach ($rows as $row) {
            match ($row['bucket']) {
                'cgst' => $cgstBps += $row['rate_bps'],
                'sgst' => $sgstBps += $row['rate_bps'],
                'igst' => $igstBps += $row['rate_bps'],
                'cess' => $cessBps += $row['rate_bps'],
                default => $customBps += $row['rate_bps'],
            };
        }

        return [
            'cgst_bps' => $cgstBps,
            'sgst_bps' => $sgstBps,
            'igst_bps' => $igstBps,
            'cess_bps' => $cessBps,
            'custom_bps' => $customBps,
            'gst_bps' => $cgstBps + $sgstBps + $igstBps + $customBps,
        ];
    }

    /**
     * Proportionally allocate an integer paise total across named weights with exact sum preservation.
     *
     * @param  array<string, int>  $weights
     * @return array<string, int>
     */
    private function allocateByWeights(int $total, array $weights): array
    {
        $result = [];
        $positiveKeys = [];
        $weightSum = 0;
        foreach ($weights as $k => $w) {
            $cleanW = max(0, $w);
            $result[$k] = 0;
            if ($cleanW > 0) {
                $positiveKeys[] = $k;
                $weightSum += $cleanW;
            }
        }
        if ($total <= 0 || $weightSum <= 0 || $positiveKeys === []) {
            return $result;
        }

        $remaining = $total;
        $lastIdx = count($positiveKeys) - 1;
        foreach ($positiveKeys as $idx => $key) {
            if ($idx === $lastIdx) {
                $result[$key] = max(0, $remaining);
            } else {
                $share = min($remaining, (int) round(($total * $weights[$key]) / $weightSum));
                $result[$key] = max(0, $share);
                $remaining -= $result[$key];
            }
        }

        return $result;
    }

    /**
     * Build itemized breakdown entries for a group of inclusive or exclusive global tax rows.
     *
     * @param  list<array{name: string, rate_bps: int, bucket: string, mode: 'inclusive'|'exclusive'}>  $rows
     * @param  'inclusive'|'exclusive'  $mode
     * @return list<array{name: string, rate_bps: int, amount_paise: int, mode: 'inclusive'|'exclusive'}>
     */
    private function buildGroupBreakdown(
        array $rows,
        int $cgstPaise,
        int $sgstPaise,
        int $igstPaise,
        int $cessPaise,
        string $mode,
        bool $interstate,
    ): array {
        $breakdown = [];
        $cessRows = [];
        $nonCessRows = [];

        foreach ($rows as $row) {
            if ($row['bucket'] === 'cess') {
                $cessRows[] = $row;
            } else {
                $nonCessRows[] = $row;
            }
        }

        if ($nonCessRows !== []) {
            if ($interstate) {
                $gstCombinedBps = 0;
                $customRows = [];
                foreach ($nonCessRows as $r) {
                    if (in_array($r['bucket'], ['cgst', 'sgst', 'igst'], true)) {
                        $gstCombinedBps += $r['rate_bps'];
                    } else {
                        $customRows[] = $r;
                    }
                }
                $targets = [];
                if ($gstCombinedBps > 0) {
                    $targets[] = ['name' => 'IGST', 'rate_bps' => $gstCombinedBps];
                }
                foreach ($customRows as $cr) {
                    $targets[] = ['name' => $cr['name'], 'rate_bps' => $cr['rate_bps']];
                }
                $weights = [];
                foreach ($targets as $i => $t) {
                    $weights[(string) $i] = $t['rate_bps'];
                }
                $alloc = $this->allocateByWeights($igstPaise, $weights);
                foreach ($targets as $i => $t) {
                    $breakdown[] = [
                        'name' => $t['name'],
                        'rate_bps' => $t['rate_bps'],
                        'amount_paise' => $alloc[(string) $i] ?? 0,
                        'mode' => $mode,
                    ];
                }
            } else {
                $igstRows = [];
                $intraGstRows = [];
                foreach ($nonCessRows as $r) {
                    if ($r['bucket'] === 'igst') {
                        $igstRows[] = $r;
                    } else {
                        $intraGstRows[] = $r;
                    }
                }

                if ($intraGstRows !== []) {
                    $hasCustom = false;
                    foreach ($intraGstRows as $r) {
                        if ($r['bucket'] === 'custom') {
                            $hasCustom = true;
                            break;
                        }
                    }

                    if (! $hasCustom) {
                        $cgstRows = array_values(array_filter($intraGstRows, static fn (array $r): bool => $r['bucket'] === 'cgst'));
                        $sgstRows = array_values(array_filter($intraGstRows, static fn (array $r): bool => $r['bucket'] === 'sgst'));

                        $cgstWeights = [];
                        foreach ($cgstRows as $i => $r) {
                            $cgstWeights[(string) $i] = $r['rate_bps'];
                        }
                        $cgstAlloc = $this->allocateByWeights($cgstPaise, $cgstWeights);
                        $cgstCursor = 0;

                        $sgstWeights = [];
                        foreach ($sgstRows as $i => $r) {
                            $sgstWeights[(string) $i] = $r['rate_bps'];
                        }
                        $sgstAlloc = $this->allocateByWeights($sgstPaise, $sgstWeights);
                        $sgstCursor = 0;

                        foreach ($intraGstRows as $r) {
                            if ($r['bucket'] === 'cgst') {
                                $amt = $cgstAlloc[(string) $cgstCursor] ?? 0;
                                $cgstCursor++;
                            } else {
                                $amt = $sgstAlloc[(string) $sgstCursor] ?? 0;
                                $sgstCursor++;
                            }
                            $breakdown[] = [
                                'name' => $r['name'],
                                'rate_bps' => $r['rate_bps'],
                                'amount_paise' => $amt,
                                'mode' => $mode,
                            ];
                        }
                    } else {
                        $weights = [];
                        foreach ($intraGstRows as $i => $r) {
                            $weights[(string) $i] = $r['rate_bps'];
                        }
                        $alloc = $this->allocateByWeights($cgstPaise + $sgstPaise, $weights);
                        foreach ($intraGstRows as $i => $r) {
                            $breakdown[] = [
                                'name' => $r['name'],
                                'rate_bps' => $r['rate_bps'],
                                'amount_paise' => $alloc[(string) $i] ?? 0,
                                'mode' => $mode,
                            ];
                        }
                    }
                }

                if ($igstRows !== []) {
                    $weights = [];
                    foreach ($igstRows as $i => $r) {
                        $weights[(string) $i] = $r['rate_bps'];
                    }
                    $alloc = $this->allocateByWeights($igstPaise, $weights);
                    foreach ($igstRows as $i => $r) {
                        $breakdown[] = [
                            'name' => $r['name'],
                            'rate_bps' => $r['rate_bps'],
                            'amount_paise' => $alloc[(string) $i] ?? 0,
                            'mode' => $mode,
                        ];
                    }
                }
            }
        }

        if ($cessRows !== []) {
            $weights = [];
            foreach ($cessRows as $i => $r) {
                $weights[(string) $i] = $r['rate_bps'];
            }
            $alloc = $this->allocateByWeights($cessPaise, $weights);
            foreach ($cessRows as $i => $r) {
                $breakdown[] = [
                    'name' => $r['name'],
                    'rate_bps' => $r['rate_bps'],
                    'amount_paise' => $alloc[(string) $i] ?? 0,
                    'mode' => $mode,
                ];
            }
        }

        return $breakdown;
    }

    /**
     * @param  array{cgst_paise: int, sgst_paise: int, igst_paise: int, cess_paise: int}  $split
     * @param  'inclusive'|'exclusive'  $mode
     * @return list<array{name: string, rate_bps: int, amount_paise: int, mode: 'inclusive'|'exclusive'}>
     */
    private function buildStandardLineBreakdown(int $gstBps, int $cessBps, array $split, string $mode, bool $interstate): array
    {
        $out = [];
        if ($interstate) {
            if ($gstBps > 0 || $split['igst_paise'] > 0) {
                $out[] = ['name' => 'IGST', 'rate_bps' => $gstBps, 'amount_paise' => $split['igst_paise'], 'mode' => $mode];
            }
        } else {
            if ($gstBps > 0 || $split['cgst_paise'] > 0 || $split['sgst_paise'] > 0) {
                $halfBps = intdiv($gstBps, 2);
                $otherHalfBps = $gstBps - $halfBps;
                $out[] = ['name' => 'CGST', 'rate_bps' => $halfBps, 'amount_paise' => $split['cgst_paise'], 'mode' => $mode];
                $out[] = ['name' => 'SGST', 'rate_bps' => $otherHalfBps, 'amount_paise' => $split['sgst_paise'], 'mode' => $mode];
            }
        }
        if ($cessBps > 0 || $split['cess_paise'] > 0) {
            $out[] = ['name' => 'Cess', 'rate_bps' => $cessBps, 'amount_paise' => $split['cess_paise'], 'mode' => $mode];
        }

        return $out;
    }

    /**
     * @return array{0: bool, 1: int}
     */
    private function readOptionalIntAttr(?object $obj, string $key): array
    {
        if ($obj === null) {
            return [false, 0];
        }
        if ($obj instanceof Model) {
            $attrs = $obj->getAttributes();
            if (array_key_exists($key, $attrs) && $attrs[$key] !== null) {
                return [true, max(0, (int) $attrs[$key])];
            }

            return [false, 0];
        }
        if (property_exists($obj, $key) && $obj->{$key} !== null) {
            return [true, max(0, (int) $obj->{$key})];
        }

        return [false, 0];
    }

    private function readAttr(?object $obj, string $key): mixed
    {
        if ($obj === null) {
            return null;
        }
        if ($obj instanceof Model) {
            return $obj->getAttribute($key);
        }

        return property_exists($obj, $key) ? $obj->{$key} : null;
    }

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }
}
