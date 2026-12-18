<?php

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use App\Support\ErrorCode;
use App\Support\Licensing\Ed25519LicenseService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Runtime Ed25519 license & domain-binding guard for Dedicated Licensed Edition
 * deployments (`APP_DEPLOYMENT_MODE=licensed`).
 *
 * In `saas` mode this middleware is a zero-cost pass-through.
 * In `licensed` mode every request (except health, public branding/manifest,
 * platform login, and the license installation endpoint itself) is verified
 * offline against the baked Ed25519 public key and the active request hostname.
 */
class EnforceLicenseValidity
{
    public function __construct(private readonly Ed25519LicenseService $license) {}

    public function handle(Request $request, Closure $next): Response
    {
        if ((string) config('deployment.mode', 'saas') !== 'licensed') {
            return $next($request);
        }

        if ($this->isExempt($request)) {
            return $next($request);
        }

        $state = $this->license->verify(currentHost: $request->getHost());

        if (! $state['valid']) {
            return ApiResponse::error(
                ErrorCode::LICENSE_INVALID,
                (string) ($state['reason'] ?? 'A valid license key is required for this deployment.'),
                402,
                [
                    'license_status' => $state['status'],
                    'expires_at' => $state['expires_at'],
                    'grace_ends_at' => $state['grace_ends_at'],
                ],
            );
        }

        $response = $next($request);

        if ($state['status'] === 'grace') {
            $response->headers->set('X-License-Status', 'grace');
            if (! empty($state['grace_ends_at'])) {
                $response->headers->set('X-License-Grace-Ends', (string) $state['grace_ends_at']);
            }
        }

        return $response;
    }

    private function isExempt(Request $request): bool
    {
        return $request->is(
            'up',
            'health',
            'health/*',
            'api/v1/health',
            'api/v1/health/*',
            'api/v1/public/brand',
            'api/v1/public/manifest.webmanifest',
            'api/v1/auth/platform/*',
            'api/v1/auth/csrf',
            'api/v1/platform/license',
            'api/v1/platform/license/*',
            'api/v1/platform/brand',
        );
    }
}
