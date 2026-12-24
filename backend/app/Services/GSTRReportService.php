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

        $storeIds = $sales->pluck('store_id')->filter()->unique()->values()->all();
        $storesById = $storeIds !== []
            ? DB::table('stores')->whereIn('id', $storeIds)->get(['id', 'reverse_charge_default', 'settings'])->keyBy('id')
            : collect();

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

            $storeRow = $storesById->get($sale->store_id);
            $storeSettings = $storeRow && is_string($storeRow->settings ?? null)
                ? (json_decode((string) $storeRow->settings, true) ?: [])
                : ($storeRow && is_array($storeRow->settings ?? null) ? $storeRow->settings : []);
            $isReverseCharge = ($storeRow && (bool) ($storeRow->reverse_charge_default ?? false))
                || (bool) ($storeSettings['tenant']['reverseChargeDefault'] ?? false);

            $grouped[$ctin]['inv'][] = [
                'inum' => $sale->number,
                'idt' => Carbon::parse($sale->created_at)->format('d-m-Y'),
                'val' => round($sale->total_paise / 100, 2),
                'pos' => substr($ctin, 0, 2),
                'rchrg' => $isReverseCharge ? 'Y' : 'N',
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

    /**
     * Generate GSTR-3B Monthly Summary Return:
     *  - Table 3.1 (a–e) Outward Supplies & Tax Liability (net of credit notes)
     *  - Table 4A Eligible Input Tax Credit (ITC) from goods_receipts / purchase_orders
     *  - Table 6.1 Net Tax Payable (Output - Eligible ITC) & ITC carry-forward
     *
     * @return array<string, mixed>
     */
    public function generateGSTR3B(string $tenantId, string $month): array
    {
        return Tenant::acting($tenantId, function () use ($tenantId, $month): array {
            $date = Carbon::parse($month.'-01');
            $start = (clone $date)->startOfMonth();
            $end = (clone $date)->endOfMonth();

            [$gstin, $homeState] = $this->resolveTenantGstinAndState($tenantId);

            // Table 3.1(a): Outward taxable supplies (gst_bps > 0)
            $taxableOut = DB::table('sale_lines')
                ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                ->where('sales.tenant_id', $tenantId)
                ->whereBetween('sales.created_at', [$start, $end])
                ->whereNotIn('sales.status', ['voided', 'cancelled'])
                ->where('sale_lines.gst_bps', '>', 0)
                ->selectRaw('
                    COALESCE(SUM(sale_lines.taxable_paise), 0) as taxable_paise,
                    COALESCE(SUM(sale_lines.igst_paise), 0) as igst_paise,
                    COALESCE(SUM(sale_lines.cgst_paise), 0) as cgst_paise,
                    COALESCE(SUM(sale_lines.sgst_paise), 0) as sgst_paise,
                    COALESCE(SUM(COALESCE(sale_lines.cess_paise, 0)), 0) as cess_paise
                ')
                ->first();

            // Table 3.1(c): Nil-rated / exempted outward supplies (gst_bps = 0)
            $exemptOut = DB::table('sale_lines')
                ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                ->where('sales.tenant_id', $tenantId)
                ->whereBetween('sales.created_at', [$start, $end])
                ->whereNotIn('sales.status', ['voided', 'cancelled'])
                ->where(function ($q): void {
                    $q->where('sale_lines.gst_bps', '=', 0)->orWhereNull('sale_lines.gst_bps');
                })
                ->selectRaw('COALESCE(SUM(sale_lines.taxable_paise), 0) as taxable_paise')
                ->first();

            // Subtract credit notes issued in the same filing period
            $cnTaxable = 0;
            $cnIgst = 0;
            $cnCgst = 0;
            $cnSgst = 0;
            $cnCess = 0;
            if (Schema::hasTable('sale_credit_notes')) {
                $notes = DB::table('sale_credit_notes as cn')
                    ->join('sales as s', 's.id', '=', 'cn.sale_id')
                    ->where('cn.tenant_id', $tenantId)
                    ->whereBetween('cn.created_at', [$start, $end])
                    ->get([
                        'cn.id',
                        'cn.total_paise',
                        's.total_paise as sale_total_paise',
                        's.igst_paise as sale_igst_paise',
                        's.cgst_paise as sale_cgst_paise',
                        's.sgst_paise as sale_sgst_paise',
                        's.cess_paise as sale_cess_paise',
                    ]);

                if ($notes->isNotEmpty()) {
                    $cnLines = Schema::hasTable('sale_credit_note_lines')
                        ? DB::table('sale_credit_note_lines as cnl')
                            ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
                            ->whereIn('cnl.credit_note_id', $notes->pluck('id')->all())
                            ->get([
                                'cnl.credit_note_id',
                                'cnl.qty as return_qty',
                                'sl.qty as sold_qty',
                                'sl.taxable_paise',
                                'sl.igst_paise',
                                'sl.cgst_paise',
                                'sl.sgst_paise',
                                'sl.cess_paise',
                            ])
                            ->groupBy('credit_note_id')
                        : collect();

                    foreach ($notes as $cn) {
                        $lines = $cnLines->get($cn->id, collect());
                        if ($lines->isNotEmpty()) {
                            foreach ($lines as $nl) {
                                $ratio = min(1.0, (float) $nl->return_qty / max(0.0001, (float) $nl->sold_qty));
                                $cnTaxable += (int) round(((int) ($nl->taxable_paise ?? 0)) * $ratio);
                                $cnIgst += (int) round(((int) ($nl->igst_paise ?? 0)) * $ratio);
                                $cnCgst += (int) round(((int) ($nl->cgst_paise ?? 0)) * $ratio);
                                $cnSgst += (int) round(((int) ($nl->sgst_paise ?? 0)) * $ratio);
                                $cnCess += (int) round(((int) ($nl->cess_paise ?? 0)) * $ratio);
                            }
                        } else {
                            $cnTot = (int) ($cn->total_paise ?? 0);
                            $saleTot = max(1, (int) ($cn->sale_total_paise ?? $cnTot));
                            $ratio = min(1.0, $cnTot / $saleTot);
                            $ig = (int) round(((int) ($cn->sale_igst_paise ?? 0)) * $ratio);
                            $cg = (int) round(((int) ($cn->sale_cgst_paise ?? 0)) * $ratio);
                            $sg = (int) round(((int) ($cn->sale_sgst_paise ?? 0)) * $ratio);
                            $cs = (int) round(((int) ($cn->sale_cess_paise ?? 0)) * $ratio);
                            $cnIgst += $ig;
                            $cnCgst += $cg;
                            $cnSgst += $sg;
                            $cnCess += $cs;
                            $cnTaxable += max(0, $cnTot - $ig - $cg - $sg - $cs);
                        }
                    }
                }
            }

            $out31aTaxable = max(0, (int) ($taxableOut->taxable_paise ?? 0) - $cnTaxable);
            $out31aIgst = max(0, (int) ($taxableOut->igst_paise ?? 0) - $cnIgst);
            $out31aCgst = max(0, (int) ($taxableOut->cgst_paise ?? 0) - $cnCgst);
            $out31aSgst = max(0, (int) ($taxableOut->sgst_paise ?? 0) - $cnSgst);
            $out31aCess = max(0, (int) ($taxableOut->cess_paise ?? 0) - $cnCess);
            $out31cExempt = max(0, (int) ($exemptOut->taxable_paise ?? 0));

            // Table 4A: Eligible ITC from inward purchases (goods_receipts + purchase_orders + suppliers)
            $itcIgst = 0;
            $itcCgst = 0;
            $itcSgst = 0;
            $itcCess = 0;
            $itcTaxable = 0;
            $grnCount = 0;

            if (Schema::hasTable('goods_receipts') && Schema::hasTable('purchase_orders')) {
                $grns = DB::table('goods_receipts as gr')
                    ->join('purchase_orders as po', 'po.id', '=', 'gr.purchase_order_id')
                    ->leftJoin('suppliers as sup', 'sup.id', '=', 'po.supplier_id')
                    ->where('po.tenant_id', $tenantId)
                    ->whereBetween('gr.created_at', [$start, $end])
                    ->get([
                        'gr.id',
                        DB::raw('COALESCE(gr.good_total_paise, 0) as good_total_paise'),
                        DB::raw('COALESCE(po.order_tax_paise, 0) as order_tax_paise'),
                        'sup.gstin as supplier_gstin',
                    ]);

                foreach ($grns as $grn) {
                    $grnCount++;
                    $tot = (int) $grn->good_total_paise;
                    $tax = (int) $grn->order_tax_paise;
                    if ($tax <= 0 || $tax >= $tot) {
                        continue;
                    }
                    $itcTaxable += ($tot - $tax);
                    $supState = $this->extractStateCode('', (string) ($grn->supplier_gstin ?? ''));
                    if ($homeState !== '' && $supState !== '' && $homeState !== $supState) {
                        $itcIgst += $tax;
                    } else {
                        $half = intdiv($tax, 2);
                        $itcCgst += $half;
                        $itcSgst += ($tax - $half);
                    }
                }
            }

            $totalOutputTax = $out31aIgst + $out31aCgst + $out31aSgst + $out31aCess;
            $totalEligibleItc = $itcIgst + $itcCgst + $itcSgst + $itcCess;

            $netIgst = max(0, $out31aIgst - $itcIgst);
            $netCgst = max(0, $out31aCgst - $itcCgst);
            $netSgst = max(0, $out31aSgst - $itcSgst);
            $netCess = max(0, $out31aCess - $itcCess);
            $netTotalPayable = $netIgst + $netCgst + $netSgst + $netCess;
            $itcCarryForward = max(0, $totalEligibleItc - $totalOutputTax);

            return [
                'gstin' => $gstin,
                'month' => $month,
                'ret_period' => $date->format('mY'),
                'outward_supplies' => [
                    '3_1_a' => [
                        'label' => 'Outward taxable supplies (other than zero rated, nil rated and exempted)',
                        'taxable_paise' => $out31aTaxable,
                        'igst_paise' => $out31aIgst,
                        'cgst_paise' => $out31aCgst,
                        'sgst_paise' => $out31aSgst,
                        'cess_paise' => $out31aCess,
                    ],
                    '3_1_b' => [
                        'label' => 'Outward taxable supplies (zero rated)',
                        'taxable_paise' => 0,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                    '3_1_c' => [
                        'label' => 'Other outward supplies (Nil rated, exempted)',
                        'taxable_paise' => $out31cExempt,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                    '3_1_d' => [
                        'label' => 'Inward supplies (liable to reverse charge)',
                        'taxable_paise' => 0,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                    '3_1_e' => [
                        'label' => 'Non-GST outward supplies',
                        'taxable_paise' => 0,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                ],
                'eligible_itc' => [
                    '4_a' => [
                        'label' => 'All other ITC (Inward supplies from registered vendors)',
                        'grn_count' => $grnCount,
                        'taxable_paise' => $itcTaxable,
                        'igst_paise' => $itcIgst,
                        'cgst_paise' => $itcCgst,
                        'sgst_paise' => $itcSgst,
                        'cess_paise' => $itcCess,
                        'total_paise' => $totalEligibleItc,
                    ],
                ],
                'net_tax_payable' => [
                    'output_tax_paise' => $totalOutputTax,
                    'eligible_itc_paise' => $totalEligibleItc,
                    'igst_paise' => $netIgst,
                    'cgst_paise' => $netCgst,
                    'sgst_paise' => $netSgst,
                    'cess_paise' => $netCess,
                    'total_payable_paise' => $netTotalPayable,
                    'itc_carry_forward_paise' => $itcCarryForward,
                ],
            ];
        });
    }
}
