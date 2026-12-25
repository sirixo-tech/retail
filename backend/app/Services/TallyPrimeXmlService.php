<?php

declare(strict_types=1);

namespace App\Services;

use App\Modules\Tenancy\Models\Tenant;
use App\Support\IndianStates;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use XMLWriter;

/**
 * Generates genuine Tally Prime / Tally.ERP 9 XML Import Vouchers
 * (Sales, Purchase, Credit Note & Receipt vouchers with CGST/SGST/IGST/Cess,
 * Shipping Income, Loyalty Redemption, and Rider Tip pass-through ledgers).
 *
 * Guarantees strict double-entry voucher balance (`Total Debits === Total Credits`)
 * to the exact paise on every single exported voucher (`CRIT-18`).
 */
class TallyPrimeXmlService
{
    /** @var list<string> */
    private const EXCLUDED_SALE_STATUSES = ['voided', 'void', 'cancelled', 'failed', 'draft', 'abandoned'];

    /**
     * @param  string|list<string>|null  $storeId
     * @param  list<string>  $types  Subset of ['sales', 'purchases', 'credit_notes', 'receipts']
     */
    public function generateVouchersXml(
        string $tenantId,
        string $from,
        string $to,
        string|array|null $storeId = null,
        array $types = ['sales', 'purchases', 'credit_notes', 'receipts'],
    ): string {
        return Tenant::acting($tenantId, function () use ($tenantId, $from, $to, $storeId, $types): string {
            $tenant = DB::table('tenants')->where('id', $tenantId)->first();
            $companyName = trim((string) ($tenant->legal_name ?? $tenant->name ?? 'SelfX Retail'));

            $startCarbon = Carbon::parse($from)->startOfDay();
            $endCarbon = Carbon::parse($to)->endOfDay();
            $startTs = $startCarbon->toDateTimeString();
            $endTs = $endCarbon->toDateTimeString();

            $storeIds = null;
            if (is_array($storeId)) {
                $clean = array_values(array_filter(array_map(static fn ($v): string => trim((string) $v), $storeId), static fn (string $v): bool => $v !== ''));
                $storeIds = $clean !== [] ? $clean : null;
            } elseif (is_string($storeId) && trim($storeId) !== '') {
                $storeIds = [trim($storeId)];
            }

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
                $this->writeSalesVouchers($xw, $tenantId, $startTs, $endTs, $storeIds);
            }
            if (in_array('purchases', $types, true)) {
                $this->writePurchaseVouchers($xw, $tenantId, $startCarbon, $endCarbon, $storeIds);
            }
            if (in_array('credit_notes', $types, true)) {
                $this->writeCreditNoteVouchers($xw, $tenantId, $startTs, $endTs, $storeIds);
            }
            if (in_array('receipts', $types, true)) {
                $this->writeReceiptVouchers($xw, $tenantId, $startTs, $endTs, $storeIds);
            }

            $xw->endElement(); // REQUESTDATA
            $xw->endElement(); // IMPORTDATA
            $xw->endElement(); // BODY
            $xw->endElement(); // ENVELOPE

            $xw->endDocument();

            return $xw->outputMemory();
        });
    }

    /**
     * @param  ?list<string>  $storeIds
     */
    private function writeSalesVouchers(XMLWriter $xw, string $tenantId, string $startTs, string $endTs, ?array $storeIds): void
    {
        $hasSaleShipping = Schema::hasColumn('sales', 'shipping_paise');
        $hasSaleTip = Schema::hasColumn('sales', 'tip_paise');
        $hasOrderTip = Schema::hasTable('orders') && Schema::hasColumn('orders', 'tip_paise');

        $salesQuery = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->leftJoin('orders', 'orders.id', '=', 'sales.order_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereNotIn('sales.status', self::EXCLUDED_SALE_STATUSES)
            ->whereBetween('sales.created_at', [$startTs, $endTs])
            ->orderBy('sales.created_at');
        if ($storeIds !== null) {
            $salesQuery->whereIn('sales.store_id', $storeIds);
        }

        $selectCols = [
            'sales.id', 'sales.number', 'sales.order_id', 'sales.created_at',
            'sales.subtotal_paise', 'sales.discount_paise', 'sales.total_paise',
            'sales.cgst_paise', 'sales.sgst_paise', 'sales.igst_paise',
            'sales.cess_paise', 'sales.round_off_paise',
            'customers.name as customer_name', 'customers.gstin as customer_gstin',
            'orders.address_snapshot as order_address_snapshot',
        ];
        if ($hasSaleShipping) {
            $selectCols[] = 'sales.shipping_paise';
        }
        if ($hasSaleTip) {
            $selectCols[] = 'sales.tip_paise as sale_tip_paise';
        }
        if ($hasOrderTip) {
            $selectCols[] = 'orders.tip_paise as order_tip_paise';
        }

        $sales = $salesQuery->get($selectCols);

        $saleIds = $sales->pluck('id')->all();
        $lineAggBySale = [];
        foreach (array_chunk($saleIds, 1000) as $chunk) {
            $rows = DB::table('sale_lines')
                ->whereIn('sale_id', $chunk)
                ->groupBy('sale_id')
                ->selectRaw('sale_id, SUM(taxable_paise) as sum_taxable, SUM(COALESCE(discount_paise, 0)) as sum_discount')
                ->get();
            foreach ($rows as $row) {
                $lineAggBySale[(string) $row->sale_id] = [
                    'taxable' => (int) ($row->sum_taxable ?? 0),
                    'discount' => (int) ($row->sum_discount ?? 0),
                ];
            }
        }

        foreach ($sales as $s) {
            $totalPaise = (int) $s->total_paise;
            $cgstPaise = (int) ($s->cgst_paise ?? 0);
            $sgstPaise = (int) ($s->sgst_paise ?? 0);
            $igstPaise = (int) ($s->igst_paise ?? 0);
            $cessPaise = (int) ($s->cess_paise ?? 0);
            $shippingPaise = max(0, (int) ($s->shipping_paise ?? 0));
            $roundOffPaise = (int) ($s->round_off_paise ?? 0);

            $snap = is_string($s->order_address_snapshot ?? null)
                ? (json_decode((string) $s->order_address_snapshot, true) ?: [])
                : (is_array($s->order_address_snapshot ?? null) ? $s->order_address_snapshot : []);

            $tipPaise = max(0, (int) ($s->sale_tip_paise ?? ($s->order_tip_paise ?? ($snap['tip_paise'] ?? 0))));

            $lineAgg = $lineAggBySale[(string) $s->id] ?? null;
            $lineCommercialDiscount = $lineAgg ? $lineAgg['discount'] : 0;

            $loyaltyPaise = ! empty($s->order_id)
                ? max(0, (int) ($snap['loyalty_discount_paise'] ?? 0))
                : max(0, (int) ($s->discount_paise ?? 0) - $lineCommercialDiscount);

            $taxablePaise = $lineAgg !== null
                ? $lineAgg['taxable']
                : max(0, $totalPaise + $loyaltyPaise - $cgstPaise - $sgstPaise - $igstPaise - $cessPaise - $shippingPaise - $tipPaise - $roundOffPaise);

            // Strict integer-paise double-entry balance check (Debits === Credits):
            // Debits:  Party ($totalPaise) + Loyalty Redemption ($loyaltyPaise) [+ negative Round Off]
            // Credits: Sales Accounts ($taxablePaise) + Taxes + Shipping Income + Rider Tip Payable [+ positive Round Off]
            $debitsExRound = $totalPaise + $loyaltyPaise;
            $creditsExRound = $taxablePaise + $cgstPaise + $sgstPaise + $igstPaise + $cessPaise + $shippingPaise + $tipPaise;
            $residual = $debitsExRound - ($creditsExRound + $roundOffPaise);

            if ($residual !== 0) {
                // If an older record had unrecorded post-tax loyalty/discount without snapshot metadata,
                // map negative residual (credits > debits) within discount_paise to Loyalty Redemption;
                // absorb any remaining rounding residual cleanly into Round Off so Dr === Cr ALWAYS holds.
                if ($residual < 0 && $loyaltyPaise === 0 && (int) ($s->discount_paise ?? 0) >= abs($residual)) {
                    $loyaltyPaise = abs($residual);
                } else {
                    $roundOffPaise += $residual;
                }
            }

            $partyLedger = ! empty($s->customer_name) ? trim((string) $s->customer_name) : 'Cash Sales';
            $dateYmd = Carbon::parse((string) $s->created_at)->format('Ymd');

            $entries = [
                ['ledger' => $partyLedger, 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($totalPaise)],
            ];
            if ($loyaltyPaise > 0) {
                $entries[] = ['ledger' => 'Loyalty Redemption', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($loyaltyPaise)];
            }
            $entries[] = ['ledger' => 'Sales Accounts', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($taxablePaise)];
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
            if ($shippingPaise > 0) {
                $entries[] = ['ledger' => 'Shipping Income', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($shippingPaise)];
            }
            if ($tipPaise > 0) {
                $entries[] = ['ledger' => 'Rider Tip Payable', 'is_deemed_positive' => 'No', 'amount' => $this->rupees($tipPaise)];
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

    /**
     * @param  ?list<string>  $storeIds
     */
    private function writePurchaseVouchers(XMLWriter $xw, string $tenantId, Carbon $start, Carbon $end, ?array $storeIds): void
    {
        if (! Schema::hasTable('goods_receipts') || ! Schema::hasTable('purchase_orders')) {
            return;
        }

        $homeState = $this->resolveTenantStateCode($tenantId, $storeIds);
        $itcRows = app(GSTRReportService::class)->computeGrnItcRows($tenantId, $start, $end, $homeState, $storeIds);

        foreach ($itcRows as $r) {
            $totalPaise = $r['good_total_paise'];
            if ($totalPaise <= 0) {
                continue;
            }
            $taxablePaise = $r['taxable_paise'];
            $cgstPaise = $r['cgst_paise'];
            $sgstPaise = $r['sgst_paise'];
            $igstPaise = $r['igst_paise'];
            $cessPaise = $r['cess_paise'];
            $supGstin = $r['supplier_gstin'];

            // Ensure Dr === Cr strictly
            $debits = $taxablePaise + $cgstPaise + $sgstPaise + $igstPaise + $cessPaise;
            if ($debits !== $totalPaise) {
                $taxablePaise = max(0, $totalPaise - $cgstPaise - $sgstPaise - $igstPaise - $cessPaise);
            }

            $partyLedger = trim($r['supplier_name']) !== '' ? trim($r['supplier_name']) : 'Sundry Creditors';
            $dateYmd = Carbon::parse($r['created_at'])->format('Ymd');

            $entries = [
                ['ledger' => $partyLedger, 'is_deemed_positive' => 'No', 'amount' => $this->rupees($totalPaise)],
                ['ledger' => 'Purchase Accounts', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($taxablePaise)],
            ];
            if ($igstPaise > 0) {
                $entries[] = ['ledger' => 'Input IGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($igstPaise)];
            } else {
                if ($cgstPaise > 0) {
                    $entries[] = ['ledger' => 'Input CGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($cgstPaise)];
                }
                if ($sgstPaise > 0) {
                    $entries[] = ['ledger' => 'Input SGST', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($sgstPaise)];
                }
            }
            if ($cessPaise > 0) {
                $entries[] = ['ledger' => 'Input GST Cess', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($cessPaise)];
            }

            $narration = 'GRN Purchase '.$r['grn_number'].($supGstin !== '' ? ' | Supplier GSTIN: '.$supGstin : '');
            $this->writeVoucherNode($xw, 'Purchase', $dateYmd, $r['grn_number'], $partyLedger, $narration, $entries, $supGstin !== '' ? $supGstin : null);
        }
    }

    /**
     * @param  ?list<string>  $storeIds
     */
    private function writeCreditNoteVouchers(XMLWriter $xw, string $tenantId, string $startTs, string $endTs, ?array $storeIds): void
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
        if ($storeIds !== null) {
            $q->whereIn('s.store_id', $storeIds);
        }

        $hasCnTaxCols = Schema::hasColumn('sale_credit_notes', 'cgst_paise');
        $cnSelect = [
            'cn.id', 'cn.number', 'cn.created_at', 'cn.total_paise',
            's.number as orig_sale_number',
            's.total_paise as sale_total_paise',
            's.cgst_paise as sale_cgst_paise',
            's.sgst_paise as sale_sgst_paise',
            's.igst_paise as sale_igst_paise',
            's.cess_paise as sale_cess_paise',
            'c.name as customer_name', 'c.gstin as customer_gstin',
        ];
        if ($hasCnTaxCols) {
            $cnSelect[] = 'cn.taxable_paise as cn_taxable_paise';
            $cnSelect[] = 'cn.cgst_paise as cn_cgst_paise';
            $cnSelect[] = 'cn.sgst_paise as cn_sgst_paise';
            $cnSelect[] = 'cn.igst_paise as cn_igst_paise';
            $cnSelect[] = 'cn.cess_paise as cn_cess_paise';
        }

        $rows = $q->get($cnSelect);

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
                    'sl.cess_paise',
                ])
                ->groupBy('credit_note_id')
            : collect();

        foreach ($rows as $cn) {
            $totalPaise = (int) ($cn->total_paise ?? 0);
            if ($totalPaise <= 0) {
                continue;
            }
            $cgstPaise = (int) ($cn->cn_cgst_paise ?? 0);
            $sgstPaise = (int) ($cn->cn_sgst_paise ?? 0);
            $igstPaise = (int) ($cn->cn_igst_paise ?? 0);
            $cessPaise = (int) ($cn->cn_cess_paise ?? 0);

            if (($cgstPaise + $sgstPaise + $igstPaise + $cessPaise) === 0) {
                $lines = $cnLinesByNote->get($cn->id, collect());
                if ($lines->isNotEmpty()) {
                    foreach ($lines as $nl) {
                        $ratio = min(1.0, (float) $nl->return_qty / max(0.0001, (float) $nl->sold_qty));
                        $cgstPaise += (int) round(((int) ($nl->cgst_paise ?? 0)) * $ratio);
                        $sgstPaise += (int) round(((int) ($nl->sgst_paise ?? 0)) * $ratio);
                        $igstPaise += (int) round(((int) ($nl->igst_paise ?? 0)) * $ratio);
                        $cessPaise += (int) round(((int) ($nl->cess_paise ?? 0)) * $ratio);
                    }
                } else {
                    $saleTot = max(1, (int) ($cn->sale_total_paise ?? $totalPaise));
                    $ratio = min(1.0, $totalPaise / $saleTot);
                    $cgstPaise = (int) round(((int) ($cn->sale_cgst_paise ?? 0)) * $ratio);
                    $sgstPaise = (int) round(((int) ($cn->sale_sgst_paise ?? 0)) * $ratio);
                    $igstPaise = (int) round(((int) ($cn->sale_igst_paise ?? 0)) * $ratio);
                    $cessPaise = (int) round(((int) ($cn->sale_cess_paise ?? 0)) * $ratio);
                }
            }
            $taxablePaise = max(0, $totalPaise - $cgstPaise - $sgstPaise - $igstPaise - $cessPaise);
            $roundOffPaise = ($taxablePaise + $cgstPaise + $sgstPaise + $igstPaise + $cessPaise) - $totalPaise;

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
            if ($cessPaise > 0) {
                $entries[] = ['ledger' => 'Output GST Cess', 'is_deemed_positive' => 'Yes', 'amount' => -1 * $this->rupees($cessPaise)];
            }
            if ($roundOffPaise !== 0) {
                $entries[] = [
                    'ledger' => 'Round Off',
                    'is_deemed_positive' => $roundOffPaise < 0 ? 'Yes' : 'No',
                    'amount' => $this->rupees($roundOffPaise),
                ];
            }

            $narration = 'Credit Note '.$cn->number.(! empty($cn->orig_sale_number) ? ' against '.$cn->orig_sale_number : '');
            $this->writeVoucherNode($xw, 'Credit Note', $dateYmd, (string) $cn->number, $partyLedger, $narration, $entries, $cn->customer_gstin ? (string) $cn->customer_gstin : null);
        }
    }

    /**
     * @param  ?list<string>  $storeIds
     */
    private function writeReceiptVouchers(XMLWriter $xw, string $tenantId, string $startTs, string $endTs, ?array $storeIds): void
    {
        if (! Schema::hasTable('sale_payments')) {
            return;
        }

        $q = DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
            ->where('s.tenant_id', $tenantId)
            ->whereNotIn('s.status', self::EXCLUDED_SALE_STATUSES)
            ->whereBetween('s.created_at', [$startTs, $endTs])
            ->orderBy('s.created_at');
        if ($storeIds !== null) {
            $q->whereIn('s.store_id', $storeIds);
        }

        $rows = $q->get([
            'sp.id', 'sp.method', 'sp.amount_paise', 'sp.change_paise',
            's.number as sale_number', 's.created_at',
            'c.name as customer_name',
        ]);

        $receiptIndexBySale = [];
        foreach ($rows as $r) {
            $method = strtolower((string) $r->method);
            // Khata (credit sale) is not a cash/bank receipt; it remains in Sundry Debtors.
            if ($method === 'khata') {
                continue;
            }
            $netPaise = max(0, (int) $r->amount_paise - (int) ($r->change_paise ?? 0));
            if ($netPaise <= 0) {
                continue;
            }
            $bankLedger = match ($method) {
                'cash' => 'Cash',
                'upi', 'upi_qr' => 'UPI Bank Clearing',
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

            $saleNum = (string) $r->sale_number;
            $receiptIndexBySale[$saleNum] = ($receiptIndexBySale[$saleNum] ?? 0) + 1;
            $legIdx = $receiptIndexBySale[$saleNum];
            $voucherNo = $legIdx === 1 ? 'RCPT-'.$saleNum : 'RCPT-'.$saleNum.'-'.$legIdx;

            $this->writeVoucherNode($xw, 'Receipt', $dateYmd, $voucherNo, $partyLedger, 'Payment received via '.strtoupper($method).' for '.$saleNum, $entries, null);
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

    /**
     * @param  ?list<string>  $storeIds
     */
    private function resolveTenantStateCode(string $tenantId, ?array $storeIds = null): string
    {
        $storeQuery = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at');
        if ($storeIds !== null && $storeIds !== []) {
            $storeQuery->whereIn('id', $storeIds);
        }
        $store = $storeQuery->orderByDesc('is_default')->first(['gstin', 'state_code']);

        return IndianStates::normalizeCode(
            (string) ($store->state_code ?? ''),
            (string) ($store->gstin ?? ''),
        );
    }
}
