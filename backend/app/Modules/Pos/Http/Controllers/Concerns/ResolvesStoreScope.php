<?php

namespace App\Modules\Pos\Http\Controllers\Concerns;

use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Services\StoreAvailabilityService;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

trait ResolvesStoreScope
{
    protected function store(Request $request, string $storeId): Store|JsonResponse
    {
        $store = Store::query()->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()?->kind === 'platform') {
            return ApiResponse::error(
                'permission.denied',
                'Your assigned role does not have permission to perform this action.',
                403,
            );
        }

        $effectiveTenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: ''
        );
        if ((string) $store->tenant_id !== $effectiveTenantId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        return $store;
    }

    protected function resolveTenantId(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }

    /**
     * @return array<string, mixed>
     */
    protected function hoursFor(Store $store): array
    {
        return app(StoreAvailabilityService::class)->evaluate($store);
    }

    protected function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }
}
