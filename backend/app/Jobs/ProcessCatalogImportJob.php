<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Modules\Catalog\Actions\ImportCatalog;
use App\Modules\Catalog\Models\ImportBatch;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

class ProcessCatalogImportJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [30, 120, 300];

    public int $timeout = 300;

    /**
     * @param  array<string, mixed>  $options
     */
    public function __construct(
        public string $batchId,
        public array $options = [],
    ) {
        $this->onQueue('default');
    }

    public function handle(ImportCatalog $importer): void
    {
        $batch = ImportBatch::query()->find($this->batchId);
        if (! $batch || $batch->status === 'committed') {
            return;
        }

        $importer->commitStagedBatch($batch, $this->options);
    }

    public function failed(\Throwable $e): void
    {
        Log::error('ProcessCatalogImportJob failed permanently', [
            'batch_id' => $this->batchId,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);

        try {
            $batch = ImportBatch::query()->find($this->batchId);
            if ($batch && $batch->status !== 'committed') {
                $stats = is_array($batch->stats) ? $batch->stats : [];
                $stats['failure_reason'] = $e->getMessage();
                $batch->update([
                    'status' => 'failed',
                    'stats' => $stats,
                ]);
            }
        } catch (\Throwable) {
        }
    }
}
