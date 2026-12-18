<?php

namespace App\Console\Commands;

use App\Modules\Catalog\Jobs\IngestCatalogPage;
use App\Modules\Catalog\Models\ExternalSource;
use Illuminate\Console\Command;

class PullDueCatalogSources extends Command
{
    protected $signature = 'catalog:pull-due';

    protected $description = 'Pull enabled global catalogue sources whose schedule is due';

    public function handle(): int
    {
        $queued = 0;
        foreach (ExternalSource::query()->where('enabled', true)->get() as $source) {
            $schedule = (string) ($source->config['cron_sync'] ?? 'off');
            $minutes = match ($schedule) {
                'hourly' => 60,
                'daily' => 1440,
                'weekly' => 10080,
                default => 0,
            };
            if ($minutes === 0) {
                continue;
            }
            $last = $source->last_pulled_at;
            if ($last && $last->diffInMinutes(now()) < $minutes) {
                continue;
            }
            $nextPage = max(1, (int) ($source->last_cursor_page ?? 1));
            IngestCatalogPage::dispatch($source->provider, $nextPage);
            $queued++;
        }
        $this->info('Queued '.$queued.' catalogue pull'.($queued === 1 ? '' : 's').'.');

        return self::SUCCESS;
    }
}
