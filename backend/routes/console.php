<?php

use App\Jobs\CheckBackupStatusJob;
use App\Jobs\CheckExpiringStockJob;
use App\Jobs\CheckLowStockJob;
use App\Modules\Inventory\Jobs\SendDailyStockDigestJob;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Support\PortalTokenRevocation;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schedule;
use Illuminate\Support\Facades\Schema;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

$singleServer = static function (Event $event): Event {
    $cacheStore = (string) config('cache.default', 'database');
    if (in_array($cacheStore, ['redis', 'database', 'memcached', 'dynamodb', 'file', 'array'], true)) {
        $event->onOneServer();
    }

    return $event;
};

$singleServer(Schedule::command('stock:release-reservations')->everyMinute()->timezone('Asia/Kolkata')->withoutOverlapping(10));
$singleServer(Schedule::command('reports:aggregate-daily')->dailyAt('00:20')->timezone('Asia/Kolkata')->withoutOverlapping(30));
$singleServer(Schedule::command('reports:send-schedules')->hourly()->timezone('Asia/Kolkata')->withoutOverlapping(30));
$singleServer(Schedule::command('catalog:pull-due')->hourly()->timezone('Asia/Kolkata')->withoutOverlapping(30));
$singleServer(Schedule::command('billing:run-lifecycle')->dailyAt('02:00')->timezone('Asia/Kolkata')->withoutOverlapping(30));
$singleServer(Schedule::command('integrations:sync')->everyFiveMinutes()->timezone('Asia/Kolkata')->withoutOverlapping(10));
$singleServer(Schedule::command('db:backup')->dailyAt('02:30')->timezone('Asia/Kolkata')->withoutOverlapping(60));
$singleServer(Schedule::job(new CheckBackupStatusJob)->dailyAt('03:30')->timezone('Asia/Kolkata')->withoutOverlapping(30));

$singleServer(Schedule::call(function () {
    app(MarketingDispatchService::class)->runDueScheduledCampaigns();
})->name('marketing:dispatch-scheduled')->everyMinute()->timezone('Asia/Kolkata')->withoutOverlapping(10));

$singleServer(Schedule::call(function () {
    app(MarketingDispatchService::class)->runAutomations();
})->name('marketing:run-automations')->hourly()->timezone('Asia/Kolkata')->withoutOverlapping(30));

$singleServer(Schedule::call(function () {
    app(LoyaltyProgramService::class)->expireOverduePoints();
})->name('loyalty:expire-points')->dailyAt('01:30')->timezone('Asia/Kolkata')->withoutOverlapping(30));

$singleServer(Schedule::job(new CheckLowStockJob)->everyThirtyMinutes()->timezone('Asia/Kolkata')->withoutOverlapping(15));
$singleServer(Schedule::job(new CheckExpiringStockJob)->dailyAt('07:00')->timezone('Asia/Kolkata')->withoutOverlapping(30));
$singleServer(Schedule::job(new SendDailyStockDigestJob)->dailyAt('08:00')->timezone('Asia/Kolkata')->withoutOverlapping(30));

$singleServer(Schedule::call(function () {
    if (! Schema::hasTable('support_tickets')) {
        return;
    }

    app(TenantContext::class)->withoutTenantScope(function (): void {
        DB::table('support_tickets')
            ->whereNull('sla_breached_at')
            ->whereNotIn('status', ['resolved', 'closed'])
            ->where(function ($q) {
                $q->where(function ($sub) {
                    $sub->whereNull('first_response_at')
                        ->whereNotNull('sla_first_response_due_at')
                        ->where('sla_first_response_due_at', '<', now());
                })->orWhere(function ($sub) {
                    $sub->whereNotNull('sla_resolution_due_at')
                        ->where('sla_resolution_due_at', '<', now());
                });
            })
            ->update(['sla_breached_at' => now(), 'updated_at' => now()]);
    });
})->name('support:check-sla-breaches')->everyFiveMinutes()->timezone('Asia/Kolkata')->withoutOverlapping(10));

$singleServer(Schedule::call(function () {
    PortalTokenRevocation::pruneExpired();
})->name('portal-tokens:prune-revoked')->dailyAt('03:15')->timezone('Asia/Kolkata')->withoutOverlapping(30));

$singleServer(Schedule::command('fleet:prune-telemetry')->dailyAt('03:45')->timezone('Asia/Kolkata')->withoutOverlapping(30));
$singleServer(Schedule::command('fleet:check-offline-devices')->everyTwoMinutes()->timezone('Asia/Kolkata')->withoutOverlapping(5));
$singleServer(Schedule::command('hrm:auto-checkout-stale-punches')->everyThirtyMinutes()->timezone('Asia/Kolkata')->withoutOverlapping(15));
