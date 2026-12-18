<?php

namespace Tests\Feature;

use App\Modules\Printing\Enums\PrintJobStatus;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Models\PrintJob;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use Database\Seeders\PrintingTemplateSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class PrintJobExpiryTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->seed(PrintingTemplateSeeder::class);
    }

    private function bootStoreOwner(string $slug = 'ttlmart'): Store
    {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'TTL Owner',
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'business_name' => 'TTL Mart',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $this->tenantId = (string) $res->json('data.id');
        $store = Store::query()->withoutGlobalScopes()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();
        $this->changeRequiredPassword();

        return $store->fresh();
    }

    /**
     * @return array{printer: Printer, raw_token: string}
     */
    private function createPairedPrinter(Store $store): array
    {
        $printerId = (string) $this->postJson('/api/v1/printers', [
            'store_id' => $store->id,
            'name' => 'Counter 1 Thermal',
            'transport' => 'agent',
            'driver' => 'escpos',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'connection_params' => [
                'ip' => '192.168.1.120',
                'port' => '9100',
                'paper_width' => '80mm',
                'is_hub' => true,
            ],
        ])->assertCreated()->json('data.id');

        $rawToken = 'selfx_dev_'.Str::random(32);
        DB::table('printers')->where('id', $printerId)->update([
            'device_token_hash' => hash('sha256', $rawToken),
            'status' => 'online',
            'updated_at' => now(),
        ]);

        return [
            'printer' => Printer::withoutGlobalScopes()->findOrFail($printerId),
            'raw_token' => $rawToken,
        ];
    }

    public function test_queued_print_jobs_receive_default_15_minute_ttl_and_respect_zero_never_expire(): void
    {
        $store = $this->bootStoreOwner('ttldefault');
        ['printer' => $printer] = $this->createPairedPrinter($store);
        $dispatch = app(ReceiptDispatch::class);

        // 1. Default setting (no job_ttl_minutes configured) -> ~15 minutes from now
        $beforeDefault = now();
        $defaultJob = $dispatch->forTestPrint($printer, $store);
        $defaultJob->refresh();

        $this->assertNotNull($defaultJob->expires_at);
        $diffMinutes = $beforeDefault->diffInMinutes($defaultJob->expires_at, false);
        $this->assertGreaterThanOrEqual(14, $diffMinutes);
        $this->assertLessThanOrEqual(16, $diffMinutes);

        // 2. Explicit job_ttl_minutes = 0 -> expires_at = null (never expires)
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['printer'] = array_merge(is_array($settings['printer'] ?? null) ? $settings['printer'] : [], [
            'job_ttl_minutes' => 0,
        ]);
        $store->settings = $settings;
        $store->save();

        $neverExpireJob = $dispatch->forTestPrint($printer, $store->fresh());
        $neverExpireJob->refresh();
        $this->assertNull($neverExpireJob->expires_at);

        // 3. Clamping: values above 1440 clamp to 1440 minutes (24h)
        $settings['printer']['job_ttl_minutes'] = 9999;
        $store->settings = $settings;
        $store->save();

        $beforeClamped = now();
        $clampedJob = $dispatch->forTestPrint($printer, $store->fresh());
        $clampedJob->refresh();

        $this->assertNotNull($clampedJob->expires_at);
        $clampedDiff = $beforeClamped->diffInMinutes($clampedJob->expires_at, false);
        $this->assertGreaterThanOrEqual(1439, $clampedDiff);
        $this->assertLessThanOrEqual(1441, $clampedDiff);
    }

    public function test_agent_poll_marks_stale_queued_jobs_expired_and_only_delivers_fresh_jobs(): void
    {
        $store = $this->bootStoreOwner('ttlpoll');
        ['printer' => $printer, 'raw_token' => $rawToken] = $this->createPairedPrinter($store);
        $dispatch = app(ReceiptDispatch::class);

        // Create 3 queued jobs: 1 stale (past expires_at), 1 fresh (future expires_at), 1 never-expiring (null)
        $staleJob = $dispatch->forTestPrint($printer, $store);
        DB::table('print_jobs')->where('id', $staleJob->id)->update([
            'expires_at' => now()->subMinutes(5),
        ]);

        $freshJob = $dispatch->forTestPrint($printer, $store);
        DB::table('print_jobs')->where('id', $freshJob->id)->update([
            'expires_at' => now()->addMinutes(12),
        ]);

        $eternalJob = $dispatch->forTestPrint($printer, $store);
        DB::table('print_jobs')->where('id', $eternalJob->id)->update([
            'expires_at' => null,
        ]);

        // Poll as autonomous Print Agent
        $pollRes = $this->withHeaders([
            'X-Device-Token' => $rawToken,
            'X-Agent-Id' => 'agent-ttl-test',
            'X-Agent-Scope' => 'store',
        ])->postJson('/api/v1/agent/print-jobs/poll', [
            'wait_seconds' => 0,
        ])->assertOk();

        $claimedIds = collect($pollRes->json('data.jobs'))->pluck('id')->all();

        // Stale job MUST NOT be delivered to printer; fresh & never-expiring jobs MUST be delivered
        $this->assertNotContains($staleJob->id, $claimedIds);
        $this->assertContains($freshJob->id, $claimedIds);
        $this->assertContains($eternalJob->id, $claimedIds);

        // Stale job MUST be swept to status='expired' with the explanatory failure_reason
        $staleRow = PrintJob::withoutGlobalScopes()->findOrFail($staleJob->id);
        $this->assertSame(PrintJobStatus::EXPIRED->value, $staleRow->status);
        $this->assertSame(
            'Job expired before printer came online (reprint manually from /printers if needed).',
            $staleRow->failure_reason
        );

        $this->assertSame(PrintJobStatus::CLAIMED->value, PrintJob::withoutGlobalScopes()->findOrFail($freshJob->id)->status);
        $this->assertSame(PrintJobStatus::CLAIMED->value, PrintJob::withoutGlobalScopes()->findOrFail($eternalJob->id)->status);
    }

    public function test_reprinting_expired_job_resets_status_to_queued_with_fresh_expires_at(): void
    {
        $store = $this->bootStoreOwner('ttlreprint');
        ['printer' => $printer, 'raw_token' => $rawToken] = $this->createPairedPrinter($store);
        $dispatch = app(ReceiptDispatch::class);

        $job = $dispatch->forTestPrint($printer, $store);
        DB::table('print_jobs')->where('id', $job->id)->update([
            'status' => PrintJobStatus::EXPIRED->value,
            'failure_reason' => 'Job expired before printer came online (reprint manually from /printers if needed).',
            'retry_count' => 2,
            'expires_at' => now()->subMinutes(20),
        ]);

        $beforeRetry = now();
        $retryRes = $this->postJson("/api/v1/print-jobs/{$job->id}/retry")
            ->assertOk();

        $retryRes->assertJsonPath('data.id', $job->id);
        $retryRes->assertJsonPath('data.status', PrintJobStatus::QUEUED->value);
        $this->assertNotEmpty($retryRes->json('data.expires_at'));

        $requeued = PrintJob::withoutGlobalScopes()->findOrFail($job->id);
        $this->assertSame(PrintJobStatus::QUEUED->value, $requeued->status);
        $this->assertSame(0, $requeued->retry_count);
        $this->assertNull($requeued->failure_reason);
        $this->assertNotNull($requeued->expires_at);

        $freshDiffMinutes = $beforeRetry->diffInMinutes($requeued->expires_at, false);
        $this->assertGreaterThanOrEqual(14, $freshDiffMinutes);
        $this->assertLessThanOrEqual(16, $freshDiffMinutes);

        // Agent poll now claims and delivers the freshly reprinted job cleanly
        $pollRes = $this->withHeaders([
            'X-Device-Token' => $rawToken,
            'X-Agent-Id' => 'agent-ttl-reprint',
            'X-Agent-Scope' => 'store',
        ])->postJson('/api/v1/agent/print-jobs/poll', [
            'wait_seconds' => 0,
        ])->assertOk();

        $claimedIds = collect($pollRes->json('data.jobs'))->pluck('id')->all();
        $this->assertContains($job->id, $claimedIds);
    }
}
