<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Models\User;
use App\Modules\Storefront\Http\Controllers\GlobalShopperController;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\PlatformConfig;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * A11 + Item 12: Google Login & Google One Tap settings + end-to-end server-side ID-token verification.
 */
class PlatformGoogleAuthController
{
    public function show(): JsonResponse
    {
        $cfg = PlatformConfig::all()['google_auth'] ?? [];

        return ApiResponse::ok([
            'web_client_id' => (string) ($cfg['web_client_id'] ?? ''),
            'android_client_id' => (string) ($cfg['android_client_id'] ?? ''),
            'ios_client_id' => (string) ($cfg['ios_client_id'] ?? ''),
            'staff_web_client_id' => (string) ($cfg['staff_web_client_id'] ?? ''),
            'enable_customers' => (bool) ($cfg['enable_customers'] ?? false),
            'one_tap_enabled' => (bool) ($cfg['one_tap_enabled'] ?? false),
            'enable_staff' => (bool) ($cfg['enable_staff'] ?? false),
        ]);
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'web_client_id' => ['nullable', 'string', 'max:255'],
            'android_client_id' => ['nullable', 'string', 'max:255'],
            'ios_client_id' => ['nullable', 'string', 'max:255'],
            'staff_web_client_id' => ['nullable', 'string', 'max:255'],
            'enable_customers' => ['required', 'boolean'],
            'one_tap_enabled' => ['nullable', 'boolean'],
            'enable_staff' => ['required', 'boolean'],
        ]);

        $webId = trim((string) ($data['web_client_id'] ?? ''));
        $staffId = trim((string) ($data['staff_web_client_id'] ?? ''));

        if ($data['enable_customers'] && $webId === '') {
            return ApiResponse::error(
                'validation.failed',
                'Google Web Client ID is required when customer Google sign-in is enabled.',
                422,
                ['web_client_id' => ['Google Web Client ID is required when customer Google sign-in is enabled.']],
            );
        }

        if ($data['enable_staff'] && $webId === '' && $staffId === '') {
            return ApiResponse::error(
                'validation.failed',
                'Provide a Google Web Client ID or Staff Web Client ID override before enabling staff sign-in.',
                422,
                ['web_client_id' => ['Google Web Client ID or Staff override is required when staff sign-in is enabled.']],
            );
        }

        $all = PlatformConfig::all();
        $all['google_auth'] = [
            'web_client_id' => $webId,
            'android_client_id' => trim((string) ($data['android_client_id'] ?? '')),
            'ios_client_id' => trim((string) ($data['ios_client_id'] ?? '')),
            'staff_web_client_id' => $staffId,
            'enable_customers' => (bool) $data['enable_customers'],
            'one_tap_enabled' => (bool) ($data['one_tap_enabled'] ?? false) && (bool) $data['enable_customers'],
            'enable_staff' => (bool) $data['enable_staff'],
        ];
        PlatformConfig::put($all);

        if (Schema::hasTable('audit_logs')) {
            AuditLog::write(
                null,
                $request->user()?->id ? (string) $request->user()->id : null,
                'platform.google_auth.updated',
                null,
                [
                    'enable_customers' => (bool) $data['enable_customers'],
                    'one_tap_enabled' => $all['google_auth']['one_tap_enabled'],
                    'enable_staff' => (bool) $data['enable_staff'],
                    'has_web_client_id' => $webId !== '',
                ],
            );
        }

        return ApiResponse::ok($all['google_auth']);
    }

    public function publicConfig(): JsonResponse
    {
        $cfg = PlatformConfig::all()['google_auth'] ?? [];
        $webId = trim((string) ($cfg['web_client_id'] ?? ''));
        $staffId = trim((string) ($cfg['staff_web_client_id'] ?? ''));
        $effectiveStaffId = $staffId !== '' ? $staffId : $webId;
        $customersEnabled = (bool) ($cfg['enable_customers'] ?? false) && $webId !== '';
        $staffEnabled = (bool) ($cfg['enable_staff'] ?? false) && $effectiveStaffId !== '';
        [$appleEnabled] = GlobalShopperController::resolveAppleAuthConfig();

        return ApiResponse::ok([
            'enabled_for_customers' => $customersEnabled,
            'apple_login_enabled' => $appleEnabled,
            'one_tap_enabled' => $customersEnabled && (bool) ($cfg['one_tap_enabled'] ?? false),
            'enabled_for_staff' => $staffEnabled,
            'web_client_id' => $webId !== '' ? $webId : null,
            'staff_web_client_id' => $effectiveStaffId !== '' ? $effectiveStaffId : null,
            'android_client_id' => trim((string) ($cfg['android_client_id'] ?? '')) ?: null,
            'ios_client_id' => trim((string) ($cfg['ios_client_id'] ?? '')) ?: null,
        ]);
    }

    /**
     * Server-side Google ID-token verification (aud, iss, exp, email_verified, sub binding).
     * - staff/platform scope: existing active accounts ONLY, delegated through LoginUser::loginVerified
     *   so 2FA, suspended-store, franchise-portal-only, and branch policies are enforced identically.
     * - customer scope: resolves/links customer row (`customers.google_sub`) and issues a real
     *   HMAC-signed `customer_session_token` for storefront checkout & orders.
     */
    public function verify(Request $request, LoginUser $login): JsonResponse
    {
        $data = $request->validate([
            'id_token' => ['required', 'string', 'min:20'],
            'scope' => ['nullable', 'in:staff,platform,customer'],
            'slug' => ['nullable', 'string', 'max:120'],
            'store_slug' => ['nullable', 'string', 'max:120'],
            'remember_me' => ['nullable', 'boolean'],
            'remember' => ['nullable', 'boolean'],
        ]);
        $remember = $request->boolean('remember_me') || $request->boolean('remember');
        $scope = (string) ($data['scope'] ?? 'staff');
        $isStaffOrPlatform = in_array($scope, ['staff', 'platform'], true);

        $cfg = PlatformConfig::all()['google_auth'] ?? [];
        $webId = trim((string) ($cfg['web_client_id'] ?? ''));
        $staffId = trim((string) ($cfg['staff_web_client_id'] ?? '')) ?: $webId;
        $allowedAudiences = array_values(array_filter([
            $isStaffOrPlatform ? $staffId : $webId,
            trim((string) ($cfg['android_client_id'] ?? '')),
            trim((string) ($cfg['ios_client_id'] ?? '')),
        ]));

        $enabled = $isStaffOrPlatform
            ? (bool) ($cfg['enable_staff'] ?? false)
            : (bool) ($cfg['enable_customers'] ?? false);

        if (! $enabled || $allowedAudiences === []) {
            return ApiResponse::error('auth.google_disabled', 'Google sign-in is not enabled.', 403);
        }

        // Verify token via Google's official tokeninfo endpoint
        $resp = Http::timeout(8)->get('https://oauth2.googleapis.com/tokeninfo', [
            'id_token' => $data['id_token'],
        ]);
        if (! $resp->ok()) {
            return ApiResponse::error('auth.invalid_token', 'Google ID token verification failed.', 401);
        }

        $claims = $resp->json();
        $aud = (string) ($claims['aud'] ?? '');
        $iss = (string) ($claims['iss'] ?? '');
        $exp = (int) ($claims['exp'] ?? 0);
        $sub = (string) ($claims['sub'] ?? '');
        $email = strtolower(trim((string) ($claims['email'] ?? '')));
        $displayName = trim((string) ($claims['name'] ?? ''));
        $emailVerified = filter_var($claims['email_verified'] ?? false, FILTER_VALIDATE_BOOLEAN);

        if (! in_array($aud, $allowedAudiences, true)) {
            return ApiResponse::error('auth.invalid_audience', 'Google token audience mismatch.', 401);
        }
        if (! in_array($iss, ['accounts.google.com', 'https://accounts.google.com'], true)) {
            return ApiResponse::error('auth.invalid_issuer', 'Google token issuer mismatch.', 401);
        }
        if ($exp <= time() || $sub === '' || $email === '' || ! $emailVerified) {
            return ApiResponse::error('auth.unverified_email', 'Google account email must be verified and token unexpired.', 401);
        }

        if ($isStaffOrPlatform) {
            $query = User::query()
                ->whereRaw('LOWER(email) = ?', [$email])
                ->where('status', 'active');
            if ($scope === 'platform') {
                $query->where('kind', 'platform');
            }
            $user = $query->first();

            if (! $user) {
                return ApiResponse::error(
                    'auth.account_not_found',
                    $scope === 'platform'
                        ? 'No active platform administrator account matches this Google email.'
                        : 'No active store staff account matches this Google email. Ask your store owner to add you first.',
                    403,
                );
            }

            // Takeover protection: once bound to a google_sub, reject any different Google subject
            if (Schema::hasColumn('users', 'google_sub')) {
                if ($user->google_sub && $user->google_sub !== $sub) {
                    return ApiResponse::error('auth.google_mismatch', 'This account is linked to a different Google identity.', 403);
                }
                if (! $user->google_sub) {
                    DB::table('users')->where('id', $user->id)->update(['google_sub' => $sub]);
                }
            }

            // Delegate to LoginUser::loginVerified so 2FA, franchise-portal-only, suspended-store,
            // session regeneration, and branch selection policies are strictly enforced.
            $loginResponse = $login->loginVerified($user, (string) $request->ip(), remember: $remember);

            if ($loginResponse->getStatusCode() < 400 && Schema::hasTable('audit_logs')) {
                AuditLog::write(
                    $user->tenant_id ? (string) $user->tenant_id : null,
                    (string) $user->id,
                    'auth.google_login',
                    (string) $user->id,
                    ['scope' => $scope, 'ip' => $request->ip()],
                );
            }

            return $loginResponse;
        }

        // Storefront Customer Google Sign-In / One Tap (link/upsert customer + issue signed session token)
        $slug = trim((string) ($data['slug'] ?? $data['store_slug'] ?? ''));
        $store = $slug !== '' ? Store::resolvePublic($slug) : null;
        $customerId = null;
        $customerName = $displayName !== '' ? $displayName : explode('@', $email)[0];
        $customerPhone = null;
        $loyaltyPoints = 0;
        $hasGoogleSubCol = Schema::hasColumn('customers', 'google_sub');

        if ($store && Schema::hasTable('customers')) {
            $existing = DB::table('customers')
                ->where('tenant_id', $store->tenant_id)
                ->where(function ($q) use ($sub, $email, $hasGoogleSubCol): void {
                    if ($hasGoogleSubCol) {
                        $q->where('google_sub', $sub)->orWhereRaw('LOWER(email) = ?', [$email]);
                    } else {
                        $q->whereRaw('LOWER(email) = ?', [$email]);
                    }
                })
                ->first();

            if ($existing) {
                if ($hasGoogleSubCol && ! empty($existing->google_sub) && $existing->google_sub !== $sub) {
                    return ApiResponse::error('auth.google_mismatch', 'This customer email is already linked to another Google account.', 403);
                }
                $updates = ['updated_at' => now()];
                if ($hasGoogleSubCol && empty($existing->google_sub)) {
                    $updates['google_sub'] = $sub;
                }
                if (empty($existing->email)) {
                    $updates['email'] = $email;
                }
                DB::table('customers')->where('id', $existing->id)->update($updates);
                $customerId = (string) $existing->id;
                $customerName = (string) ($existing->name ?: $customerName);
                $customerPhone = $existing->phone_e164 ? (string) $existing->phone_e164 : null;
                $loyaltyPoints = (int) ($existing->loyalty_points ?? 0);
            } else {
                $customerId = (string) Str::uuid7();
                $insert = [
                    'id' => $customerId,
                    'tenant_id' => $store->tenant_id,
                    'name' => $customerName,
                    'email' => $email,
                    'phone_e164' => null,
                    'loyalty_points' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasGoogleSubCol) {
                    $insert['google_sub'] = $sub;
                }
                DB::table('customers')->insert($insert);
            }
        }

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $customerRow = ($store && $customerId)
            ? DB::table('customers')->where('id', $customerId)->first()
            : null;
        if ($store && $customerRow && ! empty($customerRow->phone_e164)) {
            $customerAuth->linkGuestOrdersToCustomer((string) $store->tenant_id, $customerRow);
        }

        if ($store && $customerId) {
            $customerSessionToken = $customerAuth->issueSession(
                (string) $store->tenant_id,
                (string) $store->id,
                $customerId,
                'google',
                $request
            );
            $addresses = $customerAuth->listAddresses((string) $store->tenant_id, $customerId);
        } else {
            $expTs = now()->addHours(24)->timestamp;
            $sigPayload = "google:{$sub}|global|{$email}|{$expTs}";
            $customerSessionToken = base64_encode($sigPayload.'|'.hash_hmac('sha256', $sigPayload, (string) config('app.key')));
            $addresses = [];
        }

        $secureCookie = $request->isSecure() || app()->environment('production');

        return ApiResponse::ok([
            'verified' => true,
            'customer_id' => $customerId,
            'email' => $email,
            'sub' => $sub,
            'name' => $customerName,
            'customer_name' => $customerName,
            'phone' => $customerPhone,
            'loyalty_points' => $loyaltyPoints,
            'customer' => $customerRow ? $customerAuth->sanitizeCustomer($customerRow) : null,
            'addresses' => $addresses,
            'store_slug' => $store?->public_slug ?: ($slug !== '' ? $slug : null),
            'customer_session_token' => $customerSessionToken,
            'session_expires_at' => now()->addDays(StorefrontCustomerAuthService::SESSION_TTL_DAYS)->toIso8601String(),
        ])->cookie(
            StorefrontCustomerAuthService::COOKIE_NAME,
            $customerSessionToken,
            StorefrontCustomerAuthService::SESSION_TTL_DAYS * 1440,
            '/',
            null,
            $secureCookie,
            true,
            false,
            'Lax'
        );
    }
}
