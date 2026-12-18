<?php

namespace App\Modules\Billing\Http\Controllers;

use App\Modules\Documents\Services\DocumentPdfService;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class LegalEntityController
{
    public function show(): JsonResponse
    {
        return ApiResponse::ok($this->row());
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'legal_name' => ['required', 'string', 'max:160'],
            'trade_name' => ['nullable', 'string', 'max:160'],
            'cin' => ['nullable', 'string', 'max:25'],
            'pan' => ['nullable', 'string', 'max:10'],
            'gstin' => ['nullable', 'string', 'max:15'],
            'sac' => ['nullable', 'string', 'max:6'],
            'address' => ['nullable', 'string', 'max:240'],
            'bank_name' => ['nullable', 'string', 'max:120'],
            'bank_account_name' => ['nullable', 'string', 'max:160'],
            'bank_account_number' => ['nullable', 'string', 'max:50'],
            'bank_ifsc' => ['nullable', 'string', 'max:15'],
            'bank_branch' => ['nullable', 'string', 'max:100'],
            'bank_upi_id' => ['nullable', 'string', 'max:100'],
            'signatory_name' => ['nullable', 'string', 'max:120'],
            'signatory_designation' => ['nullable', 'string', 'max:100'],
            'invoice_prefix' => ['nullable', 'string', 'max:20'],
        ]);
        $gstin = strtoupper(trim((string) ($data['gstin'] ?? '')));
        if ($gstin !== '' && ! preg_match('/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/', $gstin)) {
            return ApiResponse::error('validation.failed', 'That GSTIN is not valid.', 422);
        }
        $pan = strtoupper(trim((string) ($data['pan'] ?? '')));
        if ($pan !== '' && ! preg_match('/^[A-Z]{5}[0-9]{4}[A-Z]$/', $pan)) {
            return ApiResponse::error('validation.failed', 'That PAN is not valid.', 422);
        }
        $sac = trim((string) ($data['sac'] ?? ''));
        if ($sac !== '' && ! preg_match('/^[0-9]{4,6}$/', $sac)) {
            return ApiResponse::error('validation.failed', 'SAC is four to six digits.', 422);
        }

        $existing = DB::table('platform_settings')->first();
        $payload = [
            'legal_name' => $data['legal_name'],
            'trade_name' => $data['trade_name'] ?? null,
            'cin' => $data['cin'] ?? null,
            'pan' => $pan === '' ? null : $pan,
            'gstin' => $gstin === '' ? null : $gstin,
            'sac' => $sac === '' ? null : $sac,
            'address' => $data['address'] ?? null,
            'bank_name' => $data['bank_name'] ?? null,
            'bank_account_name' => $data['bank_account_name'] ?? null,
            'bank_account_number' => $data['bank_account_number'] ?? null,
            'bank_ifsc' => strtoupper(trim((string) ($data['bank_ifsc'] ?? ''))) ?: null,
            'bank_branch' => $data['bank_branch'] ?? null,
            'bank_upi_id' => $data['bank_upi_id'] ?? null,
            'signatory_name' => $data['signatory_name'] ?? null,
            'signatory_designation' => $data['signatory_designation'] ?? null,
            'invoice_prefix' => $data['invoice_prefix'] ?? 'SFX-',
            'updated_at' => now(),
        ];
        if ($existing) {
            DB::table('platform_settings')->where('id', $existing->id)->update($payload);
        } else {
            DB::table('platform_settings')->insert([
                'id' => (string) Str::uuid7(),
                ...$payload,
                'created_at' => now(),
            ]);
        }
        // Do NOT retroactively mutate specimen flag on historical invoices; each invoice preserves the state at issuance.
        AuditLog::write(null, $request->user()?->id, 'platform.legal_entity_updated', $gstin !== '' ? $gstin : 'specimen');

        return ApiResponse::ok($this->row());
    }

    public function pdf(Request $request, string $invoice): Response|JsonResponse
    {
        $row = DB::table('billing_invoices')
            ->where('id', $invoice)
            ->where('tenant_id', $request->session()->get('tenant_id'))
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
        }

        return $this->renderInvoicePdf($row);
    }

    public function platformPdf(string $invoice): Response|JsonResponse
    {
        $row = DB::table('billing_invoices')->where('id', $invoice)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
        }

        return $this->renderInvoicePdf($row);
    }

    private function renderInvoicePdf(object $row): Response
    {
        $legal = DB::table('platform_settings')->first();
        $tenant = DB::table('tenants')->where('id', $row->tenant_id)->first();
        $gstin = is_object($legal) ? $legal->gstin : null;
        $specimen = (bool) ($row->specimen ?? (! is_string($gstin) || $gstin === ''));
        $rupees = fn (int $paise): string => number_format($paise / 100, 2, '.', '');
        $sac = is_object($legal) ? $legal->sac : null;
        $igst = (int) ($row->igst_paise ?? 0);
        $currency = strtoupper(trim((string) ($row->currency ?? 'INR'))) ?: 'INR';
        $titleLine = ! empty($row->title) ? 'Description: '.(string) $row->title : '';
        $lines = [
            $specimen ? 'SelfX Retail' : (string) ($legal->legal_name ?? 'SelfX Retail'),
            $specimen ? 'GSTIN not saved' : 'GSTIN '.$gstin,
            $sac ? 'SAC '.$sac : 'SAC not set',
            is_object($legal) ? (string) ($legal->address ?? '') : '',
            'Bill To: '.(is_object($tenant) ? (string) ($tenant->legal_name ?? $tenant->name) : 'Tenant'),
            is_object($tenant) && ! empty($tenant->gstin) ? 'Customer GSTIN '.$tenant->gstin : '',
            'Invoice '.$row->number.' ('.strtoupper((string) $row->status).')',
            $titleLine,
            'Period '.$row->period_start.' to '.$row->period_end,
            'Subtotal '.$currency.' '.$rupees((int) $row->subtotal_paise),
            ...($igst > 0
                ? ['IGST (18%) '.$currency.' '.$rupees($igst)]
                : [
                    'CGST (9%) '.$currency.' '.$rupees((int) $row->cgst_paise),
                    'SGST (9%) '.$currency.' '.$rupees((int) $row->sgst_paise),
                ]),
            'Total '.$currency.' '.$rupees((int) $row->total_paise),
        ];

        $docPdf = app(DocumentPdfService::class);
        $safeLines = array_values(array_filter($lines, fn ($line) => $line !== ''));
        $rows = '';
        foreach ($safeLines as $idx => $line) {
            $escaped = htmlspecialchars($line, ENT_QUOTES, 'UTF-8');
            $style = $idx === 0 ? 'font-size:16px;font-weight:700;margin-bottom:6px;' : 'margin-bottom:4px;';
            $rows .= "<div style=\"{$style}\">{$escaped}</div>";
        }
        $watermark = $specimen
            ? '<div style="margin-bottom:12px;padding:6px 10px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-weight:700;font-size:10px;">SPECIMEN INVOICE — GSTIN NOT CONFIGURED</div>'
            : '';
        $docTitle = htmlspecialchars(
            ($specimen ? 'SPECIMEN ' : '').'Invoice '.$row->number.($specimen ? '' : (' GSTIN '.$gstin)),
            ENT_QUOTES,
            'UTF-8'
        );
        $html = "<!doctype html><html><head><meta charset=\"UTF-8\"><title>{$docTitle}</title><style>@page{margin:28px 32px;}body{font-family:'DejaVu Sans',sans-serif;font-size:11px;color:#0f172a;line-height:1.5;}</style></head><body>{$watermark}{$rows}</body></html>";

        return response($docPdf->renderHtml($html), 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => 'inline; filename="'.$row->number.'.pdf"',
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function row(): array
    {
        $legal = DB::table('platform_settings')->first();
        $gstin = $legal->gstin ?? null;

        return [
            'legal_name' => $legal->legal_name ?? null,
            'trade_name' => $legal->trade_name ?? null,
            'cin' => $legal->cin ?? null,
            'pan' => $legal->pan ?? null,
            'gstin' => $gstin,
            'sac' => $legal->sac ?? null,
            'address' => $legal->address ?? null,
            'bank_name' => $legal->bank_name ?? null,
            'bank_account_name' => $legal->bank_account_name ?? null,
            'bank_account_number' => $legal->bank_account_number ?? null,
            'bank_ifsc' => $legal->bank_ifsc ?? null,
            'bank_branch' => $legal->bank_branch ?? null,
            'bank_upi_id' => $legal->bank_upi_id ?? null,
            'signatory_name' => $legal->signatory_name ?? null,
            'signatory_designation' => $legal->signatory_designation ?? null,
            'invoice_prefix' => $legal->invoice_prefix ?? 'SFX-',
            'specimen' => ! is_string($gstin) || $gstin === '',
        ];
    }
}
