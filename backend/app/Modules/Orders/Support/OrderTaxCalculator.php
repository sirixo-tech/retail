<?php

declare(strict_types=1);

namespace App\Modules\Orders\Support;

use App\Modules\Tenancy\Models\Store;
use App\Support\IndianStates;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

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
            $split = $this->splitAmount($netGross, $entry['gst_bps'], $entry['cess_bps'], $inclusive, $interstate);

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
     *   explicit line snapshot -> store_items.gst_bps (when non-null, incl. explicit 0%) -> catalog.tax_classes.gst_bps -> stores.default_gst_bps.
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
        if ($isComposition) {
            return ['gst_bps' => 0, 'cess_bps' => 0];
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
     * Determine whether prices are tax-inclusive using the exact same priority across Quote, PlaceOrder, and InvoiceOrder.
     *
     * @param  array<string, mixed>|null  $addressSnapshot
     */
    public function isTaxInclusive(Store $store, ?array $addressSnapshot = null): bool
    {
        if (is_array($addressSnapshot) && array_key_exists('is_tax_inclusive', $addressSnapshot)) {
            return (bool) $addressSnapshot['is_tax_inclusive'];
        }

        return $store->gst_pricing_mode !== 'exclusive';
    }

    public function normalizeStateCode(string $rawState, string $gstin = ''): string
    {
        return IndianStates::normalizeCode($rawState, $gstin);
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
