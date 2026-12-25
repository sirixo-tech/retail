<?php

namespace App\Console\Commands;

use App\Modules\Notifications\PlatformMailer;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class SendReportSchedules extends Command
{
    protected $signature = 'reports:send-schedules {--force : Send regardless of next_run_at} {--schedule-id= : Target a single schedule ID}';

    protected $description = 'Generate and dispatch automated retail performance reports to subscribed emails';

    public function handle(TenantContext $tenantContext): int
    {
        $targetId = $this->option('schedule-id');
        $force = (bool) $this->option('force');

        // Wrap outer schedule discovery in withoutTenantScope() so PostgreSQL 16 FORCE RLS
        // does not silently filter out every tenant's report_schedules row in CLI/scheduler context.
        $due = $tenantContext->withoutTenantScope(function () use ($targetId, $force) {
            $query = DB::table('report_schedules');
            if ($targetId) {
                $query->where('id', $targetId);
            } elseif (! $force) {
                $query->where(function ($q): void {
                    $q->whereNull('next_run_at')->orWhere('next_run_at', '<=', now());
                });
            }

            return $query->get();
        });

        if ($due->isEmpty()) {
            $this->info('No report schedules due.');

            return self::SUCCESS;
        }

        $tenantNotifications = app(TenantNotificationService::class);
        $platformMailer = app(PlatformMailer::class);

        foreach ($due as $row) {
            $tenantId = trim((string) ($row->tenant_id ?? ''));
            if ($tenantId === '') {
                $this->warn("Skipping schedule {$row->id} with empty tenant_id.");

                continue;
            }

            try {
                $tenantContext->actingAsTenant($tenantId, function () use ($row, $tenantId, $tenantNotifications, $platformMailer): void {
                    $this->processSchedule($row, $tenantId, $tenantNotifications, $platformMailer);
                });
            } catch (\Throwable $e) {
                Log::error('SendReportSchedules failed for schedule', [
                    'schedule_id' => $row->id ?? null,
                    'tenant_id' => $tenantId,
                    'email' => $row->email ?? null,
                    'exception' => $e::class,
                    'error' => $e->getMessage(),
                ]);
                $this->error("Failed schedule {$row->id} for tenant {$tenantId}: {$e->getMessage()}");
            }
        }

        return self::SUCCESS;
    }

    private function processSchedule(
        object $row,
        string $tenantId,
        TenantNotificationService $tenantNotifications,
        PlatformMailer $platformMailer,
    ): void {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $tenantName = (string) ($tenant->name ?? 'Retail Store');
        $tz = $this->resolveTimezone((string) ($tenant->timezone ?? 'Asia/Kolkata'));
        $nowTz = now($tz);

        $reportType = isset($row->report_type) && trim((string) $row->report_type) !== ''
            ? strtolower(trim((string) $row->report_type))
            : 'sales_summary';
        $frequency = isset($row->frequency) && trim((string) $row->frequency) !== ''
            ? strtolower(trim((string) $row->frequency))
            : 'daily';

        $since = match ($frequency) {
            'weekly' => $nowTz->copy()->subDays(7)->utc(),
            'monthly' => $nowTz->copy()->subMonth()->utc(),
            default => $nowTz->copy()->subDay()->utc(),
        };

        $report = $this->buildReportPayload($tenantId, $tenantName, $reportType, $frequency, $since, $nowTz);
        $subject = $report['subject'];
        $body = $report['text'];
        $htmlBody = $this->renderHtmlReport($tenantName, $subject, $body);

        $sentStatus = 'not_configured';
        $errorDetail = null;

        // Tier 1: Tenant's own configured Email integration via TenantNotificationService
        try {
            $res = $tenantNotifications->sendEmail(
                $tenantId,
                (string) $row->email,
                $subject,
                $htmlBody,
                [
                    'from_name' => $tenantName,
                    'event_key' => 'report.schedule_dispatch',
                    'reference_id' => (string) $row->id,
                ]
            );

            $status = (string) ($res['status'] ?? '');
            if (! empty($res['sent']) || $status === 'sent') {
                $sentStatus = 'sent';
                $errorDetail = null;
            } elseif ($status === 'suppressed') {
                $sentStatus = 'suppressed';
                $errorDetail = (string) ($res['detail'] ?? 'Recipient is on the bounce suppression list.');
            } else {
                $errorDetail = (string) ($res['detail'] ?? $res['error'] ?? '');
            }
        } catch (\Throwable $e) {
            Log::warning('TenantNotificationService dispatch threw during scheduled report', [
                'tenant_id' => $tenantId,
                'schedule_id' => $row->id,
                'error' => $e->getMessage(),
            ]);
            $errorDetail = $e->getMessage();
        }

        // Tier 2: Fallback to PlatformMailer if configured (do not bypass bounce suppression)
        if ($sentStatus !== 'sent' && $sentStatus !== 'suppressed' && $platformMailer->isConfigured()) {
            try {
                $fallback = $platformMailer->sendHtml(
                    (string) $row->email,
                    $subject,
                    $htmlBody,
                    $tenantId,
                    (string) $row->id,
                    'report.schedule_fallback'
                );
                if (($fallback['status'] ?? '') === 'sent') {
                    $sentStatus = 'sent';
                    $errorDetail = null;
                } else {
                    $sentStatus = ($fallback['status'] ?? '') === 'failed' ? 'failed' : $sentStatus;
                    $errorDetail = (string) ($fallback['detail'] ?? $errorDetail);
                }
            } catch (\Throwable $e) {
                $sentStatus = 'failed';
                $errorDetail = $e->getMessage();
            }
        }

        // Tier 3: Fallback to Laravel env SMTP if explicitly configured outside testing
        if ($sentStatus !== 'sent' && $sentStatus !== 'suppressed') {
            $isEnvSmtpConfigured = ! app()->environment('testing')
                && config('mail.default') === 'smtp'
                && ! empty(config('mail.mailers.smtp.username'));

            if ($isEnvSmtpConfigured) {
                try {
                    Mail::html($htmlBody, function ($msg) use ($row, $subject): void {
                        $msg->to((string) $row->email)->subject($subject);
                    });
                    $sentStatus = 'sent';
                    $errorDetail = null;
                } catch (\Throwable $e) {
                    $sentStatus = 'failed';
                    $errorDetail = $e->getMessage();
                }
            } elseif ($sentStatus === 'not_configured') {
                $errorDetail = $errorDetail !== '' && $errorDetail !== null
                    ? $errorDetail
                    : 'Email integration is not configured. Configure Email under Integrations to dispatch scheduled reports.';
            }
        }

        DB::table('notification_logs')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'channel' => 'email',
            'template' => 'report.daily',
            'status' => $sentStatus,
            'detail' => $sentStatus === 'sent'
                ? "Dispatched {$frequency} {$reportType} report to {$row->email}. {$report['summary']}"
                : mb_substr((string) $errorDetail, 0, 500),
            'created_at' => now(),
        ]);

        $nextRun = match ($frequency) {
            'weekly' => $nowTz->copy()->addWeek()->startOfDay()->addHours(7)->utc(),
            'monthly' => $nowTz->copy()->addMonth()->startOfDay()->addHours(7)->utc(),
            default => $nowTz->copy()->addDay()->startOfDay()->addHours(7)->utc(),
        };

        DB::table('report_schedules')
            ->where('tenant_id', $tenantId)
            ->where('id', $row->id)
            ->update([
                'next_run_at' => $nextRun,
            ]);

        $this->info("Report processed for {$row->email} ({$tenantName}) — Status: {$sentStatus} | {$report['summary']}");
    }

    /**
     * @return array{subject: string, text: string, summary: string}
     */
    private function buildReportPayload(
        string $tenantId,
        string $tenantName,
        string $reportType,
        string $frequency,
        Carbon $sinceUtc,
        Carbon $nowTz,
    ): array {
        $dateLabel = $nowTz->format('d M Y');
        $generatedLabel = $nowTz->toDayDateTimeString().' ('.$nowTz->timezoneName.')';

        if ($reportType === 'low_stock' && Schema::hasTable('store_items') && Schema::hasTable('stock_balances')) {
            $lowItems = DB::table('store_items')
                ->join('stock_balances', 'stock_balances.store_item_id', '=', 'store_items.id')
                ->where('store_items.tenant_id', $tenantId)
                ->where('store_items.status', 'active')
                ->whereNull('store_items.deleted_at')
                ->where('store_items.track_stock', true)
                ->where('store_items.reorder_point', '>', 0)
                ->whereColumn('stock_balances.on_hand', '<=', 'store_items.reorder_point')
                ->orderBy('stock_balances.on_hand')
                ->limit(50)
                ->get([
                    'store_items.sku',
                    'store_items.name_override',
                    'store_items.reorder_point',
                    'stock_balances.on_hand',
                ]);

            $lines = [];
            foreach ($lowItems as $item) {
                $label = trim((string) ($item->name_override ?: $item->sku ?: 'SKU'));
                $lines[] = sprintf('- %s (%s): on hand %s / reorder point %s', $label, (string) $item->sku, (string) $item->on_hand, (string) $item->reorder_point);
            }
            $listBody = $lines !== [] ? implode("\n", $lines) : 'All tracked SKUs are currently above reorder thresholds.';
            $count = count($lines);

            $subject = "[{$tenantName}] ".ucfirst($frequency)." Low Stock Alert Report - {$dateLabel}";
            $text = strtoupper($frequency)." LOW STOCK REPORT\n"
                ."Store: {$tenantName}\n"
                ."Generated: {$generatedLabel}\n"
                ."----------------------------------------\n"
                ."Low-Stock SKUs: {$count}\n"
                ."{$listBody}\n"
                ."----------------------------------------\n"
                ."Log in to your store console to raise purchase orders or inter-branch transfers.\n";

            return [
                'subject' => $subject,
                'text' => $text,
                'summary' => "Low-stock SKUs: {$count}.",
            ];
        }

        if ($reportType === 'near_expiry' && Schema::hasTable('stock_batches') && Schema::hasTable('store_items')) {
            $cutoff = $nowTz->copy()->addDays(30)->toDateString();
            $batches = DB::table('stock_batches')
                ->join('store_items', 'store_items.id', '=', 'stock_batches.store_item_id')
                ->where('stock_batches.tenant_id', $tenantId)
                ->where('store_items.status', 'active')
                ->whereNull('store_items.deleted_at')
                ->where('stock_batches.qty_remaining', '>', 0)
                ->whereNotNull('stock_batches.expiry_date')
                ->whereDate('stock_batches.expiry_date', '<=', $cutoff)
                ->orderBy('stock_batches.expiry_date')
                ->limit(50)
                ->get([
                    'store_items.sku',
                    'store_items.name_override',
                    'stock_batches.batch_number',
                    'stock_batches.expiry_date',
                    'stock_batches.qty_remaining',
                ]);

            $lines = [];
            foreach ($batches as $batch) {
                $label = trim((string) ($batch->name_override ?: $batch->sku ?: 'SKU'));
                $lines[] = sprintf('- %s [Batch %s]: qty %s expires %s', $label, (string) $batch->batch_number, (string) $batch->qty_remaining, (string) $batch->expiry_date);
            }
            $listBody = $lines !== [] ? implode("\n", $lines) : 'No active stock batches are expiring within the next 30 days.';
            $count = count($lines);

            $subject = "[{$tenantName}] ".ucfirst($frequency)." Near-Expiry Stock Report - {$dateLabel}";
            $text = strtoupper($frequency)." NEAR-EXPIRY STOCK REPORT\n"
                ."Store: {$tenantName}\n"
                ."Generated: {$generatedLabel}\n"
                ."----------------------------------------\n"
                ."Expiring Batches (<=30 days): {$count}\n"
                ."{$listBody}\n"
                ."----------------------------------------\n"
                ."Log in to your store console to review FEFO clearance or supplier returns.\n";

            return [
                'subject' => $subject,
                'text' => $text,
                'summary' => "Expiring batches: {$count}.",
            ];
        }

        // Reconciled non-voided, non-cancelled sales aggregates (JOIN avoids unbounded whereIn parameter limits)
        $salesSummary = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['voided', 'cancelled'])
            ->where('created_at', '>=', $sinceUtc)
            ->selectRaw('COUNT(*) as order_count, COALESCE(SUM(total_paise), 0) as total_revenue_paise, COALESCE(SUM(subtotal_paise), 0) as subtotal_paise, COALESCE(SUM(cgst_paise), 0) as cgst_paise, COALESCE(SUM(sgst_paise), 0) as sgst_paise, COALESCE(SUM(igst_paise), 0) as igst_paise')
            ->first();

        $orderCount = (int) ($salesSummary->order_count ?? 0);
        $totalRevenuePaise = (int) ($salesSummary->total_revenue_paise ?? 0);
        $revInr = number_format($totalRevenuePaise / 100, 2);

        if ($reportType === 'gst_summary') {
            $subtotalInr = number_format(((int) ($salesSummary->subtotal_paise ?? 0)) / 100, 2);
            $cgstInr = number_format(((int) ($salesSummary->cgst_paise ?? 0)) / 100, 2);
            $sgstInr = number_format(((int) ($salesSummary->sgst_paise ?? 0)) / 100, 2);
            $igstInr = number_format(((int) ($salesSummary->igst_paise ?? 0)) / 100, 2);

            $subject = "[{$tenantName}] ".ucfirst($frequency)." GST Summary Report - {$dateLabel}";
            $text = strtoupper($frequency)." GST SUMMARY REPORT\n"
                ."Store: {$tenantName}\n"
                ."Generated: {$generatedLabel}\n"
                ."Window Since (UTC): {$sinceUtc->toIso8601String()}\n"
                ."----------------------------------------\n"
                ."Total Invoices: {$orderCount}\n"
                ."Taxable Subtotal: Rs. {$subtotalInr}\n"
                ."CGST: Rs. {$cgstInr}\n"
                ."SGST: Rs. {$sgstInr}\n"
                ."IGST: Rs. {$igstInr}\n"
                ."Gross Invoice Total: Rs. {$revInr}\n"
                ."----------------------------------------\n"
                ."Log in to your store console for HSN summaries and GSTR exports.\n";

            return [
                'subject' => $subject,
                'text' => $text,
                'summary' => "Invoices: {$orderCount} | Gross: Rs. {$revInr} | CGST: Rs. {$cgstInr} | SGST: Rs. {$sgstInr} | IGST: Rs. {$igstInr}.",
            ];
        }

        // Accurate payment breakdown via SQL JOIN (net of change_paise)
        $payments = DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->where('sales.created_at', '>=', $sinceUtc)
            ->selectRaw('sale_payments.method, SUM(sale_payments.amount_paise - COALESCE(sale_payments.change_paise, 0)) as net_paise')
            ->groupBy('sale_payments.method')
            ->pluck('net_paise', 'method');

        $cashPaise = (int) ($payments['cash'] ?? 0);
        $upiPaise = (int) ($payments['upi'] ?? 0);
        $cardPaise = (int) ($payments['card'] ?? 0);

        $cashInr = number_format($cashPaise / 100, 2);
        $upiInr = number_format($upiPaise / 100, 2);
        $cardInr = number_format($cardPaise / 100, 2);

        $subject = "[{$tenantName}] ".ucfirst($frequency)." Retail Sales Report - {$dateLabel}";
        $text = strtoupper($frequency)." SALES SUMMARY REPORT\n"
            ."Store: {$tenantName}\n"
            ."Generated: {$generatedLabel}\n"
            ."Window Since (UTC): {$sinceUtc->toIso8601String()}\n"
            ."----------------------------------------\n"
            ."Total Invoices: {$orderCount}\n"
            ."Gross Sales Revenue: Rs. {$revInr}\n"
            ."Cash Collections: Rs. {$cashInr}\n"
            ."UPI Collections: Rs. {$upiInr}\n"
            ."Card / Gateway: Rs. {$cardInr}\n"
            ."----------------------------------------\n"
            .'Report Type: '.ucfirst(str_replace('_', ' ', $reportType))."\n"
            .'Frequency: '.ucfirst($frequency)."\n\n"
            ."Log in to your store console for line-item tax invoices, item ledger, and GST books.\n";

        return [
            'subject' => $subject,
            'text' => $text,
            'summary' => "Revenue: Rs. {$revInr} (Cash Rs. {$cashInr}, UPI Rs. {$upiInr}, Card Rs. {$cardInr}; {$orderCount} orders).",
        ];
    }

    private function renderHtmlReport(string $tenantName, string $subject, string $plainText): string
    {
        $escTenant = htmlspecialchars($tenantName, ENT_QUOTES, 'UTF-8');
        $escSubject = htmlspecialchars($subject, ENT_QUOTES, 'UTF-8');
        $escBody = htmlspecialchars($plainText, ENT_QUOTES, 'UTF-8');

        return <<<HTML
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>{$escSubject}</title></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:#ea580c;color:#ffffff;padding:18px 24px;">
            <div style="font-size:12px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;opacity:0.9;">{$escTenant}</div>
            <div style="font-size:18px;font-weight:800;margin-top:4px;">{$escSubject}</div>
        </div>
        <div style="padding:24px;">
            <pre style="margin:0;white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.6;color:#1e293b;">{$escBody}</pre>
        </div>
    </div>
</body>
</html>
HTML;
    }

    private function resolveTimezone(string $candidate): string
    {
        $trimmed = trim($candidate);
        if ($trimmed === '') {
            return 'Asia/Kolkata';
        }
        try {
            new \DateTimeZone($trimmed);

            return $trimmed;
        } catch (\Throwable) {
            return 'Asia/Kolkata';
        }
    }
}
