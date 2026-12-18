<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Modules\Inventory\Http\Controllers\OpeningStockImportController;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class CommitOpeningStockImportJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [30, 120, 300];

    public int $timeout = 300;

    public function __construct(
        public string $importId,
        public string $tenantId,
        public string $actorId,
        public string $policy,
        public bool $allowOverride = false,
    ) {
        $this->onQueue('default');
    }

    public function handle(OpeningStockImportController $controller, TenantContext $tenantContext): void
    {
        $tenantContext->actingAsTenant($this->tenantId, function () use ($controller): void {
            $controller->executeCommit(
                $this->importId,
                $this->tenantId,
                $this->actorId,
                $this->policy,
                $this->allowOverride,
            );
        });
    }

    public function failed(\Throwable $e): void
    {
        Log::error('CommitOpeningStockImportJob failed permanently', [
            'import_id' => $this->importId,
            'tenant_id' => $this->tenantId,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);

        try {
            app(TenantContext::class)->actingAsTenant($this->tenantId, function (): void {
                DB::table('opening_stock_imports')
                    ->where('id', $this->importId)
                    ->where('tenant_id', $this->tenantId)
                    ->whereIn('status', ['queued', 'processing'])
                    ->update([
                        'status' => 'failed',
                        'updated_at' => now(),
                    ]);
            });
        } catch (\Throwable) {
        }
    }
}
