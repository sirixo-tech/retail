<?php

declare(strict_types=1);

namespace App\Services;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Generates NIC Indian E-Way Bill JSON Schema v1.03 (`version` + `billLists[]`)
 * for >₹50,000 inter-branch Stock Transfers (Delivery Challan) and B2B Tax Invoices.
 */
class EWayBillJsonBuilder
{
    private const DEFAULT_THRESHOLD_PAISE = 5000000; // ₹50,000

    /**
     * Build NIC E-Way Bill v1.03 JSON payload for a Stock Transfer.
     *
     * @return array<string, mixed>
     */
    public function forTransfer(string $tenantId, object $transfer): array
    {
        $fromStore = DB::table('stores')->where('id', $transfer->from_store_id)->first();
        $toStore = DB::table('stores')->where('id', $transfer->to_store_id)->first();
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();

        $rawLines = DB::table('stock_transfer_lines as stl')
            ->leftJoin('store_items as si', 'si.id', '=', 'stl.store_item_id')
            ->where('stl.transfer_id', $transfer->id)
            ->get([
                'stl.*',
                'si.sku',
                'si.name_override as item_name',
                'si.cost_paise',
                'si.hsn_code',
                'si.gst_bps',
                'si.cess_bps',
            ]);

        $fromGstin = $this->cleanGstin($fromStore->gstin ?? ($tenant->gstin ?? ''));
        $toGstin = $this->cleanGstin($toStore->gstin ?? ($tenant->gstin ?? ''));
        $fromStateCode = $this->stateCodeInt((string) ($fromStore->state_code ?? ''), $fromGstin);
        $toStateCode = $this->stateCodeInt((string) ($toStore->state_code ?? ''), $toGstin);
        $isInterstate = $fromStateCode > 0 && $toStateCode > 0 && $fromStateCode !== $toStateCode;

        $itemList = [];
        $totalTaxablePaise = 0;
        $totalCgstPaise = 0;
        $totalSgstPaise = 0;
        $totalIgstPaise = 0;
        $totalCessPaise = 0;

        $idx = 1;
        foreach ($rawLines as $line) {
            $qty = (float) ($line->dispatched_qty ?? $line->approved_qty ?? $line->requested_qty ?? $line->qty ?? 0);
            if ($qty <= 0) {
                continue;
            }
            $unitCost = (int) ($line->cost_paise ?? 0);
            $taxablePaise = (int) round($qty * $unitCost);
            $gstBps = (int) ($line->gst_bps ?? 0);
            $cessBps = (int) ($line->cess_bps ?? 0);
            $gstPct = round($gstBps / 100, 2);
            $cessPct = round($cessBps / 100, 2);

            $gstAmt = (int) round(($taxablePaise * $gstBps) / 10000);
            $cessAmt = (int) round(($taxablePaise * $cessBps) / 10000);
            $igstAmt = $isInterstate ? $gstAmt : 0;
            $cgstAmt = $isInterstate ? 0 : intdiv($gstAmt, 2);
            $sgstAmt = $isInterstate ? 0 : ($gstAmt - $cgstAmt);

            $totalTaxablePaise += $taxablePaise;
            $totalCgstPaise += $cgstAmt;
            $totalSgstPaise += $sgstAmt;
            $totalIgstPaise += $igstAmt;
            $totalCessPaise += $cessAmt;

            $itemList[] = [
                'itemNo' => $idx++,
                'productName' => mb_substr((string) ($line->item_name ?: $line->sku ?: 'Item'), 0, 100),
                'productDesc' => mb_substr((string) ($line->item_name ?: $line->sku ?: 'Item'), 0, 100),
                'hsnCode' => $this->hsnInt($line->hsn_code ?? null),
                'quantity' => round($qty, 3),
                'qtyUnit' => 'NOS',
                'taxableAmount' => round($taxablePaise / 100, 2),
                'sgstRate' => $isInterstate ? 0.0 : round($gstPct / 2, 2),
                'cgstRate' => $isInterstate ? 0.0 : round($gstPct / 2, 2),
                'igstRate' => $isInterstate ? $gstPct : 0.0,
                'cessRate' => $cessPct,
            ];
        }

        $totInvPaise = $totalTaxablePaise + $totalCgstPaise + $totalSgstPaise + $totalIgstPaise + $totalCessPaise;
        $thresholdPaise = $this->thresholdPaise($fromStore);

        $docNo = (string) ($transfer->transfer_number ?? ('TR-'.substr((string) $transfer->id, 0, 8)));
        $docDate = Carbon::parse((string) ($transfer->dispatched_at ?? $transfer->created_at ?? now()))->format('d/m/Y');

        $bill = [
            'userGstin' => $fromGstin,
            'supplyType' => 'O',
            'subSupplyType' => 5, // For Own Use / Inter-Branch Stock Transfer
            'subSupplyDesc' => 'Branch Stock Transfer',
            'docType' => 'CHL',
            'docNo' => $docNo,
            'docDate' => $docDate,
            'transType' => 1,
            'fromGstin' => $fromGstin,
            'fromTrdName' => (string) ($fromStore->name ?? $tenant->name ?? 'Origin Warehouse'),
            'fromAddr1' => (string) ($fromStore->address_line ?? 'Warehouse Address'),
            'fromAddr2' => '',
            'fromPlace' => (string) ($fromStore->city ?? ''),
            'fromPincode' => $this->pincodeInt($fromStore->pincode ?? null),
            'fromStateCode' => $fromStateCode,
            'actualFromStateCode' => $fromStateCode,
            'toGstin' => $toGstin !== '' ? $toGstin : 'URP',
            'toTrdName' => (string) ($toStore->name ?? 'Destination Store'),
            'toAddr1' => (string) ($toStore->address_line ?? 'Store Address'),
            'toAddr2' => '',
            'toPlace' => (string) ($toStore->city ?? ''),
            'toPincode' => $this->pincodeInt($toStore->pincode ?? null),
            'toStateCode' => $toStateCode ?: $fromStateCode,
            'actualToStateCode' => $toStateCode ?: $fromStateCode,
            'totalValue' => round($totalTaxablePaise / 100, 2),
            'cgstValue' => round($totalCgstPaise / 100, 2),
            'sgstValue' => round($totalSgstPaise / 100, 2),
            'igstValue' => round($totalIgstPaise / 100, 2),
            'cessValue' => round($totalCessPaise / 100, 2),
            'OthValue' => 0.0,
            'totInvValue' => round($totInvPaise / 100, 2),
            'transMode' => $this->transModeCode((string) ($transfer->transport_mode ?? 'road')),
            'transDistance' => max(1, (int) ($transfer->approx_distance_km ?? 10)),
            'transporterName' => (string) ($transfer->transporter_name ?? ($transfer->carrier_name ?? '')),
            'transporterId' => (string) ($transfer->transporter_id ?? ''),
            'transDocNo' => $docNo,
            'transDocDate' => $docDate,
            'vehicleNo' => strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) ($transfer->vehicle_number ?? '')) ?? ''),
            'vehicleType' => 'R',
            'itemList' => $itemList,
        ];

        return [
            'version' => '1.0.0421',
            'schema_version' => '1.03',
            'requires_eway_bill' => $totInvPaise >= $thresholdPaise,
            'threshold_paise' => $thresholdPaise,
            'total_value_paise' => $totInvPaise,
            'eway_bill_no' => $transfer->eway_bill_no ?? null,
            'eway_bill_valid_until' => $transfer->eway_bill_valid_until ?? null,
            'billLists' => [$bill],
        ];
    }

    /**
     * Build NIC E-Way Bill v1.03 JSON payload for a B2B / Tax Invoice Sale.
     *
     * @return array<string, mixed>
     */
    public function forSale(string $tenantId, object $sale): array
    {
        $store = DB::table('stores')->where('id', $sale->store_id)->first();
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $customer = ! empty($sale->customer_id)
            ? DB::table('customers')->where('id', $sale->customer_id)->first()
            : null;

        $lines = DB::table('sale_lines')->where('sale_id', $sale->id)->get();

        $fromGstin = $this->cleanGstin($store->gstin ?? ($tenant->gstin ?? ''));
        $toGstin = $this->cleanGstin($customer->gstin ?? '');
        $fromStateCode = $this->stateCodeInt((string) ($store->state_code ?? ''), $fromGstin);
        $toStateCode = $this->stateCodeInt('', $toGstin) ?: $fromStateCode;
        $isInterstate = ((int) ($sale->igst_paise ?? 0)) > 0 || ($fromStateCode > 0 && $toStateCode > 0 && $fromStateCode !== $toStateCode);

        $itemList = [];
        $totalTaxablePaise = 0;
        $idx = 1;
        foreach ($lines as $line) {
            $taxablePaise = (int) ($line->taxable_paise ?? 0);
            $totalTaxablePaise += $taxablePaise;
            $gstPct = round(((int) ($line->gst_bps ?? 0)) / 100, 2);
            $cessPct = round(((int) ($line->cess_bps ?? 0)) / 100, 2);

            $itemList[] = [
                'itemNo' => $idx++,
                'productName' => mb_substr((string) ($line->description_snapshot ?? 'Item'), 0, 100),
                'productDesc' => mb_substr((string) ($line->description_snapshot ?? 'Item'), 0, 100),
                'hsnCode' => $this->hsnInt($line->hsn_snapshot ?? null),
                'quantity' => round((float) $line->qty, 3),
                'qtyUnit' => 'NOS',
                'taxableAmount' => round($taxablePaise / 100, 2),
                'sgstRate' => $isInterstate ? 0.0 : round($gstPct / 2, 2),
                'cgstRate' => $isInterstate ? 0.0 : round($gstPct / 2, 2),
                'igstRate' => $isInterstate ? $gstPct : 0.0,
                'cessRate' => $cessPct,
            ];
        }

        $cgstPaise = (int) ($sale->cgst_paise ?? 0);
        $sgstPaise = (int) ($sale->sgst_paise ?? 0);
        $igstPaise = (int) ($sale->igst_paise ?? 0);
        $cessPaise = (int) ($sale->cess_paise ?? 0);
        $totInvPaise = (int) ($sale->total_paise ?? 0);
        if ($totalTaxablePaise === 0) {
            $totalTaxablePaise = max(0, $totInvPaise - $cgstPaise - $sgstPaise - $igstPaise - $cessPaise);
        }

        $thresholdPaise = $this->thresholdPaise($store);
        $docDate = Carbon::parse((string) ($sale->created_at ?? now()))->format('d/m/Y');

        $bill = [
            'userGstin' => $fromGstin,
            'supplyType' => 'O',
            'subSupplyType' => 1, // Supply / B2B Sale
            'docType' => 'INV',
            'docNo' => (string) $sale->number,
            'docDate' => $docDate,
            'transType' => 1,
            'fromGstin' => $fromGstin,
            'fromTrdName' => (string) ($store->name ?? $tenant->name ?? 'Retail Store'),
            'fromAddr1' => (string) ($store->address_line ?? 'Store Address'),
            'fromAddr2' => '',
            'fromPlace' => (string) ($store->city ?? ''),
            'fromPincode' => $this->pincodeInt($store->pincode ?? null),
            'fromStateCode' => $fromStateCode,
            'actualFromStateCode' => $fromStateCode,
            'toGstin' => $toGstin !== '' ? $toGstin : 'URP',
            'toTrdName' => (string) ($customer->name ?? 'Customer'),
            'toAddr1' => (string) ($customer->address_line ?? ($customer->address ?? 'Buyer Address')),
            'toAddr2' => '',
            'toPlace' => (string) ($customer->city ?? ($store->city ?? '')),
            'toPincode' => $this->pincodeInt($customer->pincode ?? ($store->pincode ?? null)),
            'toStateCode' => $toStateCode,
            'actualToStateCode' => $toStateCode,
            'totalValue' => round($totalTaxablePaise / 100, 2),
            'cgstValue' => round($cgstPaise / 100, 2),
            'sgstValue' => round($sgstPaise / 100, 2),
            'igstValue' => round($igstPaise / 100, 2),
            'cessValue' => round($cessPaise / 100, 2),
            'OthValue' => round(((int) ($sale->round_off_paise ?? 0)) / 100, 2),
            'totInvValue' => round($totInvPaise / 100, 2),
            'transMode' => $this->transModeCode((string) ($sale->transport_mode ?? 'road')),
            'transDistance' => max(1, (int) ($sale->approx_distance_km ?? 10)),
            'transporterName' => (string) ($sale->transporter_name ?? ''),
            'transporterId' => (string) ($sale->transporter_id ?? ''),
            'transDocNo' => (string) $sale->number,
            'transDocDate' => $docDate,
            'vehicleNo' => '',
            'vehicleType' => 'R',
            'itemList' => $itemList,
        ];

        return [
            'version' => '1.0.0421',
            'schema_version' => '1.03',
            'requires_eway_bill' => $totInvPaise >= $thresholdPaise,
            'threshold_paise' => $thresholdPaise,
            'total_value_paise' => $totInvPaise,
            'eway_bill_no' => $sale->eway_bill_no ?? null,
            'eway_bill_valid_until' => $sale->eway_bill_valid_until ?? null,
            'billLists' => [$bill],
        ];
    }

    private function thresholdPaise(?object $store): int
    {
        if ($store && property_exists($store, 'eway_bill_threshold_paise') && (int) $store->eway_bill_threshold_paise > 0) {
            return (int) $store->eway_bill_threshold_paise;
        }

        return self::DEFAULT_THRESHOLD_PAISE;
    }

    private function cleanGstin(?string $raw): string
    {
        return strtoupper(trim((string) ($raw ?? '')));
    }

    private function stateCodeInt(string $rawState, string $gstin = ''): int
    {
        if (strlen($gstin) >= 2 && ctype_digit(substr($gstin, 0, 2))) {
            return (int) substr($gstin, 0, 2);
        }
        $digits = preg_replace('/\D+/', '', $rawState) ?? '';
        if (strlen($digits) >= 2) {
            return (int) substr($digits, 0, 2);
        }
        $map = [
            'JK' => 1, 'HP' => 2, 'PB' => 3, 'CH' => 4, 'UK' => 5, 'HR' => 6, 'DL' => 7, 'RJ' => 8,
            'UP' => 9, 'BR' => 10, 'SK' => 11, 'AR' => 12, 'NL' => 13, 'MN' => 14, 'MZ' => 15,
            'TR' => 16, 'ML' => 17, 'AS' => 18, 'WB' => 19, 'JH' => 20, 'OR' => 21, 'CG' => 22,
            'MP' => 23, 'GJ' => 24, 'MH' => 27, 'KA' => 29, 'GA' => 30, 'KL' => 32, 'TN' => 33,
            'PY' => 34, 'TS' => 36, 'TG' => 36, 'AP' => 37, 'LA' => 38,
        ];

        return $map[strtoupper(trim($rawState))] ?? 29;
    }

    private function pincodeInt(?string $raw): int
    {
        $digits = preg_replace('/\D+/', '', (string) ($raw ?? '')) ?? '';

        return strlen($digits) === 6 ? (int) $digits : 560001;
    }

    private function hsnInt(?string $raw): int
    {
        $digits = preg_replace('/\D+/', '', (string) ($raw ?? '')) ?? '';

        return $digits !== '' ? (int) substr($digits, 0, 8) : 9999;
    }

    private function transModeCode(string $mode): int
    {
        return match (strtolower(trim($mode))) {
            'rail', '2' => 2,
            'air', '3' => 3,
            'ship', '4' => 4,
            default => 1, // Road
        };
    }
}
