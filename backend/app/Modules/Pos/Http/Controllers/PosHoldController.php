<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreScope;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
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
        $hasMetaCol = Schema::hasColumn('pos_holds', 'meta');
        $cols = ['id', 'label', 'lines', 'created_at'];
        if ($hasMetaCol) {
            $cols[] = 'meta';
        }
        $rows = DB::table('pos_holds')->where('store_id', $model->id)->orderByDesc('created_at')->limit(20)->get($cols);

        return ApiResponse::ok($rows->map(function ($row) use ($hasMetaCol) {
            $lines = is_string($row->lines) ? (json_decode($row->lines, true) ?: []) : (array) $row->lines;
            $meta = ($hasMetaCol && ! empty($row->meta))
                ? (is_string($row->meta) ? (json_decode($row->meta, true) ?: []) : (array) $row->meta)
                : [];

            return [
                'id' => $row->id,
                'label' => $row->label,
                'lines' => $lines,
                'customer_id' => $meta['customer_id'] ?? null,
                'coupon_code' => $meta['coupon_code'] ?? null,
                'discount_paise' => isset($meta['discount_paise']) ? (int) $meta['discount_paise'] : 0,
                'discount_mode' => $meta['discount_mode'] ?? null,
                'notes' => $meta['notes'] ?? null,
                'variant_meta' => $meta['variant_meta'] ?? null,
                'meta' => $meta,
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
            'customer_id' => ['nullable', 'uuid'],
            'coupon_code' => ['nullable', 'string', 'max:64'],
            'discount_paise' => ['nullable', 'integer', 'min:0'],
            'discount_mode' => ['nullable', 'string', 'max:32'],
            'notes' => ['nullable', 'string', 'max:500'],
            'variant_meta' => ['nullable', 'array'],
            'meta' => ['nullable', 'array'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.size' => ['nullable', 'string', 'max:40'],
            'lines.*.color' => ['nullable', 'string', 'max:60'],
            'lines.*.note' => ['nullable', 'string', 'max:120'],
            'lines.*.batch_id' => ['nullable', 'uuid'],
            'lines.*.discount_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.unit_price_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.variant_meta' => ['nullable', 'array'],
        ]);
        $metaPayload = array_merge(
            is_array($data['meta'] ?? null) ? $data['meta'] : [],
            array_filter([
                'customer_id' => $data['customer_id'] ?? null,
                'coupon_code' => $data['coupon_code'] ?? null,
                'discount_paise' => array_key_exists('discount_paise', $data) && $data['discount_paise'] !== null ? (int) $data['discount_paise'] : null,
                'discount_mode' => $data['discount_mode'] ?? null,
                'notes' => $data['notes'] ?? null,
                'variant_meta' => $data['variant_meta'] ?? null,
            ], static fn ($v) => $v !== null),
        );
        $id = (string) Str::uuid7();
        $insertRow = [
            'id' => $id,
            'tenant_id' => $model->tenant_id,
            'store_id' => $model->id,
            'user_id' => $request->user()->id,
            'label' => $data['label'] ?? null,
            'lines' => json_encode($data['lines']),
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('pos_holds', 'meta')) {
            $insertRow['meta'] = $metaPayload !== [] ? json_encode($metaPayload) : null;
        }
        DB::table('pos_holds')->insert($insertRow);

        return ApiResponse::ok([
            'id' => $id,
            'label' => $data['label'] ?? null,
            'customer_id' => $metaPayload['customer_id'] ?? null,
            'coupon_code' => $metaPayload['coupon_code'] ?? null,
            'discount_paise' => (int) ($metaPayload['discount_paise'] ?? 0),
            'discount_mode' => $metaPayload['discount_mode'] ?? null,
            'notes' => $metaPayload['notes'] ?? null,
            'variant_meta' => $metaPayload['variant_meta'] ?? null,
            'meta' => $metaPayload,
        ], 201);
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
        $hasMetaCol = Schema::hasColumn('pos_holds', 'meta');
        $selectCols = ['id', 'store_id', 'user_id', 'label', 'lines', 'created_at'];
        if ($hasMetaCol) {
            $selectCols[] = 'meta';
        }
        $holds = $holdsQuery
            ->orderByDesc('created_at')
            ->limit(40)
            ->get($selectCols);

        $itemIds = [];
        $decoded = [];
        foreach ($holds as $h) {
            $parsedLines = is_string($h->lines) ? (json_decode($h->lines, true) ?: []) : (array) $h->lines;
            $meta = ($hasMetaCol && ! empty($h->meta))
                ? (is_string($h->meta) ? (json_decode($h->meta, true) ?: []) : (array) $h->meta)
                : [];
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
                'meta' => $meta,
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
                        'size' => $l['size'] ?? null,
                        'color' => $l['color'] ?? null,
                        'note' => $l['note'] ?? null,
                        'variant_meta' => $l['variant_meta'] ?? null,
                    ];
                }
            }
            $meta = $h['meta'] ?? [];

            return [
                'id' => $h['id'],
                'store_id' => $h['store_id'],
                'store_name' => $h['store_name'],
                'label' => $h['label'],
                'items_count' => $totalQty,
                'lines' => $lines,
                'customer_id' => $meta['customer_id'] ?? null,
                'coupon_code' => $meta['coupon_code'] ?? null,
                'discount_paise' => isset($meta['discount_paise']) ? (int) $meta['discount_paise'] : 0,
                'discount_mode' => $meta['discount_mode'] ?? null,
                'notes' => $meta['notes'] ?? null,
                'variant_meta' => $meta['variant_meta'] ?? null,
                'meta' => $meta,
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
