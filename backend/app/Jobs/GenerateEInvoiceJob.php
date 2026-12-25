<?php

namespace App\Jobs;

use App\Modules\Pos\Models\Sale;
use App\Services\EInvoiceService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class GenerateEInvoiceJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [60, 300, 900];

    public int $timeout = 90;

    public function __construct(public string $saleId)
    {
        $this->onQueue('default');
    }

    public function handle(EInvoiceService $service, TenantContext $tenantContext): void
    {
        $sale = $tenantContext->withoutTenantScope(
            fn () => Sale::withoutTenancy()->find($this->saleId)
        );
        if (! $sale) {
            return;
        }

        $tenantContext->actingAsTenant((string) $sale->tenant_id, function () use ($service, $sale): void {
            try {
                $result = $service->generateEInvoice($sale);
                Log::info('E-Invoice processed', ['sale_id' => $sale->id, 'result' => $result]);
            } catch (\Throwable $e) {
                Log::error('E-Invoice generation failed: '.$e->getMessage(), [
                    'sale_id' => $sale->id,
                    'tenant_id' => $sale->tenant_id,
                ]);

                $this->recordFailure($sale, $e);

                throw $e;
            }
        });
    }

    /**
     * Persist failed status safely without violating NOT NULL / UNIQUE constraints
     * (`id`, `tenant_id`, `sale_id`, `irn`) on PostgreSQL 16 or masking the original error.
     */
    private function recordFailure(Sale $sale, \Throwable $e): void
    {
        $now = now();
        $errorMessage = mb_substr($e->getMessage(), 0, 2000);

        try {
            $existing = DB::table('e_invoices')
                ->where('sale_id', $sale->id)
                ->first(['id']);

            if ($existing) {
                DB::table('e_invoices')
                    ->where('id', $existing->id)
                    ->update([
                        'tenant_id' => (string) $sale->tenant_id,
                        'error_message' => $errorMessage,
                        'status' => 'failed',
                        'updated_at' => $now,
                    ]);

                return;
            }

            // `e_invoices.irn` is NOT NULL + UNIQUE (max 64 chars); deterministic sentinel per sale_id
            // guarantees zero SQLSTATE[23502] / SQLSTATE[23505] collisions and is overwritten on retry success.
            $failedIrn = 'FAILED-'.substr(hash('sha256', (string) $sale->id), 0, 32);

            try {
                DB::table('e_invoices')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => (string) $sale->tenant_id,
                    'sale_id' => (string) $sale->id,
                    'irn' => $failedIrn,
                    'status' => 'failed',
                    'error_message' => $errorMessage,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            } catch (\Throwable) {
                // Concurrent retry may have inserted first — fall back to updating that row cleanly
                DB::table('e_invoices')
                    ->where('sale_id', $sale->id)
                    ->update([
                        'tenant_id' => (string) $sale->tenant_id,
                        'error_message' => $errorMessage,
                        'status' => 'failed',
                        'updated_at' => $now,
                    ]);
            }
        } catch (\Throwable $persistError) {
            Log::error('Failed to persist e_invoices failure state', [
                'sale_id' => $sale->id,
                'tenant_id' => $sale->tenant_id,
                'persist_error' => $persistError->getMessage(),
            ]);
        }
    }

    public function failed(\Throwable $e): void
    {
        Log::error('GenerateEInvoiceJob failed permanently', [
            'sale_id' => $this->saleId,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);
    }
}
