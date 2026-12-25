<?php

declare(strict_types=1);

namespace App\Modules\Marketing\Jobs;

use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class DispatchMarketingCampaignJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 2;

    /**
     * @var array<int, int>
     */
    public array $backoff = [60, 300];

    public int $timeout = 300;

    public function __construct(
        public readonly string $tenantId,
        public readonly string $campaignId,
    ) {
        $this->onQueue('default');
    }

    public function handle(MarketingDispatchService $service, TenantContext $tenantContext): void
    {
        $tenantContext->actingAsTenant($this->tenantId, function () use ($service): void {
            $campaign = DB::table('marketing_campaigns')
                ->where('id', $this->campaignId)
                ->where('tenant_id', $this->tenantId)
                ->first(['id', 'status']);

            if (! $campaign || (string) $campaign->status === 'sent') {
                return;
            }

            $service->dispatchCampaign($this->tenantId, $this->campaignId);
        });
    }

    public function failed(\Throwable $e): void
    {
        Log::error('DispatchMarketingCampaignJob failed permanently', [
            'tenant_id' => $this->tenantId,
            'campaign_id' => $this->campaignId,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);

        try {
            app(TenantContext::class)->actingAsTenant($this->tenantId, function (): void {
                DB::table('marketing_campaigns')
                    ->where('id', $this->campaignId)
                    ->where('tenant_id', $this->tenantId)
                    ->whereIn('status', ['queued', 'sending'])
                    ->update([
                        'status' => 'failed',
                        'updated_at' => now(),
                    ]);
            });
        } catch (\Throwable) {
        }
    }
}
