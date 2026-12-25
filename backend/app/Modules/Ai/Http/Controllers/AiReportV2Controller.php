<?php

namespace App\Modules\Ai\Http\Controllers;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\SemanticReportEngine;
use App\Modules\Plans\Support\Entitlement;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AiReportV2Controller
{
    public function run(Request $request, SemanticReportEngine $engine): JsonResponse
    {
        if (! AiConfigStore::isEnabled()) {
            return ApiResponse::error('ai.disabled', 'AI reports are switched off.', 403);
        }

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId !== '' && ! ($request->user()?->kind === 'platform' && ! ($request->hasSession() && $request->session()->get('impersonator_id')))) {
            $entitlement = app(Entitlement::class);
            $hasActivePlan = $entitlement->activePlanId($tenantId) !== null;
            if (! $hasActivePlan) {
                $context = $entitlement->billingContext($tenantId);
                if (! empty($context['organization_id']) && $context['is_tenant_covered']) {
                    $hasActivePlan = $entitlement->activePlanId((string) $context['organization_id']) !== null;
                }
            }
            if ($hasActivePlan) {
                if (! $entitlement->allows($tenantId, 'module.ai_reports')
                    && $entitlement->value($tenantId, 'limit.ai_credits_per_month') <= 0) {
                    return ApiResponse::error(
                        'entitlement.module_disabled',
                        'AI Reports are not included in your current subscription plan.',
                        403,
                    );
                }
            }
        }

        $data = $request->validate([
            'question' => ['required', 'string', 'max:500'],
            'store_id' => ['nullable', 'string', 'max:80'],
            'history' => ['nullable', 'array', 'max:8'],
            'history.*.role' => ['sometimes', 'string', Rule::in(['user', 'assistant'])],
            'history.*.content' => ['sometimes', 'string', 'max:1000'],
        ]);

        $storeId = isset($data['store_id']) && strtoupper(trim($data['store_id'])) !== 'ALL' && trim($data['store_id']) !== ''
            ? trim($data['store_id'])
            : null;

        if ($storeId !== null && $tenantId !== '') {
            if (! Str::isUuid($storeId) || ! DB::table('stores')->where('id', $storeId)->where('tenant_id', $tenantId)->whereNull('deleted_at')->exists()) {
                return ApiResponse::error('resource.not_found', 'Store branch not found for this tenant.', 404);
            }
        }

        $report = $engine->run($request, $data['question'], $storeId, $data['history'] ?? []);

        return ApiResponse::ok($report);
    }

    public function suggestions(SemanticReportEngine $engine): JsonResponse
    {
        return ApiResponse::ok($engine->suggestions());
    }

    public function saved(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $rows = DB::table('ai_saved_reports')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->limit(30)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function save(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $data = $request->validate([
            'title' => ['required', 'string', 'max:160'],
            'question' => ['required', 'string', 'max:500'],
            'store_id' => ['nullable', 'uuid'],
        ]);

        if (! empty($data['store_id'])) {
            $storeExists = DB::table('stores')
                ->where('id', $data['store_id'])
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $storeExists) {
                return ApiResponse::error('resource.not_found', 'Store branch not found for this tenant.', 404);
            }
        }

        $id = (string) Str::uuid7();
        DB::table('ai_saved_reports')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'user_id' => $request->user()?->id,
            'title' => trim($data['title']),
            'question' => trim($data['question']),
            'store_id' => $data['store_id'] ?? null,
            'last_run_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('ai_saved_reports')->where('id', $id)->first(), 201);
    }

    public function deleteSaved(Request $request, string $saved): JsonResponse
    {
        if (! Str::isUuid($saved)) {
            return ApiResponse::error('resource.not_found', 'Saved AI report not found.', 404);
        }

        $tenantId = $this->resolveTenantId($request);
        $deleted = DB::table('ai_saved_reports')
            ->where('id', $saved)
            ->where('tenant_id', $tenantId)
            ->delete();

        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Saved AI report not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? ($request->session()->get('tenant_id') ?: '') : '')
            ?: (app(TenantContext::class)->id() ?: '')
            ?: ($request->user()?->tenant_id ?: '')
        );
    }
}
