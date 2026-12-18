<?php

namespace App\Console\Commands;

use App\Modules\Billing\Services\SaasBillingService;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class RunBillingLifecycle extends Command
{
    protected $signature = 'billing:run-lifecycle';

    protected $description = 'Process subscription renewals, trial expirations, scheduled cancellations, dunning, and reminders.';

    public function handle(SaasBillingService $billing): int
    {
        if (! Schema::hasTable('subscriptions')) {
            return self::SUCCESS;
        }

        return app(TenantContext::class)->withoutTenantScope(function () use ($billing): int {
            $now = now();
            $cancelledCount = 0;
            $expiredTrials = 0;
            $remindersSent = 0;
            $dunningSuspended = 0;

            // 1. Execute scheduled cancel_at_period_end subscriptions
            $toCancel = DB::table('subscriptions')
                ->where('cancel_at_period_end', true)
                ->where('status', 'active')
                ->whereNotNull('current_period_end')
                ->where('current_period_end', '<=', $now)
                ->get();

            foreach ($toCancel as $sub) {
                DB::table('subscriptions')->where('id', $sub->id)->update([
                    'status' => 'cancelled',
                    'cancel_at_period_end' => false,
                    'cancelled_at' => $now,
                    'updated_at' => $now,
                ]);
                AuditLog::write((string) $sub->tenant_id, null, 'billing.subscription_cancelled_at_period_end', (string) $sub->id);
                $cancelledCount++;
            }

            // 2. Expire trials past trial_ends_at + grace_ends_at
            $trials = DB::table('subscriptions')
                ->whereIn('status', ['trial', 'trialing'])
                ->whereNotNull('trial_ends_at')
                ->get();

            foreach ($trials as $sub) {
                $trialEnd = Carbon::parse($sub->trial_ends_at);
                $graceEnd = ! empty($sub->grace_ends_at) ? Carbon::parse($sub->grace_ends_at) : $trialEnd;

                if ($now->gt($trialEnd) && $now->gt($graceEnd)) {
                    DB::table('subscriptions')->where('id', $sub->id)->update([
                        'status' => 'expired',
                        'updated_at' => $now,
                    ]);
                    AuditLog::write((string) $sub->tenant_id, null, 'billing.trial_expired', (string) $sub->id);
                    $expiredTrials++;

                    continue;
                }

                // Send T-3 days trial reminder if not reminded within 48h
                $daysLeft = (int) ceil($now->diffInSeconds($trialEnd, false) / 86400);
                $recentlyReminded = ! empty($sub->last_reminder_at) && Carbon::parse($sub->last_reminder_at)->gt($now->copy()->subHours(48));
                if ($daysLeft >= 0 && $daysLeft <= 3 && ! $recentlyReminded) {
                    $billing->sendBillingReminder(
                        'trial_expiring',
                        (string) $sub->tenant_id,
                        ['due_date' => $trialEnd->format('d M Y')],
                        (string) $sub->id,
                        null,
                        'trial_expiring'
                    );
                    $remindersSent++;
                }
            }

            // 3. Upcoming renewals (T-7 days) & overdue dunning
            $paidSubs = DB::table('subscriptions')
                ->join('plans', 'plans.id', '=', 'subscriptions.plan_id')
                ->join('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id')
                ->whereIn('subscriptions.status', ['active', 'past_due'])
                ->where('plan_prices.amount_paise', '>', 0)
                ->get([
                    'subscriptions.*',
                    'plans.name as plan_name',
                    'plan_prices.amount_paise',
                    'plan_prices.cycle',
                ]);

            foreach ($paidSubs as $sub) {
                if (empty($sub->current_period_end)) {
                    continue;
                }
                $periodEnd = Carbon::parse($sub->current_period_end);
                $daysToRenewal = (int) ceil($now->diffInSeconds($periodEnd, false) / 86400);
                $recentlyReminded = ! empty($sub->last_reminder_at) && Carbon::parse($sub->last_reminder_at)->gt($now->copy()->subDays(3));

                if ($daysToRenewal >= 0 && $daysToRenewal <= 7 && ! $recentlyReminded) {
                    $billing->sendBillingReminder(
                        'subscription_renewal_reminder',
                        (string) $sub->tenant_id,
                        [
                            'plan_name' => (string) $sub->plan_name,
                            'renewal_date' => $periodEnd->format('d M Y'),
                        ],
                        (string) $sub->id,
                        null,
                        'renewal_upcoming'
                    );
                    $remindersSent++;
                }

                // Overdue dunning check
                if ($now->gt($periodEnd)) {
                    $graceEnd = ! empty($sub->grace_ends_at) ? Carbon::parse($sub->grace_ends_at) : $periodEnd->copy()->addDays(7);
                    $attempts = (int) ($sub->dunning_attempts ?? 0);
                    $lastDunning = ! empty($sub->last_dunning_at) ? Carbon::parse($sub->last_dunning_at) : null;

                    if (! $lastDunning || $lastDunning->lt($now->copy()->subDays(2))) {
                        $newAttempts = $attempts + 1;
                        $updates = [
                            'status' => 'past_due',
                            'dunning_attempts' => $newAttempts,
                            'last_dunning_at' => $now,
                            'updated_at' => $now,
                        ];

                        if ($now->gt($graceEnd) && $newAttempts >= 3) {
                            $updates['status'] = 'suspended';
                            DB::table('tenants')->where('id', $sub->tenant_id)->update([
                                'status' => 'suspended',
                                'updated_at' => $now,
                            ]);
                            AuditLog::write((string) $sub->tenant_id, null, 'billing.dunning_auto_suspended', (string) $sub->id);
                            $dunningSuspended++;
                        }
                        DB::table('subscriptions')->where('id', $sub->id)->update($updates);
                    }
                }
            }

            $this->info("Billing lifecycle complete: cancelled={$cancelledCount}, expired_trials={$expiredTrials}, reminders={$remindersSent}, dunning_suspended={$dunningSuspended}");

            return self::SUCCESS;
        });
    }
}
