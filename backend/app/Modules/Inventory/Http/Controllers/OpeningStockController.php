<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use RuntimeException;

class OpeningStockController extends Controller
{
    public function index(Request $request, OpeningStockService $service): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id);
        $storeId = trim((string) $request->query('store_id', '')) ?: null;
        $sku = trim((string) $request->query('sku', '')) ?: null;

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);

        if ($storeId !== null) {
            if ($denied = $resolver->assertStoreAllowed($request, $storeId, $tenantId)) {
                return $denied;
            }
        } elseif ($assignedStoreIds !== null && count($assignedStoreIds) === 1) {
            $storeId = $assignedStoreIds[0];
        }

        $summary = $service->summary($tenantId, $storeId, $sku, $assignedStoreIds);

        return ApiResponse::ok($summary);
    }

    public function store(Request $request, OpeningStockService $service): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
            'lines' => ['required', 'array', 'min:1', 'max:500'],
            'lines.*.store_item_id' => ['nullable', 'uuid'],
            'lines.*.sku' => ['nullable', 'string', 'max:80'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.unit_cost_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.bin_code' => ['nullable', 'string', 'max:80'],
        ]);

        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id);
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $data['store_id'], $tenantId)) {
            return $denied;
        }
        $targetStore = Store::query()
            ->where('tenant_id', $tenantId)
            ->find($data['store_id']);

        if (! $targetStore) {
            return ApiResponse::error('resource.not_found', 'Target store or warehouse location not found.', 404);
        }

        try {
            $result = $service->postForLocation(
                $targetStore,
                $data['lines'],
                (string) $request->user()->id,
            );

            return ApiResponse::ok($result, 201);
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'entitlement.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 422, ['feature' => 'limit.products']);
            }

            return ApiResponse::error('opening_stock.failed', $e->getMessage(), 422);
        }
    }
}
