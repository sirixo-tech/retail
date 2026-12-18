<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use App\Support\BusinessModules;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Enforces Super Admin Global & Per-Tenant Business Module kill-switches at the API layer.
 * Resolves tenant ID via TenantContext first so Super Admin impersonation is accurately enforced.
 *
 * Supports both single-module guards (`module:warehouse`) and shared multi-module any-of guards
 * (`module:products,inventory,pos`, which only blocks when ALL listed modules are disabled).
 */
final class RequireBusinessModule
{
    public function handle(Request $request, Closure $next, string ...$moduleKeys): Response
    {
        $keys = [];
        foreach ($moduleKeys as $entry) {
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

        foreach ($keys as $moduleKey) {
            if (BusinessModules::isEnabledForTenant((string) $tenantId, $moduleKey)) {
                return $next($request);
            }
        }

        $message = count($keys) === 1
            ? "The '{$keys[0]}' module is currently disabled for this workspace by platform administration."
            : 'The required module ('.implode(' / ', $keys).') is currently disabled for this workspace by platform administration.';

        return ApiResponse::error(
            'MODULE_DISABLED',
            $message,
            403,
        );
    }
}
