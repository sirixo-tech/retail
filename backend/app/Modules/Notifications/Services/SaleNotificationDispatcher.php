<?php

namespace App\Modules\Notifications\Services;

use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Handles Point 8a (Digital PDF Invoice on WhatsApp after POS & Online sale)
 * and Point 8c (Transactional Email Receipts on completed orders).
 */
class SaleNotificationDispatcher
{
    public function __construct(
        private DocumentPdfService $pdf,
        private TenantNotificationService $notifier,
    ) {}

    /**
     * Dispatch WhatsApp PDF invoice and/or Email receipt for a completed POS or Online sale.
     *
     * @return array{whatsapp: ?array{status: string, detail: string}, email: ?array{status: string, detail: string}}
     */
    public function dispatchForSale(string $saleId, string $channel = 'POS'): array
    {
        $result = ['whatsapp' => null, 'email' => null];

        try {
            $sale = DB::table('sales')->where('id', $saleId)->first();
            if (! $sale) {
                return $result;
            }

            $store = Store::query()->where('id', $sale->store_id)->first();
            if (! $store) {
                return $result;
            }

            $settings = is_array($store->settings) ? $store->settings : [];
            $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];

            $whatsappEnabled = ($tenantCfg['whatsappEnabled'] ?? false) === true;
            $emailReceiptsEnabled = ($tenantCfg['emailReceiptsEnabled'] ?? false) === true;

            if (! $whatsappEnabled && ! $emailReceiptsEnabled) {
                return $result;
            }

            $customer = ! empty($sale->customer_id)
                ? DB::table('customers')->where('id', $sale->customer_id)->first()
                : null;

            $customerPhone = trim((string) ($customer->phone_e164 ?? $customer->phone ?? ($sale->customer_phone ?? '')));
            $customerEmail = trim((string) ($customer->email ?? ($sale->customer_email ?? '')));

            if (($whatsappEnabled && $customerPhone !== '') || ($emailReceiptsEnabled && $customerEmail !== '')) {
                $invoiceData = $this->buildSaleInvoiceData($sale, $store, $customer, $tenantCfg, $channel);
                $pdfBytes = $this->pdf->renderInvoicePdf($invoiceData);
                $filename = preg_replace('/[^A-Za-z0-9\-_]/', '_', (string) $sale->number).'.pdf';
                $totalFmt = 'Rs. '.number_format(((int) $sale->total_paise) / 100, 2);

                if ($whatsappEnabled && $customerPhone !== '') {
                    $result['whatsapp'] = $this->notifier->sendWhatsAppDocument(
                        (string) $store->tenant_id,
                        $customerPhone,
                        $pdfBytes,
                        $filename,
                        "Thank you for shopping at {$store->name}! Here is your invoice #{$sale->number} ({$totalFmt}).",
                        [
                            'store_id' => (string) $store->id,
                            'event_key' => 'sale.whatsapp_invoice_pdf',
                            'reference_id' => (string) $sale->id,
                        ]
                    );
                }

                if ($emailReceiptsEnabled && $customerEmail !== '' && filter_var($customerEmail, FILTER_VALIDATE_EMAIL)) {
                    $html = $this->buildReceiptEmailHtml($invoiceData, $totalFmt);
                    $result['email'] = $this->notifier->sendEmail(
                        (string) $store->tenant_id,
                        $customerEmail,
                        "Your receipt from {$store->name} (#{$sale->number})",
                        $html,
                        [
                            'store_id' => (string) $store->id,
                            'from_name' => (string) ($tenantCfg['tradeName'] ?? $store->name),
                            'event_key' => 'sale.email_receipt',
                            'reference_id' => (string) $sale->id,
                            'attachment' => [
                                'bytes' => $pdfBytes,
                                'filename' => $filename,
                                'mime' => 'application/pdf',
                            ],
                        ]
                    );
                }
            }
        } catch (\Throwable $e) {
            Log::warning('SaleNotificationDispatcher failed', ['sale_id' => $saleId, 'error' => $e->getMessage()]);
        }

