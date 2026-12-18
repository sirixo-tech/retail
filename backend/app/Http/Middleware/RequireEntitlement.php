<?php

namespace App\Http\Middleware;

use App\Modules\Plans\Support\Entitlement;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Enforces server-side SaaS/Licensed plan feature entitlements on route groups (`FLOW-10` / `ARCH-004` / `R2-H01`).
 *
 * Usage: `->middleware('entitlement:module.kiosk')` or `->middleware('entitlement:module.ai_reports,module.reports_advanced')` (any match grants access).
 */
class RequireEntitlement
{
    public function __construct(
        private Entitlement $entitlements,
        private TenantContext $tenantContext,
    ) {}

    public function handle(Request $request, Closure $next, string ...$features): Response
    {
        if ($features === []) {
            return $next($request);
        }

        // Escape hatch for controlled rollout / environments opting out of plan entitlement gating
        $enforce = config('deployment.enforce_plan_entitlements');
        if ($enforce === null) {
            $enforce = filter_var(env('ENFORCE_PLAN_ENTITLEMENTS', true), FILTER_VALIDATE_BOOL);
        }
        if (! $enforce) {
            return $next($request);
        }

        // Platform admins (non-impersonating) bypass tenant plan feature gates
        $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
        if ($request->user()?->kind === 'platform' && ! $isImpersonating) {
            return $next($request);
        }

        $tenantId = (string) (
            $this->tenantContext->id()
            ?? $request->attributes->get('token_tenant_id')
            ?? ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?? ''
        );

        // R2-H01: Fail CLOSED when tenant context is missing on an entitlement-gated tenant route
        if ($tenantId === '') {
            return ApiResponse::error(
                'entitlement.tenant_context_missing',
                'Active tenant context is required to verify plan entitlements.',
                403,
                ['required_features' => $features],
            );
        }

        foreach ($features as $feature) {
            if ($this->entitlements->allows($tenantId, $feature)) {
                return $next($request);
            }
        }

        return ApiResponse::error(
            'entitlement.module_disabled',
            'This feature is not included in your current plan. Upgrade your subscription to enable it.',
            403,
            ['required_features' => $features],
        );
    }
}
