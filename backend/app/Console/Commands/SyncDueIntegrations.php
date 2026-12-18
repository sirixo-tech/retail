<?php

namespace App\Console\Commands;

use App\Modules\Integrations\Http\Controllers\IntegrationController;
use Illuminate\Console\Command;

class SyncDueIntegrations extends Command
{
    protected $signature = 'integrations:sync';

    protected $description = 'Pull connected WooCommerce and Shopify catalogs that are due';

    public function handle(IntegrationController $integrations): int
    {
        $ran = $integrations->runDueSyncs();
        $this->info('Ran '.$ran.' integration sync'.($ran === 1 ? '' : 's').'.');

        return self::SUCCESS;
    }
}
