<?php

declare(strict_types=1);

namespace App\Modules\Identity\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Customers\Http\Controllers\CustomerPortalController;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Pos\Http\Controllers\DeliveryDeskController;
use App\Modules\Tenancy\Http\Controllers\FranchiseController;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessModules;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;

/**
 * Unified portal authentication policy & Mobile OTP endpoints for SelfX external portals:
 * - Customer Portal  (email_password | mobile_otp)
 * - Franchise Portal (email_password | mobile_otp)
 * - Driver PWA       (email_password | mobile_otp)
 * - Supplier Auth    (email_password | mobile_otp)
 */
final class PortalAuthController extends Controller
{
    /** @var list<string> */
    private const PUBLIC_PORTALS = ['customer', 'franchise', 'driver'];

    /** @var list<string> */
    private const ALL_PORTALS = ['customer', 'franchise', 'driver', 'supplier'];

    public function __construct(
        private readonly SmsGateway $sms,
    ) {}

    private function signingKey(): string
    {
        return hash('sha256', 'selfx-portal-auth:'.(string) config('app.key'));
    }

    /**
     * Strictly normalize a 10-digit mobile number. Returns null if email or invalid phone.
     *
     * @return array{last10: string, e164: string}|null
     */
    private function normalizeMobilePhone(string $raw): ?array
    {
        $trimmed = trim($raw);
        if ($trimmed === '' || str_contains($trimmed, '@')) {
            return null;
        }
        $digits = preg_replace('/\D+/', '', $trimmed) ?? '';
        if (strlen($digits) < 10 || strlen($digits) > 15) {
            return null;
        }
        $last10 = substr($digits, -10);

        return [
            'last10' => $last10,
            'e164' => '+91'.$last10,
        ];
    }

