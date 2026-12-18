<?php

namespace App\Modules\Inventory\Jobs;

use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

/**
 * Point 8b: Send daily low-stock & expiry digest to store owner email
 * via the Tenant's Email Integration.
 */
class SendDailyStockDigestJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 2;

    /**
     * @var array<int, int>
     */
    public array $backoff = [60, 300];

    public int $timeout = 300;

    public function __construct()
    {
        $this->onQueue('default');
    }

    public function handle(TenantNotificationService $notifier): void
    {
        Tenant::eachTenant(function (Tenant $tenant) use ($notifier): void {
            $stores = Store::query()
                ->where('tenant_id', $tenant->id)
                ->where('status', 'active')
                ->get();

            foreach ($stores as $store) {
                $settings = is_array($store->settings) ? $store->settings : [];
                $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];

                if (($tenantCfg['lowStockEmailAlerts'] ?? false) !== true) {
                    continue;
                }

                $ownerEmail = $this->resolveOwnerEmail($store, $tenantCfg);
                if ($ownerEmail === null) {
                    continue;
                }

                $lowStock = DB::table('store_items')
                    ->leftJoin('stock_balances', function ($join): void {
                        $join->on('store_items.id', '=', 'stock_balances.store_item_id')
                            ->on('store_items.store_id', '=', 'stock_balances.store_id');
                    })
                    ->where('store_items.tenant_id', $tenant->id)
                    ->where('store_items.store_id', $store->id)
                    ->where('store_items.status', 'active')
                    ->where('store_items.track_stock', true)
                    ->whereNotNull('store_items.reorder_point')
                    ->whereRaw('(COALESCE(stock_balances.on_hand, 0) - COALESCE(stock_balances.reserved, 0)) <= store_items.reorder_point')
                    ->orderByRaw('(COALESCE(stock_balances.on_hand, 0) - COALESCE(stock_balances.reserved, 0))')
                    ->limit(40)
                    ->get([
                        DB::raw('COALESCE(store_items.name_override, store_items.sku) as name'),
                        'store_items.sku',
                        DB::raw('(COALESCE(stock_balances.on_hand, 0) - COALESCE(stock_balances.reserved, 0)) as qty_on_hand'),
                        'store_items.reorder_point',
                    ]);

                $expiring = collect();
                if (Schema::hasTable('stock_batches')) {
                    $expiring = DB::table('stock_batches as b')
                        ->join('store_items as i', 'i.id', '=', 'b.store_item_id')
                        ->where('b.tenant_id', $tenant->id)
                        ->where('i.store_id', $store->id)
                        ->where('b.qty_remaining', '>', 0)
                        ->whereNotNull('b.expiry_date')
                        ->whereDate('b.expiry_date', '<=', now()->addDays(30)->toDateString())
                        ->orderBy('b.expiry_date')
                        ->limit(40)
                        ->get([
                            DB::raw('COALESCE(i.name_override, i.sku) as name'),
                            'b.batch_number',
                            'b.qty_remaining',
                            'b.expiry_date as expires_on',
                        ]);
                }

                if ($lowStock->isEmpty() && $expiring->isEmpty()) {
                    continue;
                }

                $html = $this->renderDigestHtml($store->name, $lowStock, $expiring);

                $notifier->sendEmail(
                    (string) $store->tenant_id,
                    $ownerEmail,
                    "[{$store->name}] Daily Low-Stock & Expiry Digest (".now()->format('d M Y').')',
                    $html,
                    [
                        'store_id' => (string) $store->id,
                        'event_key' => 'inventory.daily_digest',
                        'reference_id' => (string) $store->id,
                    ]
                );
            }
        });
    }

    /**
     * @param  array<string, mixed>  $tenantCfg
     */
    private function resolveOwnerEmail(Store $store, array $tenantCfg): ?string
    {
        $firstStaffEmail = (string) DB::table('staff_profiles as sp')
            ->join('users as u', 'u.id', '=', 'sp.user_id')
            ->where('sp.tenant_id', $store->tenant_id)
            ->where('sp.status', 'active')
            ->orderBy('sp.created_at')
            ->value('u.email');

        $candidates = [
            trim((string) ($tenantCfg['supportEmail'] ?? '')),
            trim((string) ($store->email ?? '')),
            (string) DB::table('tenants')->where('id', $store->tenant_id)->value('email'),
            $firstStaffEmail,
        ];

        foreach ($candidates as $email) {
            if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
                return $email;
            }
        }

        return null;
    }

    private function renderDigestHtml(string $storeName, Collection $lowStock, Collection $expiring): string
    {
        $escStore = htmlspecialchars($storeName, ENT_QUOTES, 'UTF-8');
        $lowRows = '';
        foreach ($lowStock as $item) {
            $name = htmlspecialchars((string) $item->name, ENT_QUOTES, 'UTF-8');
            $sku = htmlspecialchars((string) ($item->sku ?? '—'), ENT_QUOTES, 'UTF-8');
            $qty = (float) $item->qty_on_hand;
            $reorder = (float) $item->reorder_point;
            $lowRows .= "<tr><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;'>{$name}</td><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;'>{$sku}</td><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;color:#dc2626;font-weight:700;'>{$qty}</td><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;'>{$reorder}</td></tr>";
        }

        $expRows = '';
        foreach ($expiring as $b) {
            $name = htmlspecialchars((string) $b->name, ENT_QUOTES, 'UTF-8');
            $batch = htmlspecialchars((string) ($b->batch_number ?? '—'), ENT_QUOTES, 'UTF-8');
            $qty = (float) $b->qty_remaining;
            $exp = htmlspecialchars((string) $b->expires_on, ENT_QUOTES, 'UTF-8');
            $expRows .= "<tr><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;'>{$name}</td><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;'>{$batch}</td><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;'>{$qty}</td><td style='padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;color:#d97706;font-weight:700;'>{$exp}</td></tr>";
        }

        $lowSection = $lowRows !== ''
            ? "<h3 style='margin:16px 0 8px;font-size:14px;color:#0f172a;'>Low Stock Items ({$lowStock->count()})</h3><table style='width:100%;border-collapse:collapse;font-size:12px;'><thead><tr style='background:#f1f5f9;'><th style='padding:6px 8px;text-align:left;'>Product</th><th style='padding:6px 8px;text-align:left;'>SKU</th><th style='padding:6px 8px;text-align:right;'>On Hand</th><th style='padding:6px 8px;text-align:right;'>Reorder Point</th></tr></thead><tbody>{$lowRows}</tbody></table>"
            : '';

        $expSection = $expRows !== ''
            ? "<h3 style='margin:20px 0 8px;font-size:14px;color:#0f172a;'>Expiring Within 30 Days ({$expiring->count()})</h3><table style='width:100%;border-collapse:collapse;font-size:12px;'><thead><tr style='background:#f1f5f9;'><th style='padding:6px 8px;text-align:left;'>Product</th><th style='padding:6px 8px;text-align:left;'>Batch</th><th style='padding:6px 8px;text-align:right;'>Qty</th><th style='padding:6px 8px;text-align:right;'>Expires On</th></tr></thead><tbody>{$expRows}</tbody></table>"
            : '';

        return "<div style='font-family:sans-serif;max-width:640px;margin:0 auto;padding:20px;color:#0f172a;'><h2 style='margin:0 0 4px;'>Daily Inventory Digest — {$escStore}</h2><p style='margin:0 0 12px;color:#64748b;font-size:13px;'>Automated low-stock and upcoming expiry summary.</p>{$lowSection}{$expSection}</div>";
    }

    public function failed(\Throwable $e): void
    {
        Log::error('SendDailyStockDigestJob failed permanently', [
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);
    }
}
