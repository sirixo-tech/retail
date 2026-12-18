<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreScope;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PosHoldController
{
    use ResolvesStoreScope;

    public function holds(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $rows = DB::table('pos_holds')->where('store_id', $model->id)->orderByDesc('created_at')->limit(20)->get(['id', 'label', 'lines', 'created_at']);

        return ApiResponse::ok($rows->map(function ($row) {
            $lines = is_string($row->lines) ? json_decode($row->lines, true) : $row->lines;

            return [
                'id' => $row->id,
                'label' => $row->label,
                'lines' => $lines,
                'created_at' => $row->created_at,
            ];
        }));
    }

    public function park(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'label' => ['nullable', 'string', 'max:80'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.size' => ['nullable', 'string', 'max:40'],
            'lines.*.color' => ['nullable', 'string', 'max:60'],
            'lines.*.note' => ['nullable', 'string', 'max:120'],
        ]);
        $id = (string) Str::uuid7();
        DB::table('pos_holds')->insert([
            'id' => $id,
            'tenant_id' => $model->tenant_id,
            'store_id' => $model->id,
            'user_id' => $request->user()->id,
            'label' => $data['label'] ?? null,
            'lines' => json_encode($data['lines']),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id], 201);
    }

    public function releaseHold(Request $request, string $store, string $hold): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $deleted = DB::table('pos_holds')->where('id', $hold)->where('store_id', $model->id)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Parked bill not found.', 404);
        }

        return ApiResponse::ok(['id' => $hold]);
    }

    public function storeDisplayHolds(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $resolver = app(PermissionResolver::class);
        if ($resolver->isWarehouseOnlyScoped($request, $tenantId)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'Warehouse accounts do not have access to POS counter held bills.',
                403,
            );
        }
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);

        $stores = DB::table('stores')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $holdsQuery = DB::table('pos_holds')
            ->where('tenant_id', $tenantId);
        if ($assignedStoreIds !== null) {
            $holdsQuery->whereIn('store_id', $assignedStoreIds);
        }
        $holds = $holdsQuery
            ->orderByDesc('created_at')
            ->limit(40)
            ->get(['id', 'store_id', 'user_id', 'label', 'lines', 'created_at']);

        $itemIds = [];
        $decoded = [];
        foreach ($holds as $h) {
            $parsedLines = is_string($h->lines) ? json_decode($h->lines, true) : (array) $h->lines;
            if (is_array($parsedLines)) {
                foreach ($parsedLines as $l) {
                    if (! empty($l['store_item_id'])) {
                        $itemIds[] = $l['store_item_id'];
                    }
                }
            }
            $decoded[] = [
                'id' => $h->id,
                'store_id' => $h->store_id,
                'store_name' => $stores[$h->store_id] ?? 'Counter Station',
                'label' => $h->label ?: 'Parked Draft',
                'raw_lines' => $parsedLines,
                'created_at' => $h->created_at,
            ];
        }

        $itemMap = [];
        if (! empty($itemIds)) {
            $itemMap = DB::table('store_items')
                ->whereIn('id', array_unique($itemIds))
                ->pluck('name_override', 'id')
                ->all();
        }

        $result = array_map(function ($h) use ($itemMap) {
            $lines = [];
            $totalQty = 0;
            if (is_array($h['raw_lines'])) {
                foreach ($h['raw_lines'] as $l) {
                    $qty = (float) ($l['qty'] ?? 1);
                    $totalQty += $qty;
                    $name = $l['name'] ?? ($itemMap[$l['store_item_id'] ?? ''] ?? 'Retail Item');
                    $lines[] = [
                        'store_item_id' => $l['store_item_id'] ?? null,
                        'name' => $name,
                        'qty' => $qty,
                    ];
                }
            }

            return [
                'id' => $h['id'],
                'store_id' => $h['store_id'],
                'store_name' => $h['store_name'],
                'label' => $h['label'],
                'items_count' => $totalQty,
                'lines' => $lines,
                'created_at' => $h['created_at'],
            ];
        }, $decoded);

        return ApiResponse::ok($result);
    }

    public function deleteStoreDisplayHold(Request $request, string $hold): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $resolver = app(PermissionResolver::class);
        if ($resolver->isWarehouseOnlyScoped($request, $tenantId)) {
            return ApiResponse::error(
                'permission.branch_denied',
                'Warehouse accounts cannot modify POS counter held bills.',
                403,
            );
        }
        $existingHold = DB::table('pos_holds')
            ->where('id', $hold)
            ->where('tenant_id', $tenantId)
            ->first(['id', 'store_id']);
        if (! $existingHold) {
            return ApiResponse::error('resource.not_found', 'Parked bill not found.', 404);
        }
        if ($denied = $resolver->assertStoreAllowed($request, (string) $existingHold->store_id, $tenantId)) {
            return $denied;
        }
        DB::table('pos_holds')
            ->where('id', $hold)
            ->where('tenant_id', $tenantId)
            ->delete();

        return ApiResponse::ok(['id' => $hold]);
    }
}
