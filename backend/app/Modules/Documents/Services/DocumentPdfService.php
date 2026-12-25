<?php

namespace App\Modules\Documents\Services;

use App\Modules\Orders\Support\OrderTaxCalculator;
use Dompdf\Dompdf;
use Dompdf\Options;

class DocumentPdfService
{
    /**
     * Render raw HTML into a clean A4 PDF binary string.
     */
    public function renderHtml(string $html, string $paper = 'A4', string $orientation = 'portrait'): string
    {
        $options = new Options;
        $options->set('isRemoteEnabled', false);
        $options->set('isHtml5ParserEnabled', true);
        $options->set('defaultFont', 'DejaVu Sans');

        $dompdf = new Dompdf($options);
        $dompdf->loadHtml($html, 'UTF-8');
        $dompdf->setPaper($paper, $orientation);
        $dompdf->render();

        return (string) $dompdf->output(['compress' => app()->runningUnitTests() ? 0 : 1]);
    }

    /**
     * Generate a pixel-perfect Indian GST Tax Invoice / Bill of Supply PDF.
     *
     * @param  array<string, mixed>  $data
     */
    public function renderInvoicePdf(array $data): string
    {
        $isComposition = ! empty($data['is_composition_dealer']);
        $docTitle = $isComposition ? 'BILL OF SUPPLY' : 'TAX INVOICE';
        $businessName = $this->esc($data['business_name'] ?? $data['store_name'] ?? 'Store');
        $tradeName = $this->esc($data['trade_name'] ?? '');
        $address = $this->esc($data['address'] ?? '');
        $phone = $this->esc($data['support_phone'] ?? '');
        $email = $this->esc($data['support_email'] ?? '');
        $gstin = $this->esc($data['gstin'] ?? '');
        $pan = $this->esc($data['pan'] ?? '');
        $fssai = $this->esc($data['fssai'] ?? '');
        $cin = $this->esc($data['cin'] ?? '');
        $drugLicense = $this->esc($data['drug_license'] ?? '');
        $placeOfSupply = $this->esc($data['place_of_supply'] ?? '');

        $invoiceNumber = $this->esc($data['invoice_number'] ?? '');
        $invoiceDate = $this->esc($data['invoice_date'] ?? now()->format('d M Y, h:i A'));
        $paymentMode = $this->esc($data['payment_mode'] ?? 'Paid');
        $channel = $this->esc($data['channel'] ?? 'POS');

        $customerName = $this->esc($data['customer_name'] ?? 'Walk-in Customer');
        $customerPhone = $this->esc($data['customer_phone'] ?? '');
        $customerEmail = $this->esc($data['customer_email'] ?? '');
        $customerGstin = $this->esc($data['customer_gstin'] ?? '');
        $customerAddress = $this->esc($data['customer_address'] ?? '');

        $lines = is_array($data['lines'] ?? null) ? $data['lines'] : [];
        $rowsHtml = '';
        foreach ($lines as $idx => $line) {
            $i = $idx + 1;
            $name = $this->esc($line['name'] ?? 'Item');
            $hsn = $this->esc($line['hsn'] ?? '—');
            $qty = $this->esc($line['qty'] ?? 1);
            $unitPrice = $this->inr((int) ($line['unit_price_paise'] ?? 0));
            $gstBps = (int) ($line['gst_bps'] ?? 0);
            $cessBps = (int) ($line['cess_bps'] ?? 0);
            $taxPct = number_format($gstBps / 100, 1).'%'
                .($cessBps > 0 ? ' + '.number_format($cessBps / 100, 1).'% Cess' : '');
            $lineTotal = $this->inr((int) ($line['total_paise'] ?? 0));
            $rowsHtml .= "<tr>
                <td class='c'>{$i}</td>
                <td><strong>{$name}</strong></td>
                <td class='c muted'>{$hsn}</td>
                <td class='r'>{$qty}</td>
                <td class='r'>{$unitPrice}</td>
                <td class='r'>{$taxPct}</td>
                <td class='r'><strong>{$lineTotal}</strong></td>
            </tr>";
        }

        $taxableSubtotalPaise = (int) ($data['subtotal_paise'] ?? 0);
        $discountPaise = (int) ($data['discount_paise'] ?? 0);
        $loyaltyDiscountPaise = max(0, (int) ($data['loyalty_discount_paise'] ?? 0));
        $commercialDiscountPaise = array_key_exists('commercial_discount_paise', $data)
            ? max(0, (int) $data['commercial_discount_paise'])
            : max(0, $discountPaise - $loyaltyDiscountPaise);
        $shippingPaise = max(0, (int) ($data['shipping_paise'] ?? 0));
        $tipPaise = max(0, (int) ($data['tip_paise'] ?? 0));
        $subtotal = $this->inr($taxableSubtotalPaise);
        $cgstPaise = (int) ($data['cgst_paise'] ?? 0);
        $sgstPaise = (int) ($data['sgst_paise'] ?? 0);
        $igstPaise = (int) ($data['igst_paise'] ?? 0);
        $cessPaise = (int) ($data['cess_paise'] ?? 0);
        $roundingPaise = (int) ($data['rounding_paise'] ?? 0);
        $grandTotal = $this->inr((int) ($data['total_paise'] ?? 0));
        $footer = $this->esc($data['footer'] ?? 'Thank you for shopping with us!');
        $logoDataUri = (string) ($data['logo_data_uri'] ?? '');
        $logoHtml = ($logoDataUri !== '' && preg_match('/^data:image\/(?:png|jpeg|jpg|webp);base64,/i', $logoDataUri) === 1)
            ? '<img src="'.$this->esc($logoDataUri).'" alt="" style="max-height:42px;max-width:140px;margin-bottom:6px;display:block;" />'
            : '';

        // Statutory Indian GST Rule 46 HSN / Tax-Rate Breakup Table (HIGH-09: strictly use persisted line snapshots; zero back-division!)
        $hsnGroups = [];
        $isInterstate = $igstPaise > 0;
        $isInclusiveMode = ($data['is_tax_inclusive'] ?? true) !== false;
        $hasAnyCess = $cessPaise > 0;
        $fallbackCalculator = null;

        foreach ($lines as $line) {
            $hsnCode = trim((string) ($line['hsn'] ?? '—')) ?: '—';
            $gstBps = max(0, (int) ($line['gst_bps'] ?? 0));
            $cessBps = max(0, (int) ($line['cess_bps'] ?? 0));
            if (array_key_exists('taxable_paise', $line)) {
                $lineTaxable = (int) $line['taxable_paise'];
                $lineCgst = (int) ($line['cgst_paise'] ?? 0);
                $lineSgst = (int) ($line['sgst_paise'] ?? 0);
                $lineIgst = (int) ($line['igst_paise'] ?? 0);
                $lineCess = (int) ($line['cess_paise'] ?? 0);
            } else {
                $fallbackCalculator ??= app(OrderTaxCalculator::class);
                $lineAmt = (int) ($line['total_paise'] ?? 0);
                $split = $fallbackCalculator->splitAmount($lineAmt, $gstBps, $cessBps, $isInclusiveMode, $isInterstate);
                $lineTaxable = $split['taxable_paise'];
                $lineCgst = $split['cgst_paise'];
                $lineSgst = $split['sgst_paise'];
                $lineIgst = $split['igst_paise'];
                $lineCess = $split['cess_paise'];
            }
            if ($lineCess > 0) {
                $hasAnyCess = true;
            }
            $key = $hsnCode.'|'.$gstBps.'|'.$cessBps;
            if (! isset($hsnGroups[$key])) {
                $hsnGroups[$key] = [
                    'hsn' => $hsnCode,
                    'gst_bps' => $gstBps,
                    'cess_bps' => $cessBps,
                    'taxable' => 0,
                    'cgst' => 0,
                    'sgst' => 0,
                    'igst' => 0,
                    'cess' => 0,
                ];
            }
            $hsnGroups[$key]['taxable'] += $lineTaxable;
            $hsnGroups[$key]['cgst'] += $lineCgst;
            $hsnGroups[$key]['sgst'] += $lineSgst;
            $hsnGroups[$key]['igst'] += $lineIgst;
            $hsnGroups[$key]['cess'] += $lineCess;
        }
        $hsnTableHtml = '';
        if (! $isComposition && $hsnGroups !== []) {
            $hsnRows = '';
            foreach ($hsnGroups as $g) {
                $ratePct = $g['gst_bps'] / 100;
                $taxAmt = $g['cgst'] + $g['sgst'] + $g['igst'] + $g['cess'];
                $hsnEsc = $this->esc($g['hsn']);
                $rateLabel = number_format($ratePct, 1).'%';
                $cessCell = $hasAnyCess ? "<td class='r'>{$this->inr($g['cess'])}</td>" : '';
                $hsnRows .= "<tr>
                    <td class='c'>{$hsnEsc}</td>
                    <td class='r'>{$this->inr($g['taxable'])}</td>
                    <td class='r'>{$rateLabel}</td>
                    <td class='r'>{$this->inr($g['cgst'])}</td>
                    <td class='r'>{$this->inr($g['sgst'])}</td>
                    <td class='r'>{$this->inr($g['igst'])}</td>
                    {$cessCell}
                    <td class='r'><strong>{$this->inr($taxAmt)}</strong></td>
                </tr>";
            }
            $cessHeader = $hasAnyCess ? '<th class="r">Cess</th>' : '';
            $hsnTableHtml = <<<HSN
  <div style="margin-top: 14px; page-break-inside: avoid;">
    <div class="meta-label" style="margin-bottom: 4px;">GST / HSN Tax Breakup Summary</div>
    <table class="items">
      <thead>
        <tr>
          <th class="c">HSN/SAC</th>
          <th class="r">Taxable Value</th>
          <th class="r">GST %</th>
          <th class="r">CGST</th>
          <th class="r">SGST</th>
          <th class="r">IGST</th>
          {$cessHeader}
          <th class="r">Total Tax</th>
        </tr>
      </thead>
      <tbody>{$hsnRows}</tbody>
    </table>
  </div>
HSN;
        }

        $statutoryBits = array_filter([
            $gstin !== '' ? "GSTIN: {$gstin}" : null,
            $pan !== '' ? "PAN: {$pan}" : null,
            $fssai !== '' ? "FSSAI: {$fssai}" : null,
            $cin !== '' ? "CIN: {$cin}" : null,
            $drugLicense !== '' ? "DL No: {$drugLicense}" : null,
        ]);
        $statutoryLine = implode(' &nbsp;|&nbsp; ', $statutoryBits);

        $taxRows = '';
        if (! $isComposition) {
            if ($igstPaise > 0) {
                $taxRows .= "<tr><td class='muted'>IGST</td><td class='r'>{$this->inr($igstPaise)}</td></tr>";
            } else {
                if ($cgstPaise > 0) {
                    $taxRows .= "<tr><td class='muted'>CGST</td><td class='r'>{$this->inr($cgstPaise)}</td></tr>";
                }
                if ($sgstPaise > 0) {
                    $taxRows .= "<tr><td class='muted'>SGST</td><td class='r'>{$this->inr($sgstPaise)}</td></tr>";
                }
            }
            if ($cessPaise > 0) {
                $taxRows .= "<tr><td class='muted'>Cess</td><td class='r'>{$this->inr($cessPaise)}</td></tr>";
            }
        }
        $grossRow = '';
        $discountRow = $commercialDiscountPaise > 0
            ? "<tr><td class='muted'>Discount (Pre-Tax Applied)</td><td class='r' style='color:#dc2626;'>-{$this->inr($commercialDiscountPaise)}</td></tr>"
            : '';
        $shippingRow = $shippingPaise > 0
            ? "<tr><td class='muted'>Shipping / Delivery</td><td class='r'>{$this->inr($shippingPaise)}</td></tr>"
            : '';
        $loyaltyRow = $loyaltyDiscountPaise > 0
            ? "<tr><td class='muted'>Less: Loyalty Points</td><td class='r' style='color:#dc2626;'>-{$this->inr($loyaltyDiscountPaise)}</td></tr>"
            : '';
        $tipRow = $tipPaise > 0
            ? "<tr><td class='muted'>Rider Tip (Pass-through)</td><td class='r'>{$this->inr($tipPaise)}</td></tr>"
            : '';
        $roundingRow = $roundingPaise !== 0
            ? "<tr><td class='muted'>Round Off</td><td class='r'>{$this->inr($roundingPaise)}</td></tr>"
            : '';
        $compositionNote = $isComposition
            ? "<div class='note-box'>Composition taxable person, not eligible to collect tax on supplies.</div>"
            : '';
        $rcmNote = ! empty($data['reverse_charge'])
            ? "<div class='note-box'>Tax payable on Reverse Charge Basis: Yes</div>"
            : '';

        $html = <<<HTML
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  @page { margin: 22px 26px; }
  body { font-family: 'DejaVu Sans', sans-serif; color: #0f172a; font-size: 10.5px; line-height: 1.45; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .totals-wrap { page-break-inside: avoid; }
  .header-bar { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; }
  .brand { font-size: 18px; font-weight: 700; color: #0f172a; margin: 0; }
  .sub { font-size: 10px; color: #475569; margin-top: 2px; }
  .badge { display: inline-block; background: #0f172a; color: #ffffff; padding: 4px 10px; font-size: 10px; font-weight: 700; letter-spacing: 0.8px; border-radius: 3px; }
  .meta-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px 12px; margin-bottom: 14px; }
  .meta-label { font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.6px; color: #64748b; font-weight: 700; }
  .items th { background: #f1f5f9; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; padding: 7px 6px; text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px; color: #334155; }
  .items td { border-bottom: 1px solid #e2e8f0; padding: 7px 6px; vertical-align: top; }
  .r { text-align: right; }
  .c { text-align: center; }
  .muted { color: #64748b; }
  .totals-wrap { margin-top: 12px; }
  .totals td { padding: 4px 6px; }
  .grand { border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; font-size: 13px; font-weight: 700; background: #f8fafc; }
  .note-box { margin-top: 10px; padding: 6px 10px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 3px; font-size: 9.5px; color: #92400e; }
  .footer { margin-top: 22px; padding-top: 10px; border-top: 1px dashed #cbd5e1; text-align: center; font-size: 9.5px; color: #64748b; }
</style>
</head>
<body>
  <div class="header-bar">
    <table>
      <tr>
        <td style="width: 65%; vertical-align: top;">
          {$logoHtml}
          <p class="brand">{$businessName}</p>
          {$this->optLine($tradeName !== '' && $tradeName !== $businessName ? "Trading as: {$tradeName}" : '')}
          {$this->optLine($address)}
          {$this->optLine(trim(($phone ? "Ph: {$phone}" : '').($phone && $email ? ' | ' : '').($email ? "Email: {$email}" : '')))}
          {$this->optLine($statutoryLine)}
        </td>
        <td style="width: 35%; text-align: right; vertical-align: top;">
          <span class="badge">{$docTitle}</span>
          <div style="margin-top: 8px; font-size: 11px;"><strong># {$invoiceNumber}</strong></div>
          <div class="sub">Date: {$invoiceDate}</div>
          <div class="sub">Channel: {$channel} &bull; {$paymentMode}</div>
          {$this->optLine($placeOfSupply !== '' ? "Place of Supply: {$placeOfSupply}" : '')}
        </td>
      </tr>
    </table>
  </div>

  <div class="meta-box">
    <table>
      <tr>
        <td style="width: 60%; vertical-align: top;">
          <div class="meta-label">Billed To</div>
          <div style="font-weight: 700; font-size: 11.5px; margin-top: 2px;">{$customerName}</div>
          {$this->optLine($customerPhone !== '' ? "Phone: {$customerPhone}" : '')}
          {$this->optLine($customerEmail !== '' ? "Email: {$customerEmail}" : '')}
          {$this->optLine($customerGstin !== '' ? "Buyer GSTIN: {$customerGstin}" : '')}
          {$this->optLine($customerAddress)}
        </td>
        <td style="width: 40%; text-align: right; vertical-align: top;">
          <div class="meta-label">Amount Payable</div>
          <div style="font-size: 18px; font-weight: 700; margin-top: 2px;">{$grandTotal}</div>
          <div class="sub">Status: {$paymentMode}</div>
        </td>
      </tr>
    </table>
  </div>

  <table class="items">
    <thead>
      <tr>
        <th class="c" style="width: 5%;">#</th>
        <th style="width: 39%;">Item Description</th>
        <th class="c" style="width: 11%;">HSN/SAC</th>
        <th class="r" style="width: 9%;">Qty</th>
        <th class="r" style="width: 13%;">Rate</th>
        <th class="r" style="width: 9%;">GST</th>
        <th class="r" style="width: 14%;">Amount</th>
      </tr>
    </thead>
    <tbody>
      {$rowsHtml}
    </tbody>
  </table>

  <table class="totals-wrap">
    <tr>
      <td style="width: 56%; vertical-align: top; padding-right: 16px;">
        {$compositionNote}
        {$rcmNote}
      </td>
      <td style="width: 44%; vertical-align: top;">
        <table class="totals">
          {$grossRow}
          {$discountRow}
          <tr><td class="muted">Taxable Value</td><td class="r">{$subtotal}</td></tr>
          {$taxRows}
          {$shippingRow}
          {$loyaltyRow}
          {$tipRow}
          {$roundingRow}
          <tr class="grand"><td>Grand Total</td><td class="r">{$grandTotal}</td></tr>
        </table>
      </td>
    </tr>
  </table>

  {$hsnTableHtml}

  <div class="footer">
    <div>{$footer}</div>
    <div style="margin-top: 4px; font-size: 8.5px; color: #94a3b8;">This is a computer-generated document and does not require a physical signature.</div>
  </div>
</body>
</html>
HTML;

        return $this->renderHtml($html);
    }

    /**
     * Generate a clean Purchase Order, Supplier Quotation, or GRN PDF.
     *
     * @param  array<string, mixed>  $data
     */
    public function renderProcurementDocPdf(string $docType, array $data): string
    {
        $title = strtoupper($this->esc($docType));
        $number = $this->esc($data['number'] ?? '');
        $date = $this->esc($data['date'] ?? now()->format('d M Y'));
        $status = $this->esc($data['status'] ?? '');
        $buyerName = $this->esc($data['buyer_name'] ?? 'Retailer');
        $buyerAddress = $this->esc($data['buyer_address'] ?? '');
        $buyerGstin = $this->esc($data['buyer_gstin'] ?? '');
        $supplierName = $this->esc($data['supplier_name'] ?? 'Supplier');
        $supplierPhone = $this->esc($data['supplier_phone'] ?? '');
        $supplierEmail = $this->esc($data['supplier_email'] ?? '');
        $supplierGstin = $this->esc($data['supplier_gstin'] ?? '');
        $deliveryDate = $this->esc($data['delivery_date'] ?? '');
        $notes = $this->esc($data['notes'] ?? '');

        $rowsHtml = '';
        foreach ((array) ($data['lines'] ?? []) as $idx => $line) {
            $i = $idx + 1;
            $name = $this->esc($line['name'] ?? 'Product');
            $sku = $this->esc($line['sku'] ?? '—');
            $qty = $this->esc($line['qty'] ?? 0);
            $rate = $this->inr((int) ($line['unit_cost_paise'] ?? 0));
            $tax = number_format(((int) ($line['tax_bps'] ?? 0)) / 100, 1).'%';
            $sub = $this->inr((int) ($line['subtotal_paise'] ?? 0));
            $rowsHtml .= "<tr>
                <td class='c'>{$i}</td>
                <td><strong>{$name}</strong><div class='sub'>SKU: {$sku}</div></td>
                <td class='r'>{$qty}</td>
                <td class='r'>{$rate}</td>
                <td class='r'>{$tax}</td>
                <td class='r'><strong>{$sub}</strong></td>
            </tr>";
        }

        $total = $this->inr((int) ($data['total_paise'] ?? 0));
        $taxPaise = (int) ($data['tax_paise'] ?? 0);
        $discountPaise = (int) ($data['discount_paise'] ?? 0);
        $shippingPaise = (int) ($data['shipping_paise'] ?? 0);

        $html = <<<HTML
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  @page { margin: 22px 26px; }
  body { font-family: 'DejaVu Sans', sans-serif; color: #0f172a; font-size: 10.5px; line-height: 1.45; }
  table { width: 100%; border-collapse: collapse; }
  .header-bar { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
  .badge { display: inline-block; background: #4f46e5; color: #fff; padding: 4px 10px; font-size: 10px; font-weight: 700; border-radius: 3px; letter-spacing: 0.7px; }
  .sub { font-size: 9.5px; color: #64748b; }
  .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px 12px; margin-bottom: 14px; }
  .items th { background: #f1f5f9; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; padding: 7px 6px; text-align: left; font-size: 9px; text-transform: uppercase; color: #334155; }
  .items td { border-bottom: 1px solid #e2e8f0; padding: 7px 6px; }
  .r { text-align: right; } .c { text-align: center; }
  .grand { border-top: 2px solid #0f172a; font-size: 13px; font-weight: 700; }
</style>
</head>
<body>
  <div class="header-bar">
    <table>
      <tr>
        <td style="width: 60%;">
          <div style="font-size: 17px; font-weight: 700;">{$buyerName}</div>
          {$this->optLine($buyerAddress)}
          {$this->optLine($buyerGstin !== '' ? "GSTIN: {$buyerGstin}" : '')}
        </td>
        <td style="width: 40%; text-align: right;">
          <span class="badge">{$title}</span>
          <div style="margin-top: 6px; font-weight: 700; font-size: 12px;"># {$number}</div>
          <div class="sub">Date: {$date}</div>
          {$this->optLine($status !== '' ? "Status: {$status}" : '')}
          {$this->optLine($deliveryDate !== '' ? "Expected Delivery: {$deliveryDate}" : '')}
        </td>
      </tr>
    </table>
  </div>

  <div class="box">
    <div style="font-size: 8.5px; text-transform: uppercase; font-weight: 700; color: #64748b;">Supplier Details</div>
    <div style="font-size: 12px; font-weight: 700; margin-top: 2px;">{$supplierName}</div>
    {$this->optLine($supplierPhone !== '' ? "Phone: {$supplierPhone}" : '')}
    {$this->optLine($supplierEmail !== '' ? "Email: {$supplierEmail}" : '')}
    {$this->optLine($supplierGstin !== '' ? "GSTIN: {$supplierGstin}" : '')}
  </div>

  <table class="items">
    <thead>
      <tr>
        <th class="c" style="width: 5%;">#</th>
        <th style="width: 45%;">Product</th>
        <th class="r" style="width: 10%;">Qty</th>
        <th class="r" style="width: 14%;">Unit Cost</th>
        <th class="r" style="width: 10%;">Tax</th>
        <th class="r" style="width: 16%;">Subtotal</th>
      </tr>
    </thead>
    <tbody>{$rowsHtml}</tbody>
  </table>

  <table style="margin-top: 12px;">
    <tr>
      <td style="width: 58%; vertical-align: top; padding-right: 14px;">
        {$this->optLine($notes !== '' ? "Notes: {$notes}" : '')}
      </td>
      <td style="width: 42%; vertical-align: top;">
        <table>
          <tr><td class="sub">Order Tax</td><td class="r">{$this->inr($taxPaise)}</td></tr>
          <tr><td class="sub">Discount</td><td class="r">-{$this->inr($discountPaise)}</td></tr>
          <tr><td class="sub">Shipping</td><td class="r">{$this->inr($shippingPaise)}</td></tr>
          <tr class="grand"><td>Total</td><td class="r">{$total}</td></tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
HTML;

        return $this->renderHtml($html);
    }

    /**
     * Generate a GST-compliant Inter-Branch Stock Transfer Delivery Challan PDF (`TRF-11`).
     *
     * @param  array<string, mixed>  $data
     */
    public function renderTransferChallanPdf(array $data): string
    {
        $number = $this->esc($data['transfer_number'] ?? $data['number'] ?? 'TR-CHALLAN');
        $date = $this->esc($data['date'] ?? now()->format('d M Y, h:i A'));
        $status = strtoupper($this->esc($data['status'] ?? 'DISPATCHED'));
        $fromName = $this->esc($data['from_store_name'] ?? 'Dispatch Warehouse');
        $fromAddress = $this->esc($data['from_store_address'] ?? '');
        $fromGstin = $this->esc($data['from_store_gstin'] ?? '');
        $toName = $this->esc($data['to_store_name'] ?? 'Destination Store');
        $toAddress = $this->esc($data['to_store_address'] ?? '');
        $toGstin = $this->esc($data['to_store_gstin'] ?? '');
        $vehicle = $this->esc($data['vehicle_number'] ?? '');
        $driver = $this->esc($data['driver_name'] ?? '');
        $notes = $this->esc($data['notes'] ?? '');

        $rowsHtml = '';
        $totalValuePaise = 0;
        $totalQty = 0.0;
        foreach ((array) ($data['lines'] ?? []) as $idx => $line) {
            $i = $idx + 1;
            $name = $this->esc($line['name'] ?? 'Item');
            $sku = $this->esc($line['sku'] ?? '—');
            $hsn = $this->esc($line['hsn'] ?? '—');
            $qty = (float) ($line['qty'] ?? $line['dispatched_qty'] ?? $line['requested_qty'] ?? 0);
            $ratePaise = (int) ($line['unit_cost_paise'] ?? $line['unit_price_paise'] ?? 0);
            $valPaise = (int) ($line['value_paise'] ?? round($qty * $ratePaise));
            $totalQty += $qty;
            $totalValuePaise += $valPaise;
            $rowsHtml .= "<tr>
                <td class='c'>{$i}</td>
                <td><strong>{$name}</strong><div class='sub'>SKU: {$sku}</div></td>
                <td class='c'>{$hsn}</td>
                <td class='r'>{$this->esc($qty)}</td>
                <td class='r'>{$this->inr($ratePaise)}</td>
                <td class='r'><strong>{$this->inr($valPaise)}</strong></td>
            </tr>";
        }

        $transportBits = array_filter([
            $vehicle !== '' ? "Vehicle: {$vehicle}" : null,
            $driver !== '' ? "Carrier/Driver: {$driver}" : null,
        ]);
        $transportLine = implode(' &nbsp;|&nbsp; ', $transportBits);

        $html = <<<HTML
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  @page { margin: 22px 26px; }
  body { font-family: 'DejaVu Sans', sans-serif; color: #0f172a; font-size: 10.5px; line-height: 1.45; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; }
  .header { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
  .badge { display: inline-block; background: #0f172a; color: #fff; padding: 4px 10px; font-size: 10px; font-weight: 700; border-radius: 3px; }
  .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px 12px; margin-bottom: 14px; }
  .lbl { font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.6px; color: #64748b; font-weight: 700; }
  .sub { font-size: 9.5px; color: #475569; margin-top: 2px; }
  .items th { background: #f1f5f9; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; padding: 7px 6px; text-align: left; font-size: 9px; text-transform: uppercase; }
  .items td { border-bottom: 1px solid #e2e8f0; padding: 7px 6px; vertical-align: top; }
  .r { text-align: right; } .c { text-align: center; }
  .sig { margin-top: 28px; page-break-inside: avoid; }
</style>
</head>
<body>
  <div class="header">
    <table>
      <tr>
        <td style="width: 60%;"><div style="font-size: 17px; font-weight: 700;">STOCK TRANSFER DELIVERY CHALLAN</div><div class="sub">Rule 55 CGST Rules — Inter-Branch Stock Movement (Not for Sale)</div></td>
        <td style="width: 40%; text-align: right;"><span class="badge">{$status}</span><div style="margin-top: 6px; font-weight: 700;"># {$number}</div><div class="sub">Date: {$date}</div></td>
      </tr>
    </table>
  </div>
  <div class="box">
    <table>
      <tr>
        <td style="width: 50%; vertical-align: top; padding-right: 12px;">
          <div class="lbl">Consignor (Dispatched From)</div>
          <div style="font-weight: 700; font-size: 11.5px; margin-top: 2px;">{$fromName}</div>
          {$this->optLine($fromAddress)}
          {$this->optLine($fromGstin !== '' ? "GSTIN: {$fromGstin}" : '')}
        </td>
        <td style="width: 50%; vertical-align: top;">
          <div class="lbl">Consignee (Received By)</div>
          <div style="font-weight: 700; font-size: 11.5px; margin-top: 2px;">{$toName}</div>
          {$this->optLine($toAddress)}
          {$this->optLine($toGstin !== '' ? "GSTIN: {$toGstin}" : '')}
        </td>
      </tr>
    </table>
    {$this->optLine($transportLine)}
  </div>
  <table class="items">
    <thead>
      <tr>
        <th class="c" style="width: 6%;">#</th>
        <th style="width: 42%;">Item Description</th>
        <th class="c" style="width: 12%;">HSN</th>
        <th class="r" style="width: 12%;">Qty</th>
        <th class="r" style="width: 14%;">Unit Rate</th>
        <th class="r" style="width: 14%;">Taxable Value</th>
      </tr>
    </thead>
    <tbody>{$rowsHtml}</tbody>
  </table>
  <table style="margin-top: 10px;">
    <tr>
      <td style="width: 60%;">{$this->optLine($notes !== '' ? "Notes: {$notes}" : '')}</td>
      <td style="width: 40%; text-align: right;"><strong>Total Qty: {$this->esc($totalQty)} &nbsp;|&nbsp; Total Value: {$this->inr($totalValuePaise)}</strong></td>
    </tr>
  </table>
  <table class="sig">
    <tr>
      <td style="width: 33%; text-align: center; padding-top: 24px; border-top: 1px solid #94a3b8;">Dispatched By</td>
      <td style="width: 34%; text-align: center; padding-top: 24px; border-top: 1px solid #94a3b8;">Carrier / Driver Signature</td>
      <td style="width: 33%; text-align: center; padding-top: 24px; border-top: 1px solid #94a3b8;">Received &amp; Verified By</td>
    </tr>
  </table>
</body>
</html>
HTML;

        return $this->renderHtml($html);
    }

    private function esc(mixed $value): string
    {
        return htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8');
    }

    private function optLine(string $text): string
    {
        return trim($text) !== '' ? "<div class='sub'>{$text}</div>" : '';
    }

    private function inr(int $paise): string
    {
        $sign = $paise < 0 ? '-' : '';
        $abs = abs($paise) / 100;

        return $sign.'Rs. '.number_format($abs, 2);
    }
}
