<?php

namespace App\Console\Commands;

use App\Modules\Inventory\Actions\ReserveStock;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;

class ReleaseReservations extends Command
{
    protected $signature = 'stock:release-reservations';

    protected $description = 'Release stock reserved for orders past the store hold window and expire unpaid checkouts';

    public function handle(ReserveStock $stock): int
    {
        app(TenantContext::class)->withoutTenantScope(function () use ($stock): void {
            $stock->releaseExpired();
        });
        $this->info('Expired reservations released.');

        return self::SUCCESS;
    }
}
