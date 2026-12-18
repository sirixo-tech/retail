<?php

namespace App\Services;

use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class GSTRReportService
{
    /**
     * Generate complete GSTR-1 JSON compliant with GST Portal schema.
     */
    public function generateGSTR1(string $tenantId, string $month): array
    {
        return Tenant::acting($tenantId, function () use ($tenantId, $month) {
            $date = Carbon::parse($month.'-01');
            $start = (clone $date)->startOfMonth();
            $end = (clone $date)->endOfMonth();

            [$gstin, $homeState] = $this->resolveTenantGstinAndState($tenantId);

            $b2b = $this->getB2BInvoices($tenantId, $start, $end);
            $b2cl = $this->getB2CLargeInvoices($tenantId, $start, $end, $homeState);
            $b2cs = $this->getB2CSmallSummary($tenantId, $start, $end, $homeState);
            $hsn = $this->getHSNSummary($tenantId, $start, $end);
            $cdn = $this->getCreditNotes($tenantId, $start, $end, $homeState);

            return [
                'gstin' => $gstin,
                'fp' => $date->format('mY'), // e.g., "102024"
                'cur_gt' => 0.0,
                'b2b' => $b2b,
                'b2cl' => $b2cl,
                'b2cs' => $b2cs,
                'cdnr' => $cdn['cdnr'],
                'cdnur' => $cdn['cdnur'],
                'hsn' => $hsn,
            ];
        });
    }

    /**
     * Resolve the tenant's real GSTIN and 2-digit GST state code from store/tenant records (FLOW-31).
     *
     * @return array{0: string, 1: string}
     */
    private function resolveTenantGstinAndState(string $tenantId): array
    {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $store = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();

        $storeSettings = [];
        if ($store && ! empty($store->settings)) {
            $decoded = is_string($store->settings) ? json_decode($store->settings, true) : (is_array($store->settings) ? $store->settings : []);
            if (is_array($decoded)) {
                $storeSettings = $decoded;
            }
        }

        $gstin = strtoupper(trim((string) (
            ($store->gstin ?? '')
            ?: ($storeSettings['tenant']['gstin'] ?? '')
            ?: ($tenant->gstin ?? '')
        )));

        $rawState = (string) (
            ($store->state_code ?? '')
            ?: ($storeSettings['tenant']['stateCode'] ?? '')
        );
        $stateCode = $this->extractStateCode($rawState, $gstin);

        return [$gstin, $stateCode];
    }

    private function extractStateCode(string $rawState, string $gstin = '', ?string $addressSnapshot = null): string
    {
        $cleanGstin = strtoupper(trim($gstin));
        if (strlen($cleanGstin) >= 2 && ctype_digit(substr($cleanGstin, 0, 2))) {
            return substr($cleanGstin, 0, 2);
        }

        if ($addressSnapshot !== null && $addressSnapshot !== '') {
            $snap = json_decode($addressSnapshot, true);
            if (is_array($snap)) {
                $snapGstin = strtoupper(trim((string) ($snap['gstin'] ?? '')));
                if (strlen($snapGstin) >= 2 && ctype_digit(substr($snapGstin, 0, 2))) {
                    return substr($snapGstin, 0, 2);
                }
                $snapState = trim((string) ($snap['state_code'] ?? $snap['state'] ?? ''));
                if ($snapState !== '') {
                    $rawState = $snapState;
                }
            }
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
            'JK' => '01', 'JAMMU AND KASHMIR' => '01', 'HP' => '02', 'HIMACHAL PRADESH' => '02',
            'PB' => '03', 'PUNJAB' => '03', 'CH' => '04', 'CHANDIGARH' => '04',
            'UK' => '05', 'UTTARAKHAND' => '05', 'HR' => '06', 'HARYANA' => '06',
            'DL' => '07', 'DELHI' => '07', 'NEW DELHI' => '07', 'RJ' => '08', 'RAJASTHAN' => '08',
            'UP' => '09', 'UTTAR PRADESH' => '09', 'BR' => '10', 'BIHAR' => '10',
            'SK' => '11', 'SIKKIM' => '11', 'AR' => '12', 'ARUNACHAL PRADESH' => '12',
            'NL' => '13', 'NAGALAND' => '13', 'MN' => '14', 'MANIPUR' => '14',
            'MZ' => '15', 'MIZORAM' => '15', 'TR' => '16', 'TRIPURA' => '16',
            'ML' => '17', 'MEGHALAYA' => '17', 'AS' => '18', 'ASSAM' => '18',
            'WB' => '19', 'WEST BENGAL' => '19', 'JH' => '20', 'JHARKHAND' => '20',
            'OR' => '21', 'OD' => '21', 'ODISHA' => '21', 'CG' => '22', 'CHHATTISGARH' => '22',
            'MP' => '23', 'MADHYA PRADESH' => '23', 'GJ' => '24', 'GUJARAT' => '24',
            'MH' => '27', 'MAHARASHTRA' => '27', 'KA' => '29', 'KARNATAKA' => '29',
            'GA' => '30', 'GOA' => '30', 'KL' => '32', 'KERALA' => '32',
            'TN' => '33', 'TAMIL NADU' => '33', 'PY' => '34', 'PUDUCHERRY' => '34',
            'TS' => '36', 'TG' => '36', 'TELANGANA' => '36', 'AP' => '37', 'ANDHRA PRADESH' => '37',
            'LA' => '38', 'LADAKH' => '38',
        ];

        return $map[$clean] ?? '';
    }

    /**
     * B2B Invoices (registered customers with GSTIN).
     */
    public function getB2BInvoices(string $tenantId, Carbon $start, Carbon $end): array
    {
        $sales = DB::table('sales')
            ->join('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->whereNotNull('customers.gstin')
            ->where('customers.gstin', '!=', '')
            ->select([
                'sales.*',
                'customers.gstin as ctin',
                'customers.name as customer_name',
            ])
            ->get();

        $linesBySale = collect();
        foreach (array_chunk($sales->pluck('id')->all(), 1000) as $chunkIds) {
            foreach (DB::table('sale_lines')->whereIn('sale_id', $chunkIds)->get()->groupBy('sale_id') as $sid => $grp) {
                $linesBySale->put($sid, $grp);
            }
        }

        $grouped = [];

        foreach ($sales as $sale) {
            $ctin = strtoupper(trim((string) $sale->ctin));
            if (! isset($grouped[$ctin])) {
                $grouped[$ctin] = [
                    'ctin' => $ctin,
                    'inv' => [],
                ];
            }

            $lines = $linesBySale->get($sale->id, collect());
            $items = [];
            $num = 1;
            foreach ($lines as $line) {
                $taxable = round(($line->taxable_paise ?? 0) / 100, 2);
                $cgst = round(($line->cgst_paise ?? 0) / 100, 2);
                $sgst = round(($line->sgst_paise ?? 0) / 100, 2);
                $igst = round(($line->igst_paise ?? 0) / 100, 2);
                $cess = round(($line->cess_paise ?? 0) / 100, 2);
                $rate = ($line->gst_bps ?? 0) / 100;

                $items[] = [
                    'num' => $num++,
                    'itm_det' => [
                        'rt' => $rate,
                        'txval' => $taxable,
                        'iamt' => $igst,
                        'camt' => $cgst,
                        'samt' => $sgst,
                        'csamt' => $cess,
                    ],
                ];
            }

            $grouped[$ctin]['inv'][] = [
                'inum' => $sale->number,
                'idt' => Carbon::parse($sale->created_at)->format('d-m-Y'),
                'val' => round($sale->total_paise / 100, 2),
                'pos' => substr($ctin, 0, 2),
                'rchrg' => 'N',
                'inv_typ' => 'R',
                'itms' => $items,
            ];
        }

        return array_values($grouped);
    }

    /**
     * B2C Large Invoices (Inter-state unregistered with invoice value > Rs. 2.5 Lakh).
     */
    public function getB2CLargeInvoices(string $tenantId, Carbon $start, Carbon $end, ?string $homeState = null): array
    {
        if ($homeState === null) {
            [, $homeState] = $this->resolveTenantGstinAndState($tenantId);
        }

        $sales = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->leftJoin('orders', 'orders.id', '=', 'sales.order_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->where(function ($q) {
                $q->whereNull('sales.customer_id')
                    ->orWhereNull('customers.gstin')
                    ->orWhere('customers.gstin', '=', '');
            })
            ->where('sales.total_paise', '>', 25000000) // > 2.5 Lakh
            ->where('sales.igst_paise', '>', 0) // Inter-state
            ->select([
                'sales.*',
                'orders.address_snapshot as order_address_snapshot',
            ])
            ->get();

        $linesBySale = collect();
        foreach (array_chunk($sales->pluck('id')->all(), 1000) as $chunkIds) {
            foreach (DB::table('sale_lines')->whereIn('sale_id', $chunkIds)->get()->groupBy('sale_id') as $sid => $grp) {
                $linesBySale->put($sid, $grp);
            }
        }

        $rows = [];
        foreach ($sales as $sale) {
            $lines = $linesBySale->get($sale->id, collect());
            $items = [];
            foreach ($lines as $line) {
                $items[] = [
                    'rt' => ($line->gst_bps ?? 0) / 100,
                    'txval' => round(($line->taxable_paise ?? 0) / 100, 2),
                    'iamt' => round(($line->igst_paise ?? 0) / 100, 2),
                    'csamt' => round(($line->cess_paise ?? 0) / 100, 2),
                ];
            }

            $pos = $this->extractStateCode('', '', $sale->order_address_snapshot ?? null) ?: $homeState;

            $rows[] = [
                'pos' => $pos,
                'inum' => $sale->number,
                'idt' => Carbon::parse($sale->created_at)->format('d-m-Y'),
                'val' => round($sale->total_paise / 100, 2),
                'itms' => $items,
            ];
        }

        return $rows;
    }

    /**
     * B2C Small Summary (all unregistered invoices EXCEPT B2CL, grouped by supply type, POS, and rate).
     */
    public function getB2CSmallSummary(string $tenantId, Carbon $start, Carbon $end, ?string $homeState = null): array
    {
        if ($homeState === null) {
            [, $homeState] = $this->resolveTenantGstinAndState($tenantId);
        }

        $lines = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->leftJoin('orders', 'orders.id', '=', 'sales.order_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->where(function ($q) {
                $q->whereNull('sales.customer_id')
                    ->orWhereNull('customers.gstin')
                    ->orWhere('customers.gstin', '=', '');
            })
            // FLOW-31: Exclude B2CL invoices (inter-state > 2.5 Lakh) from B2CS to prevent double-counting!
            ->whereNot(function ($q) {
                $q->where('sales.total_paise', '>', 25000000)
                    ->where('sales.igst_paise', '>', 0);
            })
            ->select([
                'sale_lines.gst_bps',
                'sale_lines.taxable_paise',
                'sale_lines.cgst_paise',
                'sale_lines.sgst_paise',
                'sale_lines.igst_paise',
                'sale_lines.cess_paise',
                'orders.address_snapshot as order_address_snapshot',
            ])
            ->get();

        $buckets = [];
        foreach ($lines as $line) {
            $isInter = ((int) ($line->igst_paise ?? 0)) > 0;
            $splyTy = $isInter ? 'INTER' : 'INTRA';
            $pos = $isInter
                ? ($this->extractStateCode('', '', $line->order_address_snapshot ?? null) ?: $homeState)
                : $homeState;
            $rate = ($line->gst_bps ?? 0) / 100;
            $key = "{$splyTy}|{$pos}|{$rate}";

            if (! isset($buckets[$key])) {
                $buckets[$key] = [
                    'sply_ty' => $splyTy,
                    'pos' => $pos,
                    'rt' => $rate,
                    'typ' => 'OE',
                    'txval_paise' => 0,
                    'camt_paise' => 0,
                    'samt_paise' => 0,
                    'iamt_paise' => 0,
                    'csamt_paise' => 0,
                ];
            }
            $buckets[$key]['txval_paise'] += (int) ($line->taxable_paise ?? 0);
            $buckets[$key]['camt_paise'] += (int) ($line->cgst_paise ?? 0);
            $buckets[$key]['samt_paise'] += (int) ($line->sgst_paise ?? 0);
            $buckets[$key]['iamt_paise'] += (int) ($line->igst_paise ?? 0);
            $buckets[$key]['csamt_paise'] += (int) ($line->cess_paise ?? 0);
        }

        $summary = [];
        foreach ($buckets as $b) {
            $summary[] = [
                'sply_ty' => $b['sply_ty'],
                'pos' => $b['pos'],
                'rt' => $b['rt'],
                'typ' => 'OE',
                'txval' => round($b['txval_paise'] / 100, 2),
                'camt' => round($b['camt_paise'] / 100, 2),
                'samt' => round($b['samt_paise'] / 100, 2),
                'iamt' => round($b['iamt_paise'] / 100, 2),
                'csamt' => round($b['csamt_paise'] / 100, 2),
            ];
        }

        return $summary;
    }

    /**
     * CDNR (Credit/Debit Notes Registered) & CDNUR (Unregistered) from sale_credit_notes (FLOW-31).
     *
     * @return array{cdnr: list<array<string, mixed>>, cdnur: list<array<string, mixed>>}
     */
    public function getCreditNotes(string $tenantId, Carbon $start, Carbon $end, string $homeState): array
    {
        if (! Schema::hasTable('sale_credit_notes')) {
            return ['cdnr' => [], 'cdnur' => []];
        }

        $notes = DB::table('sale_credit_notes as cn')
            ->join('sales as s', 's.id', '=', 'cn.sale_id')
            ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
            ->leftJoin('orders as o', 'o.id', '=', 's.order_id')
            ->where('cn.tenant_id', $tenantId)
            ->whereBetween('cn.created_at', [$start, $end])
            ->select([
                'cn.id',
                'cn.number',
                'cn.total_paise',
                'cn.created_at',
                's.number as invoice_number',
                's.created_at as invoice_date',
                's.total_paise as invoice_total_paise',
                's.igst_paise as invoice_igst_paise',
                'c.gstin as ctin',
                'o.address_snapshot as order_address_snapshot',
            ])
            ->get();

        if ($notes->isEmpty()) {
            return ['cdnr' => [], 'cdnur' => []];
        }

        $noteLinesByCn = DB::table('sale_credit_note_lines as cnl')
            ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
            ->whereIn('cnl.credit_note_id', $notes->pluck('id')->all())
            ->get([
                'cnl.credit_note_id',
                'cnl.qty as return_qty',
                'cnl.total_paise as return_total_paise',
                'sl.qty as sold_qty',
                'sl.gst_bps',
                'sl.taxable_paise',
                'sl.cgst_paise',
                'sl.sgst_paise',
                'sl.igst_paise',
                'sl.cess_paise',
            ])
            ->groupBy('credit_note_id');

        $cdnrGrouped = [];
        $cdnur = [];

        foreach ($notes as $note) {
            $lines = $noteLinesByCn->get($note->id, collect());
            $items = [];
            $num = 1;
            foreach ($lines as $nl) {
                $soldQty = max(0.0001, (float) $nl->sold_qty);
                $ratio = min(1.0, (float) $nl->return_qty / $soldQty);
                $items[] = [
                    'num' => $num++,
                    'itm_det' => [
                        'rt' => ($nl->gst_bps ?? 0) / 100,
                        'txval' => round(((int) ($nl->taxable_paise ?? 0) * $ratio) / 100, 2),
                        'iamt' => round(((int) ($nl->igst_paise ?? 0) * $ratio) / 100, 2),
                        'camt' => round(((int) ($nl->cgst_paise ?? 0) * $ratio) / 100, 2),
                        'samt' => round(((int) ($nl->sgst_paise ?? 0) * $ratio) / 100, 2),
                        'csamt' => round(((int) ($nl->cess_paise ?? 0) * $ratio) / 100, 2),
                    ],
                ];
            }

            $ctin = strtoupper(trim((string) ($note->ctin ?? '')));
            if ($ctin !== '') {
                if (! isset($cdnrGrouped[$ctin])) {
                    $cdnrGrouped[$ctin] = ['ctin' => $ctin, 'nt' => []];
                }
                $cdnrGrouped[$ctin]['nt'][] = [
                    'ntty' => 'C',
                    'nt_num' => $note->number,
                    'nt_dt' => Carbon::parse($note->created_at)->format('d-m-Y'),
                    'inum' => $note->invoice_number,
                    'idt' => Carbon::parse($note->invoice_date)->format('d-m-Y'),
                    'val' => round(((int) $note->total_paise) / 100, 2),
                    'pos' => substr($ctin, 0, 2),
                    'rchrg' => 'N',
                    'inv_typ' => 'R',
                    'itms' => $items,
                ];
            } else {
                $isB2cl = ((int) $note->invoice_total_paise) > 25000000 && ((int) $note->invoice_igst_paise) > 0;
                $pos = $this->extractStateCode('', '', $note->order_address_snapshot ?? null) ?: $homeState;
                $cdnur[] = [
                    'typ' => $isB2cl ? 'B2CL' : 'B2CS',
                    'ntty' => 'C',
                    'nt_num' => $note->number,
                    'nt_dt' => Carbon::parse($note->created_at)->format('d-m-Y'),
                    'inum' => $note->invoice_number,
                    'idt' => Carbon::parse($note->invoice_date)->format('d-m-Y'),
                    'val' => round(((int) $note->total_paise) / 100, 2),
                    'pos' => $pos,
                    'itms' => $items,
                ];
            }
        }

        return [
            'cdnr' => array_values($cdnrGrouped),
            'cdnur' => $cdnur,
        ];
    }

    /**
     * HSN Summary of outward supplies.
     */
    public function getHSNSummary(string $tenantId, Carbon $start, Carbon $end): array
    {
        $records = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->selectRaw('
                COALESCE(sale_lines.hsn_snapshot, \'9999\') as hsn_sc,
                MAX(sale_lines.description_snapshot) as descr,
                SUM(sale_lines.qty) as total_qty,
                sale_lines.gst_bps,
                SUM(sale_lines.taxable_paise) as total_txval,
                SUM(sale_lines.cgst_paise) as total_camt,
                SUM(sale_lines.sgst_paise) as total_samt,
                SUM(sale_lines.igst_paise) as total_iamt,
                SUM(COALESCE(sale_lines.cess_paise, 0)) as total_csamt,
                SUM(sale_lines.line_total_paise) as total_val
            ')
            ->groupBy(['sale_lines.hsn_snapshot', 'sale_lines.gst_bps'])
            ->get();

        $data = [];
        $num = 1;
        foreach ($records as $r) {
            $data[] = [
                'num' => $num++,
                'hsn_sc' => (string) $r->hsn_sc,
                'desc' => $r->descr ?: 'General goods',
                'uqc' => 'NOS',
                'qty' => (float) $r->total_qty,
                'val' => round(($r->total_val ?? 0) / 100, 2),
                'txval' => round(($r->total_txval ?? 0) / 100, 2),
                'iamt' => round(($r->total_iamt ?? 0) / 100, 2),
                'camt' => round(($r->total_camt ?? 0) / 100, 2),
                'samt' => round(($r->total_samt ?? 0) / 100, 2),
                'csamt' => round(($r->total_csamt ?? 0) / 100, 2),
            ];
        }

        return ['data' => $data];
    }

    /**
     * Quick summary metrics for preview page.
     */
    public function getSummaryMetrics(string $tenantId, string $month): array
    {
        $gstr = $this->generateGSTR1($tenantId, $month);

        $b2bInvoicesCount = 0;
        $b2bTotalVal = 0.0;
        foreach ($gstr['b2b'] as $party) {
            foreach ($party['inv'] as $inv) {
                $b2bInvoicesCount++;
                $b2bTotalVal += $inv['val'];
            }
        }

        $b2cTotalVal = 0.0;
        $b2cTotalTax = 0.0;
        foreach ($gstr['b2cl'] as $inv) {
            $b2cTotalVal += $inv['val'];
            foreach ($inv['itms'] as $it) {
                $b2cTotalTax += ($it['iamt'] ?? 0) + ($it['csamt'] ?? 0);
            }
        }
        foreach ($gstr['b2cs'] as $item) {
            $b2cTotalVal += $item['txval'] + $item['camt'] + $item['samt'] + $item['iamt'] + ($item['csamt'] ?? 0);
            $b2cTotalTax += $item['camt'] + $item['samt'] + $item['iamt'] + ($item['csamt'] ?? 0);
        }

        $hsnCount = count($gstr['hsn']['data'] ?? []);

        return [
            'month' => $month,
            'gstin' => $gstr['gstin'],
            'b2b_count' => $b2bInvoicesCount,
            'b2b_total' => round($b2bTotalVal, 2),
            'b2c_total' => round($b2cTotalVal, 2),
            'b2c_tax' => round($b2cTotalTax, 2),
            'hsn_count' => $hsnCount,
            'total_turnover' => round($b2bTotalVal + $b2cTotalVal, 2),
            'details' => $gstr,
        ];
    }
}
