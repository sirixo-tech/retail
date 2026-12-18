<?php

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use App\Support\ErrorCode;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Enforces the `APP_DEPLOYMENT_MODE` boundary (W7.2 — Option A).
 *
 * When applied to SaaS-only multi-tenant endpoints (`deployment.saas`),
 * dedicated `licensed` client installations return a clean 404 without
 * exposing multi-tenant factory, plan billing, or self-signup routes.
 */
class EnsureDeploymentMode
{
    public function handle(Request $request, Closure $next, string $requiredMode = 'saas'): Response
    {
        $currentMode = (string) config('deployment.mode', 'saas');
        if ($currentMode !== $requiredMode) {
            return ApiResponse::error(
                ErrorCode::RESOURCE_NOT_FOUND,
                'This endpoint is not available in the active deployment mode.',
                404,
            );
        }

        return $next($request);
    }
}
