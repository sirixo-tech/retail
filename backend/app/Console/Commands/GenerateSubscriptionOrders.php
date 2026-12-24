<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Modules\Orders\Services\SubscriptionScheduleService;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;

class GenerateSubscriptionOrders extends Command
{
    protected $signature = 'subscriptions:generate-orders {--date= : Target delivery date YYYY-MM-DD (defaults to tomorrow IST)} {--tenant= : Optional tenant UUID} {--store= : Optional store UUID}';

    protected $description = 'Generate next-morning subscription orders from active daily essentials/milk subscriptions and debit customer wallets';

    public function handle(SubscriptionScheduleService $scheduler): int
    {
        $dateOpt = trim((string) ($this->option('date') ?? ''));
        $targetDate = $dateOpt !== ''
            ? Carbon::createFromFormat('Y-m-d', $dateOpt, 'Asia/Kolkata')->startOfDay()
            : Carbon::now('Asia/Kolkata')->addDay()->startOfDay();

        $tenantId = $this->option('tenant') ? (string) $this->option('tenant') : null;
        $storeId = $this->option('store') ? (string) $this->option('store') : null;

        $summary = $scheduler->generateOrdersForDate($targetDate, $tenantId, $storeId);

        $this->info(sprintf(
            'Subscription run for %s: %d orders created, %d subscriptions fulfilled, %d low-wallet skipped, %d customer-skipped.',
            $summary['date'],
            $summary['orders_created'],
            $summary['subscriptions_fulfilled'],
            $summary['insufficient_wallet'],
            $summary['skipped'],
        ));

        return self::SUCCESS;
    }
}