        return $result;
    }

    /**
     * @param  array<string, mixed>  $tenantCfg
     * @return array<string, mixed>
     */
    private function buildSaleInvoiceData(object $sale, Store $store, ?object $customer, array $tenantCfg, string $channel): array
    {
        $rawLines = DB::table('sale_lines')->where('sale_id', $sale->id)->get();
        $lines = [];
        foreach ($rawLines as $l) {
            $lines[] = [
                'name' => (string) ($l->description_snapshot ?? $l->name_snapshot ?? 'Item'),
                'hsn' => (string) ($l->hsn_snapshot ?? $l->hsn ?? '—'),
                'qty' => (float) ($l->qty ?? 1),
                'unit_price_paise' => (int) ($l->unit_price_paise ?? 0),
                'gst_bps' => (int) ($l->gst_bps ?? 0),
                'total_paise' => (int) ($l->line_total_paise ?? $l->total_paise ?? ((int) ($l->unit_price_paise ?? 0) * (float) ($l->qty ?? 1))),
            ];
        }

        return [
            'business_name' => (string) ($tenantCfg['businessName'] ?? $store->name),
            'trade_name' => (string) ($tenantCfg['tradeName'] ?? $store->name),
            'store_name' => (string) $store->name,
            'address' => (string) ($tenantCfg['registeredAddress'] ?? $store->address_line ?? ''),
            'support_phone' => (string) ($tenantCfg['supportPhone'] ?? $store->phone ?? ''),
            'support_email' => (string) ($tenantCfg['supportEmail'] ?? $store->email ?? ''),
            'gstin' => (string) ($store->gstin ?? $tenantCfg['gstin'] ?? ''),
            'pan' => (string) ($tenantCfg['pan'] ?? ''),
            'fssai' => (string) ($tenantCfg['fssai'] ?? ''),
            'cin' => (string) ($tenantCfg['cin'] ?? ''),
            'drug_license' => (string) ($tenantCfg['drugLicense'] ?? ''),
            'place_of_supply' => (string) ($tenantCfg['stateCode'] ?? ''),
            'is_composition_dealer' => (bool) ($tenantCfg['isCompositionDealer'] ?? false),
            'invoice_number' => (string) ($sale->number ?? $sale->id),
            'invoice_date' => isset($sale->created_at) ? date('d M Y, h:i A', strtotime((string) $sale->created_at)) : now()->format('d M Y, h:i A'),
            'payment_mode' => strtoupper((string) ($sale->payment_method ?? 'PAID')),
            'channel' => $channel,
            'customer_name' => (string) ($customer->name ?? 'Walk-in Customer'),
            'customer_phone' => (string) ($customer->phone_e164 ?? $customer->phone ?? ''),
            'customer_email' => (string) ($customer->email ?? ''),
            'customer_gstin' => (string) ($customer->gstin ?? ''),
            'lines' => $lines,
            'subtotal_paise' => (int) ($sale->subtotal_paise ?? $sale->total_paise ?? 0),
            'discount_paise' => (int) ($sale->discount_paise ?? 0),
            'cgst_paise' => (int) ($sale->cgst_paise ?? 0),
            'sgst_paise' => (int) ($sale->sgst_paise ?? 0),
            'igst_paise' => (int) ($sale->igst_paise ?? 0),
            'cess_paise' => (int) ($sale->cess_paise ?? 0),
            'rounding_paise' => (int) ($sale->round_off_paise ?? $sale->rounding_paise ?? 0),
            'total_paise' => (int) ($sale->total_paise ?? 0),
            'footer' => (string) ($store->settings['receipt_footer'] ?? 'Thank you for shopping with us!'),
        ];
    }

    /**
     * @param  array<string, mixed>  $invoiceData
     */
    private function buildReceiptEmailHtml(array $invoiceData, string $totalFmt): string
    {
        $store = htmlspecialchars((string) ($invoiceData['business_name'] ?? 'Store'), ENT_QUOTES, 'UTF-8');
        $num = htmlspecialchars((string) ($invoiceData['invoice_number'] ?? ''), ENT_QUOTES, 'UTF-8');
        $cust = htmlspecialchars((string) ($invoiceData['customer_name'] ?? 'Customer'), ENT_QUOTES, 'UTF-8');
        $date = htmlspecialchars((string) ($invoiceData['invoice_date'] ?? ''), ENT_QUOTES, 'UTF-8');

        return <<<HTML
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;">
  <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
    <h2 style="margin:0 0 8px 0;color:#0f172a;font-size:18px;">Receipt from {$store}</h2>
    <p style="margin:0 0 16px 0;color:#475569;font-size:14px;">Hi {$cust}, thank you for your purchase! Your digital PDF invoice is attached to this email.</p>
    <div style="background:#f8fafc;border-radius:8px;padding:14px;font-size:13px;color:#334155;">
      <div><strong>Invoice #:</strong> {$num}</div>
      <div><strong>Date:</strong> {$date}</div>
      <div><strong>Total Paid:</strong> {$totalFmt}</div>
    </div>
  </div>
</div>
HTML;
    }
}
