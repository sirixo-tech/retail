<?php

declare(strict_types=1);

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Identity\Support\Totp;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Notifications\PlatformMailer;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\PlanPrice;
use App\Modules\Pos\Models\TerminalDevice;
use App\Modules\Pos\Support\TerminalHealthService;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BrandConfig;
use App\Support\BusinessFeatures;
use App\Support\BusinessModules;
use App\Support\ErrorCode;
use App\Support\IsoTime;
use App\Support\PhoneNumber;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use App\Support\TenantSettings;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\Response;

/**
 * Production POS Native/Desktop/Web App Controller:
 *  - Direct Staff Sanctum Login (`POST /api/v1/public/pos/token-login`)
 *  - Fast Cashier PIN Quick-Switch (`POST /api/v1/pos/staff-pin-login`)
 *  - Single-Call POS Bootstrap (`GET /api/v1/stores/{store}/pos-bootstrap`)
 *  - Real-Time Sync Pulse (`GET /api/v1/stores/{store}/pos-sync-pulse`)
 *  - Live POS Coupon Validation (`POST /api/v1/stores/{store}/pos/coupons/validate`)
 */
class PosAppController
{
    public function __construct(
        private PermissionResolver $permissions,
        private TenantContext $tenantContext,
    ) {}

    /**
     * POST /api/v1/public/pos/token-login
     * Direct stateless staff sign-in for native Flutter POS (Android/iOS/macOS/Windows/Linux/Web)
     * when the cashier wants to log in directly without pairing a counter terminal first.
     */
    public function tokenLogin(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['email_password']) {
            return ApiResponse::error('auth.method_disabled', 'Email sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'identifier' => ['required_without:email', 'nullable', 'string', 'max:180'],
            'email' => ['required_without:identifier', 'nullable', 'string', 'max:180'],
            'password' => ['required', 'string', 'max:128'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'store_id' => ['nullable', 'uuid'],
            'totp_code' => ['nullable', 'string', 'max:12'],
        ]);

        $rawId = trim((string) ($data['identifier'] ?? $data['email'] ?? ''));
        $throttleKey = 'pos_token_login:'.strtolower($rawId).':'.(string) $request->ip();
        if (RateLimiter::tooManyAttempts($throttleKey, 8)) {
            $sec = RateLimiter::availableIn($throttleKey);

            return ApiResponse::error('auth.locked', "Too many login attempts. Try again in {$sec} seconds.", 429);
        }

        return $this->tenantContext->withoutTenantScope(function () use ($rawId, $data, $throttleKey) {
            $user = null;
            if (str_contains($rawId, '@')) {
                $user = User::query()->whereRaw('LOWER(email) = ?', [strtolower($rawId)])->first();
            } else {
                $user = $this->findStaffUserByPhone($rawId);
                if (! $user) {
                    $user = User::query()->whereRaw('LOWER(email) = ?', [strtolower($rawId)])->first();
                }
            }

            if (! $user || ! Hash::check((string) $data['password'], (string) $user->password)) {
                RateLimiter::hit($throttleKey, 900);

                return ApiResponse::error('auth.invalid_credentials', 'Invalid email/phone or password.', 401);
            }

            // SEC-07: Enforce tenant auth policy for password login before issuing a token
            $primaryTenantId = DB::table('staff_profiles')
                ->where('user_id', $user->id)
                ->where('status', 'active')
                ->value('tenant_id');
            if ($primaryTenantId) {
                $policy = TenantSettings::forTenant((string) $primaryTenantId)['auth_policy'] ?? [];
                if (($policy['staff_email_password'] ?? true) === false) {
                    return ApiResponse::error('auth.method_disabled', 'Password sign-in is disabled by your store security policy.', 403);
                }
            }

            RateLimiter::clear($throttleKey);

            $deviceName = trim((string) ($data['device_name'] ?? 'SelfX POS App'));

            return $this->issueStaffLoginResponse(
                $user,
                ! empty($data['store_id']) ? (string) $data['store_id'] : null,
                $deviceName,
                'pos-direct',
                'pos.token_login',
                [],
                200,
                isset($data['totp_code']) ? trim((string) $data['totp_code']) : null,
            );
        });
    }

    /**
     * POST /api/v1/public/pos/register-tenant
     * Self-signup store registration directly from SelfX POS native/mobile/desktop apps.
     */
    public function registerTenant(Request $request): JsonResponse
    {
        if ((PlatformConfig::all()['general']['allow_self_registration'] ?? true) === false) {
            return ApiResponse::error('auth.method_disabled', 'New store registration is turned off.', 403);
        }

        $data = $request->validate([
            'business_name' => ['required', 'string', 'max:160'],
            'slug' => ['nullable', 'string', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', 'max:40'],
            'owner_name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180'],
            'phone' => ['nullable', 'string', 'max:20'],
            'password' => ['required', 'string', 'min:8', 'max:128'],
            'store_type' => ['nullable', 'string', 'max:60'],
            'otp' => ['nullable', 'string', 'max:20'],
            'seed_demo' => ['nullable', 'boolean'],
            'device_name' => ['nullable', 'string', 'max:120'],
        ]);

        if (! empty($data['otp']) && ! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile sign-in is turned off by the platform.', 403);
        }

        return $this->tenantContext->withoutTenantScope(function () use ($data) {
            $normalizedPhone = null;
            if (! empty($data['phone'])) {
                $digits = PhoneNumber::digits((string) $data['phone']);
                if (strlen($digits) === 10) {
                    $normalizedPhone = PhoneNumber::e164($digits);
                } else {
                    $normalizedPhone = trim((string) $data['phone']);
                }
            }

            if (! empty($data['otp'])) {
                $phoneDigits = PhoneNumber::digits((string) ($data['phone'] ?? ''));
                if (strlen($phoneDigits) !== 10) {
                    return ApiResponse::error('validation.failed', 'Enter a valid 10-digit mobile number for OTP verification.', 422);
                }

                $otpRow = DB::table('phone_otps')
                    ->where('phone', $phoneDigits)
                    ->where('purpose', 'register')
                    ->whereNull('verified_at')
                    ->where('expires_at', '>', now())
                    ->orderByDesc('created_at')
                    ->first();

                if (! $otpRow || (int) ($otpRow->attempts ?? 0) >= 5) {
                    return ApiResponse::error('auth.invalid_code', 'That mobile code is not valid or has expired.', 422);
                }
                $expected = hash_hmac('sha256', trim((string) $data['otp']), (string) config('app.key'));
                if (! hash_equals((string) $otpRow->code_hash, $expected)) {
                    DB::table('phone_otps')->where('id', $otpRow->id)->increment('attempts');

                    return ApiResponse::error('auth.invalid_code', 'That mobile code is not valid.', 422);
                }
                DB::table('phone_otps')->where('id', $otpRow->id)->update(['verified_at' => now()]);
                $normalizedPhone = PhoneNumber::e164($phoneDigits);
            }

            $businessName = trim((string) $data['business_name']);
            $slug = ! empty($data['slug'])
                ? strtolower(trim((string) $data['slug']))
                : Str::slug($businessName);
            if ($slug === '') {
                $slug = 'store-'.strtolower(Str::random(6));
            }
            if (! empty($data['slug']) && BrandConfig::isReservedSubdomain($slug)) {
                return ApiResponse::error('validation.failed', 'That store subdomain is reserved. Please choose another.', 422);
            }
            $baseSlug = $slug;
            $suffix = 1;
            while (
                Tenant::query()->where('slug', $slug)->exists()
                || DB::table('reserved_slugs')->where('slug', $slug)->exists()
                || BrandConfig::isReservedSubdomain($slug)
            ) {
                $slug = $baseSlug.'-'.(++$suffix);
            }

            // Pick starter plan (or any public/available plan with an active monthly price)
            $starterPlan = Plan::query()
                ->where('code', 'starter')
                ->whereHas('prices', fn ($q) => $q->where('cycle', 'monthly')->where('active', true))
                ->first()
                ?? Plan::query()
                    ->where('is_public', true)
                    ->whereHas('prices', fn ($q) => $q->where('cycle', 'monthly')->where('active', true))
                    ->first()
                ?? Plan::query()
                    ->whereHas('prices', fn ($q) => $q->where('active', true))
                    ->first();

            $planCode = $starterPlan ? (string) $starterPlan->code : 'starter';
            $cycle = 'monthly';
            if ($starterPlan && ! PlanPrice::query()->where('plan_id', $starterPlan->id)->where('cycle', 'monthly')->where('active', true)->exists()) {
                $anyPrice = PlanPrice::query()->where('plan_id', $starterPlan->id)->where('active', true)->first();
                if ($anyPrice) {
                    $cycle = (string) $anyPrice->cycle;
                }
            }

            /** @var CreateTenant $createTenant */
            $createTenant = app(CreateTenant::class);
            $tenant = $createTenant->handle([
                'owner_name' => trim((string) $data['owner_name']),
                'email' => strtolower(trim((string) $data['email'])),
                'password' => (string) $data['password'],
                'business_name' => $businessName,
                'legal_name' => $businessName,
                'phone' => $normalizedPhone,
                'slug' => $slug,
                'kind' => 'single_store',
                'plan_code' => $planCode,
                'cycle' => $cycle,
            ], (string) Str::uuid());

            $ownerUserId = DB::table('staff_profiles')
                ->where('tenant_id', $tenant->id)
                ->orderBy('created_at')
                ->value('user_id');
            $ownerUser = $ownerUserId ? User::query()->find($ownerUserId) : null;
            if (! $ownerUser) {
                return ApiResponse::error('server.error', 'Store owner account could not be initialized.', 500);
            }

            // Self-signup user chose their own password -> do not force password change
            DB::table('users')->where('id', $ownerUser->id)->update([
                'must_change_password' => false,
                'phone_e164' => $normalizedPhone ?: $ownerUser->phone_e164,
                'updated_at' => now(),
            ]);
            $ownerUser->refresh();

            $primaryStore = Store::withoutGlobalScope(TenantScope::class)
                ->where('tenant_id', $tenant->id)
                ->orderByDesc('is_default')
                ->first();

            if ($primaryStore && ! empty($data['store_type'])) {
                $storeType = trim((string) $data['store_type']);
                $normalizedProfile = $this->normalizeOperatingProfile($storeType);
                $storeSettings = is_array($primaryStore->settings) ? $primaryStore->settings : [];
                $storeSettings['operating_profile'] = $storeType;
                $storeSettings['store_type'] = $storeType;
                $primaryStore->settings = $storeSettings;
                $primaryStore->save();
                $tenant->update(['operating_profile' => $normalizedProfile]);
            }

            $seededDemoCount = 0;
            if ($primaryStore && ! empty($data['seed_demo'])) {
                $seedSummary = $this->tenantContext->actingAsTenant((string) $tenant->id, function () use ($primaryStore): array {
                    return $this->seedDemoCatalogForStore($primaryStore);
                });
                $seededDemoCount = (int) ($seedSummary['seeded_demo_count'] ?? 0);
            }

            $signup = PlatformConfig::signup();
            $requireApproval = $signup['require_admin_approval'];
            $requireEmailVerify = $signup['require_email_verification'];
            $verificationSent = false;

            // Enforce Super Admin signup approval, email verification & admin alert identically to AuthController
            if ($requireApproval) {
                DB::table('tenants')->where('id', $tenant->id)->update([
                    'status' => 'pending_approval',
                    'updated_at' => now(),
                ]);
            }

            $consoleBaseUrl = UrlResolver::consoleUrl('', (string) $tenant->id);
            $adminBaseUrl = UrlResolver::adminUrl();

            if ($requireEmailVerify) {
                if (Schema::hasColumn('users', 'email_verified_at')) {
                    DB::table('users')->where('id', $ownerUser->id)->update([
                        'email_verified_at' => null,
                        'updated_at' => now(),
                    ]);
                }
                $verifyToken = Str::random(48);
                Cache::put('store_email_verify:'.$verifyToken, (string) $ownerUser->id, now()->addDays(3));
                Cache::put("signup_needs_verify:{$ownerUser->id}", true, now()->addDays(14));
                try {
                    $mailer = app(PlatformMailer::class);
                    if ($mailer->applyConfig()) {
                        $link = $consoleBaseUrl.'/login?verify='.$verifyToken;
                        Mail::raw(
                            "Confirm {$data['email']} before signing in to {$businessName}.\n\n{$link}\n\nThis link expires in 3 days.",
                            function ($message) use ($data, $businessName): void {
                                $message->to($data['email'])->subject("Confirm your email for {$businessName}");
                            },
                        );
                        $verificationSent = true;
                    }
                } catch (\Throwable) {
                    $verificationSent = false;
                }
            } elseif (Schema::hasColumn('users', 'email_verified_at')) {
                DB::table('users')->where('id', $ownerUser->id)->update([
                    'email_verified_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            try {
                $mailer = app(PlatformMailer::class);
                $consoleUrl = $consoleBaseUrl.'/login';
                $adminTenantUrl = $adminBaseUrl.'/tenants';

                if (! empty($data['email'])) {
                    $mailer->sendTemplate(
                        'tenant_welcome',
                        (string) $data['email'],
                        [
                            'owner_name' => trim((string) $data['owner_name']),
                            'owner_email' => (string) $data['email'],
                            'tenant_name' => $businessName,
                            'console_url' => $consoleUrl,
                            'platform_name' => 'SelfX Retail Cloud',
                            'action_label' => 'Open Retail Console',
                            'action_url' => $consoleUrl,
                        ],
                        (string) $tenant->id,
                        (string) $tenant->id,
                    );
                }

                if ($signup['email_admin_on_signup']) {
                    $companyEmail = $mailer->getCompanyNotificationEmail();
                    if ($companyEmail) {
                        $mailer->sendTemplate(
                            'company_merchant_registered',
                            $companyEmail,
                            [
                                'tenant_name' => $businessName,
                                'owner_name' => trim((string) $data['owner_name']),
                                'owner_email' => (string) $data['email'],
                                'owner_phone' => $normalizedPhone ?? 'N/A',
                                'plan_name' => ucfirst($planCode),
                                'registered_at' => now()->format('d M Y, h:i A'),
                                'admin_tenant_url' => $adminTenantUrl,
                                'action_label' => 'View in Super Admin',
                                'action_url' => $adminTenantUrl,
                            ],
                            (string) $tenant->id,
                            (string) $tenant->id,
                        );
                    }
                }
            } catch (\Throwable) {
                // Non-blocking notification dispatch
            }

            if ($requireApproval || $requireEmailVerify) {
                if ($requireEmailVerify && $requireApproval) {
                    $message = $verificationSent
                        ? 'Store created. Confirm your email, then wait for platform approval before you can sign in.'
                        : 'Store created. Email confirmation is required, but the verification message could not be sent. Ask the platform admin to check mail settings.';
                } elseif ($requireEmailVerify) {
                    $message = $verificationSent
                        ? 'Store created. Confirm the email we sent before you can sign in.'
                        : 'Store created, but the verification email could not be sent. Ask the platform admin to check mail settings.';
                } else {
                    $message = 'Store created. A platform admin must approve it before you can sign in.';
                }

                return ApiResponse::ok([
                    'pending_approval' => $requireApproval,
                    'approval_required' => $requireApproval,
                    'requires_email_verification' => $requireEmailVerify,
                    'verification_required' => $requireEmailVerify,
                    'verification_sent' => $verificationSent,
                    'seeded_demo_count' => $seededDemoCount,
                    'message' => $message,
                    'tenant' => [
                        'id' => (string) $tenant->id,
                        'name' => (string) $tenant->name,
                        'slug' => (string) $tenant->slug,
                        'status' => $requireApproval ? 'pending_approval' : (string) $tenant->status,
                    ],
                    'user' => [
                        'id' => (string) $ownerUser->id,
                        'name' => (string) $ownerUser->name,
                        'email' => (string) $ownerUser->email,
                    ],
                ], 201);
            }

            $deviceName = trim((string) ($data['device_name'] ?? 'SelfX POS App'));

            return $this->issueStaffLoginResponse(
                $ownerUser,
                $primaryStore ? (string) $primaryStore->id : null,
                $deviceName,
                'pos-app',
                'pos.register_tenant',
                ['seeded_demo_count' => $seededDemoCount],
                201,
                null,
                true,
            );
        });
    }

    /**
     * POST /api/v1/public/pos/phone/request
     * Request a 6-digit SMS OTP for POS/Kiosk staff login or self-registration.
     */
    public function requestPhoneOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'phone' => ['required', 'string', 'max:20'],
            'purpose' => ['required', 'in:staff,register'],
        ]);
        if ($data['purpose'] === 'register' && (PlatformConfig::all()['general']['allow_self_registration'] ?? true) === false) {
            return ApiResponse::error('auth.method_disabled', 'New store registration is turned off.', 403);
        }

