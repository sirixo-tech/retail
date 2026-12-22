<?php

declare(strict_types=1);

namespace App\Modules\Orders\Support;

use App\Modules\Tenancy\Models\Store;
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
        $isComposition = (bool) ($store->is_composition_dealer ?? false)
            || (bool) ($storeSettings['tenant']['isCompositionDealer'] ?? false);
        $inclusive = $this->isTaxInclusive($store, $addressSnapshot);

        $dispatchState = $this->normalizeStateCode(
            (string) ($effectiveDispatch->state_code ?? $store->state_code ?? ($storeSettings['tenant']['stateCode'] ?? '')),
            (string) ($effectiveDispatch->gstin ?? $store->gstin ?? ''),
        );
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
            $hsn = ($taxClass && ! empty($taxClass->hsn))
                ? (string) $taxClass->hsn
                : (is_string($itemHsn) && $itemHsn !== '' ? $itemHsn : null);

            $prepared[] = [
                'gross_paise' => $grossPaise,
                'gst_bps' => $rates['gst_bps'],
                'cess_bps' => $rates['cess_bps'],
                'hsn' => $hsn,
            ];
        }

        // Section 15(3) CGST Act: distribute commercial + loyalty discount proportionally across product lines BEFORE tax.
        $effectiveDiscount = min(max(0, $discountPaise), $totalGrossPaise);
        $remainingDiscount = $effectiveDiscount;
        $lastIndex = count($prepared) - 1;

        $taxableSubtotalPaise = 0;
        $cgstPaise = 0;
        $sgstPaise = 0;
        $igstPaise = 0;
        $cessPaise = 0;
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
                'line_total_paise' => $split['line_total_paise'],
            ];

            $taxableSubtotalPaise += $split['taxable_paise'];
            $cgstPaise += $split['cgst_paise'];
            $sgstPaise += $split['sgst_paise'];
            $igstPaise += $split['igst_paise'];
            $cessPaise += $split['cess_paise'];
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
            'goods_total_paise' => $goodsTotalPaise,
            'delivery_fee_paise' => $cleanDelivery,
            'packaging_fee_paise' => $cleanPackaging,
            'grand_total_paise' => $grandTotalPaise,
            'lines' => $computedLines,
        ];
    }

    /**
     * Split a net line amount into taxable value, CGST/SGST or IGST, and Cess.
     *
     * @return array{taxable_paise: int, gst_paise: int, cgst_paise: int, sgst_paise: int, igst_paise: int, cess_paise: int, line_total_paise: int}
     */
    public function splitAmount(int $netAmountPaise, int $gstBps, int $cessBps, bool $inclusive, bool $interstate): array
    {
        $netAmountPaise = max(0, $netAmountPaise);
        $gstBps = max(0, $gstBps);
        $cessBps = max(0, $cessBps);

        if ($inclusive) {
            $combinedBps = $gstBps + $cessBps;
            if ($combinedBps <= 0 || $netAmountPaise === 0) {
                $taxable = $netAmountPaise;
                $cess = 0;
                $gst = 0;
            } else {
                $taxable = (int) round($netAmountPaise * 10000 / (10000 + $combinedBps));
                $cess = $cessBps > 0 ? (int) round($taxable * $cessBps / 10000) : 0;
                $gst = max(0, $netAmountPaise - $taxable - $cess);
            }
            $lineTotal = $taxable + $gst + $cess;
        } else {
            $taxable = $netAmountPaise;
            $gst = $gstBps > 0 ? (int) round($taxable * $gstBps / 10000) : 0;
            $cess = $cessBps > 0 ? (int) round($taxable * $cessBps / 10000) : 0;
            $lineTotal = $taxable + $gst + $cess;
        }

        if ($interstate) {
            $cgst = 0;
            $sgst = 0;
            $igst = $gst;
        } else {
            $cgst = intdiv($gst, 2);
            $sgst = $gst - $cgst;
            $igst = 0;
        }

        return [
            'taxable_paise' => $taxable,
            'gst_paise' => $gst,
            'cgst_paise' => $cgst,
            'sgst_paise' => $sgst,
            'igst_paise' => $igst,
            'cess_paise' => $cess,
            'line_total_paise' => $lineTotal,
        ];
    }

    /**
     * Resolve effective GST & Cess bps for a line, honoring explicit 0% items without overriding to 5%.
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
        } elseif ($taxClass !== null) {
            $tcGst = max(0, (int) ($taxClass->gst_bps ?? 0));
            // Honor explicit 0% tax class (e.g. exempt staples/milk); allow positive store_item override if configured.
            $gstBps = $tcGst > 0 ? $tcGst : ($itemGst > 0 ? $itemGst : 0);
        } elseif ($hasItemGst) {
            // Honor store_items.gst_bps directly (including explicit 0% items — NEVER override to 5%!).
            $gstBps = $itemGst;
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

        $settings = is_array($store->settings) ? $store->settings : [];
        $onlineSettings = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];
        $taxSettings = is_array($onlineSettings['taxSettings'] ?? null) ? $onlineSettings['taxSettings'] : [];
        $taxRates = $onlineSettings['taxRates'] ?? [];
        $firstTaxRate = ! empty($taxRates) && is_array($taxRates) ? ($taxRates[0] ?? null) : null;

        if (array_key_exists('inclusiveInMrp', $taxSettings)) {
            return $taxSettings['inclusiveInMrp'] !== false;
        }
        if (is_array($firstTaxRate) && array_key_exists('inclusiveInMrp', $firstTaxRate)) {
            return $firstTaxRate['inclusiveInMrp'] !== false;
        }

        return $store->gst_pricing_mode !== 'exclusive';
    }

    public function normalizeStateCode(string $rawState, string $gstin = ''): string
    {
        $cleanGstin = strtoupper(trim($gstin));
        if (strlen($cleanGstin) >= 2 && ctype_digit(substr($cleanGstin, 0, 2))) {
            return substr($cleanGstin, 0, 2);
        }

        $clean = strtoupper(trim($rawState));
        if ($clean === '') {
            return '';
        }
        $digits = preg_replace('/\D+/', '', $clean) ?? '';
        if (strlen($digits) >= 2) {
            return substr($digits, 0, 2);
        }

        $map = [
            'JK' => '01', 'JAMMU AND KASHMIR' => '01',
            'HP' => '02', 'HIMACHAL PRADESH' => '02',
            'PB' => '03', 'PUNJAB' => '03',
            'CH' => '04', 'CHANDIGARH' => '04',
            'UK' => '05', 'UTTARAKHAND' => '05',
            'HR' => '06', 'HARYANA' => '06',
            'DL' => '07', 'DELHI' => '07', 'NEW DELHI' => '07',
            'RJ' => '08', 'RAJASTHAN' => '08',
            'UP' => '09', 'UTTAR PRADESH' => '09',
            'BR' => '10', 'BIHAR' => '10',
            'SK' => '11', 'SIKKIM' => '11',
            'AR' => '12', 'ARUNACHAL PRADESH' => '12',
            'NL' => '13', 'NAGALAND' => '13',
            'MN' => '14', 'MANIPUR' => '14',
            'MZ' => '15', 'MIZORAM' => '15',
            'TR' => '16', 'TRIPURA' => '16',
            'ML' => '17', 'MEGHALAYA' => '17',
            'AS' => '18', 'ASSAM' => '18',
            'WB' => '19', 'WEST BENGAL' => '19',
            'JH' => '20', 'JHARKHAND' => '20',
            'OR' => '21', 'OD' => '21', 'ODISHA' => '21',
            'CG' => '22', 'CHHATTISGARH' => '22',
            'MP' => '23', 'MADHYA PRADESH' => '23',
            'GJ' => '24', 'GUJARAT' => '24',
            'MH' => '27', 'MAHARASHTRA' => '27',
            'KA' => '29', 'KARNATAKA' => '29',
            'GA' => '30', 'GOA' => '30',
            'KL' => '32', 'KERALA' => '32',
            'TN' => '33', 'TAMIL NADU' => '33',
            'PY' => '34', 'PUDUCHERRY' => '34',
            'TS' => '36', 'TG' => '36', 'TELANGANA' => '36',
            'AP' => '37', 'ANDHRA PRADESH' => '37',
            'LA' => '38', 'LADAKH' => '38',
        ];

        return $map[$clean] ?? $clean;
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
