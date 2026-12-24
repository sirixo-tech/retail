<?php

declare(strict_types=1);

namespace App\Services;

use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use XMLWriter;

/**
 * Generates genuine Tally Prime / Tally.ERP 9 XML Import Vouchers
 * (Sales, Purchase, Credit Note & Receipt vouchers with CGST/SGST/IGST/Cess ledgers).
 */
class TallyPrimeXmlService
{
    /**
     * @param  list<string>  $types  Subset of ['sales', 'purchases', 'credit_notes', 'receipts']
     */
    public function generateVouchersXml(
        string $tenantId,
        string $from,
        string $to,
        ?string $storeId = null,
        array $types = ['sales', 'purchases', 'credit_notes', 'receipts'],
    ): string {
        return Tenant::acting($tenantId, function () use ($tenantId, $from, $to, $storeId, $types): string {
            $tenant = DB::table('tenants')->where('id', $tenantId)->first();
            $companyName = trim((string) ($tenant->legal_name ?? $tenant->name ?? 'SelfX Retail'));

            $startTs = Carbon::parse($from)->startOfDay()->toDateTimeString();
            $endTs = Carbon::parse($to)->endOfDay()->toDateTimeString();

            $xw = new XMLWriter;
            $xw->openMemory();
            $xw->setIndent(true);
            $xw->setIndentString('  ');
            $xw->startDocument('1.0', 'UTF-8');

            $xw->startElement('ENVELOPE');

            // HEADER
            $xw->startElement('HEADER');
            $xw->writeElement('TALLYREQUEST', 'Import Data');
            $xw->endElement(); // HEADER

            // BODY
            $xw->startElement('BODY');
            $xw->startElement('IMPORTDATA');

            $xw->startElement('REQUESTDESC');
            $xw->writeElement('REPORTNAME', 'Vouchers');
            $xw->startElement('STATICVARIABLES');
            $xw->writeElement('SVCURRENTCOMPANY', $companyName);
            $xw->endElement(); // STATICVARIABLES
            $xw->endElement(); // REQUESTDESC

            $xw->startElement('REQUESTDATA');

            if (in_array('sales', $types, true)) {
                $this->writeSalesVouchers($xw, $tenantId, $startTs, $endTs, $storeId);
            }
            if (in_array('purchases', $types, true)) {
                $this->writePurchaseVouchers($xw, $tenantId, $startTs, $endTs, $storeId);
            }
            if (in_array('credit_notes', $types, true)) {
                $this->writeCreditNoteVouchers($xw, $tenantId, $startTs, $endTs, $storeId);
            }
            if (in_array('receipts', $types, true)) {
                $this->writeReceiptVouchers($xw, $tenantId, $startTs, $endTs, $storeId);
            }

            $xw->endElement(); // REQUESTDATA
            $xw->endElement(); // IMPORTDATA
            $xw->endElement(); // BODY
            $xw->endElement(); // ENVELOPE

            $xw->endDocument();

            return $xw->outputMemory();
        });
    }

