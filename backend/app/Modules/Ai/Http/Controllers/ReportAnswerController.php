<?php

namespace App\Modules\Ai\Http\Controllers;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\SemanticReportEngine;
use App\Modules\Plans\Support\Entitlement;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class ReportAnswerController
{
    public function __construct(
        private Entitlement $entitlements,
        private SemanticReportEngine $semanticEngine,
    ) {}

    public function ask(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $this->entitlements->allows($tenantId, 'module.ai_reports') && $this->entitlements->value($tenantId, 'limit.ai_credits_per_month') <= 0) {
            return ApiResponse::error('entitlement.module_disabled', 'AI reports are not on this plan.', 403);
        }
        $data = $request->validate([
            'question' => ['required', 'string', 'max:240'],
            'store_id' => ['nullable', 'string', 'max:80'],
        ]);
        if (preg_match('/\b(select|insert|update|delete|drop|alter)\b/i', $data['question'])) {
            return ApiResponse::error('ai.refused', 'That question cannot be answered.', 422);
        }
        if (! AiConfigStore::isEnabled()) {
            return ApiResponse::error('ai.disabled', 'AI reports are switched off.', 403);
        }

        $storeId = isset($data['store_id']) && strtoupper(trim($data['store_id'])) !== 'ALL' && trim($data['store_id']) !== ''
            ? trim($data['store_id'])
            : null;

        $report = $this->semanticEngine->run($request, $data['question'], $storeId, []);
        $summary = (string) ($report['summary'] ?? '');
        $answer = str_replace('₹', 'INR ', $summary);
        if ($answer === '') {
            $answer = 'Computed retail report in INR 0.00.';
        }

        return ApiResponse::ok([
            'answer' => $answer,
            'citation' => (string) ($report['query_definition']['formula'] ?? 'Governed semantic report'),
            'report' => $report,
        ]);
    }

    public function save(Request $request): JsonResponse
    {
        $data = $request->validate([
            'question' => ['required', 'string', 'max:240'],
            'answer' => ['required', 'string', 'max:240'],
            'citation' => ['required', 'string', 'max:160'],
        ]);
        $id = (string) Str::uuid7();
        DB::table('saved_reports')->insert([
            'id' => $id,
            'tenant_id' => $this->resolveTenantId($request),
            'question' => $data['question'],
            'answer' => $data['answer'],
            'citation' => $data['citation'],
            'created_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id], 201);
    }

    public function saved(Request $request): JsonResponse
    {
        $rows = DB::table('saved_reports')
            ->where('tenant_id', $this->resolveTenantId($request))
            ->orderByDesc('created_at')
            ->limit(20)
            ->get(['id', 'question', 'answer', 'citation']);

        return ApiResponse::ok($rows);
    }

    public function kill(Request $request): JsonResponse
    {
        $data = $request->validate(['enabled' => ['required', 'boolean']]);
        $enabled = (bool) $data['enabled'];
        AiConfigStore::update(['ai_enabled' => $enabled]);

        AuditLog::write(
            null,
            $request->user()?->id ? (string) $request->user()->id : null,
            'platform.ai_kill_switch_updated',
            null,
            ['enabled' => $enabled],
        );

        return ApiResponse::ok(['enabled' => $enabled]);
    }

    public function storePage(Request $request): JsonResponse
    {
        $data = $request->validate([
            'slug' => ['required', 'string', 'max:80', 'regex:/^[a-z0-9-]+$/'],
            'title' => ['required', 'string', 'max:120'],
            'body' => ['required', 'string', 'max:4000'],
        ]);
        if (DB::table('cms_pages')->where('slug', $data['slug'])->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That page address is already used.', 422);
        }
        $id = (string) Str::uuid7();
        DB::table('cms_pages')->insert([
            'id' => $id,
            'tenant_id' => null,
            'slug' => $data['slug'],
            'title' => $data['title'],
            'body' => $data['body'],
            'status' => 'published',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id, 'slug' => $data['slug']], 201);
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
