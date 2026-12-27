<?php

namespace App\Modules\Printing\Listeners;

use App\Modules\Printing\Enums\DocumentKind;
use App\Modules\Printing\Events\SaleCompleted;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Throwable;

class PrintSaleReceiptListener
{
    public function __construct(
        private ReceiptDispatch $receiptDispatch,
        private TenantContext $tenantContext,
    ) {}

    /**
     * Always route POS sales through the unified ReceiptDispatch engine whenever
     * the store has ANY active printer, terminal/department printer binding, print profile,
     * or `/printer-setup` configuration.
     */
    public function handle(SaleCompleted $event): void
    {
        try {
            $run = function () use ($event): void {
                $store = Store::query()->withoutGlobalScopes()->find($event->storeId);
                if (! $store) {
                    return;
                }

                $printerSettings = is_array($store->settings['printer'] ?? null) ? $store->settings['printer'] : [];
                $hasPrinterSetup = $printerSettings !== [];

                $hasActivePrinter = DB::table('printers')
                    ->where('store_id', $event->storeId)
                    ->whereNull('deleted_at')
                    ->where('is_active', true)
                    ->exists();

                $hasProfile = ! $hasActivePrinter && ! $hasPrinterSetup && Schema::hasTable('print_profiles')
                    && DB::table('print_profiles')
                        ->where('store_id', $event->storeId)
                        ->where('document_kind', DocumentKind::RECEIPT->value)
                        ->exists();

                $hasWarehouseOrTerminal = ! $hasActivePrinter && ! $hasPrinterSetup && ! $hasProfile
                    && (
                        DB::table('warehouse_departments')
                            ->where('store_id', $event->storeId)
                            ->whereNull('deleted_at')
                            ->where('is_active', true)
                            ->whereNotNull('printer_id')
                            ->exists()
                        || DB::table('counters')
                            ->where('store_id', $event->storeId)
                            ->whereIn('kind', ['pos', 'kiosk'])
                            ->whereNotNull('receipt_printer_id')
                            ->exists()
                    );

                if ($event->clientPrintMode === 'direct_local' || $hasPrinterSetup || $hasActivePrinter || $hasProfile || $hasWarehouseOrTerminal) {
                    $this->receiptDispatch->forSale(
                        $event->saleId,
                        $event->storeId,
                        $event->skipCustomerReceipt,
                        $event->clientPrintMode,
                        $event->claimedByAgent,
                        $event->paperWidthMm,
                    );
                }
            };

            if ($event->tenantId) {
                $this->tenantContext->actingAsTenant($event->tenantId, $run);
            } else {
                $run();
            }
        } catch (Throwable $e) {
            Log::error('PrintSaleReceiptListener failed: '.$e->getMessage(), [
                'sale_id' => $event->saleId,
                'store_id' => $event->storeId,
                'trace' => $e->getTraceAsString(),
            ]);
        }
    }
}
