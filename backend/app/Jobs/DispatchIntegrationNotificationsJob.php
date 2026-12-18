<?php

namespace App\Jobs;

use App\Modules\Integrations\IntegrationNotifier;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

class DispatchIntegrationNotificationsJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [10, 60, 180];

    public int $timeout = 60;

    /**
     * @param  array<string, mixed>  $payload
     */
    public function __construct(
        public string $storeId,
        public string $event,
        public array $payload = [],
    ) {
        $this->onQueue('default');
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    public static function dispatchFor(string $storeId, string $event, array $payload = []): void
    {
        if (app()->environment('testing')) {
            return;
        }

        if (config('queue.default') === 'sync') {
            self::dispatchAfterResponse($storeId, $event, $payload);

            return;
        }

        self::dispatch($storeId, $event, $payload);
    }

    public function handle(IntegrationNotifier $notifier, TenantContext $tenantContext): void
    {
        $store = $tenantContext->withoutTenantScope(
            fn () => Store::query()->find($this->storeId)
        );
        if (! $store) {
            return;
        }

        $tenantContext->actingAsTenant((string) $store->tenant_id, function () use ($notifier, $store): void {
            match ($this->event) {
                'order_placed' => $notifier->orderPlaced(
                    $store,
                    (string) ($this->payload['number'] ?? ''),
                    (int) ($this->payload['total_paise'] ?? 0),
                    (string) ($this->payload['customer'] ?? ''),
                    (string) ($this->payload['phone'] ?? ''),
                ),
                'payment_captured' => $notifier->paymentCaptured(
                    $store,
                    (string) ($this->payload['number'] ?? ''),
                    (int) ($this->payload['total_paise'] ?? 0),
                ),
                'delivery_changed' => $notifier->deliveryChanged(
                    $store,
                    (string) ($this->payload['number'] ?? ''),
                    (string) ($this->payload['status'] ?? ''),
                ),
                'pos_sale_completed' => $notifier->posSaleCompleted(
                    $store,
                    (string) ($this->payload['number'] ?? ''),
                    (int) ($this->payload['total_paise'] ?? 0),
                ),
                default => null,
            };
        });
    }

    public function failed(\Throwable $e): void
    {
        Log::error('DispatchIntegrationNotificationsJob failed permanently', [
            'store_id' => $this->storeId,
            'event' => $this->event,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);
    }
}
