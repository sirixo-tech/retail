<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use App\Support\BusinessFeatures;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Enforces Super Admin Global & Per-Tenant granular feature kill-switches at the API layer.
 * Resolves tenant ID via TenantContext first so Super Admin impersonation is accurately enforced.
 *
 * Supports both single-feature guards (`feature:products.size_guides`) and any-of guards
 * (`feature:a,b`, which only blocks when ALL listed features are disabled).
 */
final class RequireBusinessFeature
{
    public function handle(Request $request, Closure $next, string ...$featureKeys): Response
    {
        $keys = [];
        foreach ($featureKeys as $entry) {
            foreach (explode(',', $entry) as $part) {
                $trimmed = trim($part);
                if ($trimmed !== '') {
                    $keys[] = $trimmed;
                }
            }
        }
        $keys = array_values(array_unique($keys));

        if ($keys === []) {
            return $next($request);
        }

        $tenantId = app(TenantContext::class)->id();

        if (! $tenantId && $request->hasSession()) {
            $sessionTid = $request->session()->get('tenant_id');
            if (is_string($sessionTid) && $sessionTid !== '') {
                $tenantId = $sessionTid;
            }
        }

        if (! $tenantId) {
            $user = $request->user();
            if ($user && ! empty($user->tenant_id)) {
                $tenantId = (string) $user->tenant_id;
            }
        }

        if (! $tenantId) {
            return $next($request);
        }

        foreach ($keys as $featureKey) {
            if (BusinessFeatures::isEnabledForTenant((string) $tenantId, $featureKey)) {
                return $next($request);
            }
        }

        $message = count($keys) === 1
            ? "The '{$keys[0]}' feature is currently disabled for this workspace by platform administration."
            : 'The required feature ('.implode(' / ', $keys).') is currently disabled for this workspace by platform administration.';

        return ApiResponse::error(
            'feature.disabled',
            $message,
            403,
        );
    }
}
