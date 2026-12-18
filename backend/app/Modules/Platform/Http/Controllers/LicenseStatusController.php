<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BrandConfig;
use App\Support\ErrorCode;
use App\Support\Licensing\Ed25519LicenseService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Licensed Edition & Platform White-Label Controller (W7.2 — Option A).
 * Available in BOTH `saas` and `licensed` deployment modes so dedicated clients
 * can inspect/rotate their offline-verifiable Ed25519 license and customize branding.
 */
class LicenseStatusController extends Controller
{
    public function __construct(
        private readonly Ed25519LicenseService $license,
        private readonly BrandConfig $brand,
    ) {}

    /**
     * GET /api/v1/platform/license
     */
    public function show(Request $request): JsonResponse
    {
        $mode = (string) config('deployment.mode', 'saas');
        $verification = $mode === 'licensed'
            ? $this->license->verify(currentHost: $request->getHost())
            : [
                'valid' => true,
                'status' => 'saas_managed',
                'reason' => null,
                'payload' => null,
                'limits' => [],
                'modules' => ['*'],
                'expires_at' => null,
                'grace_ends_at' => null,
            ];

        return ApiResponse::ok([
            'deployment_mode' => $mode,
            'release_channel' => (string) config('deployment.release_channel', 'stable'),
            'license' => $verification,
            'heartbeat_preview' => $this->license->buildHeartbeatPayload(),
            'brand' => $this->brand->resolve($request),
        ]);
    }

    /**
     * PUT /api/v1/platform/license
     * Validates an Ed25519 signed license blob before persisting it into `platform_config_store`.
     */
    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'license_key' => ['required', 'string', 'max:8192'],
        ]);

        $verification = $this->license->verify(
            licenseToken: $data['license_key'],
            currentHost: $request->getHost(),
        );

        if (! $verification['valid']) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                $verification['reason'] ?? 'Invalid Ed25519 license key.',
                422,
                ['license_key' => [$verification['reason'] ?? 'Signature verification failed.']],
            );
        }

        DB::table('platform_config_store')->updateOrInsert(
            ['key' => 'licensed_edition_key'],
            ['value' => trim($data['license_key']), 'updated_at' => now()],
        );

        AuditLog::write(null, $request->user()?->id ? (string) $request->user()->id : null, 'platform.license.updated', (string) ($verification['payload']['license_id'] ?? 'unknown'), [
            'status' => $verification['status'],
            'expires_at' => $verification['expires_at'],
        ]);

        return ApiResponse::ok([
            'license' => $verification,
        ]);
    }

    /**
     * PUT /api/v1/platform/brand
     * Updates white-label branding for dedicated Licensed Edition deployments.
     */
    public function updateBrand(Request $request): JsonResponse
    {
        $data = $request->validate([
            'app_name' => ['nullable', 'string', 'max:120'],
            'short_name' => ['nullable', 'string', 'max:40'],
            'legal_name' => ['nullable', 'string', 'max:160'],
            'domain' => ['nullable', 'string', 'max:190'],
            'storefront_domain' => ['nullable', 'string', 'max:190'],
            'support_email' => ['nullable', 'email', 'max:160'],
            'support_url' => ['nullable', 'url', 'max:255'],
            'accent_hex' => ['nullable', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'admin_accent_hex' => ['nullable', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'font_family' => ['nullable', 'string', 'max:80'],
            'logo_light_url' => ['nullable', 'string', 'max:500'],
            'logo_dark_url' => ['nullable', 'string', 'max:500'],
            'favicon_url' => ['nullable', 'string', 'max:500'],
            'invoice_footer' => ['nullable', 'string', 'max:255'],
            'powered_by_visible' => ['nullable', 'boolean'],
        ]);

        $existingRaw = DB::table('platform_config_store')->where('key', 'licensed_brand')->value('value');
        $existing = is_string($existingRaw) ? (json_decode($existingRaw, true) ?: []) : [];
        $merged = array_merge($existing, $data);

        DB::table('platform_config_store')->updateOrInsert(
            ['key' => 'licensed_brand'],
            ['value' => json_encode($merged, JSON_UNESCAPED_SLASHES), 'updated_at' => now()],
        );

        AuditLog::write(null, $request->user()?->id ? (string) $request->user()->id : null, 'platform.brand.updated', 'licensed_brand', [
            'fields' => array_keys($data),
        ]);

        return ApiResponse::ok([
            'brand' => $this->brand->resolve($request),
        ]);
    }
}
