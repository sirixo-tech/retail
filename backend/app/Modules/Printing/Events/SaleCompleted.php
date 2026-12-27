<?php

namespace App\Modules\Printing\Events;

use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class SaleCompleted
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public string $saleId,
        public string $storeId,
        public ?string $tenantId = null,
        public bool $skipCustomerReceipt = false,
        public string $clientPrintMode = 'cloud_agent',
        public ?string $claimedByAgent = null,
        public ?int $paperWidthMm = null,
    ) {}
}