    /**
     * Request a 6-digit Mobile OTP for Customer, Franchise, Driver, or Supplier portal.
     */
    public function requestOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'portal' => ['required', 'in:customer,franchise,driver,supplier'],
            'identifier' => ['required', 'string', 'max:190'],
            'store_slug' => ['nullable', 'string', 'max:120'],
            'tenant_id' => ['nullable', 'uuid'],
        ]);

        $phone = $this->normalizeMobilePhone($data['identifier']);
        if ($phone === null) {
            return ApiResponse::error(
                'validation.failed',
                'Enter a valid 10-digit mobile number for Mobile OTP login.',
                422
            );
        }

        // SEC (F-49): Per-phone SMS pumping rate limit (5 OTP requests per 10 minutes per portal+phone)
        $rateKey = "portal_otp_req:{$data['portal']}:{$phone['last10']}";
        if (RateLimiter::tooManyAttempts($rateKey, 5)) {
            $retryAfter = RateLimiter::availableIn($rateKey);

            return ApiResponse::error(
                'rate_limit.exceeded',
                "Too many OTP requests for this mobile number. Please wait {$retryAfter} seconds.",
                429,
            );
        }
        RateLimiter::hit($rateKey, 600);

        $resolvedTenantId = $this->resolveTenantIdFromHints($data['store_slug'] ?? null, $data['tenant_id'] ?? null);
        if ($data['portal'] === 'franchise' && $resolvedTenantId !== null && ! BusinessModules::isEnabledForTenant($resolvedTenantId, 'franchise')) {
            return ApiResponse::error(
                'module.disabled',
                'Franchise Partner Portal is disabled for this store.',
                403
            );
        }
        if ($data['portal'] === 'driver' && $resolvedTenantId !== null && ! BusinessModules::isEnabledForTenant($resolvedTenantId, 'delivery')) {
            return ApiResponse::error(
                'module.disabled',
                'Delivery & Driver App module is disabled for this store.',
                403
            );
        }

        $resolved = $this->resolvePortalAccountByPhone($data['portal'], $phone, $resolvedTenantId);
        if (isset($resolved['error'])) {
            // SEC (F-49): Return uniform 200 OK on unknown phone to prevent account enumeration,
            // EXCEPT when no transactional SMS carrier is configured at all in production (503 sms.not_configured).
            if (($resolved['code'] ?? '') === 'auth.not_found') {
                if (! $this->sms->canSendForTenantOrPlatform($resolvedTenantId) && ! app()->environment(['local', 'testing'])) {
                    return ApiResponse::error(
                        'sms.not_configured',
                        'Mobile OTP login is currently unavailable because no transactional SMS gateway is configured. Please sign in with Email & Password or contact your store administrator.',
                        503
                    );
                }

                return ApiResponse::ok([
                    'sent' => true,
                    'portal' => $data['portal'],
                    'channel' => 'none',
                    'masked_identifier' => '******'.substr($phone['last10'], -4),
                ]);
            }

            return ApiResponse::error($resolved['code'], $resolved['message'], $resolved['status']);
        }
        $account = $resolved['account'];

        if ($data['portal'] === 'franchise' && ! empty($account['tenant_id']) && ! BusinessModules::isEnabledForTenant((string) $account['tenant_id'], 'franchise')) {
            return ApiResponse::error(
                'module.disabled',
                'Franchise Partner Portal is disabled for this store.',
                403
            );
        }
        if ($data['portal'] === 'driver' && ! empty($account['tenant_id']) && ! BusinessModules::isEnabledForTenant((string) $account['tenant_id'], 'delivery')) {
            return ApiResponse::error(
                'module.disabled',
                'Delivery & Driver App module is disabled for this store.',
                403
            );
        }

        if (! empty($account['tenant_id']) && ! self::isMethodEnabled((string) $account['tenant_id'], $data['portal'], 'mobile_otp')) {
            return ApiResponse::error(
                'auth.method_disabled',
                'Mobile OTP login is disabled for this portal.',
                403
            );
        }

        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $otpHash = hash_hmac('sha256', $code, $this->signingKey());
        $accountTenantId = ! empty($account['tenant_id']) ? (string) $account['tenant_id'] : $resolvedTenantId;

        $smsResult = $this->sms->sendForTenantOrPlatform(
            $accountTenantId,
            $phone['e164'],
            "Your SelfX {$data['portal']} portal OTP is {$code}. Valid for 10 minutes.",
            ['event_key' => "portal.{$data['portal']}.otp"]
        );
        $smsDelivered = in_array($smsResult['status'], ['sent', 'logged'], true);

        if (! $smsDelivered) {
            if ($smsResult['status'] === 'quota_exceeded') {
                return ApiResponse::error(
                    'sms.quota_exceeded',
                    $smsResult['detail'] ?: 'Monthly SMS limit reached for this store.',
                    429
                );
            }
            if ($smsResult['status'] === 'failed') {
                return ApiResponse::error(
                    'sms.failed',
                    $smsResult['detail'] ?: 'Failed to send verification code via SMS carrier. Please try again.',
                    502
                );
            }
            if (! app()->environment(['local', 'testing'])) {
                return ApiResponse::error(
                    'sms.not_configured',
                    'Mobile OTP login is currently unavailable because no transactional SMS gateway is configured. Please sign in with Email & Password or contact your store administrator.',
                    503
                );
            }
        }

        DB::table('portal_otp_codes')->insert([
            'id' => (string) Str::uuid7(),
            'portal' => $data['portal'],
            'identifier' => $phone['last10'],
            'tenant_id' => $account['tenant_id'] ?? null,
            'otp_hash' => $otpHash,
            'attempts' => 0,
            'expires_at' => now()->addMinutes(10),
            'created_at' => now(),
        ]);

        $payload = [
            'sent' => true,
            'portal' => $data['portal'],
            'channel' => $smsDelivered ? 'sms' : 'dev_log',
            'via' => $smsResult['via'],
            'masked_identifier' => '******'.substr($phone['last10'], -4),
        ];

        if (app()->environment('local', 'testing')) {
            $payload['dev_otp'] = $code;
        }

        return ApiResponse::ok($payload);
    }

    /**
     * Verify Mobile OTP and issue the portal's native authentication token.
     */
    public function verifyOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'portal' => ['required', 'in:customer,franchise,driver,supplier'],
            'identifier' => ['required', 'string', 'max:190'],
            'otp' => ['required', 'string', 'max:10'],
            'store_slug' => ['nullable', 'string', 'max:120'],
            'tenant_id' => ['nullable', 'uuid'],
        ]);

        $phone = $this->normalizeMobilePhone($data['identifier']);
        if ($phone === null) {
            return ApiResponse::error(
                'validation.failed',
                'Enter a valid 10-digit mobile number for Mobile OTP login.',
                422
            );
        }

        $hintTenantId = $this->resolveTenantIdFromHints($data['store_slug'] ?? null, $data['tenant_id'] ?? null);
        if ($data['portal'] === 'franchise' && $hintTenantId !== null && ! BusinessModules::isEnabledForTenant($hintTenantId, 'franchise')) {
            return ApiResponse::error(
                'module.disabled',
                'Franchise Partner Portal is disabled for this store.',
                403
            );
        }
        if ($data['portal'] === 'driver' && $hintTenantId !== null && ! BusinessModules::isEnabledForTenant($hintTenantId, 'delivery')) {
            return ApiResponse::error(
                'module.disabled',
                'Delivery & Driver App module is disabled for this store.',
                403
            );
        }

        $otpRow = DB::table('portal_otp_codes')
            ->where('portal', $data['portal'])
            ->where('identifier', $phone['last10'])
            ->whereNull('consumed_at')
            ->where('expires_at', '>', now())
            ->orderByDesc('created_at')
            ->first();

        if (! $otpRow) {
            return ApiResponse::error('auth.otp_expired', 'OTP has expired or was not requested. Please request a new code.', 422);
        }

        if ((int) $otpRow->attempts >= 5) {
            return ApiResponse::error('auth.otp_locked', 'Too many invalid attempts. Please request a new OTP.', 429);
        }

        $expectedHash = hash_hmac('sha256', trim($data['otp']), $this->signingKey());
        if (! hash_equals((string) $otpRow->otp_hash, $expectedHash)) {
            DB::table('portal_otp_codes')->where('id', $otpRow->id)->increment('attempts');

            return ApiResponse::error('auth.invalid_otp', 'Invalid verification code.', 422);
        }

        $resolvedTenantId = $this->resolveTenantIdFromHints($data['store_slug'] ?? null, $data['tenant_id'] ?? ($otpRow->tenant_id ? (string) $otpRow->tenant_id : null));
        if ($data['portal'] === 'franchise' && $resolvedTenantId !== null && ! BusinessModules::isEnabledForTenant($resolvedTenantId, 'franchise')) {
            return ApiResponse::error(
                'module.disabled',
                'Franchise Partner Portal is disabled for this store.',
                403
            );
        }
        if ($data['portal'] === 'driver' && $resolvedTenantId !== null && ! BusinessModules::isEnabledForTenant($resolvedTenantId, 'delivery')) {
            return ApiResponse::error(
                'module.disabled',
                'Delivery & Driver App module is disabled for this store.',
                403
            );
        }

        $resolved = $this->resolvePortalAccountByPhone($data['portal'], $phone, $resolvedTenantId);
        if (isset($resolved['error'])) {
            return ApiResponse::error($resolved['code'], $resolved['message'], $resolved['status']);
        }
        $account = $resolved['account'];

        if ($data['portal'] === 'franchise' && ! empty($account['tenant_id']) && ! BusinessModules::isEnabledForTenant((string) $account['tenant_id'], 'franchise')) {
            return ApiResponse::error(
                'module.disabled',
                'Franchise Partner Portal is disabled for this store.',
                403
            );
        }
        if ($data['portal'] === 'driver' && ! empty($account['tenant_id']) && ! BusinessModules::isEnabledForTenant((string) $account['tenant_id'], 'delivery')) {
            return ApiResponse::error(
                'module.disabled',
                'Delivery & Driver App module is disabled for this store.',
                403
            );
        }

        if (! empty($account['tenant_id']) && ! self::isMethodEnabled((string) $account['tenant_id'], $data['portal'], 'mobile_otp')) {
            return ApiResponse::error(
                'auth.method_disabled',
                'Mobile OTP login is disabled for this portal.',
                403
            );
        }

        DB::table('portal_otp_codes')->where('id', $otpRow->id)->update(['consumed_at' => now()]);

        return ApiResponse::ok($this->issueNativePortalToken($data['portal'], $account));
    }

    /**
     * Driver online/offline shift availability toggle.
     * Requires a valid X-Driver-Token (or authenticated driver session) — prevents cross-tenant IDOR.
     */
    public function toggleDriverAvailability(Request $request): JsonResponse
    {
        $data = $request->validate([
            'is_online' => ['required', 'boolean'],
        ]);

        $ctx = app(DeliveryDeskController::class)->resolveDriverContext($request);
        if (! $ctx) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }

        [$tenantId, $profile] = $ctx;

        $updated = DB::table('staff_profiles')
            ->where('tenant_id', $tenantId)
            ->where('id', $profile->id)
            ->update([
                'driver_is_online' => (bool) $data['is_online'],
                'updated_at' => now(),
            ]);

        return ApiResponse::ok(['is_online' => (bool) $data['is_online'], 'updated' => $updated > 0]);
    }

    /**
     * Canonical portal auth defaults — strictly 2 methods per portal: email_password & mobile_otp.
     *
     * @return array<string, array{email_password: bool, mobile_otp: bool}>
     */
    public static function defaultPortalAuthConfig(bool $publicOnly = false): array
    {
        $portals = $publicOnly ? self::PUBLIC_PORTALS : self::ALL_PORTALS;
        $out = [];
        foreach ($portals as $portal) {
            $out[$portal] = [
                'email_password' => true,
                'mobile_otp' => true,
            ];
        }

        return $out;
    }

    /**
     * Resolve normalized portal_auth settings for a tenant.
     *
     * @return array<string, array{email_password: bool, mobile_otp: bool}>
     */
    public static function resolveForTenant(string $tenantId, bool $publicOnly = false): array
    {
        $tRaw = DB::table('tenants')->where('id', $tenantId)->value('settings');
        $tDecoded = is_string($tRaw) ? (json_decode($tRaw, true) ?: []) : (is_array($tRaw) ? $tRaw : []);
        $stored = is_array($tDecoded['portal_auth'] ?? null) ? $tDecoded['portal_auth'] : [];

        return self::normalizeConfig($stored, $publicOnly);
    }

    /**
     * Server-side enforcement helper used across Customer, Franchise, Driver, and Supplier controllers.
     */
    public static function isMethodEnabled(string $tenantId, string $portal, string $method): bool
    {
        if ($tenantId === '') {
            return true;
        }
        $normalizedMethod = in_array($method, ['phone_email_otp', 'phone_otp', 'mobile_otp'], true)
            ? 'mobile_otp'
            : 'email_password';

        $cfg = self::resolveForTenant($tenantId, false);
        if (! isset($cfg[$portal])) {
            return true;
        }

        return (bool) ($cfg[$portal][$normalizedMethod] ?? true);
    }

    public function getTenantPortalAuth(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $franchiseEnabled = BusinessModules::isEnabledForTenant($tenantId, 'franchise');

        return ApiResponse::ok([
            'portal_auth' => self::resolveForTenant($tenantId, false),
            'franchise_module_enabled' => $franchiseEnabled,
        ]);
    }

    public function updateTenantPortalAuth(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $incoming = $request->input('portal_auth');
        if (! is_array($incoming)) {
            $incoming = $request->all();
        }
        if (! is_array($incoming)) {
            $incoming = [];
        }

        $current = self::resolveForTenant($tenantId, false);
        $next = [];
        foreach (self::ALL_PORTALS as $portal) {
            $base = $current[$portal] ?? ['email_password' => true, 'mobile_otp' => true];
            $rawPortal = is_array($incoming[$portal] ?? null) ? $incoming[$portal] : null;
            if ($rawPortal === null) {
                $next[$portal] = $base;

                continue;
            }

            if ($portal === 'customer' && array_key_exists('enabled', $rawPortal) && ! (bool) $rawPortal['enabled']) {
                $next[$portal] = [
                    'email_password' => false,
                    'mobile_otp' => false,
                ];

                continue;
            }

            $emailPass = array_key_exists('email_password', $rawPortal)
                ? (bool) $rawPortal['email_password']
                : $base['email_password'];

            if (array_key_exists('mobile_otp', $rawPortal)) {
                $mobileOtp = (bool) $rawPortal['mobile_otp'];
            } elseif (array_key_exists('phone_otp', $rawPortal)) {
                $mobileOtp = (bool) $rawPortal['phone_otp'];
            } elseif (array_key_exists('phone_email_otp', $rawPortal)) {
                $mobileOtp = (bool) $rawPortal['phone_email_otp'];
            } else {
                $mobileOtp = $base['mobile_otp'];
            }

            $next[$portal] = [
                'email_password' => $emailPass,
                'mobile_otp' => $mobileOtp,
            ];
        }

        $tRaw = DB::table('tenants')->where('id', $tenantId)->value('settings');
        $tDecoded = is_string($tRaw) ? (json_decode($tRaw, true) ?: []) : (is_array($tRaw) ? $tRaw : []);
        $tDecoded['portal_auth'] = $next;
        unset($tDecoded['allow_driver_self_registration'], $tDecoded['require_driver_approval']);

        DB::table('tenants')->where('id', $tenantId)->update([
            'settings' => json_encode($tDecoded),
            'updated_at' => now(),
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'settings.portal_auth_updated', $tenantId, $next);

        $franchiseEnabled = BusinessModules::isEnabledForTenant($tenantId, 'franchise');

        return ApiResponse::ok([
            'portal_auth' => $next,
            'franchise_module_enabled' => $franchiseEnabled,
            'saved' => true,
        ]);
    }

    public function publicPortalAuthConfig(Request $request): JsonResponse
    {
        $tenantIdParam = trim((string) $request->query('tenant_id', ''));
        $storeIdParam = trim((string) $request->query('store_id', ''));
        $storeSlugParam = trim((string) $request->query('store_slug', ''));
        $portalParam = strtolower(trim((string) $request->query('portal', '')));

        $resolvedTenantId = app(TenantContext::class)->withoutTenantScope(function () use ($tenantIdParam, $storeIdParam, $storeSlugParam): ?string {
            if ($tenantIdParam !== '' && Str::isUuid($tenantIdParam)) {
                $exists = DB::table('tenants')->where('id', $tenantIdParam)->whereNull('deleted_at')->exists();
                if ($exists) {
                    return $tenantIdParam;
                }
            }

            if ($storeIdParam !== '' && Str::isUuid($storeIdParam)) {
                $tid = DB::table('stores')->where('id', $storeIdParam)->whereNull('deleted_at')->value('tenant_id');
                if ($tid) {
                    return (string) $tid;
                }
            }

            if ($storeSlugParam !== '') {
                $lower = strtolower($storeSlugParam);
                $storeTid = DB::table('stores')
                    ->where('status', 'active')
                    ->whereNull('deleted_at')
                    ->where(function ($q) use ($lower): void {
                        $q->whereRaw('LOWER(public_slug) = ?', [$lower])
                            ->orWhereRaw('LOWER(code) = ?', [$lower]);
                    })
                    ->value('tenant_id');
                if ($storeTid) {
                    return (string) $storeTid;
                }

                $tenantTid = DB::table('tenants')
                    ->whereRaw('LOWER(slug) = ?', [$lower])
                    ->whereNull('deleted_at')
                    ->value('id');
                if ($tenantTid) {
                    return (string) $tenantTid;
                }

                // Fallback to custom storeUrlPath in store settings
                $stores = DB::table('stores')->where('status', 'active')->whereNull('deleted_at')->get(['tenant_id', 'settings']);
                foreach ($stores as $s) {
                    $decoded = is_string($s->settings) ? json_decode($s->settings, true) : (array) $s->settings;
                    $custom = strtolower(trim((string) ($decoded['online_store']['basics']['storeUrlPath'] ?? '')));
                    if ($custom !== '' && $custom === $lower) {
                        return (string) $s->tenant_id;
                    }
                }
            }

            $fallbackTid = DB::table('stores')
                ->where('status', 'active')
                ->whereNull('deleted_at')
                ->orderByDesc('is_default')
                ->orderBy('created_at')
                ->value('tenant_id');

            return $fallbackTid ? (string) $fallbackTid : null;
        });

        if (! $resolvedTenantId) {
            return ApiResponse::ok([
                'portal_auth' => self::defaultPortalAuthConfig(true),
                'franchise_module_enabled' => true,
            ]);
        }

        $franchiseEnabled = BusinessModules::isEnabledForTenant($resolvedTenantId, 'franchise');
        if ($portalParam === 'franchise' && ! $franchiseEnabled) {
            return ApiResponse::error(
                'module.disabled',
                'Franchise Partner Portal is disabled for this store.',
                403
            );
        }

        return ApiResponse::ok([
            'portal_auth' => self::resolveForTenant($resolvedTenantId, true),
            'franchise_module_enabled' => $franchiseEnabled,
        ]);
    }

    /**
     * @param  array<string, mixed>  $stored
     * @return array<string, array{email_password: bool, mobile_otp: bool}>
     */
    private static function normalizeConfig(array $stored, bool $publicOnly): array
    {
        $portals = $publicOnly ? self::PUBLIC_PORTALS : self::ALL_PORTALS;
        $merged = [];
        foreach ($portals as $portal) {
            $raw = is_array($stored[$portal] ?? null) ? $stored[$portal] : [];

            if ($portal === 'customer' && array_key_exists('enabled', $raw) && ! (bool) $raw['enabled']) {
                $merged[$portal] = [
                    'email_password' => false,
                    'mobile_otp' => false,
                ];

                continue;
            }

            $emailPass = array_key_exists('email_password', $raw)
                ? (bool) $raw['email_password']
                : true;

            if (array_key_exists('mobile_otp', $raw)) {
                $mobileOtp = (bool) $raw['mobile_otp'];
            } elseif (array_key_exists('phone_otp', $raw)) {
                $mobileOtp = (bool) $raw['phone_otp'];
            } elseif (array_key_exists('phone_email_otp', $raw)) {
                $mobileOtp = (bool) $raw['phone_email_otp'];
            } else {
                $mobileOtp = true;
            }

            $merged[$portal] = [
                'email_password' => $emailPass,
                'mobile_otp' => $mobileOtp,
            ];
        }

        return $merged;
    }

    private function resolveTenantIdFromHints(?string $storeSlug, ?string $tenantId): ?string
    {
        if ($tenantId !== null && trim($tenantId) !== '' && Str::isUuid(trim($tenantId))) {
            return trim($tenantId);
        }
        if ($storeSlug === null || trim($storeSlug) === '') {
            return null;
        }
        $cleanSlug = strtolower(trim($storeSlug));

        return app(TenantContext::class)->withoutTenantScope(function () use ($cleanSlug): ?string {
            $storeTenant = DB::table('stores')
                ->whereNull('deleted_at')
                ->where(function ($q) use ($cleanSlug): void {
                    $q->whereRaw('LOWER(public_slug) = ?', [$cleanSlug])
                        ->orWhereRaw('LOWER(code) = ?', [$cleanSlug]);
                })
                ->value('tenant_id');
            if ($storeTenant) {
                return (string) $storeTenant;
            }
            $directTenant = DB::table('tenants')
                ->whereRaw('LOWER(slug) = ?', [$cleanSlug])
                ->whereNull('deleted_at')
                ->value('id');

            return $directTenant ? (string) $directTenant : null;
        });
    }

    /**
     * Resolve portal account strictly by 10-digit mobile number.
     *
     * @param  array{last10: string, e164: string}  $phone
     * @return array{account?: array<string, mixed>, error?: bool, code?: string, message?: string, status?: int}
     */
    private function resolvePortalAccountByPhone(string $portal, array $phone, ?string $tenantIdHint): array
    {
        $last10 = $phone['last10'];
        $e164 = $phone['e164'];

        return app(TenantContext::class)->withoutTenantScope(function () use ($portal, $last10, $e164, $tenantIdHint): array {
            if ($portal === 'driver') {
                $rows = DB::table('users')
                    ->join('staff_profiles', 'staff_profiles.user_id', '=', 'users.id')
                    ->join('tenants', 'tenants.id', '=', 'staff_profiles.tenant_id')
                    ->where('users.status', 'active')
                    ->where('staff_profiles.status', 'active')
                    ->whereNull('tenants.deleted_at')
                    ->where('tenants.status', '!=', 'suspended')
                    ->when($tenantIdHint !== null, fn ($q) => $q->where('staff_profiles.tenant_id', $tenantIdHint))
                    ->where(function ($q) use ($last10, $e164): void {
                        $q->where('users.phone_e164', $e164)
                            ->orWhere('users.phone_e164', $last10)
                            ->orWhere('users.phone_e164', 'like', '%'.$last10);
                    })
                    ->select([
                        'users.id',
                        'staff_profiles.tenant_id',
                        'users.email',
                        'users.name',
                        'users.phone_e164',
                        'staff_profiles.id as profile_id',
                        'staff_profiles.display_name',
                    ])
                    ->get();

                if ($rows->isEmpty()) {
                    return [
                        'error' => true,
                        'code' => 'auth.not_found',
                        'message' => 'No active delivery driver account found for this mobile number.',
                        'status' => 404,
                    ];
                }

                $resolver = app(PermissionResolver::class);
                foreach ($rows as $row) {
                    if ($resolver->hasDeliveryDriverAccess((string) $row->id, (string) $row->tenant_id)) {
                        return [
                            'account' => [
                                'id' => (string) $row->id,
                                'profile_id' => (string) $row->profile_id,
                                'tenant_id' => (string) $row->tenant_id,
                                'email' => (string) $row->email,
                                'name' => (string) ($row->display_name ?: $row->name),
                                'phone' => (string) ($row->phone_e164 ?? $e164),
                            ],
                        ];
                    }
                }

                return [
                    'error' => true,
                    'code' => 'permission.denied',
                    'message' => 'Access denied: your staff account does not have Delivery permissions.',
                    'status' => 403,
                ];
            }

            if ($portal === 'franchise') {
                $row = DB::table('franchises as f')
                    ->leftJoin('users as u', 'u.id', '=', 'f.franchise_user_id')
                    ->where('f.status', 'active')
                    ->when($tenantIdHint !== null, fn ($q) => $q->where('f.tenant_id', $tenantIdHint))
                    ->where(function ($q) use ($last10, $e164): void {
                        $q->where('f.owner_phone', $e164)
                            ->orWhere('f.owner_phone', $last10)
                            ->orWhere('f.owner_phone', 'like', '%'.$last10)
                            ->orWhere('u.phone_e164', $e164)
                            ->orWhere('u.phone_e164', 'like', '%'.$last10);
                    })
                    ->first([
                        'f.id',
                        'f.tenant_id',
                        'f.franchise_user_id',
                        'f.owner_email',
                        'f.owner_name',
                        'f.owner_phone',
                    ]);

                if (! $row) {
                    return [
                        'error' => true,
                        'code' => 'auth.not_found',
                        'message' => 'No active franchise account found for this mobile number.',
                        'status' => 404,
                    ];
                }

                return [
                    'account' => [
                        'id' => (string) $row->id,
                        'franchise_user_id' => (string) ($row->franchise_user_id ?: $row->id),
                        'tenant_id' => (string) $row->tenant_id,
                        'email' => (string) ($row->owner_email ?? ''),
                        'name' => (string) ($row->owner_name ?? ''),
                        'phone' => (string) ($row->owner_phone ?? $e164),
                    ],
                ];
            }

            if ($portal === 'supplier') {
                $row = DB::table('suppliers')
                    ->whereNull('deleted_at')
                    ->when($tenantIdHint !== null, fn ($q) => $q->where('tenant_id', $tenantIdHint))
                    ->where(function ($q) use ($last10, $e164): void {
                        $q->where('phone', $e164)
                            ->orWhere('phone', $last10)
                            ->orWhere('phone', 'like', '%'.$last10);
                    })
                    ->first();

                if (! $row) {
                    return [
                        'error' => true,
                        'code' => 'auth.not_found',
                        'message' => 'No active supplier account found for this mobile number.',
                        'status' => 404,
                    ];
                }

                return [
                    'account' => [
                        'id' => (string) $row->id,
                        'tenant_id' => (string) $row->tenant_id,
                        'email' => (string) ($row->email ?? ''),
                        'name' => (string) $row->name,
                        'phone' => (string) ($row->phone ?? $e164),
                        'portal_token' => (string) ($row->portal_token ?? ''),
                    ],
                ];
            }

            if ($portal === 'customer') {
                $row = DB::table('customers')
                    ->whereNull('deleted_at')
                    ->when($tenantIdHint !== null, fn ($q) => $q->where('tenant_id', $tenantIdHint))
                    ->where(function ($q) use ($last10, $e164): void {
                        $q->where('phone_e164', $e164)
                            ->orWhere('phone_e164', $last10)
                            ->orWhere('phone_e164', 'like', '%'.$last10);
                    })
                    ->orderByDesc('updated_at')
                    ->first();

                if (! $row) {
                    return [
                        'error' => true,
                        'code' => 'auth.not_found',
                        'message' => 'No active customer account found for this mobile number.',
                        'status' => 404,
                    ];
                }

                return [
                    'account' => [
                        'id' => (string) $row->id,
                        'tenant_id' => (string) $row->tenant_id,
                        'email' => (string) ($row->email ?? ''),
                        'name' => (string) $row->name,
                        'phone' => (string) ($row->phone_e164 ?? $e164),
                    ],
                ];
            }

            return [
                'error' => true,
                'code' => 'auth.not_found',
                'message' => 'No active account found for this portal.',
                'status' => 404,
            ];
        });
    }

    /**
     * @param  array<string, mixed>  $account
     * @return array<string, mixed>
     */
    private function issueNativePortalToken(string $portal, array $account): array
    {
        if ($portal === 'customer') {
            $token = CustomerPortalController::issueTokenForCustomer((object) [
                'id' => (string) $account['id'],
                'tenant_id' => (string) $account['tenant_id'],
                'phone_e164' => (string) ($account['phone'] ?? ''),
            ]);

            return [
                'portal' => 'customer',
                'token' => $token,
                'account' => $account,
            ];
        }

        if ($portal === 'franchise') {
            $token = FranchiseController::issuePortalTokenFor(
                (string) $account['id'],
                (string) ($account['franchise_user_id'] ?? $account['id']),
                (string) $account['tenant_id'],
                false
            );

            return [
                'portal' => 'franchise',
                'token' => $token,
                'portal_token' => $token,
                'account' => $account,
            ];
        }

        if ($portal === 'driver') {
            $token = app(DeliveryDeskController::class)->issueTokenForDriver(
                (string) $account['tenant_id'],
                (string) $account['profile_id'],
                (string) $account['id']
            );
            $lifetime = max(60, min(43200, (int) config('session.driver_token_lifetime_minutes', 43200)));

            return [
                'portal' => 'driver',
                'token' => $token,
                'driver_token' => $token,
                'expires_at' => now()->addMinutes($lifetime)->utc()->toIso8601String(),
                'account' => $account,
            ];
        }

        if ($portal === 'supplier') {
            $token = ! empty($account['portal_token']) ? (string) $account['portal_token'] : Str::random(40);
            if (empty($account['portal_token'])) {
                DB::table('suppliers')->where('id', $account['id'])->update(['portal_token' => $token]);
            }

            return [
                'portal' => 'supplier',
                'token' => $token,
                'supplier_id' => $account['id'],
                'name' => $account['name'],
            ];
        }

        return [
            'portal' => $portal,
            'token' => '',
            'account' => $account,
        ];
    }
}