    private function writeSalesVouchers(XMLWriter $xw, string $tenantId, string $startTs, string $endTs, ?string $storeId): void
    {
        $salesQuery = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->whereBetween('sales.created_at', [$startTs, $endTs])
            ->orderBy('sales.created_at');
        if ($storeId !== null && $storeId !== '') {
            $salesQuery->where('sales.store_id', $storeId);
        }
        $sales = $salesQuery->get([
            'sales.id', 'sales.number', 'sales.created_at', 'sales.total_paise',
            'sales.cgst_paise', 'sales.sgst_paise', 'sales.igst_paise',
            'sales.cess_paise', 'sales.round_off_paise',
            'customers.name as customer_name', 'customers.gstin as customer_gstin',
        ]);

        $saleIds = $sales->pluck('id')->all();
        $taxableBySale = $saleIds !== []
            ? DB::table('sale_lines')
                ->whereIn('sale_id', $saleIds)
                ->groupBy('sale_id')
                ->selectRaw('sale_id, SUM(taxable_paise) as sum_taxable')
                ->pluck('sum_taxable', 'sale_id')
                ->all()
            : [];

        foreach ($sales as $s) {
            $totalPaise = (int) $s->total_paise;
            $cgstPaise = (int) ($s->cgst_paise ?? 0);
            $sgstPaise = (int) ($s->sgst_paise ?? 0);
            $igstPaise = (int) ($s->igst_paise ?? 0);
            $cessPaise = (int) ($s->cess_paise ?? 0);
            $roundOffPaise = (int) ($s->round_off_paise ?? 0);
            $taxablePaise = isset($taxableBySale[$s->id])
                ? (int) $taxableBySale[$s->id]
                : max(0, $totalPaise - $cgstPaise - $sgstPaise - $igstPaise - $cessPaise - $roundOffPaise);

            $partyLedger = ! empty($s->customer_name) ? trim((string) $s->customer_name) : 'Cash Sales';
            $dateYmd = Carbon::parse((string) $s->created_at)->format('Ymd');

            $entries = [
                ['ledger' => $partyLedger, 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($totalPaise)],
                ['ledger' => 'Sales Accounts', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($taxablePaise)],
            ];
            if ($cgstPaise > 0) {
                $entries[] = ['ledger' => 'Output CGST', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($cgstPaise)];
            }
            if ($sgstPaise > 0) {
                $entries[] = ['ledger' => 'Output SGST', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($sgstPaise)];
            }
            if ($igstPaise > 0) {
                $entries[] = ['ledger' => 'Output IGST', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($igstPaise)];
            }
            if ($cessPaise > 0) {
                $entries[] = ['ledger' => 'Output GST Cess', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($cessPaise)];
            }
            if ($roundOffPaise !== 0) {
                $entries[] = [
                    'ledger' => 'Round Off',
                    'is_deemed_positive' => $roundOffPaise < 0 ? 'Yes' : 'No',
                    'amount' => $this->rupees($roundOffPaise),
                ];
            }

            $narration = 'POS/Online Sale '.$s->number.(! empty($s->customer_gstin) ? ' | Buyer GSTIN: '.$s->customer_gstin : '');
            $this->writeVoucherNode($xw, 'Sales', $dateYmd, (string) $s->number, $partyLedger, $narration, $entries, $s->customer_gstin ? (string) $s->customer_gstin : null);
        }
    }

    private function writePurchaseVouchers(XMLWriter $xw, string $tenantId, string $startTs, string $endTs, ?string $storeId): void
    {
        if (! Schema::hasTable('goods_receipts') || ! Schema::hasTable('purchase_orders')) {
            return;
        }

        $q = DB::table('goods_receipts as gr')
            ->join('purchase_orders as po', 'po.id', '=', 'gr.purchase_order_id')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'po.supplier_id')
            ->where('po.tenant_id', $tenantId)
            ->whereBetween('gr.created_at', [$startTs, $endTs])
            ->orderBy('gr.created_at');
        if ($storeId !== null && $storeId !== '') {
            $q->where('po.store_id', $storeId);
        }

        $rows = $q->get([
            'gr.id',
            DB::raw('COALESCE(gr.grn_number, po.number) as voucher_no'),
            'gr.created_at',
            DB::raw('COALESCE(gr.good_total_paise, 0) as good_total_paise'),
            DB::raw('COALESCE(po.order_tax_paise, 0) as order_tax_paise'),
            'sup.name as supplier_name',
            'sup.gstin as supplier_gstin',
        ]);

        $homeState = $this->resolveTenantStateCode($tenantId);

