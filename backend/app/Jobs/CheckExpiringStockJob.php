<?php

namespace App\Jobs;

use App\Modules\Tenancy\Models\Tenant;
use App\Services\BatchManagementService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class CheckExpiringStockJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [60, 180, 600];

    public int $timeout = 300;

    public function __construct()
    {
        $this->onQueue('default');
    }

    public function handle(BatchManagementService $batchService): void
    {
        // Mark expired batches & check near expiry strictly inside each tenant's RLS context
        Tenant::eachTenant(function (Tenant $tenant) use ($batchService) {
            $batchService->markExpired((string) $tenant->id);

            $nearExpiry = $batchService->checkNearExpiry((string) $tenant->id, 30);
            if ($nearExpiry->isEmpty()) {
                return;
            }

            $itemsPayload = $nearExpiry->map(fn ($b) => [
                'batch_id' => $b->id,
                'store_item_id' => $b->store_item_id,
                'sku' => $b->sku,
                'name' => $b->name_override ?: $b->sku,
                'batch_number' => $b->batch_number,
                'expiry_date' => $b->expiry_date,
                'qty_remaining' => (float) $b->qty_remaining,
            ])->values()->all();

            // PERF-09: Idempotent upsert for today's unacknowledged expiring_stock alert (prevents duplicates on retry)
            $existingId = DB::table('stock_alerts')
                ->where('tenant_id', $tenant->id)
                ->whereNull('store_id')
                ->where('alert_type', 'expiring_stock')
                ->whereNull('acknowledged_at')
                ->where('created_at', '>=', now()->startOfDay())
                ->value('id');

            if ($existingId) {
                DB::table('stock_alerts')->where('id', $existingId)->update([
                    'item_count' => count($itemsPayload),
                    'items' => json_encode($itemsPayload),
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('stock_alerts')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenant->id,
                    'store_id' => null,
                    'alert_type' => 'expiring_stock',
                    'item_count' => count($itemsPayload),
                    'items' => json_encode($itemsPayload),
                    'acknowledged_at' => null,
                    'acknowledged_by' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });
    }

    public function failed(\Throwable $e): void
    {
        Log::error('CheckExpiringStockJob failed permanently', [
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);
    }
}
