<?php

namespace App\Modules\Printing\Services;

use App\Modules\Printing\Enums\PrintJobStatus;
use App\Modules\Printing\Events\PrintJobFailedPermanently;
use App\Modules\Printing\Models\PrintJob;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

class PrintJobFailureHandler
{
    public const MAX_RETRIES = 8;

    /**
     * Exponential backoff schedule (seconds) across up to 8 retries for offline-printer reconnect resilience.
     *
     * @var list<int>
     */
    public const BACKOFF_DELAYS_SECONDS = [5, 15, 30, 60, 120, 180, 300, 300];

    /**
     * Substrings indicating transient hardware, spooler, USB, TCP, or offline-printer transport errors.
     *
     * @var list<string>
     */
    private const RETRIABLE_PATTERNS = [
        'lp -d',
        'tcp dial',
        'connection refused',
        'timeout',
        'timed out',
        'broken pipe',
        'device_path',
        'openprinter',
        'offline',
        'busy',
        'no target',
        'reset by peer',
        'printer_offline',
        'paper_out',
        'print_agent_unreachable',
        'device_busy',
        'short write',
        'unreachable',
        'spooler',
        'printer write failed',
        'eof',
    ];

    /**
     * Handle print job failure with automatic retry logic and exponential backoff.
     */
    public function handleFailure(PrintJob $job, string $failureReason): void
    {
        Log::warning("Print job {$job->id} failed", [
            'job_id' => $job->id,
            'tenant_id' => $job->tenant_id,
            'store_id' => $job->store_id,
            'failure_reason' => $failureReason,
            'attempt' => $job->retry_count ?? 0,
        ]);

        $job->failure_reason = $failureReason;
        $job->retry_count = ($job->retry_count ?? 0) + 1;
        $job->status = $job->retry_count >= self::MAX_RETRIES
            ? PrintJobStatus::DEAD_LETTER->value
            : PrintJobStatus::FAILED->value;
        $job->save();

        if ($this->shouldRetry($job, $failureReason)) {
            $this->scheduleRetry($job);
        } else {
            if ($job->retry_count >= self::MAX_RETRIES && $job->status !== PrintJobStatus::DEAD_LETTER->value) {
                $job->status = PrintJobStatus::DEAD_LETTER->value;
                $job->save();
            }
            $this->notifyFailure($job);
        }
    }

    public function shouldRetry(PrintJob $job, string $failureReason): bool
    {
        if (($job->retry_count ?? 0) >= self::MAX_RETRIES) {
            return false;
        }

        $normalized = strtolower(trim($failureReason));
        if ($normalized === '') {
            return true;
        }

        foreach (self::RETRIABLE_PATTERNS as $pattern) {
            if (str_contains($normalized, $pattern)) {
                return true;
            }
        }

        return false;
    }

    private function scheduleRetry(PrintJob $job): void
    {
        $idx = max(0, min(((int) $job->retry_count) - 1, count(self::BACKOFF_DELAYS_SECONDS) - 1));
        $delay = self::BACKOFF_DELAYS_SECONDS[$idx];
        $now = now();

        $update = [
            'status' => PrintJobStatus::QUEUED->value,
            'updated_at' => $now,
        ];
        if (Schema::hasColumn('print_jobs', 'next_retry_at')) {
            $update['next_retry_at'] = $now->copy()->addSeconds($delay);
        }
        if (Schema::hasColumn('print_jobs', 'claimed_at')) {
            $update['claimed_at'] = null;
            $update['claimed_by_agent'] = null;
        }

        DB::table('print_jobs')
            ->where('id', $job->id)
            ->update($update);

        Log::info("Print job {$job->id} scheduled for retry #{$job->retry_count} in {$delay}s");
    }

    private function notifyFailure(PrintJob $job): void
    {
        event(new PrintJobFailedPermanently($job));
    }
}
