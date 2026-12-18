<?php

namespace App\Modules\Printing\Listeners;

use App\Modules\Printing\Events\PrintJobFailedPermanently;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class HandlePermanentPrintFailureListener
{
    public function handle(PrintJobFailedPermanently $event): void
    {
        $job = $event->job;
        $reason = (string) ($job->failure_reason ?: 'Unknown printer error');
        $purpose = (string) ($job->purpose ?: 'receipt');

        Log::warning('Print job failed permanently (dead_letter)', [
            'job_id' => $job->id,
            'tenant_id' => $job->tenant_id,
            'store_id' => $job->store_id,
            'printer_id' => $job->printer_id ?? ($job->command_plan['printer_id'] ?? null),
            'purpose' => $purpose,
            'retry_count' => (int) ($job->retry_count ?? 0),
            'failure_reason' => $reason,
        ]);

        if (Schema::hasTable('notification_logs') && ! empty($job->tenant_id)) {
            try {
                DB::table('notification_logs')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => (string) $job->tenant_id,
                    'channel' => 'system',
                    'template' => 'print_job.dead_letter',
                    'status' => 'failed',
                    'reference_id' => (string) $job->id,
                    'detail' => Str::limit(
                        "Print job ({$purpose}) failed permanently after {$job->retry_count} attempts: {$reason}",
                        240
                    ),
                    'created_at' => now(),
                ]);
            } catch (\Throwable $e) {
                Log::warning('Failed to persist print_job dead_letter notification_log', [
                    'job_id' => $job->id,
                    'error' => $e->getMessage(),
                ]);
            }
        }
    }
}