        foreach ($rows as $r) {
            $totalPaise = (int) $r->good_total_paise;
            if ($totalPaise <= 0) {
                continue;
            }
            $taxPaise = (int) $r->order_tax_paise;
            $taxablePaise = ($taxPaise > 0 && $taxPaise < $totalPaise) ? ($totalPaise - $taxPaise) : $totalPaise;
            $supGstin = strtoupper(trim((string) ($r->supplier_gstin ?? '')));
            $supState = strlen($supGstin) >= 2 && ctype_digit(substr($supGstin, 0, 2)) ? substr($supGstin, 0, 2) : '';
            $isInterstate = $homeState !== '' && $supState !== '' && $homeState !== $supState;

            $partyLedger = ! empty($r->supplier_name) ? trim((string) $r->supplier_name) : 'Sundry Creditors';
            $dateYmd = Carbon::parse((string) $r->created_at)->format('Ymd');

            $entries = [
                ['ledger' => $partyLedger, 'is_deemed_positive' => 'No', 'amount' => $this->rupees($totalPaise)],
                ['ledger' => 'Purchase Accounts', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($taxablePaise)],
            ];
            if ($taxPaise > 0 && $taxPaise < $totalPaise) {
                if ($isInterstate) {
                    $entries[] = ['ledger' => 'Input IGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($taxPaise)];
                } else {
                    $cgst = intdiv($taxPaise, 2);
                    $sgst = $taxPaise - $cgst;
                    $entries[] = ['ledger' => 'Input CGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($cgst)];
                    $entries[] = ['ledger' => 'Input SGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($sgst)];
                }
            }

            $narration = 'GRN Purchase '.$r->voucher_no.($supGstin !== '' ? ' | Supplier GSTIN: '.$supGstin : '');
            $this->writeVoucherNode($xw, 'Purchase', $dateYmd, (string) $r->voucher_no, $partyLedger, $narration, $entries, $supGstin !== '' ? $supGstin : null);
        }
    }

    private function writeCreditNoteVouchers(XMLWriter $xw, string $tenantId, string $startTs, string $endTs, ?string $storeId): void
    {
        if (! Schema::hasTable('sale_credit_notes')) {
            return;
        }

        $q = DB::table('sale_credit_notes as cn')
            ->leftJoin('sales as s', 's.id', '=', 'cn.sale_id')
            ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
            ->where('cn.tenant_id', $tenantId)
            ->whereBetween('cn.created_at', [$startTs, $endTs])
            ->orderBy('cn.created_at');
        if ($storeId !== null && $storeId !== '') {
            $q->where('s.store_id', $storeId);
        }

        $rows = $q->get([
            'cn.id', 'cn.number', 'cn.created_at', 'cn.total_paise',
            's.number as orig_sale_number',
            's.total_paise as sale_total_paise',
            's.cgst_paise as sale_cgst_paise',
            's.sgst_paise as sale_sgst_paise',
            's.igst_paise as sale_igst_paise',
            'c.name as customer_name', 'c.gstin as customer_gstin',
        ]);

        $cnLinesByNote = ($rows->isNotEmpty() && Schema::hasTable('sale_credit_note_lines'))
            ? DB::table('sale_credit_note_lines as cnl')
                ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
                ->whereIn('cnl.credit_note_id', $rows->pluck('id')->all())
                ->get([
                    'cnl.credit_note_id',
                    'cnl.qty as return_qty',
                    'sl.qty as sold_qty',
                    'sl.cgst_paise',
                    'sl.sgst_paise',
                    'sl.igst_paise',
                ])
                ->groupBy('credit_note_id')
            : collect();

        foreach ($rows as $cn) {
            $totalPaise = (int) ($cn->total_paise ?? 0);
            if ($totalPaise <= 0) {
                continue;
            }
            $cgstPaise = 0;
            $sgstPaise = 0;
            $igstPaise = 0;
            $lines = $cnLinesByNote->get($cn->id, collect());
            if ($lines->isNotEmpty()) {
                foreach ($lines as $nl) {
                    $ratio = min(1.0, (float) $nl->return_qty / max(0.0001, (float) $nl->sold_qty));
                    $cgstPaise += (int) round(((int) ($nl->cgst_paise ?? 0)) * $ratio);
                    $sgstPaise += (int) round(((int) ($nl->sgst_paise ?? 0)) * $ratio);
                    $igstPaise += (int) round(((int) ($nl->igst_paise ?? 0)) * $ratio);
                }
            } else {
                $saleTot = max(1, (int) ($cn->sale_total_paise ?? $totalPaise));
                $ratio = min(1.0, $totalPaise / $saleTot);
                $cgstPaise = (int) round(((int) ($cn->sale_cgst_paise ?? 0)) * $ratio);
                $sgstPaise = (int) round(((int) ($cn->sale_sgst_paise ?? 0)) * $ratio);
                $igstPaise = (int) round(((int) ($cn->sale_igst_paise ?? 0)) * $ratio);
            }
            $taxablePaise = max(0, $totalPaise - $cgstPaise - $sgstPaise - $igstPaise);

            $partyLedger = ! empty($cn->customer_name) ? trim((string) $cn->customer_name) : 'Cash Sales';
            $dateYmd = Carbon::parse((string) $cn->created_at)->format('Ymd');

            $entries = [
                ['ledger' => $partyLedger, 'is_deemed_positive' => 'No', 'amount' => $this->rupees($totalPaise)],
                ['ledger' => 'Sales Returns', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($taxablePaise)],
            ];
            if ($cgstPaise > 0) {
                $entries[] = ['ledger' => 'Output CGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($cgstPaise)];
            }
            if ($sgstPaise > 0) {
                $entries[] = ['ledger' => 'Output SGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($sgstPaise)];
            }
            if ($igstPaise > 0) {
                $entries[] = ['ledger' => 'Output IGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($igstPaise)];
            }

            $narration = 'Credit Note '.$cn->number.(! empty($cn->orig_sale_number) ? ' against '.$cn->orig_sale_number : '');
            $this->writeVoucherNode($xw, 'Credit Note', $dateYmd, (string) $cn->number, $partyLedger, $narration, $entries, $cn->customer_gstin ? (string) $cn->customer_gstin : null);
        }
    }

    private function writeReceiptVouchers(XMLWriter $xw, string $tenantId, string $startTs, string $endTs, ?string $storeId): void
    {
        if (! Schema::hasTable('sale_payments')) {
            return;
        }

        $q = DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
            ->where('s.tenant_id', $tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereBetween('s.created_at', [$startTs, $endTs])
            ->orderBy('s.created_at');
        if ($storeId !== null && $storeId !== '') {
            $q->where('s.store_id', $storeId);
        }

        $rows = $q->get([
            'sp.id', 'sp.method', 'sp.amount_paise', 'sp.change_paise',
            's.number as sale_number', 's.created_at',
            'c.name as customer_name',
        ]);

        foreach ($rows as $r) {
            $netPaise = max(0, (int) $r->amount_paise - (int) ($r->change_paise ?? 0));
            if ($netPaise <= 0) {
                continue;
            }
            $bankLedger = match (strtolower((string) $r->method)) {
                'cash' => 'Cash',
                'upi' => 'UPI Bank Clearing',
                'card' => 'Card Settlement Bank',
                'wallet' => 'Customer Store Wallet',
                'gift_voucher' => 'Gift Card Liability',
                default => 'Bank Accounts',
            };
            $partyLedger = ! empty($r->customer_name) ? trim((string) $r->customer_name) : 'Cash Sales';
            $dateYmd = Carbon::parse((string) $r->created_at)->format('Ymd');

            $entries = [
                ['ledger' => $partyLedger, 'is_deemed_positive' => 'No', 'amount' => $this->rupees($netPaise)],
                ['ledger' => $bankLedger, 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($netPaise)],
            ];

            $voucherNo = 'RCPT-'.$r->sale_number;
            $this->writeVoucherNode($xw, 'Receipt', $dateYmd, $voucherNo, $partyLedger, 'Payment received via '.strtoupper((string) $r->method).' for '.$r->sale_number, $entries, null);
        }
    }

    /**
     * @param  list<array{ledger: string, is_deemed_positive: string, amount: float}>  $entries
     */
    private function writeVoucherNode(
        XMLWriter $xw,
        string $vchType,
        string $dateYmd,
        string $voucherNo,
        string $partyLedger,
        string $narration,
        array $entries,
        ?string $partyGstin,
    ): void {
        $xw->startElement('TALLYMESSAGE');
        $xw->writeAttribute('xmlns:UDF', 'TallyUDF');

        $xw->startElement('VOUCHER');
        $xw->writeAttribute('VCHTYPE', $vchType);
        $xw->writeAttribute('ACTION', 'Create');
        $xw->writeAttribute('OBJVIEW', 'Accounting Voucher View');

        $xw->writeElement('DATE', $dateYmd);
        $xw->writeElement('VOUCHERTYPENAME', $vchType);
        $xw->writeElement('VOUCHERNUMBER', $voucherNo);
        $xw->writeElement('PARTYLEDGERNAME', $partyLedger);
        if ($partyGstin !== null && $partyGstin !== '') {
            $xw->writeElement('PARTYGSTIN', $partyGstin);
        }
        $xw->writeElement('NARRATION', $narration);

        foreach ($entries as $entry) {
            $xw->startElement('ALLLEDGERENTRIES.LIST');
            $xw->writeElement('LEDGERNAME', $entry['ledger']);
            $xw->writeElement('ISDEEMEDPOSITIVE', $entry['is_deemed_positive']);
            $xw->writeElement('AMOUNT', number_format($entry['amount'], 2, '.', ''));
            $xw->endElement();
        }

        $xw->endElement(); // VOUCHER
        $xw->endElement(); // TALLYMESSAGE
    }

    private function rupees(int $paise): float
    {
        return round($paise / 100, 2);
    }

    private function resolveTenantStateCode(string $tenantId): string
    {
        $store = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->first(['gstin', 'state_code']);
        $gstin = strtoupper(trim((string) ($store->gstin ?? '')));
        if (strlen($gstin) >= 2 && ctype_digit(substr($gstin, 0, 2))) {
            return substr($gstin, 0, 2);
        }
        $digits = preg_replace('/\D+/', '', (string) ($store->state_code ?? '')) ?? '';

        return strlen($digits) >= 2 ? substr($digits, 0, 2) : '';
    }
}
