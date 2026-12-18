<?php

namespace App\Jobs;

use App\Support\SafeHttpClient;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

class CheckBackupStatusJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [30, 120, 300];

    public int $timeout = 60;

    public function __construct()
    {
        $this->onQueue('default');
    }

    public function handle(): void
    {
        $backupDir = (string) config('backup.dir', storage_path('app/backups'));
        $timestampFile = rtrim($backupDir, '/').'/latest_backup_timestamp.txt';

        $lastBackupTime = null;
        if (file_exists($timestampFile)) {
            $lastBackupTime = (int) trim(file_get_contents($timestampFile));
        }

        $maxAgeSeconds = 26 * 3600; // 26 hours
        $isStale = ! $lastBackupTime || (time() - $lastBackupTime > $maxAgeSeconds);

        if ($isStale) {
            $hoursAgo = $lastBackupTime ? round((time() - $lastBackupTime) / 3600, 1) : 'never';
            $message = "ALERT: Database backup has not completed in {$hoursAgo} hours! Immediate inspection required.";

            Log::critical($message, [
                'backup_dir' => $backupDir,
                'last_timestamp' => $lastBackupTime,
            ]);

            $webhookUrl = (string) config('backup.slack_webhook_url', '');
            if ($webhookUrl !== '') {
                try {
                    SafeHttpClient::client($webhookUrl, 10)->post($webhookUrl, [
                        'text' => $message,
                        'severity' => 'critical',
                    ]);
                } catch (\Throwable $e) {
                    Log::error('Failed to notify Slack of backup failure: '.$e->getMessage());
                }
            }
        } else {
            Log::info('Backup check passed. Last backup completed within SLA.');
        }
    }

    public function failed(\Throwable $e): void
    {
        Log::error('CheckBackupStatusJob failed permanently', [
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);
    }
}
