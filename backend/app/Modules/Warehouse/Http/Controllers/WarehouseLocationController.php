<?php

namespace App\Modules\Warehouse\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * W4.4 (D11): Structured Warehouse Locations hierarchy (zone / aisle / rack / shelf / bin)
 * with canonical Code128 bin labels, capacity limits, default pick face, and pick-path ordering.
 */
class WarehouseLocationController extends Controller
{
    public const LOCATION_TYPES = [
        'pick_face',
        'bulk_reserve',
        'receiving_dock',
        'staging_dispatch',
        'returns_qc',
        'quarantine',
        'damaged',
    ];

    public function index(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Warehouse not found.', 404);
        }

        if (! Schema::hasTable('warehouse_locations')) {
            return ApiResponse::ok(['locations' => [], 'zones' => []]);
        }

        $q = trim((string) $request->query('q', ''));
        $zone = trim((string) $request->query('zone', ''));
        $type = trim((string) $request->query('location_type', ''));

        $rows = DB::table('warehouse_locations')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $store->id)
            ->when($zone !== '', fn ($qb) => $qb->where('zone', $zone))
            ->when($type !== '', fn ($qb) => $qb->where('location_type', $type))
            ->when($q !== '', function ($qb) use ($q): void {
                $like = '%'.strtolower($q).'%';
                $qb->where(function ($sub) use ($like): void {
                    $sub->whereRaw('LOWER(code) LIKE ?', [$like])
                        ->orWhereRaw('LOWER(zone) LIKE ?', [$like])
                        ->orWhereRaw('LOWER(COALESCE(aisle, \'\')) LIKE ?', [$like])
                        ->orWhereRaw('LOWER(COALESCE(rack, \'\')) LIKE ?', [$like]);
                });
            })
            ->orderBy('sort_order')
            ->orderBy('zone')
            ->orderBy('code')
            ->get();

        $zones = DB::table('warehouse_locations')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $store->id)
            ->distinct()
            ->orderBy('zone')
            ->pluck('zone')
            ->values()
            ->all();

        // Join live bin quantities if matching warehouse_bins rows share code
        $binStatsByCode = [];
        if (Schema::hasTable('warehouse_bins') && Schema::hasTable('warehouse_bin_balances')) {
            $stats = DB::table('warehouse_bins as wb')
                ->leftJoin('warehouse_bin_balances as wbb', 'wbb.bin_id', '=', 'wb.id')
                ->where('wb.store_id', $store->id)
                ->groupBy('wb.bin_code')
                ->selectRaw('wb.bin_code, COUNT(DISTINCT wbb.store_item_id) as sku_count, COALESCE(SUM(wbb.qty), 0) as total_qty')
                ->get();
            foreach ($stats as $s) {
                $binStatsByCode[(string) $s->bin_code] = [
                    'sku_count' => (int) $s->sku_count,
                    'total_qty' => (float) $s->total_qty,
                ];
            }
        }

        $locations = $rows->map(function ($row) use ($binStatsByCode) {
            $stat = $binStatsByCode[(string) $row->code] ?? ['sku_count' => 0, 'total_qty' => 0.0];

            return [
                'id' => (string) $row->id,
                'tenant_id' => (string) $row->tenant_id,
                'store_id' => (string) $row->store_id,
                'zone' => (string) $row->zone,
                'aisle' => $row->aisle,
                'rack' => $row->rack,
                'shelf' => $row->shelf,
                'bin' => $row->bin,
                'code' => (string) $row->code,
                'name' => $row->name ?? null,
                'location_type' => (string) $row->location_type,
                'max_capacity_units' => $row->max_capacity_units !== null ? (float) $row->max_capacity_units : null,
                'notes' => $row->notes ?? null,
                'is_default_pick' => (bool) $row->is_default_pick,
                'is_active' => (bool) $row->is_active,
                'sort_order' => (int) $row->sort_order,
                'sku_count' => $stat['sku_count'],
                'total_qty' => $stat['total_qty'],
                'created_at' => $row->created_at,
                'updated_at' => $row->updated_at,
            ];
        })->values()->all();

        return ApiResponse::ok([
            'store_id' => $store->id,
            'store_name' => $store->name,
            'locations' => $locations,
            'zones' => $zones,
            'location_types' => self::LOCATION_TYPES,
        ]);
    }

    public function store(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Warehouse not found.', 404);
        }

        $data = $request->validate([
            'zone' => ['required', 'string', 'max:60'],
            'aisle' => ['nullable', 'string', 'max:32'],
            'rack' => ['nullable', 'string', 'max:32'],
            'shelf' => ['nullable', 'string', 'max:32'],
            'bin' => ['nullable', 'string', 'max:32'],
            'code' => ['nullable', 'string', 'max:80'],
            'name' => ['nullable', 'string', 'max:120'],
            'location_type' => ['required', Rule::in(self::LOCATION_TYPES)],
            'max_capacity_units' => ['nullable', 'numeric', 'min:0', 'max:10000000'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'is_default_pick' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'sort_order' => ['sometimes', 'integer', 'min:0', 'max:99999'],
        ]);

        $zone = strtoupper(trim($data['zone']));
        $aisle = isset($data['aisle']) && trim($data['aisle']) !== '' ? strtoupper(trim($data['aisle'])) : null;
        $rack = isset($data['rack']) && trim($data['rack']) !== '' ? strtoupper(trim($data['rack'])) : null;
        $shelf = isset($data['shelf']) && trim($data['shelf']) !== '' ? strtoupper(trim($data['shelf'])) : null;
        $bin = isset($data['bin']) && trim($data['bin']) !== '' ? strtoupper(trim($data['bin'])) : null;

        $code = isset($data['code']) && trim($data['code']) !== ''
            ? strtoupper(trim($data['code']))
            : implode('-', array_filter([$aisle, $rack, $shelf, $bin], fn ($v) => $v !== null));
        if ($code === '') {
            $code = $zone.'-'.strtoupper(Str::random(4));
        }

        $exists = DB::table('warehouse_locations')
            ->where('store_id', $store->id)
            ->where('code', $code)
            ->exists();
        if ($exists) {
            return ApiResponse::error('conflict.duplicate_code', "Location code '{$code}' already exists in this warehouse.", 409);
        }

        $id = (string) Str::uuid7();
        $isDefaultPick = (bool) ($data['is_default_pick'] ?? false);

        DB::transaction(function () use ($id, $tenantId, $store, $zone, $aisle, $rack, $shelf, $bin, $code, $data, $isDefaultPick): void {
            if ($isDefaultPick) {
                DB::table('warehouse_locations')
                    ->where('store_id', $store->id)
                    ->where('zone', $zone)
                    ->update(['is_default_pick' => false, 'updated_at' => now()]);
            }

            DB::table('warehouse_locations')->insert([
                'id' => $id,
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'zone' => $zone,
                'aisle' => $aisle,
                'rack' => $rack,
                'shelf' => $shelf,
                'bin' => $bin,
                'code' => $code,
                'name' => isset($data['name']) ? trim((string) $data['name']) : null,
                'location_type' => $data['location_type'],
                'max_capacity_units' => $data['max_capacity_units'] ?? null,
                'notes' => isset($data['notes']) ? trim((string) $data['notes']) : null,
                'is_default_pick' => $isDefaultPick,
                'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : true,
                'sort_order' => (int) ($data['sort_order'] ?? 0),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            // Keep warehouse_bins unified with warehouse_locations so newly created locations are immediately selectable for put-away (INV-18)
            if (Schema::hasTable('warehouse_bins')) {
                $binExists = DB::table('warehouse_bins')
                    ->where('store_id', $store->id)
                    ->where('bin_code', $code)
                    ->exists();
                if (! $binExists) {
                    DB::table('warehouse_bins')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'store_id' => $store->id,
                        'zone' => $zone !== '' ? $zone : 'MAIN',
                        'aisle' => $aisle !== '' ? $aisle : null,
                        'rack' => $rack !== '' ? $rack : null,
                        'shelf' => $shelf !== '' ? $shelf : null,
                        'bin_code' => $code,
                        'status' => (array_key_exists('is_active', $data) ? (bool) $data['is_active'] : true) ? 'active' : 'inactive',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
        });

        $created = DB::table('warehouse_locations')->where('id', $id)->first();
        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'warehouse',
            action: 'warehouse.location_created',
            entityType: 'warehouse_location',
            entityId: $id,
            entityLabel: $zone.' / '.$code,
            after: [
                'zone' => $zone,
                'aisle' => $aisle,
                'rack' => $rack,
                'shelf' => $shelf,
                'bin' => $bin,
                'code' => $code,
                'location_type' => $data['location_type'],
                'is_default_pick' => $isDefaultPick,
            ],
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok($created, 201);
    }

    public function update(Request $request, string $storeId, string $locationId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $existing = DB::table('warehouse_locations')
            ->where('id', $locationId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Warehouse location not found.', 404);
        }

        $data = $request->validate([
            'zone' => ['sometimes', 'string', 'max:60'],
            'aisle' => ['sometimes', 'nullable', 'string', 'max:32'],
            'rack' => ['sometimes', 'nullable', 'string', 'max:32'],
            'shelf' => ['sometimes', 'nullable', 'string', 'max:32'],
            'bin' => ['sometimes', 'nullable', 'string', 'max:32'],
            'code' => ['sometimes', 'string', 'max:80'],
            'name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'location_type' => ['sometimes', Rule::in(self::LOCATION_TYPES)],
            'max_capacity_units' => ['sometimes', 'nullable', 'numeric', 'min:0', 'max:10000000'],
            'notes' => ['sometimes', 'nullable', 'string', 'max:1000'],
            'is_default_pick' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'sort_order' => ['sometimes', 'integer', 'min:0', 'max:99999'],
        ]);

        if (isset($data['code'])) {
            $newCode = strtoupper(trim($data['code']));
            $dup = DB::table('warehouse_locations')
                ->where('store_id', $storeId)
                ->where('code', $newCode)
                ->where('id', '!=', $locationId)
                ->exists();
            if ($dup) {
                return ApiResponse::error('conflict.duplicate_code', "Location code '{$newCode}' already exists.", 409);
            }
            if ($newCode !== (string) $existing->code && Schema::hasTable('warehouse_bins')) {
                $binDup = DB::table('warehouse_bins')
                    ->where('store_id', $storeId)
                    ->where('bin_code', $newCode)
                    ->where('bin_code', '!=', (string) $existing->code)
                    ->exists();
                if ($binDup) {
                    return ApiResponse::error('conflict.duplicate_code', "Bin code '{$newCode}' already exists in this warehouse.", 409);
                }
            }
            $data['code'] = $newCode;
        }
        if (isset($data['zone'])) {
            $data['zone'] = strtoupper(trim($data['zone']));
        }
        foreach (['aisle', 'rack', 'shelf', 'bin'] as $field) {
            if (array_key_exists($field, $data)) {
                $data[$field] = ($data[$field] !== null && trim((string) $data[$field]) !== '')
                    ? strtoupper(trim((string) $data[$field]))
                    : null;
            }
        }

        $beforeLoc = [
            'zone' => $existing->zone,
            'aisle' => $existing->aisle,
            'rack' => $existing->rack,
            'shelf' => $existing->shelf,
            'bin' => $existing->bin,
            'code' => $existing->code,
            'name' => $existing->name ?? null,
            'location_type' => $existing->location_type,
            'max_capacity_units' => $existing->max_capacity_units !== null ? (float) $existing->max_capacity_units : null,
            'is_default_pick' => (bool) $existing->is_default_pick,
            'is_active' => (bool) $existing->is_active,
        ];
        DB::transaction(function () use ($tenantId, $storeId, $locationId, $existing, $data): void {
            if (! empty($data['is_default_pick'])) {
                $zone = (string) ($data['zone'] ?? $existing->zone);
                DB::table('warehouse_locations')
                    ->where('store_id', $storeId)
                    ->where('zone', $zone)
                    ->where('id', '!=', $locationId)
                    ->update(['is_default_pick' => false, 'updated_at' => now()]);
            }
            DB::table('warehouse_locations')
                ->where('id', $locationId)
                ->update(array_merge($data, ['updated_at' => now()]));

            // R2-M07: Atomically mirror renames, zone/coordinate updates, and active status into warehouse_bins
            if (Schema::hasTable('warehouse_bins')) {
                $oldCode = (string) $existing->code;
                $newCode = (string) ($data['code'] ?? $existing->code);
                $newZone = (string) ($data['zone'] ?? $existing->zone);
                $newAisle = array_key_exists('aisle', $data) ? $data['aisle'] : $existing->aisle;
                $newRack = array_key_exists('rack', $data) ? $data['rack'] : $existing->rack;
                $newShelf = array_key_exists('shelf', $data) ? $data['shelf'] : $existing->shelf;
                $newActive = array_key_exists('is_active', $data) ? (bool) $data['is_active'] : (bool) $existing->is_active;

                $mirroredBin = DB::table('warehouse_bins')
                    ->where('store_id', $storeId)
                    ->where('bin_code', $oldCode)
                    ->lockForUpdate()
                    ->first();

                if ($mirroredBin) {
                    DB::table('warehouse_bins')
                        ->where('id', $mirroredBin->id)
                        ->update([
                            'zone' => $newZone !== '' ? $newZone : 'MAIN',
                            'aisle' => ($newAisle !== null && $newAisle !== '') ? $newAisle : null,
                            'rack' => ($newRack !== null && $newRack !== '') ? $newRack : null,
                            'shelf' => ($newShelf !== null && $newShelf !== '') ? $newShelf : null,
                            'bin_code' => $newCode,
                            'status' => $newActive ? 'active' : 'inactive',
                            'updated_at' => now(),
                        ]);
                } elseif (! DB::table('warehouse_bins')->where('store_id', $storeId)->where('bin_code', $newCode)->exists()) {
                    DB::table('warehouse_bins')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'store_id' => $storeId,
                        'zone' => $newZone !== '' ? $newZone : 'MAIN',
                        'aisle' => ($newAisle !== null && $newAisle !== '') ? $newAisle : null,
                        'rack' => ($newRack !== null && $newRack !== '') ? $newRack : null,
                        'shelf' => ($newShelf !== null && $newShelf !== '') ? $newShelf : null,
                        'bin_code' => $newCode,
                        'status' => $newActive ? 'active' : 'inactive',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
        });

        $updatedLoc = DB::table('warehouse_locations')->where('id', $locationId)->first();
        if ($updatedLoc) {
            $afterLoc = [
                'zone' => $updatedLoc->zone,
                'aisle' => $updatedLoc->aisle,
                'rack' => $updatedLoc->rack,
                'shelf' => $updatedLoc->shelf,
                'bin' => $updatedLoc->bin,
                'code' => $updatedLoc->code,
                'name' => $updatedLoc->name ?? null,
                'location_type' => $updatedLoc->location_type,
                'max_capacity_units' => $updatedLoc->max_capacity_units !== null ? (float) $updatedLoc->max_capacity_units : null,
                'is_default_pick' => (bool) $updatedLoc->is_default_pick,
                'is_active' => (bool) $updatedLoc->is_active,
            ];
            $locDiff = SettingsDiffHelper::diff($beforeLoc, $afterLoc);
            if ($locDiff['changes'] !== []) {
                ActivityLogger::record(
                    tenantId: $tenantId,
                    actorId: $request->user()?->id ? (string) $request->user()->id : null,
                    module: 'warehouse',
                    action: 'warehouse.location_updated',
                    entityType: 'warehouse_location',
                    entityId: $locationId,
                    entityLabel: $updatedLoc->zone.' / '.$updatedLoc->code,
                    before: $locDiff['before'],
                    after: $locDiff['after'],
                    request: $request,
                    storeId: $storeId,
                );
            }
        }

        return ApiResponse::ok($updatedLoc);
    }

    public function destroy(Request $request, string $storeId, string $locationId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $existing = DB::table('warehouse_locations')
            ->where('id', $locationId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Warehouse location not found.', 404);
        }

        if (Schema::hasTable('warehouse_bins') && Schema::hasTable('warehouse_bin_balances')) {
            $hasStock = DB::table('warehouse_bins as wb')
                ->join('warehouse_bin_balances as wbb', 'wbb.bin_id', '=', 'wb.id')
                ->where('wb.store_id', $storeId)
                ->where('wb.bin_code', $existing->code)
                ->where('wbb.qty', '>', 0)
                ->exists();
            if ($hasStock) {
                return ApiResponse::error('conflict.in_use', 'Cannot delete a bin location that still holds active stock.', 409);
            }
        }

        // R2-M07: Delete or deactivate the mirrored warehouse_bins row atomically so deleted bins never leave ghosts
        DB::transaction(function () use ($storeId, $locationId, $existing): void {
            DB::table('warehouse_locations')->where('id', $locationId)->delete();

            if (Schema::hasTable('warehouse_bins')) {
                $mirroredBins = DB::table('warehouse_bins')
                    ->where('store_id', $storeId)
                    ->where('bin_code', (string) $existing->code)
                    ->lockForUpdate()
                    ->get(['id']);

                $hasBalancesTable = Schema::hasTable('warehouse_bin_balances');
                $hasPutawaysTable = Schema::hasTable('putaway_movements');

                foreach ($mirroredBins as $bin) {
                    $referenced = ($hasBalancesTable && DB::table('warehouse_bin_balances')->where('bin_id', $bin->id)->exists())
                        || ($hasPutawaysTable && DB::table('putaway_movements')->where('bin_id', $bin->id)->exists());

                    if ($referenced) {
                        DB::table('warehouse_bins')
                            ->where('id', $bin->id)
                            ->update([
                                'status' => 'inactive',
                                'updated_at' => now(),
                            ]);
                    } else {
                        DB::table('warehouse_bins')
                            ->where('id', $bin->id)
                            ->delete();
                    }
                }
            }
        });

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'warehouse',
            action: 'warehouse.location_deleted',
            entityType: 'warehouse_location',
            entityId: $locationId,
            entityLabel: $existing->zone.' / '.$existing->code,
            before: [
                'zone' => $existing->zone,
                'code' => $existing->code,
                'location_type' => $existing->location_type,
            ],
            severity: 'warning',
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok(['deleted' => true]);
    }

    public function label(Request $request, string $storeId, string $locationId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Warehouse not found.', 404);
        }

        $loc = DB::table('warehouse_locations')
            ->where('id', $locationId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $loc) {
            return ApiResponse::error('resource.not_found', 'Warehouse location not found.', 404);
        }

        $code = (string) $loc->code;
        $zone = (string) $loc->zone;
        $zpl = "^XA^FO40,30^A0N,36,36^FD{$store->code} / {$zone}^FS^FO40,80^BY2,2,80^BCN,80,Y,N,N^FD{$code}^FS^XZ";
        $tspl = "SIZE 50 mm, 30 mm\nGAP 2 mm, 0 mm\nCLS\nTEXT 20,20,\"3\",0,1,1,\"{$store->code} / {$zone}\"\nBARCODE 20,60,\"128\",80,1,0,2,2,\"{$code}\"\nPRINT 1,1\n";

        return ApiResponse::ok([
            'id' => (string) $loc->id,
            'code' => $code,
            'zone' => $zone,
            'location_type' => (string) $loc->location_type,
            'symbology' => 'CODE128',
            'warehouse_name' => $store->name,
            'warehouse_code' => $store->code,
            'zpl' => $zpl,
            'tspl' => $tspl,
        ]);
    }
}
