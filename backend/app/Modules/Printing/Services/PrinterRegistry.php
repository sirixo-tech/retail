<?php

namespace App\Modules\Printing\Services;

use App\Modules\Printing\Models\Printer;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class PrinterRegistry
{
    public function getPrinters(string $tenantId, string $storeId): Collection
    {
        $this->markStalePrintersOffline();

        return Printer::query()
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->orderBy('name')
            ->get();
    }

    public function listPrinters(string $storeId): Collection
    {
        $this->markStalePrintersOffline();

        return Printer::query()
            ->where('store_id', $storeId)
            ->orderBy('name')
            ->get();
    }

    public function findPrinter(string $id, ?string $tenantId = null): ?Printer
    {
        $query = Printer::query()->where('id', $id);
        if ($tenantId) {
            $query->where('tenant_id', $tenantId);
        }

        return $query->first();
    }

    public function registerPrinter(string|array $tenantIdOrData, ?string $storeId = null, array $data = []): Printer
    {
        if (is_array($tenantIdOrData)) {
            $data = $tenantIdOrData;
            $tenantId = $data['tenant_id'];
            $storeId = $data['store_id'];
        } else {
            $tenantId = $tenantIdOrData;
        }

        $params = is_array($data['connection_params'] ?? null) ? $data['connection_params'] : [];
        $isActive = array_key_exists('is_active', $data)
            ? (bool) $data['is_active']
            : (array_key_exists('active', $params) ? (bool) $params['active'] : true);
        $isDefault = array_key_exists('is_default', $data)
            ? (bool) $data['is_default']
            : (bool) ($params['is_default'] ?? false);
        $isPosReceipt = array_key_exists('is_pos_receipt', $data)
            ? (bool) $data['is_pos_receipt']
            : (array_key_exists('pos_receipt', $params) ? (bool) $params['pos_receipt'] : true);

        return Printer::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => $data['name'],
            'transport' => $data['transport'] ?? 'agent',
            'driver' => $data['driver'] ?? 'escpos',
            'connection_params' => $params,
            'device_token' => null,
            'device_token_hash' => ! empty($data['device_token']) ? hash('sha256', (string) $data['device_token']) : null,
            'status' => $data['status'] ?? (in_array($data['transport'] ?? 'agent', ['browser_raw', 'browser_dialog'], true) ? 'online' : 'offline'),
            'is_active' => $isActive,
            'is_default' => $isDefault,
            'is_pos_receipt' => $isPosReceipt,
            'last_heartbeat_at' => null,
        ]);
    }

    public function updatePrinter(Printer|string $printer, array $data): Printer
    {
        $printerModel = $printer instanceof Printer ? $printer : Printer::query()->findOrFail($printer);

        $printerModel->fill(array_filter([
            'name' => $data['name'] ?? null,
            'transport' => $data['transport'] ?? null,
            'driver' => $data['driver'] ?? null,
            'connection_params' => $data['connection_params'] ?? null,
            'device_token_hash' => ! empty($data['device_token']) ? hash('sha256', (string) $data['device_token']) : null,
            'status' => $data['status'] ?? null,
            'is_active' => $data['is_active'] ?? null,
            'is_default' => $data['is_default'] ?? null,
            'is_pos_receipt' => $data['is_pos_receipt'] ?? null,
        ], fn ($val) => $val !== null));

        $printerModel->save();

        return $printerModel;
    }

    public function deletePrinter(Printer|string $printer): bool
    {
        if (is_string($printer)) {
            $printer = Printer::query()->find($printer);
        }

        if (! $printer) {
            return false;
        }

        $printerId = (string) $printer->id;
        $storeId = (string) $printer->store_id;

        DB::table('warehouse_departments')
            ->where('printer_id', $printerId)
            ->update(['printer_id' => null, 'updated_at' => now()]);

        if (Schema::hasColumn('warehouse_departments', 'backup_printer_id')) {
            DB::table('warehouse_departments')
                ->where('backup_printer_id', $printerId)
                ->update(['backup_printer_id' => null, 'updated_at' => now()]);
        }

        DB::table('counters')
            ->where('receipt_printer_id', $printerId)
            ->update(['receipt_printer_id' => null, 'updated_at' => now()]);

        // Remove orphan print_profiles referencing the deleted printer
        if (Schema::hasTable('print_profiles')) {
            DB::table('print_profiles')
                ->where('printer_id', $printerId)
                ->delete();
            if (Schema::hasColumn('print_profiles', 'default_printer_id')) {
                DB::table('print_profiles')
                    ->where('default_printer_id', $printerId)
                    ->update(['default_printer_id' => null, 'updated_at' => now()]);
            }
        }

        // Scrub deleted printer UUID from stores.settings.printer.channels.* and bump updated_at
        $store = Store::query()->withoutGlobalScopes()->find($storeId);
        if ($store) {
            $settings = is_array($store->settings) ? $store->settings : [];
            $changed = false;
            if (is_array($settings['printer']['channels'] ?? null)) {
                foreach ($settings['printer']['channels'] as $chKey => $chCfg) {
                    if (! is_array($chCfg)) {
                        continue;
                    }
                    if (($chCfg['customer_printer_id'] ?? null) === $printerId) {
                        $settings['printer']['channels'][$chKey]['customer_printer_id'] = '';
                        $changed = true;
                    }
                    if (($chCfg['counter_printer_id'] ?? null) === $printerId) {
                        $settings['printer']['channels'][$chKey]['counter_printer_id'] = '';
                        $changed = true;
                    }
                }
            }
            if ($changed) {
                $store->settings = $settings;
                $store->save();
            } else {
                Store::query()->withoutGlobalScopes()->where('id', $storeId)->update(['updated_at' => now()]);
            }
        }

        return (bool) $printer->delete();
    }

    public function recordHeartbeat(string $printerIdOrToken, string|array $statusOrPrinters): mixed
    {
        if (is_string($statusOrPrinters)) {
            $printer = Printer::query()->find($printerIdOrToken);
            if ($printer) {
                $printer->update([
                    'status' => $statusOrPrinters,
                    'last_heartbeat_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            return $printer;
        }

        $updated = 0;
        foreach ($statusOrPrinters as $item) {
            $printerId = $item['printer_id'] ?? null;
            $status = $item['status'] ?? 'online';

            if ($printerId) {
                $query = Printer::query()->where('id', $printerId);
                if ($printerIdOrToken) {
                    $hash = hash('sha256', $printerIdOrToken);
                    $query->where(function ($q) use ($hash, $printerIdOrToken): void {
                        $q->where('device_token_hash', $hash)
                            ->orWhere('device_token', $printerIdOrToken);
                    });
                }
                $cnt = $query->update([
                    'status' => $status,
                    'last_heartbeat_at' => now(),
                    'updated_at' => now(),
                ]);
                $updated += $cnt;
            }
        }

        return $updated;
    }

    public function markStalePrintersOffline(): int
    {
        $cutoff = now()->subSeconds(60);

        // Identify stores that currently have a fresh online Hub Printer (`connection_params.is_hub = true`)
        $freshHubStoreIds = Printer::withoutGlobalScopes()
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->where('status', 'online')
            ->where('last_heartbeat_at', '>=', $cutoff)
            ->get(['store_id', 'connection_params'])
            ->filter(fn (Printer $p) => is_array($p->connection_params) && ! empty($p->connection_params['is_hub']))
            ->pluck('store_id')
            ->map(fn ($id) => (string) $id)
            ->unique()
            ->values()
            ->all();

        $query = Printer::query()
            ->where('status', '!=', 'offline')
            ->where(function ($q) use ($cutoff): void {
                $q->whereNull('last_heartbeat_at')
                    ->orWhere('last_heartbeat_at', '<', $cutoff);
            });

        // Do not mark sibling spooler/browser_raw printers offline while the store's Hub Agent is actively online
        // (unless the hub's own probe explicitly reported them offline — in which case status is already 'offline').
        if ($freshHubStoreIds !== []) {
            $query->where(function ($q) use ($freshHubStoreIds): void {
                $q->whereNotIn('store_id', $freshHubStoreIds)
                    ->orWhereNotIn('transport', ['spooler', 'browser_raw', 'browser_dialog']);
            });
        }

        return $query->update([
            'status' => 'offline',
            'updated_at' => now(),
        ]);
    }
}
