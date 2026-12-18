<?php

namespace App\Console\Commands;

use App\Modules\Notifications\Services\TenantNotificationDispatcher;
use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;

class SendReportSchedules extends Command
{
    protected $signature = 'reports:send-schedules {--force : Send regardless of next_run_at} {--schedule-id= : Target a single schedule ID}';

    protected $description = 'Generate and dispatch automated retail performance reports to subscribed emails';

    public function handle(): int
    {
        $query = DB::table('report_schedules');
        if ($targetId = $this->option('schedule-id')) {
            $query->where('id', $targetId);
        } elseif (! $this->option('force')) {
            $query->where(function ($q) {
                $q->whereNull('next_run_at')->orWhere('next_run_at', '<=', now());
            });
        }
        $due = $query->get();

        if ($due->isEmpty()) {
            $this->info('No report schedules due.');

            return self::SUCCESS;
        }

        foreach ($due as $row) {
            Tenant::acting($row->tenant_id, function () use ($row) {
                $tenant = DB::table('tenants')->where('id', $row->tenant_id)->first();
                $tenantName = $tenant->name ?? 'Retail Store';
                $since = now()->subDay();

                // Reconciled non-voided sales totals
                $salesQuery = DB::table('sales')
                    ->where('tenant_id', $row->tenant_id)
                    ->where('status', '!=', 'voided')
                    ->where('created_at', '>=', $since);

                $saleIds = (clone $salesQuery)->pluck('id')->all();
                $totalRevenuePaise = (int) (clone $salesQuery)->sum('total_paise');
                $orderCount = count($saleIds);

                // Accurate payment breakdown from sale_payments (net of change_paise)
                $payments = ! empty($saleIds)
                    ? DB::table('sale_payments')
                        ->whereIn('sale_id', $saleIds)
                        ->selectRaw('method, SUM(amount_paise - COALESCE(change_paise, 0)) as net_paise')
                        ->groupBy('method')
                        ->pluck('net_paise', 'method')
                    : collect();

                $cashPaise = (int) ($payments['cash'] ?? 0);
                $upiPaise = (int) ($payments['upi'] ?? 0);
                $cardPaise = (int) ($payments['card'] ?? 0);

                $revInr = number_format($totalRevenuePaise / 100, 2);
                $cashInr = number_format($cashPaise / 100, 2);
                $upiInr = number_format($upiPaise / 100, 2);
                $cardInr = number_format($cardPaise / 100, 2);

                $reportType = isset($row->report_type) ? (string) $row->report_type : 'sales_summary';
                $frequency = isset($row->frequency) ? (string) $row->frequency : 'daily';

                $subject = "[{$tenantName}] ".ucfirst($frequency).' Retail Sales Report - '.now()->format('d M Y');
                $body = strtoupper($frequency)." SALES SUMMARY REPORT\n"
                      ."Store: {$tenantName}\n"
                      .'Generated: '.now()->toDayDateTimeString()."\n"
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

                $sentStatus = 'not_configured';
                $errorDetail = null;

                // Try Tenant Notification Dispatcher first (respects tenant Email integration)
                if (class_exists(TenantNotificationDispatcher::class)) {
                    try {
                        $dispatcher = app(TenantNotificationDispatcher::class);
                        if (method_exists($dispatcher, 'sendEmail')) {
                            $res = $dispatcher->sendEmail((string) $row->tenant_id, (string) $row->email, $subject, $body);
                            if (! empty($res['ok']) || ($res['status'] ?? '') === 'sent') {
                                $sentStatus = 'sent';
                            } else {
                                $errorDetail = $res['error'] ?? null;
                            }
                        }
                    } catch (\Throwable $e) {
                        $errorDetail = $e->getMessage();
                    }
                }

                // Fallback to platform SMTP if configured
                if ($sentStatus !== 'sent') {
                    $isConfigured = ! app()->environment('testing') && (
                        config('mail.default') === 'smtp' && ! empty(config('mail.mailers.smtp.username'))
                    );
                    if ($isConfigured) {
                        try {
                            Mail::raw($body, function ($msg) use ($row, $subject) {
                                $msg->to($row->email)->subject($subject);
                            });
                            $sentStatus = 'sent';
                            $errorDetail = null;
                        } catch (\Throwable $e) {
                            $sentStatus = 'failed';
                            $errorDetail = $e->getMessage();
                        }
                    } else {
                        $errorDetail = $errorDetail ?: 'Email integration is not configured. Configure Email under Integrations to dispatch scheduled reports.';
                    }
                }

                DB::table('notification_logs')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $row->tenant_id,
                    'channel' => 'email',
                    'template' => 'report.daily',
                    'status' => $sentStatus,
                    'detail' => $sentStatus === 'sent'
                        ? "Dispatched {$frequency} report to {$row->email}. Revenue: Rs. {$revInr} (Cash Rs. {$cashInr}, UPI Rs. {$upiInr}, Card Rs. {$cardInr}; {$orderCount} orders)."
                        : $errorDetail,
                    'created_at' => now(),
                ]);

                $nextRun = match ($frequency) {
                    'weekly' => now()->addWeek()->startOfDay()->addHours(7),
                    'monthly' => now()->addMonth()->startOfDay()->addHours(7),
                    default => now()->addDay()->startOfDay()->addHours(7),
                };

                DB::table('report_schedules')->where('id', $row->id)->update([
                    'next_run_at' => $nextRun,
                ]);

                $this->info("Report processed for {$row->email} ({$tenantName}) — Status: {$sentStatus} | Rev: Rs. {$revInr} | Cash: Rs. {$cashInr}");
            });
        }

        return self::SUCCESS;
    }
}
