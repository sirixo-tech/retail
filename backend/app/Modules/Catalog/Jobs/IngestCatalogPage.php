<?php

namespace App\Modules\Catalog\Jobs;

use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Catalog\Sources\CatalogIngestor;
use App\Modules\Catalog\Support\ProviderSchemaRegistry;
use App\Modules\Catalog\Support\SourceEndpoint;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class IngestCatalogPage implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public const MAX_PAGES = 3;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [30, 120, 300];

    public int $timeout = 180;

    public function __construct(
        public string $provider,
        public int $page = 1,
        public string $trigger = 'manual',
        public ?string $runId = null,
        public int $pagesDone = 0,
    ) {
        $this->onQueue('default');
    }

    public function handle(CatalogIngestor $ingestor): void
    {
        $source = ExternalSource::query()->where('provider', $this->provider)->first();
        if (! $source || ! $source->enabled || ! SourceEndpoint::supports($source->provider)) {
            return;
        }

        if (! ProviderSchemaRegistry::supportsBulkPull($source->provider)) {
            $source->update([
                'last_error' => "{$source->provider} is lookup-only and does not support bulk pulls.",
                'last_pulled_at' => now(),
            ]);

            return;
        }

        $hasRunsTable = Schema::hasTable('catalog_sync_runs');
        $runId = $this->runId;
        if ($hasRunsTable && ! $runId) {
            $runId = (string) Str::uuid7();
            DB::table('catalog_sync_runs')->insert([
                'id' => $runId,
                'provider' => $this->provider,
                'trigger' => $this->trigger,
                'status' => 'running',
                'pages_fetched' => 0,
                'items_created' => 0,
                'items_updated' => 0,
                'items_failed' => 0,
                'cursor_page' => $this->page,
                'started_at' => now(),
            ]);
        }

        try {
            $stats = $ingestor->pullWithStats($source, $this->page);
            $imported = $stats['created'] + $stats['updated'];
            $nextCursor = $stats['fetched'] > 0 ? $this->page + 1 : 1;

            $source->update([
                'imported_count' => (int) $source->imported_count + $stats['created'],
                'last_cursor_page' => $nextCursor,
                'last_pulled_at' => now(),
                'last_error' => null,
            ]);

            $pagesDone = $this->pagesDone + 1;
            $willContinue = $stats['fetched'] > 0 && $pagesDone < self::MAX_PAGES;

            if ($hasRunsTable && $runId) {
                $existingRun = DB::table('catalog_sync_runs')->where('id', $runId)->first();
                DB::table('catalog_sync_runs')->where('id', $runId)->update([
                    'status' => $willContinue ? 'running' : 'completed',
                    'pages_fetched' => ((int) ($existingRun->pages_fetched ?? 0)) + 1,
                    'items_created' => ((int) ($existingRun->items_created ?? 0)) + $stats['created'],
                    'items_updated' => ((int) ($existingRun->items_updated ?? 0)) + $stats['updated'],
                    'cursor_page' => $nextCursor,
                    'finished_at' => $willContinue ? null : now(),
                ]);
            }

            if ($willContinue) {
                self::dispatch($this->provider, $this->page + 1, $this->trigger, $runId, $pagesDone);
            }
        } catch (\Throwable $e) {
            $msg = Str::limit($e->getMessage(), 480);
            $source->update([
                'last_error' => $msg,
                'last_pulled_at' => now(),
            ]);
            if ($hasRunsTable && $runId) {
                DB::table('catalog_sync_runs')->where('id', $runId)->update([
                    'status' => 'failed',
                    'error_message' => $msg,
                    'finished_at' => now(),
                ]);
            }
        }
    }

    public function failed(\Throwable $e): void
    {
        Log::error('IngestCatalogPage failed permanently', [
            'provider' => $this->provider,
            'page' => $this->page,
            'run_id' => $this->runId,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);

        if ($this->runId && Schema::hasTable('catalog_sync_runs')) {
            DB::table('catalog_sync_runs')->where('id', $this->runId)->update([
                'status' => 'failed',
                'error_message' => Str::limit($e->getMessage(), 480),
                'finished_at' => now(),
            ]);
        }
    }
}
