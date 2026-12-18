<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Modules\Inventory\Http\Controllers\TenantCatalogController;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class ProcessTenantCatalogImportJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [30, 120, 300];

    public int $timeout = 600;

    public function __construct(
        public string $jobId,
        public string $tenantId,
    ) {
        $this->onQueue('default');
    }

    public function handle(TenantCatalogController $controller, TenantContext $tenantContext): void
    {
        $tenantContext->actingAsTenant($this->tenantId, function () use ($controller): void {
            $controller->executeAsyncImportJob($this->jobId, $this->tenantId);
        });
    }

    public function failed(\Throwable $e): void
    {
        Log::error('ProcessTenantCatalogImportJob failed permanently', [
            'job_id' => $this->jobId,
            'tenant_id' => $this->tenantId,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);

        try {
            app(TenantContext::class)->actingAsTenant($this->tenantId, function () use ($e): void {
                DB::table('tenant_import_jobs')
                    ->where('id', $this->jobId)
                    ->where('tenant_id', $this->tenantId)
                    ->whereIn('status', ['queued', 'processing'])
                    ->update([
                        'status' => 'failed',
                        'error_message' => mb_substr($e->getMessage(), 0, 1000),
                        'completed_at' => now(),
                        'updated_at' => now(),
                    ]);
            });
        } catch (\Throwable) {
        }
    }
}
