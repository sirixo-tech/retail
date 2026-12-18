<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Modules\Plans\Support\Entitlement;
use App\Support\ApiResponse;
use App\Support\SafeHttpClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class WebhookEndpointController
{
    public function __construct(private Entitlement $entitlements) {}

    public function store(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $this->entitlements->allows($tenantId, 'module.webhooks')) {
            return ApiResponse::error('entitlement.module_disabled', 'Webhooks are not on this plan.', 403);
        }
        $data = $request->validate([
            'url' => ['required', 'url', 'max:300'],
        ]);
        if (! SafeHttpClient::isSafeUrl((string) $data['url'])) {
            return ApiResponse::error('validation.failed', 'That webhook address is not allowed.', 422);
        }
        $id = (string) Str::uuid7();
        DB::table('webhook_endpoints')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'url' => $data['url'],
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id, 'url' => $data['url']], 201);
    }
}
