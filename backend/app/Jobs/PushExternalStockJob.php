<?php

namespace App\Jobs;

use App\Modules\Integrations\Http\Controllers\IntegrationController;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

class PushExternalStockJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [10, 60, 180];

    public int $timeout = 60;

    /**
     * @param  list<string>  $skus
     */
    public function __construct(
        public string $storeId,
        public array $skus = [],
    ) {
        $this->onQueue('default');
    }

    /**
     * @param  list<string>  $skus
     */
    public static function dispatchFor(string $storeId, array $skus): void
    {
        $clean = array_values(array_unique(array_filter(array_map('strval', $skus))));
        if ($clean === [] || app()->environment('testing')) {
            return;
        }

        if (config('queue.default') === 'sync') {
            self::dispatchAfterResponse($storeId, $clean);

            return;
        }

        self::dispatch($storeId, $clean);
    }

    public function handle(IntegrationController $integrations, TenantContext $tenantContext): void
    {
        if ($this->skus === []) {
            return;
        }

        $store = $tenantContext->withoutTenantScope(
            fn () => Store::query()->find($this->storeId)
        );
        if (! $store) {
            return;
        }

        $tenantContext->actingAsTenant((string) $store->tenant_id, function () use ($integrations, $store): void {
            $integrations->pushStockAfterSale($store, $this->skus);
        });
    }

    public function failed(\Throwable $e): void
    {
        Log::error('PushExternalStockJob failed permanently', [
            'store_id' => $this->storeId,
            'sku_count' => count($this->skus),
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);
    }
}