        $phone = PhoneNumber::digits((string) $data['phone']);
        if (strlen($phone) !== 10) {
            return ApiResponse::error('validation.failed', 'Enter a 10-digit mobile number.', 422);
        }

        if (RateLimiter::tooManyAttempts('phone-otp:'.$phone, 5)) {
            return ApiResponse::error('auth.locked', 'Too many codes were requested. Wait a few minutes.', 423);
        }
        RateLimiter::hit('phone-otp:'.$phone, 600);

        return $this->tenantContext->withoutTenantScope(function () use ($phone, $data) {
            $user = $data['purpose'] === 'staff' ? $this->findStaffUserByPhone($phone) : null;
            if ($data['purpose'] === 'staff' && ! $user) {
                return ApiResponse::ok([
                    'status' => 'sent',
                    'message' => 'If an account matches this number, a verification code has been sent.',
                ]);
            }

            $tenantId = null;
            if ($data['purpose'] === 'staff' && $user) {
                $tenantId = DB::table('staff_profiles')
                    ->where('user_id', $user->id)
                    ->where('status', 'active')
                    ->value('tenant_id');
                if ($tenantId) {
                    $policy = TenantSettings::forTenant((string) $tenantId)['auth_policy'] ?? [];
                    if (($policy['staff_phone_otp'] ?? true) === false) {
                        return ApiResponse::error('auth.method_disabled', 'Phone OTP sign-in is disabled by your store security policy.', 403);
                    }
                }
            }

            $gateway = app(SmsGateway::class);
            $active = $gateway->active();
            if ($active && $active['key'] === 'firebase' && $gateway->credentialsReady('firebase', $active['config'])) {
                return ApiResponse::ok([
                    'status' => 'firebase',
                    'firebase' => $gateway->publicFirebase(),
                ]);
            }

            $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
            DB::table('phone_otps')->insert([
                'id' => (string) Str::uuid7(),
                'phone' => $phone,
                'purpose' => $data['purpose'],
                'tenant_id' => $tenantId ? (string) $tenantId : null,
                'code_hash' => hash_hmac('sha256', $code, (string) config('app.key')),
                'attempts' => 0,
                'expires_at' => now()->addMinutes(10),
                'created_at' => now(),
            ]);

            $sent = $gateway->send($phone, 'Your SelfX sign-in code is '.$code.'. It expires in 10 minutes.');
            $payload = ['status' => $sent['status']];
            if (app()->environment('local', 'testing') && in_array($sent['status'], ['not_configured', 'logged'], true)) {
                $payload['code'] = $code;
            }
            if ($sent['status'] === 'failed') {
                return ApiResponse::error('sms.failed', $sent['detail'], 502);
            }

            return ApiResponse::ok($payload);
        });
    }

    /**
     * POST /api/v1/public/pos/phone/verify
     * Verify 6-digit SMS OTP. For `purpose=register` returns `{ verified: true }`.
     * For `purpose=staff` mints a 90-day Sanctum token and returns the full POS/Kiosk staff login payload.
     */
    public function verifyPhoneOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'phone' => ['required', 'string', 'max:20'],
            'code' => ['required', 'digits:6'],
            'purpose' => ['required', 'in:staff,register'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'store_id' => ['nullable', 'uuid'],
            'totp_code' => ['nullable', 'string', 'max:12'],
        ]);

        $phone = PhoneNumber::digits((string) $data['phone']);
        if (strlen($phone) !== 10) {
            return ApiResponse::error('validation.failed', 'Enter a 10-digit mobile number.', 422);
        }

        return $this->tenantContext->withoutTenantScope(function () use ($phone, $data) {
            $row = DB::table('phone_otps')
                ->where('phone', $phone)
                ->where('purpose', $data['purpose'])
                ->whereNull('verified_at')
                ->orderByDesc('created_at')
                ->first();

            if (! $row || now()->greaterThan($row->expires_at) || (int) $row->attempts >= 5) {
                return ApiResponse::error('auth.invalid_code', 'That code is not valid or has expired.', 422);
            }

            $expected = hash_hmac('sha256', (string) $data['code'], (string) config('app.key'));
            if (! hash_equals((string) $row->code_hash, $expected)) {
                DB::table('phone_otps')->where('id', $row->id)->increment('attempts');

                return ApiResponse::error('auth.invalid_code', 'That code is not valid.', 422);
            }

            // Burn OTP immediately on match
            DB::table('phone_otps')->where('id', $row->id)->update(['verified_at' => now()]);

            if ($data['purpose'] === 'register') {
                return ApiResponse::ok(['verified' => true]);
            }

            $user = $this->findStaffUserByPhone($phone);
            if (! $user) {
                return ApiResponse::error('auth.invalid_credentials', 'No active staff account uses that mobile number.', 404);
            }

            $tenantId = DB::table('staff_profiles')
                ->where('user_id', $user->id)
                ->where('status', 'active')
                ->value('tenant_id');
            if ($tenantId) {
                $policy = TenantSettings::forTenant((string) $tenantId)['auth_policy'] ?? [];
                if (($policy['staff_phone_otp'] ?? true) === false) {
                    return ApiResponse::error('auth.method_disabled', 'Phone OTP sign-in is disabled by your store security policy.', 403);
                }
            }

            $deviceName = trim((string) ($data['device_name'] ?? 'SelfX POS App'));

            return $this->issueStaffLoginResponse(
                $user,
                ! empty($data['store_id']) ? (string) $data['store_id'] : null,
                $deviceName,
                'pos-otp',
                'pos.phone_otp_login',
                [],
                200,
                isset($data['totp_code']) ? trim((string) $data['totp_code']) : null,
            );
        });
    }

    /**
     * POST /api/v1/stores/{store}/demo-seed
     * Idempotently seed 2 retail categories + 6 sample retail products (including 1 multi-variant product)
     * with realistic selling price, MRP, and opening stock so newly registered stores can test POS in 1 tap.
     */
    public function seedDemoCatalog(Request $request, string $storeId): JsonResponse
    {
        $store = $this->resolveStore($request, $storeId);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        // SEC-38 / ARCH-011: Restrict demo catalog seeding outside local/staging/testing to owners with settings.manage on an empty store
        if (! app()->environment(['local', 'staging', 'testing'])) {
            $actor = $request->user();
            if ($actor instanceof TerminalDevice) {
                return ApiResponse::error(
                    'permission.denied',
                    'Demo catalog seeding is only available for an empty store by the store owner.',
                    403,
                );
            }
            $tenantId = (string) $store->tenant_id;
            $role = $actor ? $this->permissions->roleForUser((string) $actor->id, $tenantId) : null;
            $canManageSettings = $actor && $this->permissions->hasAny((string) $actor->id, $tenantId, ['settings.manage'], (string) $store->id);
            $existingItemsCount = DB::table('store_items')
                ->where('store_id', $store->id)
                ->whereNull('deleted_at')
                ->count();
            if ($role !== 'owner' || ! $canManageSettings || $existingItemsCount > 0) {
                return ApiResponse::error(
                    'permission.denied',
                    'Demo catalog seeding is only available for an empty store by the store owner.',
                    403,
                );
            }
        }

        $result = $this->seedDemoCatalogForStore($store);

        return ApiResponse::ok($result, 201);
    }

    /**
     * POST /api/v1/pos/terminals/{terminal}/heartbeat
     * Persist live POS terminal telemetry (last_seen_at, app_version, platform, ip_address, printer_online).
     */
    public function terminalHeartbeat(Request $request, string $terminalId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $counter = DB::table('counters')
            ->where('id', $terminalId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        // SEC (F-35): Enforce self-terminal isolation for paired TerminalDevices & branch scope for human staff
        $actor = $request->user();
        if ($actor instanceof TerminalDevice) {
            if ((string) $actor->id !== (string) $counter->id) {
                return ApiResponse::error(
                    'permission.device_scope_denied',
                    'A paired terminal device can only send heartbeats for itself.',
                    403,
                );
            }
        } elseif ($denied = $this->permissions->assertStoreAllowed($request, (string) $counter->store_id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'app_version' => ['nullable', 'string', 'max:40'],
            'platform' => ['nullable', 'string', 'max:32'],
            'printer_online' => ['nullable', 'boolean'],
            'device_name' => ['nullable', 'string', 'max:120'],
        ]);

        $wasOffline = TerminalHealthService::shouldLogHeartbeatOnline(
            isset($counter->last_seen_at) ? (string) $counter->last_seen_at : null
        );

        $now = now();
        $updates = ['updated_at' => $now];
        if (Schema::hasColumn('counters', 'last_seen_at')) {
            $updates['last_seen_at'] = $now;
        }
        if (Schema::hasColumn('counters', 'ip_address')) {
            $updates['ip_address'] = $request->ip();
        }
        if (! empty($data['app_version']) && Schema::hasColumn('counters', 'app_version')) {
            $updates['app_version'] = trim((string) $data['app_version']);
        }
        if (! empty($data['platform']) && Schema::hasColumn('counters', 'platform')) {
            $updates['platform'] = trim((string) $data['platform']);
        }
        if (array_key_exists('printer_online', $data) && $data['printer_online'] !== null && Schema::hasColumn('counters', 'printer_online')) {
            $updates['printer_online'] = (bool) $data['printer_online'];
        }
        if (! empty($data['device_name'])) {
            $updates['device_name'] = trim((string) $data['device_name']);
        }

        DB::table('counters')->where('id', $counter->id)->update($updates);

        if ($wasOffline) {
            TerminalHealthService::recordEvent([
                'tenant_id' => $tenantId,
                'store_id' => (string) $counter->store_id,
                'terminal_type' => ($counter->kind ?? 'pos') === 'kiosk' ? 'kiosk' : 'pos',
                'terminal_id' => (string) $counter->id,
                'event' => 'heartbeat_online',
                'initiated_by' => 'app',
                'actor_name' => $request->user()?->name,
                'device_name' => ! empty($data['device_name']) ? trim((string) $data['device_name']) : ($counter->device_name ?? null),
                'platform' => $data['platform'] ?? ($counter->platform ?? null),
                'app_version' => $data['app_version'] ?? ($counter->app_version ?? null),
                'ip_address' => $request->ip(),
            ]);
        }

        return ApiResponse::ok([
            'ok' => true,
            'terminal_id' => (string) $counter->id,
            'health_status' => 'online',
            'has_pin' => ! empty($counter->pin_hash),
            'auto_lock_enabled' => (bool) ($counter->auto_lock_enabled ?? false),
            'auto_lock_minutes' => max(1, min(120, (int) ($counter->auto_lock_minutes ?? 5))),
            'last_seen_at' => $now->toIso8601String(),
            'server_time' => $now->toIso8601String(),
        ]);
    }

    /**
     * GET /api/v1/pos/terminals/{terminal}/security
     * Return canonical terminal security config (auto-lock & PIN status) synced with Web Console.
     */
    public function getTerminalSecurity(Request $request, string $terminalId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $counter = DB::table('counters')
            ->where('id', $terminalId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $actor = $request->user();
        if ($actor instanceof TerminalDevice) {
            if ((string) $actor->id !== (string) $counter->id) {
                return ApiResponse::error(
                    'permission.device_scope_denied',
                    'A paired terminal device can only read its own security configuration.',
                    403,
                );
            }
        } elseif ($denied = $this->permissions->assertStoreAllowed($request, (string) $counter->store_id, $tenantId)) {
            return $denied;
        }

        $storeSettingsRaw = DB::table('stores')
            ->where('id', $counter->store_id)
            ->where('tenant_id', $tenantId)
            ->value('settings');
        $storeSettings = is_string($storeSettingsRaw)
            ? (json_decode($storeSettingsRaw, true) ?: [])
            : (is_array($storeSettingsRaw) ? $storeSettingsRaw : []);
        $hasSupervisorPin = ! empty($storeSettings['pos']['supervisor_pin_hash']);

        return ApiResponse::ok([
            'id' => (string) $counter->id,
            'terminal_id' => (string) $counter->id,
            'store_id' => (string) $counter->store_id,
            'name' => (string) $counter->name,
            'code' => (string) $counter->code,
            'kind' => (string) ($counter->kind ?? 'pos'),
            'has_pin' => ! empty($counter->pin_hash),
            'has_supervisor_pin' => $hasSupervisorPin,
            'auto_lock_enabled' => (bool) ($counter->auto_lock_enabled ?? false),
            'auto_lock_minutes' => max(1, min(120, (int) ($counter->auto_lock_minutes ?? 5))),
        ]);
    }

    /**
     * PATCH /api/v1/pos/terminals/{terminal}/security
     * Atomically update terminal auto-lock policy and 4-digit PIN (or clear_pin) from paired POS App
     * or authorized store staff, syncing immediately with Web Console `/pos-terminals`.
     */
    public function updateTerminalSecurity(Request $request, string $terminalId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $counter = DB::table('counters')
            ->where('id', $terminalId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $actor = $request->user();
        $isTerminalDevice = $actor instanceof TerminalDevice;
        if ($isTerminalDevice) {
            if ((string) $actor->id !== (string) $counter->id) {
                return ApiResponse::error(
                    'permission.device_scope_denied',
                    'A paired terminal device can only update its own security configuration.',
                    403,
                );
            }
        } elseif ($denied = $this->permissions->assertStoreAllowed($request, (string) $counter->store_id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'auto_lock_enabled' => ['sometimes', 'boolean'],
            'auto_lock_minutes' => ['sometimes', 'integer', 'min:1', 'max:120'],
            'pin' => ['sometimes', 'nullable', 'string', 'regex:/^\d{4}$/'],
            'current_pin' => ['sometimes', 'nullable', 'string', 'regex:/^\d{4}$/'],
            'clear_pin' => ['sometimes', 'boolean'],
        ]);

        // CRIT-04: Enforce per-terminal/IP failed-PIN rate limit (5 attempts / 15 min -> 423 Locked)
        $throttleKey = 'terminal_pin:'.$counter->id.':'.(string) $request->ip();
        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $seconds = RateLimiter::availableIn($throttleKey);

            return ApiResponse::error(
                'auth.locked',
                "Too many failed PIN attempts. Try again in {$seconds} seconds.",
                423,
            );
        }

        $storeSettingsRaw = DB::table('stores')
            ->where('id', $counter->store_id)
            ->where('tenant_id', $tenantId)
            ->value('settings');
        $storeSettings = is_string($storeSettingsRaw)
            ? (json_decode($storeSettingsRaw, true) ?: [])
            : (is_array($storeSettingsRaw) ? $storeSettingsRaw : []);
        $terminalPinHash = trim((string) ($counter->pin_hash ?? ''));
        $storeSupervisorPinHash = trim((string) ($storeSettings['pos']['supervisor_pin_hash'] ?? ''));
        $hasConfiguredPin = $terminalPinHash !== '' || $storeSupervisorPinHash !== '';

        $wantsPinMutation = ! empty($data['clear_pin'])
            || (isset($data['pin']) && $data['pin'] !== null && trim((string) $data['pin']) !== '');
        $wantsAutoLockMutation = array_key_exists('auto_lock_enabled', $data)
            || array_key_exists('auto_lock_minutes', $data);
        $wantsSecurityMutation = $wantsPinMutation || $wantsAutoLockMutation;

        $verifyCurrentPin = static function (string $candidate) use ($terminalPinHash, $storeSupervisorPinHash): bool {
            if ($terminalPinHash !== '' && Hash::check($candidate, $terminalPinHash)) {
                return true;
            }
            if ($storeSupervisorPinHash !== '' && Hash::check($candidate, $storeSupervisorPinHash)) {
                return true;
            }

            return false;
        };

        if ($hasConfiguredPin && $wantsSecurityMutation) {
            $currentPin = trim((string) ($data['current_pin'] ?? ''));
            if ($currentPin === '') {
                return ApiResponse::error(
                    'auth.pin_required',
                    'Current terminal or supervisor PIN is required to modify terminal security settings.',
                    401,
                );
            }
            if (! $verifyCurrentPin($currentPin)) {
                RateLimiter::hit($throttleKey, 900);

                return ApiResponse::error('auth.invalid_pin', 'Current terminal PIN is incorrect.', 401);
            }
            RateLimiter::clear($throttleKey);
        } elseif (! empty($data['current_pin']) && $hasConfiguredPin) {
            if (! $verifyCurrentPin((string) $data['current_pin'])) {
                RateLimiter::hit($throttleKey, 900);

                return ApiResponse::error('auth.invalid_pin', 'Current terminal PIN is incorrect.', 401);
            }
            RateLimiter::clear($throttleKey);
        }

        $now = now();
        $pinAction = null;

        $updated = DB::transaction(function () use ($counter, $data, $now, &$pinAction) {
            $locked = DB::table('counters')
                ->where('id', $counter->id)
                ->where('tenant_id', $counter->tenant_id)
                ->lockForUpdate()
                ->first();

            $updates = ['updated_at' => $now];
            if (array_key_exists('auto_lock_enabled', $data) && Schema::hasColumn('counters', 'auto_lock_enabled')) {
                $updates['auto_lock_enabled'] = (bool) $data['auto_lock_enabled'];
            }
            if (array_key_exists('auto_lock_minutes', $data) && Schema::hasColumn('counters', 'auto_lock_minutes')) {
                $updates['auto_lock_minutes'] = max(1, min(120, (int) $data['auto_lock_minutes']));
            }
            if (! empty($data['clear_pin'])) {
                $updates['pin_hash'] = null;
                $pinAction = 'pin_cleared';
            } elseif (isset($data['pin']) && $data['pin'] !== null && trim((string) $data['pin']) !== '') {
                $updates['pin_hash'] = Hash::make(trim((string) $data['pin']));
                $pinAction = 'pin_updated';
            }

            DB::table('counters')->where('id', $locked->id)->update($updates);
            DB::table('stores')->where('id', $locked->store_id)->update(['updated_at' => $now]);

            return DB::table('counters')->where('id', $locked->id)->first();
        });

        if ($pinAction !== null) {
            TerminalHealthService::recordEvent([
                'tenant_id' => $tenantId,
                'store_id' => (string) $counter->store_id,
                'terminal_type' => ($counter->kind ?? 'pos') === 'kiosk' ? 'kiosk' : 'pos',
                'terminal_id' => (string) $counter->id,
                'event' => $pinAction,
                'initiated_by' => $isTerminalDevice ? 'app' : 'web',
                'actor_name' => $actor?->name,
                'device_name' => $counter->device_name ?? null,
                'ip_address' => $request->ip(),
                'reason' => $pinAction === 'pin_cleared'
                    ? 'Terminal PIN cleared via security settings'
                    : 'Terminal 4-digit PIN updated via security settings',
            ]);
        }

        return ApiResponse::ok([
            'id' => (string) $updated->id,
            'terminal_id' => (string) $updated->id,
            'store_id' => (string) $updated->store_id,
            'name' => (string) $updated->name,
            'code' => (string) $updated->code,
            'kind' => (string) ($updated->kind ?? 'pos'),
            'has_pin' => ! empty($updated->pin_hash),
            'has_supervisor_pin' => $storeSupervisorPinHash !== '',
            'auto_lock_enabled' => (bool) ($updated->auto_lock_enabled ?? false),
            'auto_lock_minutes' => max(1, min(120, (int) ($updated->auto_lock_minutes ?? 5))),
            'updated' => true,
        ]);
    }

    /**
     * POST /api/v1/pos/terminals/{terminal}/unpair-device
     * Device-initiated disconnect: clears pairing state, records disconnected_by='app', logs history,
     * and immediately revokes the current terminal Sanctum token.
     */
    public function unpairTerminalFromDevice(Request $request, string $terminalId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $counter = DB::table('counters')
            ->where('id', $terminalId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        // SEC (F-35): Enforce self-terminal isolation for paired TerminalDevices & branch scope for human staff
        $actor = $request->user();
        if ($actor instanceof TerminalDevice) {
            if ((string) $actor->id !== (string) $counter->id) {
                return ApiResponse::error(
                    'permission.device_scope_denied',
                    'A paired terminal device can only unpair itself.',
                    403,
                );
            }
        } elseif ($denied = $this->permissions->assertStoreAllowed($request, (string) $counter->store_id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'device_name' => ['nullable', 'string', 'max:120'],
            'reason' => ['nullable', 'string', 'max:255'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        $deviceName = trim((string) ($data['device_name'] ?? ''))
            ?: trim((string) ($counter->device_name ?? ''))
            ?: ($request->user()?->name ?: 'POS App');
        $now = now();

        $updates = [
            'paired_at' => null,
            'device_name' => null,
            'device_fingerprint' => null,
            'pairing_code' => null,
            'pairing_expires_at' => null,
            'updated_at' => $now,
        ];
        if (Schema::hasColumn('counters', 'device_token_hash')) {
            $updates['device_token_hash'] = null;
        }
        if (Schema::hasColumn('counters', 'disconnected_at')) {
            $updates['disconnected_at'] = $now;
            $updates['disconnected_by'] = 'app';
            $updates['disconnected_by_name'] = $deviceName;
        }

        DB::table('counters')->where('id', $counter->id)->update($updates);

        TerminalHealthService::recordEvent([
            'tenant_id' => $tenantId,
            'store_id' => (string) $counter->store_id,
            'terminal_type' => ($counter->kind ?? 'pos') === 'kiosk' ? 'kiosk' : 'pos',
            'terminal_id' => (string) $counter->id,
            'event' => 'unpaired',
            'initiated_by' => 'app',
            'actor_name' => $request->user()?->name ?: $deviceName,
            'device_name' => $deviceName,
            'platform' => $data['platform'] ?? ($counter->platform ?? null),
            'app_version' => $data['app_version'] ?? ($counter->app_version ?? null),
            'ip_address' => $request->ip(),
            'reason' => trim((string) ($data['reason'] ?? '')) ?: 'Disconnected from POS app',
        ]);

        // Revoke current terminal token + all TerminalDevice & legacy tokens scoped to this counter
        $currentToken = $request->attributes->get('sanctum_token');
        if ($currentToken instanceof PersonalAccessToken) {
            $currentToken->delete();
        }
        $terminalDevice = TerminalDevice::query()
            ->where('id', $counter->id)
            ->where('tenant_id', $tenantId)
            ->first();
        if ($terminalDevice) {
            $terminalDevice->revokeAllTokens();
        } elseif (Schema::hasTable('personal_access_tokens')) {
            DB::table('personal_access_tokens')
                ->where('abilities', 'like', '%"counter:'.$counter->id.'"%')
                ->orWhere('name', 'like', 'terminal:'.$counter->id.'%')
                ->orWhere('name', 'like', 'kiosk:'.$counter->id.'%')
                ->delete();
        }

        return ApiResponse::ok([
            'unpaired' => true,
            'terminal_id' => (string) $counter->id,
            'disconnected_by' => 'app',
            'disconnected_by_name' => $deviceName,
            'disconnected_at' => $now->toIso8601String(),
        ]);
    }

    /**
     * POST /api/v1/pos/staff-pin-login
     * Instant cashier PIN unlock / quick-switch on an authenticated POS device.
     */
    public function staffPinLogin(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        // R2-M02: Enforce tenant auth_policy.staff_pin_quick_switch (default true when unset)
        $tenantPolicy = TenantSettings::forTenant($tenantId)['auth_policy'] ?? [];
        if (($tenantPolicy['staff_pin_quick_switch'] ?? true) === false) {
            return ApiResponse::error(
                'auth.pin_quick_switch_disabled',
                'Cashier PIN quick-switch is disabled by your store security policy.',
                403
            );
        }

        $data = $request->validate([
            'pin' => ['required', 'digits:4'],
            'store_id' => ['nullable', 'uuid'],
            'terminal_id' => ['nullable', 'uuid'],
        ]);

        $storeId = (string) ($request->attributes->get('token_store_id')
            ?: ($data['store_id'] ?? '')
            ?: ($request->hasSession() ? ($request->session()->get('active_store_id') ?? '') : ''));
        $terminalId = (string) ($request->attributes->get('token_counter_id') ?: ($data['terminal_id'] ?? ''));

        if ($storeId !== '') {
            $storeSettingsRaw = DB::table('stores')
                ->where('id', $storeId)
                ->where('tenant_id', $tenantId)
                ->value('settings');
            $storeSettings = is_string($storeSettingsRaw)
                ? (json_decode($storeSettingsRaw, true) ?: [])
                : (is_array($storeSettingsRaw) ? $storeSettingsRaw : []);
            if (($storeSettings['auth_policy']['staff_pin_quick_switch'] ?? true) === false) {
                return ApiResponse::error(
                    'auth.pin_quick_switch_disabled',
                    'Cashier PIN quick-switch is disabled by your store security policy.',
                    403
                );
            }
        }

        $throttleKey = 'pos_staff_pin:'.$tenantId.':'.($storeId !== '' ? $storeId : 'any').':'.(string) $request->ip();
        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $sec = RateLimiter::availableIn($throttleKey);

            return ApiResponse::error('auth.locked', "Too many invalid PIN attempts. Try again in {$sec} seconds.", 423);
        }

        $profiles = DB::table('staff_profiles')
            ->join('users', 'users.id', '=', 'staff_profiles.user_id')
            ->where('staff_profiles.tenant_id', $tenantId)
            ->where('staff_profiles.status', 'active')
            ->where('users.status', 'active')
            ->where('users.kind', 'staff')
            ->whereNotNull('staff_profiles.pin_hash')
            ->where('staff_profiles.pin_hash', '!=', '')
            ->select(['staff_profiles.*'])
            ->get();

        $matchedProfile = null;
        foreach ($profiles as $profile) {
            if (! Hash::check((string) $data['pin'], (string) $profile->pin_hash)) {
                continue;
            }
            // SEC-07: Scope PIN login strictly to staff allowed on the terminal's store_id
            if ($storeId !== '') {
                $assigned = $this->permissions->assignedStoreIds((string) $profile->user_id, $tenantId, false);
                if ($assigned !== null && ! in_array($storeId, $assigned, true)) {
                    continue;
                }
            }
            $matchedProfile = $profile;
            break;
        }

        if (! $matchedProfile) {
            RateLimiter::hit($throttleKey, 900);

            return ApiResponse::error('auth.invalid_pin', 'Invalid cashier PIN.', 401);
        }

        RateLimiter::clear($throttleKey);

        $staffUser = User::query()->where('id', $matchedProfile->user_id)->where('status', 'active')->first();
        if (! $staffUser) {
            return ApiResponse::error('auth.forbidden', 'Staff user is inactive.', 403);
        }

        $role = $this->permissions->roleForUser((string) $staffUser->id, $tenantId) ?? 'staff';
        $perms = $this->permissions->permissionsForUser((string) $staffUser->id, $tenantId, $storeId !== '' ? $storeId : null);
        $isOwner = $role === 'owner' || in_array('*', $perms, true);

        // Require at least one POS/store-ops permission for non-owners to quick-switch on POS terminal
        $posEntryAbilities = [
            'pos.sell',
            'pos.shift',
            'pos.returns',
            'pos.void',
            'pos.discount',
            'pos.print',
            'orders.view',
            'customers.view',
            'catalog.view',
            'inventory.view',
            'inventory.adjust',
            'reports.view',
        ];
        if (! $isOwner && array_intersect($perms, $posEntryAbilities) === []) {
            return ApiResponse::error('permission.denied', 'This staff account does not have POS permissions.', 403);
        }

        // Preserve role-gated permissions on PIN quick-switch (matching issueStaffLoginResponse)
        // so Owners/Managers/Inventory staff keep full access to Reports V2 & Inventory APIs,
        // while Cashiers retain strictly their Cashier role permissions and short-lived 12h expiry!
        $baseAbilities = $isOwner
            ? ['*']
            : array_values(array_unique(array_merge($perms, ['device:pos_terminal'])));

        $abilities = array_values(array_unique(array_merge(
            $baseAbilities,
            ['tenant:'.$tenantId],
            (! $isOwner && $storeId !== '') ? ['store:'.$storeId] : [],
            $terminalId !== '' ? ['counter:'.$terminalId, 'terminal:'.$terminalId] : [],
        )));

        $tokenName = $terminalId !== '' ? "terminal:{$terminalId}:staff:{$staffUser->id}" : "pos-staff:{$staffUser->id}";
        $pinExpiresAt = now()->addHours(12);
        $newToken = $staffUser->createToken($tokenName, $abilities, $pinExpiresAt);

        return ApiResponse::ok([
            'token' => $newToken->plainTextToken,
            'expires_at' => IsoTime::toIso($pinExpiresAt),
            'user' => [
                'id' => (string) $staffUser->id,
                'name' => (string) $staffUser->name,
                'email' => (string) $staffUser->email,
                'role' => $role,
                'is_owner' => $isOwner,
                'permissions' => $perms,
            ],
        ]);
    }

    /**
     * GET /api/v1/stores/{store}/pos-bootstrap
     * Single-call bootstrap payload for Flutter POS & Web POS synchronization.
     */
    public function bootstrap(Request $request, string $storeId): JsonResponse
    {
        $store = $this->resolveStore($request, $storeId);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $tenant = DB::table('tenants')->where('id', $store->tenant_id)->first();
        $tenantSettings = is_string($tenant?->settings ?? null) ? (json_decode((string) $tenant->settings, true) ?: []) : (is_array($tenant?->settings) ? $tenant->settings : []);
        $storeSettings = is_array($store->settings) ? $store->settings : [];

        $user = $request->user();
        $isTerminalDevice = $user instanceof TerminalDevice;
        $isImpersonating = ! $isTerminalDevice && $request->hasSession() && (bool) $request->session()->get('impersonator_id');
        if ($isTerminalDevice) {
            $role = $user->deviceKind() === 'kiosk' ? 'kiosk_terminal' : 'pos_terminal';
            $perms = $this->permissions->permissionsFor($user, (string) $store->tenant_id, (string) $store->id);
            $assignedStoreIds = $this->permissions->allowedStoreIds($user, (string) $store->tenant_id);
        } else {
            $role = $this->permissions->roleForUser((string) $user->id, (string) $store->tenant_id) ?? 'staff';
            $perms = $this->permissions->permissionsForUser((string) $user->id, (string) $store->tenant_id, (string) $store->id, $isImpersonating);
            $assignedStoreIds = $this->permissions->assignedStoreIds((string) $user->id, (string) $store->tenant_id, $isImpersonating);
        }

        $storesQuery = Store::query()
            ->where('tenant_id', $store->tenant_id)
            ->where('status', 'active')
            ->whereNull('deleted_at');

        if ($assignedStoreIds !== null) {
            $storesQuery->whereIn('id', $assignedStoreIds);
        } else {
            $storesQuery->where(fn ($q) => $q->whereNull('location_role')->orWhere('location_role', '!=', 'warehouse'));
        }

        $stores = $storesQuery
            ->orderByDesc('is_default')
            ->orderBy('name')
            ->get(['id', 'name', 'code', 'city', 'state_code', 'gstin', 'public_slug', 'location_role', 'is_default']);

        $terminals = DB::table('counters')
            ->where('store_id', $store->id)
            ->where('tenant_id', $store->tenant_id)
            ->where('status', 'active')
            ->where(fn ($q) => $q->whereNull('kind')->orWhere('kind', 'pos'))
            ->orderBy('code')
            ->get()
            ->map(function ($t) {
                $isPaired = ! empty($t->paired_at);
                $pairedAt = isset($t->paired_at) && $t->paired_at !== null ? (string) $t->paired_at : null;
                $lastSeenAt = isset($t->last_seen_at) && $t->last_seen_at !== null ? (string) $t->last_seen_at : null;

                return [
                    'id' => (string) $t->id,
                    'name' => (string) $t->name,
                    'code' => (string) $t->code,
                    'paired_at' => $pairedAt,
                    'last_seen_at' => $lastSeenAt,
                    'health_status' => TerminalHealthService::computeHealthStatus($isPaired, $pairedAt, $lastSeenAt),
                    'is_paired' => $isPaired,
                    'device_name' => $t->device_name ?? null,
                    'app_version' => $t->app_version ?? null,
                    'platform' => $t->platform ?? null,
                    'printer_online' => isset($t->printer_online) ? (bool) $t->printer_online : null,
                    'receipt_printer_id' => ! empty($t->receipt_printer_id) ? (string) $t->receipt_printer_id : null,
                    'has_pin' => ! empty($t->pin_hash),
                    'auto_lock_enabled' => (bool) ($t->auto_lock_enabled ?? false),
                    'auto_lock_minutes' => max(1, min(120, (int) ($t->auto_lock_minutes ?? 5))),
                ];
            })
            ->values();

        $printers = Schema::hasTable('printers')
            ? DB::table('printers')
                ->where('store_id', $store->id)
                ->where('tenant_id', $store->tenant_id)
                ->whereNull('deleted_at')
                ->orderBy('name')
                ->get(['id', 'name', 'transport', 'driver', 'connection_params', 'status', 'is_active', 'is_default', 'is_pos_receipt'])
                ->map(function ($p) {
                    $params = is_string($p->connection_params)
                        ? (json_decode($p->connection_params, true) ?: [])
                        : (is_array($p->connection_params) ? $p->connection_params : []);
                    $rawWidth = (string) ($params['paper_width'] ?? $params['paper_mm'] ?? '80');
                    $paperMm = str_contains($rawWidth, '58')
                        ? 58
                        : (str_contains(strtolower($rawWidth), 'a4') || $rawWidth === '210' ? 210 : 80);

                    return [
                        'id' => (string) $p->id,
                        'name' => (string) $p->name,
                        'transport' => (string) $p->transport,
                        'driver' => (string) ($p->driver ?? 'escpos'),
                        'status' => (string) ($p->status ?? 'offline'),
                        'is_active' => (bool) ($p->is_active ?? true),
                        'is_default' => (bool) ($p->is_default ?? false),
                        'is_pos_receipt' => (bool) ($p->is_pos_receipt ?? true),
                        'ip' => $params['ip'] ?? $params['host'] ?? null,
                        'port' => isset($params['port']) ? (int) $params['port'] : 9100,
                        'paper_mm' => $paperMm,
                        'spooler_name' => $params['spooler_name'] ?? $params['queue_name'] ?? null,
                        'device_path' => $params['device_path'] ?? null,
                        'connection_params' => $params,
                    ];
                })
                ->values()
            : collect();

        $categories = DB::table('tenant_categories as tc')
            ->leftJoin('tenant_categories as tc_parent', 'tc_parent.id', '=', 'tc.parent_id')
            ->leftJoin('tenant_categories as tc_gp', 'tc_gp.id', '=', 'tc_parent.parent_id')
            ->where('tc.tenant_id', $store->tenant_id)
            ->where(function ($q): void {
                $q->whereNull('tc.status')->orWhere('tc.status', '!=', 'inactive');
            })
            ->where(function ($q): void {
                $q->whereNull('tc_parent.id')
                    ->orWhereNull('tc_parent.status')
                    ->orWhere('tc_parent.status', '!=', 'inactive');
            })
            ->where(function ($q): void {
                $q->whereNull('tc_gp.id')
                    ->orWhereNull('tc_gp.status')
                    ->orWhere('tc_gp.status', '!=', 'inactive');
            })
            ->orderBy('tc.name')
            ->get(['tc.id', 'tc.name', 'tc.parent_id', 'tc.image'])
            ->map(fn ($c) => [
                'id' => (string) $c->id,
                'name' => (string) $c->name,
                'parent_id' => $c->parent_id ? (string) $c->parent_id : null,
                'image' => $c->image,
                'image_url' => $c->image,
            ])
            ->values();

        $brands = DB::table('tenant_brands')
            ->where('tenant_id', $store->tenant_id)
            ->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', '!=', 'inactive');
            })
            ->orderBy('name')
            ->get(['id', 'name', 'image'])
            ->map(fn ($b) => [
                'id' => (string) $b->id,
                'name' => (string) $b->name,
                'image' => $b->image,
                'logo_url' => $b->image,
            ])
            ->values();

        $units = DB::table('tenant_units')
            ->where('tenant_id', $store->tenant_id)
            ->orderBy('name')
            ->get(['id', 'name', 'short_name']);

        $openShift = DB::table('shifts')
            ->where('store_id', $store->id)
            ->where('status', 'open')
            ->first();

        $shiftPayload = null;
        if ($openShift) {
            // F-32: Net cash sales = cash tender minus change given on non-voided sales (matching PosShiftController::expectedCash)
            $cashPayments = DB::table('sale_payments')
                ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
                ->where('sales.shift_id', $openShift->id)
                ->where('sales.status', '!=', 'voided')
                ->where('sale_payments.method', 'cash')
                ->get(['sale_payments.amount_paise', 'sale_payments.change_paise']);
            $cashSales = (int) $cashPayments->sum(static fn ($row): int => max(0, (int) $row->amount_paise - (int) ($row->change_paise ?? 0)));
            $totalSales = (int) DB::table('sales')
                ->where('shift_id', $openShift->id)
                ->where('status', '!=', 'voided')
                ->sum('total_paise');
            $salesCount = (int) DB::table('sales')
                ->where('shift_id', $openShift->id)
                ->where('status', '!=', 'voided')
                ->count();
            $cashIn = Schema::hasTable('shift_cash_movements')
                ? (int) DB::table('shift_cash_movements')->where('shift_id', $openShift->id)->where('direction', 'in')->sum('amount_paise')
                : 0;
            $cashOut = Schema::hasTable('shift_cash_movements')
                ? (int) DB::table('shift_cash_movements')->where('shift_id', $openShift->id)->where('direction', 'out')->sum('amount_paise')
                : 0;

            $cashRefunds = 0;
            if (Schema::hasTable('sale_credit_notes')) {
                $notes = DB::table('sale_credit_notes as cn')
                    ->join('sales as s', 's.id', '=', 'cn.sale_id')
                    ->where('cn.tenant_id', $openShift->tenant_id)
                    ->where('s.store_id', $openShift->store_id)
                    ->where(function ($w) use ($openShift): void {
                        $w->where('s.shift_id', $openShift->id)
                            ->orWhere('cn.created_at', '>=', $openShift->opened_at);
                    })
                    ->get(['cn.sale_id', 'cn.total_paise']);
                if ($notes->isNotEmpty()) {
                    $cashSaleIds = DB::table('sale_payments')
                        ->whereIn('sale_id', $notes->pluck('sale_id')->unique()->values()->all())
                        ->where('method', 'cash')
                        ->pluck('sale_id')
                        ->flip()
                        ->all();
                    foreach ($notes as $n) {
                        if (isset($cashSaleIds[$n->sale_id])) {
                            $cashRefunds += (int) ($n->total_paise ?? 0);
                        }
                    }
                }
            }

            $shiftPayload = [
                'id' => (string) $openShift->id,
                'counter_id' => (string) $openShift->counter_id,
                'opened_at' => ! empty($openShift->opened_at)
                    ? Carbon::parse((string) $openShift->opened_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                    : null,
                'opening_cash_paise' => (int) $openShift->opening_cash_paise,
                'cash_sales_paise' => $cashSales,
                'cash_refunds_paise' => $cashRefunds,
                'total_sales_paise' => $totalSales,
                'sales_count' => $salesCount,
                'cash_in_paise' => $cashIn,
                'cash_out_paise' => $cashOut,
                'expected_cash_paise' => (int) $openShift->opening_cash_paise + $cashSales + $cashIn - $cashOut - $cashRefunds,
                'status' => (string) $openShift->status,
            ];
        }

        // Authoritative active payment gateways (`payment_gateways.status = 'active'`, store-scoped with tenant fallback)
        $gatewayRows = collect();
        if (Schema::hasTable('payment_gateways')) {
            $gatewayRows = DB::table('payment_gateways')
                ->where('store_id', $store->id)
                ->where('status', 'active')
                ->get(['provider', 'mode', 'is_default']);
            if ($gatewayRows->isEmpty()) {
                $gatewayRows = DB::table('payment_gateways')
                    ->where('tenant_id', $store->tenant_id)
                    ->where('status', 'active')
                    ->get(['provider', 'mode', 'is_default']);
            }
        }
        $gateways = $gatewayRows->pluck('provider')->unique()->values()->all();
        $gatewayDetails = $gatewayRows->map(fn ($g) => [
            'provider' => (string) $g->provider,
            'mode' => (string) ($g->mode ?? 'test'),
            'is_default' => (bool) ($g->is_default ?? false),
        ])->values()->all();

        $giftCardsEnabled = BusinessFeatures::isEnabledForTenant((string) $store->tenant_id, 'online_store.gift_cards')
            && TenantSettings::flag((string) $store->tenant_id, 'gift_voucher_enabled');
        $tenderFlags = [
            'gift_voucher_enabled' => $giftCardsEnabled,
            'gift_cards_enabled' => $giftCardsEnabled,
            'has_dynamic_qr' => count(array_intersect(array_map('strtolower', $gateways), ['phonepe', 'paytm', 'razorpay', 'stripe'])) > 0,
            'has_manual_upi' => in_array('upi_qr', array_map('strtolower', $gateways), true),
        ];

        $loyaltyCfg = app(LoyaltyProgramService::class)->programForStore($store);

        $departments = Schema::hasTable('warehouse_departments')
            ? DB::table('warehouse_departments')
                ->where('tenant_id', $store->tenant_id)
                ->where('store_id', $store->id)
                ->where('is_active', true)
                ->orderBy('sort_order')
                ->orderBy('name')
                ->get(['id', 'name', 'counter_name', 'code'])
            : collect();

        $printerCfg = is_array($storeSettings['printer'] ?? null) ? $storeSettings['printer'] : [];
        $channelsCfg = is_array($printerCfg['channels'] ?? null) ? $printerCfg['channels'] : [];
        $posChannel = is_array($channelsCfg['pos'] ?? null) ? $channelsCfg['pos'] : [];
        $onlineChannel = is_array($channelsCfg['online'] ?? null) ? $channelsCfg['online'] : [];
        $kioskChannel = is_array($channelsCfg['kiosk'] ?? null) ? $channelsCfg['kiosk'] : [];
        $rawWidth = $posChannel['paper_width_mm'] ?? ($posChannel['paper_width'] ?? ($printerCfg['activeTemplateTab'] ?? '80'));
        $paperWidthMm = str_contains(strtolower((string) $rawWidth), '58')
            ? 58
            : (str_contains(strtolower((string) $rawWidth), 'a4') || (string) $rawWidth === '210' ? 210 : 80);
        $printQueueToken = array_key_exists('print_queue_token', $posChannel)
            ? (bool) $posChannel['print_queue_token']
            : (bool) ($printerCfg['print_queue_token'] ?? true);
        $posChannel['paper_width_mm'] = $paperWidthMm;
        $posChannel['print_queue_token'] = $printQueueToken;
        $posChannel['auto_print'] = array_key_exists('auto_print', $posChannel) && $posChannel['auto_print'] !== null
            ? (bool) $posChannel['auto_print']
            : true;
        $onlineChannel['auto_print'] = array_key_exists('auto_print', $onlineChannel) && $onlineChannel['auto_print'] !== null
            ? (bool) $onlineChannel['auto_print']
            : true;
        $kioskChannel['auto_print'] = array_key_exists('auto_print', $kioskChannel) && $kioskChannel['auto_print'] !== null
            ? (bool) $kioskChannel['auto_print']
            : (bool) ($storeSettings['kiosk']['printing']['auto_print_kiosk_slip'] ?? true);
        $channelsCfg['pos'] = $posChannel;
        $channelsCfg['online'] = $onlineChannel;
        $channelsCfg['kiosk'] = $kioskChannel;
        $printerCfg['channels'] = $channelsCfg;

        $taxCalculator = app(OrderTaxCalculator::class);
        $taxCfg = $taxCalculator->storeTaxConfig($store);
        $taxInclusive = $taxCalculator->isTaxInclusive($store);
        $posGlobalTaxRates = OrderTaxCalculator::formatGlobalTaxRatesForApi($taxCfg['global_tax_rates']);

        return ApiResponse::ok([
            'store' => [
                'id' => (string) $store->id,
                'name' => (string) $store->name,
                'code' => (string) $store->code,
                'city' => $store->city,
                'state_code' => $store->state_code,
                'gstin' => $store->gstin,
                'address_line' => $store->address_line,
                'phone' => $store->phone,
                'public_slug' => $store->public_slug,
                'location_role' => ($store->location_role ?? 'store') === 'dark_store' ? 'warehouse' : ($store->location_role ?: 'store'),
                'gst_pricing_mode' => $taxInclusive ? 'inclusive' : 'exclusive',
                'tax_enabled' => $taxCfg['tax_enabled'],
                'tax_scope' => $taxCfg['tax_scope'],
                'global_tax_rates' => $posGlobalTaxRates,
                'default_gst_bps' => max(0, (int) ($store->default_gst_bps ?? 0)),
                'round_to_rupee' => (bool) ($store->round_to_rupee ?? true),
                'receipt' => is_array($storeSettings['receipt'] ?? null) ? $storeSettings['receipt'] : [],
                'printer' => $printerCfg,
                'printer_settings' => $printerCfg,
                'pos' => $this->sanitizePosSettings(is_array($storeSettings['pos'] ?? null) ? $storeSettings['pos'] : []),
                'has_supervisor_pin' => ! empty($storeSettings['pos']['supervisor_pin_hash']),
                'tender_flags' => $tenderFlags,
                'loyalty' => $loyaltyCfg,
            ],
            'channels' => $channelsCfg,
            'tenant' => [
                'id' => (string) $store->tenant_id,
                'name' => (string) ($tenant?->name ?? $store->name),
                'slug' => (string) ($tenant?->slug ?? ''),
                'currency' => (string) ($tenant?->currency ?? 'INR'),
                'logo_url' => $this->resolveLogoUrl($tenantSettings, $storeSettings),
                'logo_dark_url' => $this->resolveDarkLogoUrl($tenantSettings, $storeSettings),
                'logo_width_px' => max(24, min(360, (int) ($tenantSettings['logo_width_px'] ?? 40))),
                'show_store_name_with_logo' => ($tenantSettings['show_store_name_with_logo'] ?? true) !== false,
            ],
            'user' => [
                'id' => (string) $user->id,
                'name' => (string) $user->name,
                'email' => $isTerminalDevice ? '' : (string) $user->email,
                'role' => $role,
                'is_owner' => ! $isTerminalDevice && ($role === 'owner' || in_array('*', $perms, true)),
                'permissions' => $perms,
            ],
            'stores' => $stores,
            'terminals' => $terminals,
            'printers' => $printers,
            'departments' => $departments,
            'categories' => $categories,
            'brands' => $brands,
            'units' => $units,
            'active_shift' => $shiftPayload,
            'payment_gateways' => $gateways,
            'payment_gateway_details' => $gatewayDetails,
            'tender_flags' => $tenderFlags,
            'business_modules' => BusinessModules::effectiveForTenant((string) $store->tenant_id),
            'business_features' => BusinessFeatures::effectiveForTenant((string) $store->tenant_id),
            'sync_pulse' => $this->computeSyncPulse($store),
        ]);
    }

    /**
     * GET /api/v1/stores/{store}/pos-sync-pulse
     * Ultra-lightweight version vector polled by Flutter POS & Web POS to detect instant changes.
     */
    public function syncPulse(Request $request, string $storeId): JsonResponse
    {
        $store = $this->resolveStore($request, $storeId);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $counterId = (string) ($request->attributes->get('token_counter_id') ?? '');
        if ($counterId !== '' && Schema::hasColumn('counters', 'last_seen_at')) {
            $touch = ['last_seen_at' => now()];
            if (Schema::hasColumn('counters', 'ip_address')) {
                $touch['ip_address'] = $request->ip();
            }
            DB::table('counters')
                ->where('id', $counterId)
                ->where('store_id', $store->id)
                ->where('tenant_id', $store->tenant_id)
                ->update($touch);
        }

        return ApiResponse::ok($this->computeSyncPulse($store));
    }

    /**
     * POST /api/v1/stores/{store}/pos/coupons/validate
     * Live POS coupon validation aligned with Storefront rules (coupons.value in whole RUPEES per User Q5).
     */
    public function validateCoupon(Request $request, string $storeId): JsonResponse
    {
        $store = $this->resolveStore($request, $storeId);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $data = $request->validate([
            'code' => ['required', 'string', 'max:64'],
            'subtotal_paise' => ['required', 'integer', 'min:1'],
            'customer_id' => ['nullable', 'uuid'],
            'customer_phone' => ['nullable', 'string', 'max:24'],
            'lines' => ['nullable', 'array', 'max:200'],
            'lines.*.store_item_id' => ['required_with:lines', 'uuid'],
            'lines.*.qty' => ['required_with:lines', 'numeric', 'gt:0'],
            'lines.*.unit_price_paise' => ['required_with:lines', 'integer', 'min:0'],
        ]);

        $cleanCode = strtoupper(trim($data['code']));
        $subtotalPaise = (int) $data['subtotal_paise'];
        $inputLines = is_array($data['lines'] ?? null) ? $data['lines'] : [];

        $coupon = DB::table('coupons')
            ->where('tenant_id', $store->tenant_id)
            ->whereRaw('UPPER(code) = ?', [$cleanCode])
            ->first();

        if (! $coupon) {
            // Also check Promotions Engine code-triggered promotions (BOGO / Buy X Get Y / Slab / Happy Hour)
            if ($inputLines !== []) {
                $promoEngine = app(PromotionEngineService::class);
                $promoEval = $promoEngine->evaluate(
                    (string) $store->tenant_id,
                    (string) $store->id,
                    'pos',
                    $inputLines,
                    $cleanCode,
                    $data['customer_id'] ?? null,
                );
                $matched = collect($promoEval['applied_promotions'])->first(
                    static fn (array $p): bool => strtoupper((string) ($p['code'] ?? '')) === $cleanCode
                );
                if ($matched) {
                    return ApiResponse::ok([
                        'valid' => true,
                        'promotion_id' => (string) $matched['id'],
                        'code' => $cleanCode,
                        'kind' => (string) $matched['promo_type'],
                        'value' => 0,
                        'description' => (string) $matched['name'],
                        'discount_paise' => (int) $matched['discount_paise'],
                        'free_items' => $promoEval['free_items'],
                    ]);
                }
            }

            return ApiResponse::error('coupon.not_found', "Coupon {$cleanCode} does not exist.", 422);
        }

        if (($coupon->status ?? 'active') !== 'active') {
            return ApiResponse::error('coupon.inactive', "Coupon {$cleanCode} is inactive.", 422);
        }

        if (! empty($coupon->expires_at) && now()->startOfDay()->gt(Carbon::parse($coupon->expires_at))) {
            return ApiResponse::error('coupon.expired', "Coupon {$cleanCode} has expired.", 422);
        }

        $minOrderPaise = max(0, (int) ($coupon->min_order_paise ?? 0));
        if ($minOrderPaise > 0 && $subtotalPaise < $minOrderPaise) {
            $minR = number_format($minOrderPaise / 100, 0);

            return ApiResponse::error('coupon.min_order', "Minimum bill of ₹{$minR} is required for {$cleanCode}.", 422);
        }

        if ($coupon->max_redemptions !== null && (int) ($coupon->redeemed_count ?? 0) >= (int) $coupon->max_redemptions) {
            return ApiResponse::error('coupon.exhausted', "Coupon {$cleanCode} has reached its usage limit.", 422);
        }

        $perCustomerLimit = isset($coupon->per_customer_limit) ? (int) $coupon->per_customer_limit : 0;
        if ($perCustomerLimit > 0 && Schema::hasTable('coupon_redemptions')) {
            $customerId = ! empty($data['customer_id']) ? (string) $data['customer_id'] : null;
            $customerPhone = ! empty($data['customer_phone']) ? (string) $data['customer_phone'] : null;
            $cleanPhone = $customerPhone ? substr(preg_replace('/\D+/', '', $customerPhone) ?? '', -10) : '';
            if ($customerId || strlen($cleanPhone) === 10) {
                $usedCount = DB::table('coupon_redemptions')
                    ->where('tenant_id', $store->tenant_id)
                    ->where('coupon_id', $coupon->id)
                    ->whereIn('status', ['reserved', 'applied'])
                    ->where(function ($q) use ($customerId, $cleanPhone): void {
                        if ($customerId) {
                            $q->where('customer_id', $customerId);
                            if (strlen($cleanPhone) === 10) {
                                $q->orWhere('customer_phone', $cleanPhone);
                            }
                        } else {
                            $q->where('customer_phone', $cleanPhone);
                        }
                    })
                    ->count();
                if ($usedCount >= $perCustomerLimit) {
                    return ApiResponse::error(
                        'coupon.per_customer_limit',
                        "Customer has already used {$cleanCode} the maximum number of times.",
                        422,
                    );
                }
            }
        }

        // coupons.value stays in whole RUPEES for fixed coupons (User Q5); supports line-aware BOGO coupons
        $off = app(PromotionEngineService::class)
            ->evaluateLineAwareCouponDiscount($coupon, $subtotalPaise, $inputLines);

        return ApiResponse::ok([
            'valid' => true,
            'coupon_id' => (string) $coupon->id,
            'code' => (string) $coupon->code,
            'kind' => (string) $coupon->kind,
            'value' => (int) $coupon->value,
            'description' => (string) ($coupon->description ?? ''),
            'discount_paise' => $off,
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function computeSyncPulse(Store $store): array
    {
        $catalogStats = DB::table('store_items')
            ->where('store_id', $store->id)
            ->selectRaw('COUNT(*) as cnt, MAX(updated_at) as max_at')
            ->first();

        $catStats = Schema::hasTable('tenant_categories')
            ? DB::table('tenant_categories')
                ->where('tenant_id', $store->tenant_id)
                ->selectRaw("SUM(CASE WHEN status IS NULL OR status != 'inactive' THEN 1 ELSE 0 END) as active_cnt, MAX(updated_at) as max_at")
                ->first()
            : null;

        $brandStats = Schema::hasTable('tenant_brands')
            ? DB::table('tenant_brands')
                ->where('tenant_id', $store->tenant_id)
                ->selectRaw("SUM(CASE WHEN status IS NULL OR status != 'inactive' THEN 1 ELSE 0 END) as active_cnt, MAX(updated_at) as max_at")
                ->first()
            : null;

        $stockStats = DB::table('stock_balances')
            ->where('store_id', $store->id)
            ->selectRaw('COALESCE(SUM(on_hand), 0) as sum_oh, COALESCE(SUM(reserved), 0) as sum_res, MAX(updated_at) as max_at')
            ->first();

        $orderStats = DB::table('orders')
            ->where(fn ($q) => $q->where('store_id', $store->id)->orWhere('allocated_store_id', $store->id))
            ->selectRaw("COUNT(*) as cnt, SUM(CASE WHEN status IN ('placed','accepted','packing','ready') THEN 1 ELSE 0 END) as active_cnt, MAX(updated_at) as max_at")
            ->first();

        $salesStats = DB::table('sales')
            ->where('store_id', $store->id)
            ->selectRaw('COUNT(*) as cnt, MAX(updated_at) as max_at')
            ->first();

        // F-40: Query actual `pos_holds` table (legacy `held_carts` does not exist)
        $holdsStats = Schema::hasTable('pos_holds')
            ? DB::table('pos_holds')->where('store_id', $store->id)->selectRaw('COUNT(*) as cnt, MAX(updated_at) as max_at')->first()
            : null;

        $shiftRow = DB::table('shifts')
            ->where('store_id', $store->id)
            ->where('status', 'open')
            ->first(['id', 'updated_at']);

        return [
            'catalog_ver' => implode(':', [
                (string) ($catalogStats->cnt ?? 0),
                (string) ($catalogStats->max_at ?? '0'),
                'c'.(int) ($catStats->active_cnt ?? 0),
                (string) ($catStats->max_at ?? '0'),
                'b'.(int) ($brandStats->active_cnt ?? 0),
                (string) ($brandStats->max_at ?? '0'),
            ]),
            'stock_ver' => (string) (round((float) ($stockStats->sum_oh ?? 0), 3).':'.round((float) ($stockStats->sum_res ?? 0), 3).':'.($stockStats->max_at ?? '0')),
            'orders_ver' => (string) (($orderStats->cnt ?? 0).':'.($orderStats->active_cnt ?? 0).':'.($orderStats->max_at ?? '0')),
            'active_orders_count' => (int) ($orderStats->active_cnt ?? 0),
            'sales_ver' => (string) (($salesStats->cnt ?? 0).':'.($salesStats->max_at ?? '0')),
            'holds_ver' => (string) (($holdsStats->cnt ?? 0).':'.($holdsStats->max_at ?? '0')),
            'shift_ver' => $shiftRow ? ($shiftRow->id.':'.$shiftRow->updated_at) : 'closed',
            'settings_ver' => (string) ($store->updated_at?->toIso8601String() ?? '0'),
            'server_time' => now()->toIso8601String(),
        ];
    }

    /**
     * GET /api/v1/public/asset/{path}
     * CORS-enabled public asset streamer for uploaded store logos and product photos
     * (whitelisted strictly to public/branding, public/media, and storage/app/public).
     */
    public function publicAsset(string $path): Response
    {
        $clean = ltrim(str_replace('\\', '/', $path), '/');
        if ($clean === '' || str_contains($clean, '..')) {
            return ApiResponse::error(ErrorCode::VALIDATION_FAILED, 'Invalid asset path.', 400);
        }

        $allowedRoots = [
            'branding/' => realpath(public_path('branding')),
            'media/' => realpath(public_path('media')),
            'storage/' => realpath(storage_path('app/public')),
        ];

        $resolvedFile = null;
        foreach ($allowedRoots as $prefix => $rootDir) {
            if ($rootDir && str_starts_with($clean, $prefix)) {
                $rel = substr($clean, strlen($prefix));
                $candidate = realpath($rootDir.DIRECTORY_SEPARATOR.$rel);
                if ($candidate && str_starts_with($candidate, $rootDir.DIRECTORY_SEPARATOR) && is_file($candidate)) {
                    $resolvedFile = $candidate;
                    break;
                }
            }
        }

        if (! $resolvedFile) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'Asset not found.', 404);
        }

        $lowerName = strtolower(basename($resolvedFile));
        $ext = str_ends_with($lowerName, '.tar.gz')
            ? 'tar.gz'
            : strtolower(pathinfo($lowerName, PATHINFO_EXTENSION));
        $installerMimeMap = [
            'apk' => 'application/vnd.android.package-archive',
            'aab' => 'application/octet-stream',
            'ipa' => 'application/octet-stream',
            'exe' => 'application/vnd.microsoft.portable-executable',
            'msi' => 'application/x-msi',
            'msix' => 'application/msix',
            'msixbundle' => 'application/msixbundle',
            'dmg' => 'application/x-apple-diskimage',
            'pkg' => 'application/octet-stream',
            'deb' => 'application/vnd.debian.binary-package',
            'rpm' => 'application/x-rpm',
            'appimage' => 'application/octet-stream',
            'tar.gz' => 'application/gzip',
            'tgz' => 'application/gzip',
        ];
        $mime = $installerMimeMap[$ext] ?? (mime_content_type($resolvedFile) ?: 'application/octet-stream');
        $isInstallerAsset = isset($installerMimeMap[$ext])
            || str_starts_with($clean, 'storage/app-downloads/')
            || str_starts_with($clean, 'storage/media/app-downloads/');
        $safeInlineMimes = [
            'image/png',
            'image/jpeg',
            'image/webp',
            'image/gif',
            'image/x-icon',
            'image/vnd.microsoft.icon',
            'video/mp4',
            'video/webm',
        ];
        $headers = [
            'Content-Type' => $mime,
            'Cache-Control' => 'public, max-age=86400',
            'Access-Control-Allow-Origin' => '*',
            'Cross-Origin-Resource-Policy' => 'cross-origin',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
            'X-Content-Type-Options' => 'nosniff',
        ];
        if ($isInstallerAsset || ! in_array(strtolower($mime), $safeInlineMimes, true)) {
            $safeFilename = preg_replace('/[^a-zA-Z0-9._-]/', '_', basename($resolvedFile)) ?: 'download';
            $headers['Content-Disposition'] = 'attachment; filename="'.$safeFilename.'"';
        }

        return response()->file($resolvedFile, $headers);
    }

    /**
     * @param  array<string, mixed>  $tenantSettings
     * @param  array<string, mixed>  $storeSettings
     */
    private function resolveLogoUrl(array $tenantSettings, array $storeSettings): ?string
    {
        $candidates = [
            $tenantSettings['logo_url'] ?? null,
            $tenantSettings['brand']['logo_url'] ?? null,
            $tenantSettings['branding']['logo_url'] ?? null,
            $tenantSettings['storefront']['logo_url'] ?? null,
            $tenantSettings['online_store']['branding']['logoUrl'] ?? null,
            $storeSettings['logo_url'] ?? null,
            $storeSettings['receipt']['logo_url'] ?? null,
        ];
        foreach ($candidates as $c) {
            if (is_string($c) && trim($c) !== '') {
                return trim($c);
            }
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $tenantSettings
     * @param  array<string, mixed>  $storeSettings
     */
    private function resolveDarkLogoUrl(array $tenantSettings, array $storeSettings): ?string
    {
        $candidates = [
            $tenantSettings['logo_dark_url'] ?? null,
            $tenantSettings['brand']['logo_dark_url'] ?? null,
            $storeSettings['logo_dark_url'] ?? null,
        ];
        foreach ($candidates as $c) {
            if (is_string($c) && trim($c) !== '') {
                return trim($c);
            }
        }

        return null;
    }

    private function resolveTenantId(Request $request): string
    {
        $fromAttr = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromAttr !== '') {
            return $fromAttr;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }

        return (string) ($this->tenantContext->id() ?? '');
    }

    private function resolveStore(Request $request, string $storeId): Store|JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->find($storeId);
        if (! $store || ($tenantId !== '' && (string) $store->tenant_id !== $tenantId)) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) $store->id, (string) $store->tenant_id)) {
            return $denied;
        }

        return $store;
    }

    private function findStaffUserByPhone(string $rawPhone): ?User
    {
        $digits = PhoneNumber::digits($rawPhone);
        if ($digits === '') {
            return null;
        }
        $e164 = PhoneNumber::e164($rawPhone);

        $candidates = User::query()
            ->where(function ($q) use ($rawPhone, $digits, $e164): void {
                $q->where('phone_e164', $e164)
                    ->orWhere('phone_e164', $digits)
                    ->orWhere('phone_e164', trim($rawPhone));
                if (strlen($digits) === 10) {
                    $q->orWhere('phone_e164', 'like', '%'.$digits);
                }
            })
            ->get();

        return $candidates->first(
            fn (User $u) => $u->kind === 'staff'
                && ($u->status ?? 'active') === 'active'
                && PhoneNumber::digits((string) $u->phone_e164) === $digits
        ) ?? $candidates->first(
            fn (User $u) => PhoneNumber::digits((string) $u->phone_e164) === $digits
        );
    }

    /**
     * Shared Sanctum login payload builder for direct login, mobile OTP login, and POS self-registration.
     *
     * @param  array<string, mixed>  $extraPayload
     */
    private function issueStaffLoginResponse(
        User $user,
        ?string $preferredStoreId,
        string $deviceName,
        string $tokenPrefix,
        string $auditAction,
        array $extraPayload = [],
        int $status = 200,
        ?string $totpCode = null,
        bool $skipTwoFactor = false,
    ): JsonResponse {
        if (($user->status ?? 'active') !== 'active' || $user->kind !== 'staff') {
            return ApiResponse::error('auth.forbidden', 'This account cannot sign in to SelfX POS.', 403);
        }

        // SEC-07: Enforce email verification when enabled under Super Admin signup settings
        $signupCfg = PlatformConfig::signup();
        $hasEmailVerifiedCol = Schema::hasColumn('users', 'email_verified_at');
        $needsEmailVerify = $signupCfg['require_email_verification']
            && ($hasEmailVerifiedCol
                ? $user->email_verified_at === null
                : (bool) Cache::get("signup_needs_verify:{$user->id}"));
        if (! $skipTwoFactor && $needsEmailVerify) {
            return ApiResponse::error('auth.email_unverified', 'Confirm your email before signing in. Open the verification message we sent.', 403);
        }

        // SEC-07: Enforce 2FA (TOTP) when enabled on the user account
        if (! $skipTwoFactor && $user->two_factor_confirmed_at !== null && ! empty($user->two_factor_secret)) {
            if ($totpCode === null || $totpCode === '') {
                return ApiResponse::error(
                    'auth.two_factor_required',
                    'Two-factor authentication code is required.',
                    401,
                    ['requires_two_factor' => true],
                );
            }
            if (! Totp::verify((string) $user->two_factor_secret, $totpCode, (string) $user->id)) {
                return ApiResponse::error('auth.invalid_totp', 'Invalid two-factor authentication code.', 401);
            }
        }

        $profiles = DB::table('staff_profiles')
            ->where('user_id', $user->id)
            ->where('status', 'active')
            ->get();

        if ($profiles->isEmpty()) {
            return ApiResponse::error('auth.forbidden', 'No active store assignment found for this staff account.', 403);
        }

        $primaryProfile = $profiles->first();
        $tenant = DB::table('tenants')->where('id', $primaryProfile->tenant_id)->first();
        if (! $tenant) {
            return ApiResponse::error('tenant.suspended', 'This store workspace is currently unavailable.', 403);
        }
        if ((string) $tenant->status === 'pending_approval' || Cache::get("signup_needs_approval:{$primaryProfile->tenant_id}")) {
            return ApiResponse::error('auth.pending_approval', 'This store is waiting for platform approval.', 403);
        }
        if (in_array((string) $tenant->status, ['suspended', 'archived'], true)) {
            return ApiResponse::error('tenant.suspended', 'This store workspace is currently suspended.', 403);
        }

        if ($tenant->kind === 'organization') {
            return ApiResponse::error('auth.forbidden', 'Organization HQ accounts cannot open POS. Sign in with a store staff account.', 403);
        }

        $assignedStoreIds = $this->permissions->assignedStoreIds((string) $user->id, (string) $tenant->id, false);

        // If location-scoped (including Warehouse Managers), load ONLY assigned stores/warehouses;
        // otherwise default to retail stores only (never pure warehouses for unrestricted POS staff).
        $storesQuery = Store::withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenant->id)
            ->where('status', 'active')
            ->whereNull('deleted_at');

        if ($assignedStoreIds !== null) {
            $storesQuery->whereIn('id', $assignedStoreIds);
        } else {
            $storesQuery->where(fn ($q) => $q->whereNull('location_role')->orWhere('location_role', '!=', 'warehouse'));
        }

        $stores = $storesQuery
            ->orderByDesc('is_default')
            ->orderBy('name')
            ->get(['id', 'name', 'code', 'city', 'state_code', 'gstin', 'public_slug', 'location_role', 'is_default']);

        if ($stores->isEmpty()) {
            return ApiResponse::error('resource.not_found', 'No active store or warehouse branches found for this account.', 422);
        }

        $activeStore = ($preferredStoreId !== null && $preferredStoreId !== '')
            ? ($stores->firstWhere('id', $preferredStoreId) ?? $stores->first())
            : ($assignedStoreIds !== null && $assignedStoreIds !== []
                ? ($stores->firstWhere('id', $assignedStoreIds[0]) ?? $stores->first())
                : ($stores->firstWhere('id', $primaryProfile->default_store_id ?? '') ?? $stores->first()));

        $role = $this->permissions->roleForUser((string) $user->id, (string) $tenant->id) ?? 'staff';
        $perms = $this->permissions->permissionsForUser((string) $user->id, (string) $tenant->id, (string) $activeStore->id);
        $isOwner = $role === 'owner' || in_array('*', $perms, true);

        $safeDevice = $deviceName !== '' ? $deviceName : 'SelfX POS App';
        $baseAbilities = $isOwner ? ['*'] : $perms;
        // R2-C01: Only pin `store:<id>` for strictly single-branch-restricted staff.
        // Owners and multi-branch/tenant-wide staff must be able to switch branches freely without 403 `permission.branch_denied`.
        $pinToSingleStore = ! $isOwner && is_array($assignedStoreIds) && count($assignedStoreIds) === 1;
        $scopeAbilities = ['tenant:'.$tenant->id];
        if ($pinToSingleStore) {
            $scopeAbilities[] = 'store:'.$activeStore->id;
        }
        $abilities = array_values(array_unique(array_merge(
            $baseAbilities,
            $scopeAbilities,
        )));
        $tokenExpiresAt = now()->addDays(30);
        $token = $user->createToken($tokenPrefix.':'.$safeDevice, $abilities, $tokenExpiresAt);

        AuditLog::write((string) $tenant->id, (string) $user->id, $auditAction, $safeDevice, ['store_id' => (string) $activeStore->id]);

        $tenantSettings = is_string($tenant->settings)
            ? (json_decode($tenant->settings, true) ?: [])
            : (is_array($tenant->settings) ? $tenant->settings : []);

        return ApiResponse::ok(array_merge([
            'token' => $token->plainTextToken,
            'expires_at' => $tokenExpiresAt->copy()->utc()->toIso8601String(),
            'must_change_password' => (bool) ($user->must_change_password ?? false),
            'active_store_id' => (string) $activeStore->id,
            'user' => [
                'id' => (string) $user->id,
                'name' => (string) $user->name,
                'email' => (string) $user->email,
                'phone' => $user->phone_e164,
                'role' => $role,
                'is_owner' => $isOwner,
                'permissions' => $perms,
            ],
            'tenant' => [
                'id' => (string) $tenant->id,
                'name' => (string) $tenant->name,
                'slug' => (string) $tenant->slug,
                'currency' => (string) ($tenant->currency ?? 'INR'),
                'logo_url' => $this->resolveLogoUrl($tenantSettings, []),
                'logo_dark_url' => $this->resolveDarkLogoUrl($tenantSettings, []),
                'logo_width_px' => max(24, min(360, (int) ($tenantSettings['logo_width_px'] ?? 40))),
                'show_store_name_with_logo' => ($tenantSettings['show_store_name_with_logo'] ?? true) !== false,
            ],
            'stores' => $stores->map(fn ($s) => [
                'id' => (string) $s->id,
                'name' => (string) $s->name,
                'code' => (string) $s->code,
                'city' => $s->city,
                'state_code' => $s->state_code,
                'gstin' => $s->gstin,
                'public_slug' => $s->public_slug,
                'location_role' => ($s->location_role ?? 'store') === 'dark_store' ? 'warehouse' : ($s->location_role ?: 'store'),
                'is_default' => (bool) $s->is_default,
            ])->values(),
            'assigned_store_ids' => $assignedStoreIds,
            'is_location_scoped' => $assignedStoreIds !== null,
        ], $extraPayload), $status);
    }

    /**
     * Idempotently seed 2 retail categories (`Beverages`, `Daily Essentials`) + 6 sample retail products
     * (including a 2-variant product `Whole Wheat` 5kg/10kg) with selling price, MRP, and opening stock.
     *
     * @return array{seeded_demo_count: int, total_demo_products: int, categories_created: int, categories_total: int}
     */
    private function seedDemoCatalogForStore(Store $store): array
    {
        $tenantId = (string) $store->tenant_id;

        // 1. Ensure 2 retail categories exist idempotently
        $categorySpecs = [
            'beverages' => ['code' => 'DEMO-BEV', 'name' => 'Beverages', 'sort_order' => 1],
            'essentials' => ['code' => 'DEMO-ESS', 'name' => 'Daily Essentials', 'sort_order' => 2],
        ];
        $categoryIds = [];
        $categoriesCreated = 0;

        foreach ($categorySpecs as $key => $spec) {
            $existing = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($spec): void {
                    $q->where('code', $spec['code'])
                        ->orWhereRaw('LOWER(name) = ?', [strtolower($spec['name'])]);
                })
                ->first();

            if ($existing) {
                $categoryIds[$key] = (string) $existing->id;
            } else {
                $catId = (string) Str::uuid7();
                $row = [
                    'id' => $catId,
                    'tenant_id' => $tenantId,
                    'parent_id' => null,
                    'code' => $spec['code'],
                    'name' => $spec['name'],
                    'online_visible' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('tenant_categories', 'status')) {
                    $row['status'] = 'active';
                }
                if (Schema::hasColumn('tenant_categories', 'sort_order')) {
                    $row['sort_order'] = $spec['sort_order'];
                }
                DB::table('tenant_categories')->insert($row);
                $categoryIds[$key] = $catId;
                $categoriesCreated++;
            }
        }

        // 2. Ensure default price list exists
        $priceListId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id');
        if (! $priceListId) {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // 3. Seed 6 sample retail products (including Whole Wheat 5kg & 10kg variants sharing variant_group_id)
        $existingWheatGroupId = null;
        $existingWheat = DB::table('store_items')
            ->where('store_id', $store->id)
            ->whereIn('sku', ['DEMO-WHT-5KG', 'DEMO-WHT-10KG'])
            ->whereNull('deleted_at')
            ->first(['details']);
        if ($existingWheat && ! empty($existingWheat->details)) {
            $decoded = is_string($existingWheat->details) ? json_decode($existingWheat->details, true) : (array) $existingWheat->details;
            if (! empty($decoded['variant_group_id'])) {
                $existingWheatGroupId = (string) $decoded['variant_group_id'];
            }
        }
        $wheatGroupId = $existingWheatGroupId ?: (string) Str::uuid7();

        $demoProducts = [
            [
                'sku' => 'DEMO-WHT-5KG',
                'name' => 'Whole Wheat (5kg)',
                'category_key' => 'essentials',
                'selling_price_paise' => 24500,
                'mrp_paise' => 27000,
                'cost_paise' => 20500,
                'gst_bps' => 500,
                'opening_qty' => 40.0,
                'details' => [
                    'kiosk_visible' => true,
                    'variant_group_id' => $wheatGroupId,
                    'variant_parent_name' => 'Whole Wheat',
                    'variant_label' => '5kg',
                ],
            ],
            [
                'sku' => 'DEMO-WHT-10KG',
                'name' => 'Whole Wheat (10kg)',
                'category_key' => 'essentials',
                'selling_price_paise' => 46500,
                'mrp_paise' => 52000,
                'cost_paise' => 39000,
                'gst_bps' => 500,
                'opening_qty' => 25.0,
                'details' => [
                    'kiosk_visible' => true,
                    'variant_group_id' => $wheatGroupId,
                    'variant_parent_name' => 'Whole Wheat',
                    'variant_label' => '10kg',
                ],
            ],
            [
                'sku' => 'DEMO-COF-250G',
                'name' => 'Filter Coffee 250g',
                'category_key' => 'beverages',
                'selling_price_paise' => 18500,
                'mrp_paise' => 21000,
                'cost_paise' => 14000,
                'gst_bps' => 500,
                'opening_qty' => 35.0,
                'details' => ['kiosk_visible' => true, 'is_popular' => true],
            ],
            [
                'sku' => 'DEMO-TEA-500G',
                'name' => 'Assam Gold Tea 500g',
                'category_key' => 'beverages',
                'selling_price_paise' => 26000,
                'mrp_paise' => 29500,
                'cost_paise' => 20000,
                'gst_bps' => 500,
                'opening_qty' => 30.0,
                'details' => ['kiosk_visible' => true],
            ],
            [
                'sku' => 'DEMO-SODA-750ML',
                'name' => 'Sparkling Lime Soda 750ml',
                'category_key' => 'beverages',
                'selling_price_paise' => 4500,
                'mrp_paise' => 5000,
                'cost_paise' => 3200,
                'gst_bps' => 1200,
                'opening_qty' => 60.0,
                'details' => ['kiosk_visible' => true, 'is_popular' => true],
            ],
            [
                'sku' => 'DEMO-OIL-1L',
                'name' => 'Cold Pressed Sunflower Oil 1L',
                'category_key' => 'essentials',
                'selling_price_paise' => 19500,
                'mrp_paise' => 22000,
                'cost_paise' => 16000,
                'gst_bps' => 500,
                'opening_qty' => 50.0,
                'details' => ['kiosk_visible' => true],
            ],
        ];

        /** @var PostStock $postStock */
        $postStock = app(PostStock::class);
        $createdCount = 0;

        foreach ($demoProducts as $prod) {
            $exists = DB::table('store_items')
                ->where('store_id', $store->id)
                ->where('sku', $prod['sku'])
                ->whereNull('deleted_at')
                ->exists();
            if ($exists) {
                continue;
            }

            $item = StoreItem::query()->create([
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'master_product_id' => null,
                'sku' => $prod['sku'],
                'name_override' => $prod['name'],
                'online_visible' => true,
                'is_available' => true,
                'track_stock' => true,
                'status' => 'active',
                'category_id' => $categoryIds[$prod['category_key']] ?? null,
                'cost_paise' => $prod['cost_paise'],
                'gst_bps' => $prod['gst_bps'],
                'details' => $prod['details'],
            ]);

            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'price_list_id' => $priceListId,
                'mrp_paise' => $prod['mrp_paise'],
                'selling_price_paise' => $prod['selling_price_paise'],
                'starts_at' => now()->subMinute(),
                'ends_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            DB::table('store_item_barcodes')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'tenant_id' => $tenantId,
                'value_normalised' => $prod['sku'],
                'type' => 'store',
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $postStock->post($item, (float) $prod['opening_qty'], 'opening', (int) $prod['cost_paise']);
            $createdCount++;
        }

        $totalDemoProducts = DB::table('store_items')
            ->where('store_id', $store->id)
            ->whereIn('sku', array_column($demoProducts, 'sku'))
            ->whereNull('deleted_at')
            ->count();

        return [
            'seeded_demo_count' => $createdCount,
            'total_demo_products' => $totalDemoProducts,
            'categories_created' => $categoriesCreated,
            'categories_total' => count($categoryIds),
        ];
    }

    /**
     * POST /api/v1/pos-app/push-tokens
     * Register an FCM device push token for a POS app / terminal so staff receive instant
     * high-priority alerts whenever a new online order arrives for their branch.
     */
    public function registerPushToken(Request $request): JsonResponse
    {
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: $this->tenantContext->id()
            ?: ''
        );
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'token' => ['required', 'string', 'min:10', 'max:512'],
            'platform' => ['nullable', 'string', 'in:android,ios,web,macos,windows,linux'],
            'store_id' => ['nullable', 'uuid'],
            'topics' => ['nullable', 'array', 'max:20'],
            'topics.*' => ['string', 'max:64'],
        ]);

        $requestedStoreId = ! empty($data['store_id']) ? (string) $data['store_id'] : '';
        $storeId = $requestedStoreId !== ''
            ? $requestedStoreId
            : (string) (
                $request->attributes->get('token_store_id')
                ?: ($request->hasSession() ? ($request->session()->get('active_store_id') ?: $request->session()->get('store_id')) : '')
                ?: $this->tenantContext->storeId()
                ?: ''
            );

        if ($storeId !== '') {
            $storeValid = DB::table('stores')
                ->where('id', $storeId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $storeValid) {
                return ApiResponse::error('validation.failed', 'Selected store does not belong to this workspace.', 422);
            }
        } else {
            $storeId = (string) (DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->orderByDesc('is_default')
                ->value('id') ?? '');
        }

        $authActor = $request->user();
        $userId = ($authActor && ! ($authActor instanceof TerminalDevice) && ! empty($authActor->id))
            ? (string) $authActor->id
            : null;

        $token = trim((string) $data['token']);
        $rawPlatform = strtolower(trim((string) ($data['platform'] ?? 'android')));
        $platform = in_array($rawPlatform, ['android', 'ios', 'web'], true) ? $rawPlatform : 'web';
        $topics = ! empty($data['topics'])
            ? array_values(array_unique(array_map('strval', $data['topics'])))
            : ['pos_orders', 'new_online_order'];
        $now = now();

        $recordId = $this->tenantContext->withoutTenantScope(function () use ($tenantId, $storeId, $userId, $token, $platform, $topics, $now): string {
            $hasAppType = Schema::hasColumn('push_device_tokens', 'app_type');
            $hasStoreId = Schema::hasColumn('push_device_tokens', 'store_id');

            $attrs = [
                'tenant_id' => $tenantId,
                'user_id' => $userId,
                'customer_id' => null,
                'platform' => $platform,
                'topics' => json_encode($topics),
                'is_active' => true,
                'last_seen_at' => $now,
                'updated_at' => $now,
            ];
            if ($hasAppType) {
                $attrs['app_type'] = 'pos';
            }
            if ($hasStoreId) {
                $attrs['store_id'] = $storeId !== '' ? $storeId : null;
            }

            $existing = DB::table('push_device_tokens')->where('token', $token)->first();
            if ($existing) {
                DB::table('push_device_tokens')->where('id', $existing->id)->update($attrs);

                return (string) $existing->id;
            }

            $id = (string) Str::uuid7();
            DB::table('push_device_tokens')->insert(array_merge($attrs, [
                'id' => $id,
                'token' => $token,
                'created_at' => $now,
            ]));

            return $id;
        });

        return ApiResponse::ok([
            'id' => $recordId,
            'app_type' => 'pos',
            'store_id' => $storeId !== '' ? $storeId : null,
            'platform' => $platform,
            'topics' => $topics,
            'is_active' => true,
            'registered' => true,
        ], 201);
    }

    /**
     * DELETE /api/v1/pos-app/push-tokens
     * Deactivate a POS device push token belonging to this tenant.
     */
    public function unregisterPushToken(Request $request): JsonResponse
    {
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: $this->tenantContext->id()
            ?: ''
        );
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'token' => ['required', 'string', 'max:512'],
        ]);

        DB::table('push_device_tokens')
            ->where('tenant_id', $tenantId)
            ->where('token', trim((string) $data['token']))
            ->update([
                'is_active' => false,
                'updated_at' => now(),
            ]);

        return ApiResponse::ok(['unregistered' => true]);
    }

    /**
     * Normalize free-text / display store_type values strictly into canonical tenant operating_profile enums.
     */
    private function normalizeOperatingProfile(string $raw): string
    {
        $clean = strtolower(trim($raw));
        if (
            $clean === 'quick_commerce'
            || str_contains($clean, 'quick')
            || str_contains($clean, 'q-commerce')
            || str_contains($clean, 'qcommerce')
            || str_contains($clean, 'dark_store')
            || str_contains($clean, 'dark store')
            || str_contains($clean, 'express')
        ) {
            return 'quick_commerce';
        }

        return 'supermarket';
    }

    /**
     * Strip supervisor PIN secret hashes before returning POS settings in bootstrap responses.
     *
     * @param  array<string, mixed>  $pos
     * @return array<string, mixed>
     */
    private function sanitizePosSettings(array $pos): array
    {
        $hasSupervisorPin = ! empty($pos['supervisor_pin_hash']);
        unset($pos['supervisor_pin_hash'], $pos['posSupervisorPin'], $pos['clear_supervisor_pin']);
        $pos['has_supervisor_pin'] = $hasSupervisorPin;
        $pos['has_pos_pin'] = $hasSupervisorPin;

        return $pos;
    }
}
