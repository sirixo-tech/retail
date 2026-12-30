<?php

namespace App\Modules\Identity\Http\Controllers;

use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Notifications\PlatformMailer;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\PlanPrice;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BrandConfig;
use App\Support\PhoneNumber;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use App\Support\TenantSettings;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password;
use Laravel\Sanctum\PersonalAccessToken;

class AuthController
{
    public function __construct(private LoginUser $login) {}

    public function registerTenant(Request $request): JsonResponse
    {
        if ((PlatformConfig::all()['general']['allow_self_registration'] ?? true) === false) {
            return ApiResponse::error('auth.method_disabled', 'New store registration is turned off.', 403);
        }

        $data = $request->validate([
            'business_name' => ['required', 'string', 'max:160'],
            'owner_name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180'],
            'password' => ['required', 'string', 'min:8'],
            'phone' => ['nullable', 'string', 'max:20'],
            'otp' => ['nullable', 'string', 'max:20'],
            'firebase_id_token' => ['nullable', 'string', 'max:4000'],
            'slug' => ['nullable', 'string', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', 'max:40'],
            'store_type' => ['nullable', 'string', 'max:60'],
            'plan_code' => ['nullable', 'string', 'max:60'],
            'billing_cycle' => ['nullable', 'string', 'in:monthly,annual,yearly,quarterly'],
            'cycle' => ['nullable', 'string', 'in:monthly,annual,yearly,quarterly'],
        ]);

        if (! empty($data['firebase_id_token']) || ! empty($data['otp'])) {
            if (! PlatformConfig::authMethods()['phone_otp']) {
                return ApiResponse::error('auth.method_disabled', 'Mobile sign-in is turned off by the platform.', 403);
            }
        }

        if (! empty($data['firebase_id_token'])) {
            $firebase = app(SmsGateway::class)->publicFirebase();
            if (! empty($firebase['active'])) {
                $tokenHash = hash('sha256', (string) $data['firebase_id_token']);
                if (! Cache::add('firebase_id_token:'.$tokenHash, true, now()->addHour())) {
                    return ApiResponse::error('auth.token_replayed', 'This Firebase verification token has already been used.', 401);
                }
                $lookup = Http::connectTimeout(3)->timeout(12)->post(
                    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='.urlencode((string) $firebase['api_key']),
                    ['idToken' => $data['firebase_id_token']],
                );
                $rawVerifiedPhone = trim((string) $lookup->json('users.0.phoneNumber'));
                $verifiedPhone = PhoneNumber::digits($rawVerifiedPhone);
                if ($lookup->successful() && strlen($verifiedPhone) === 10 && PhoneNumber::isAllowedCountryPrefix($rawVerifiedPhone, '+91')) {
                    $data['phone'] = PhoneNumber::normalizeE164($rawVerifiedPhone);
                } else {
                    Cache::forget('firebase_id_token:'.$tokenHash);

                    return ApiResponse::error('auth.invalid_code', 'That Firebase sign-in could not be verified.', 422);
                }
            }
        } elseif (! empty($data['otp'])) {
            $phone = PhoneNumber::digits((string) ($data['phone'] ?? ''));
            $row = DB::table('phone_otps')
                ->where('phone', $phone)
                ->where('purpose', 'register')
                ->whereNull('verified_at')
                ->where('expires_at', '>', now())
                ->orderByDesc('created_at')
                ->first();

            if (! $row || (int) ($row->attempts ?? 0) >= 5) {
                return ApiResponse::error('auth.invalid_code', 'That mobile code is not valid.', 422);
            }
            $expected = hash_hmac('sha256', (string) $data['otp'], (string) config('app.key'));
            if (! hash_equals((string) $row->code_hash, $expected)) {
                DB::table('phone_otps')->where('id', $row->id)->increment('attempts');

                return ApiResponse::error('auth.invalid_code', 'That mobile code is not valid.', 422);
            }
            DB::table('phone_otps')->where('id', $row->id)->update(['verified_at' => now()]);
            $data['phone'] = $phone;
        }

        $businessName = trim($data['business_name']);
        $explicitSlug = ! empty($data['slug']);
        $slug = $explicitSlug
            ? strtolower(trim($data['slug']))
            : Str::slug($businessName);

        if (empty($slug)) {
            $slug = 'store-'.strtolower(Str::random(6));
        }

        // FLOW-03: Enforce centralized reserved subdomain/slug check
        if ($explicitSlug && BrandConfig::isReservedSubdomain($slug)) {
            return ApiResponse::error('validation.failed', 'That store subdomain is reserved. Please choose another.', 422);
        }

        $signup = PlatformConfig::signup();
        $tenantContext = app(TenantContext::class);

        $provisioned = $tenantContext->withoutTenantScope(function () use ($data, $businessName, $slug, $signup): array {
            // Deduplicate slug if exists or reserved
            $baseSlug = $slug;
            $counter = 1;
            while (
                Tenant::query()->where('slug', $slug)->exists()
                || DB::table('reserved_slugs')->where('slug', $slug)->exists()
                || BrandConfig::isReservedSubdomain($slug)
            ) {
                $slug = $baseSlug.'-'.(++$counter);
            }

            // FLOW-02 / R2-H10: Honor requested plan_code and billing_cycle without downgrading 'annual' to 'monthly',
            // and never select a plan without an active PlanPrice (matching PosAppController).
            $requestedCycle = strtolower(trim((string) ($data['billing_cycle'] ?? $data['cycle'] ?? 'monthly')));
            $cycleCandidates = in_array($requestedCycle, ['annual', 'yearly'], true)
                ? ['annual', 'yearly']
                : [$requestedCycle];
            $requestedPlanCode = ! empty($data['plan_code']) ? strtolower(trim((string) $data['plan_code'])) : null;

            $selectedPlan = null;
            if ($requestedPlanCode !== null) {
                $selectedPlan = Plan::query()
                    ->where('code', $requestedPlanCode)
                    ->where('is_public', true)
                    ->whereHas('prices', fn ($q) => $q->where('active', true))
                    ->first();
            }
            if (! $selectedPlan) {
                $selectedPlan = Plan::query()
                    ->where('code', 'starter')
                    ->whereHas('prices', fn ($q) => $q->whereIn('cycle', $cycleCandidates)->where('active', true))
                    ->first()
                    ?? Plan::query()
                        ->where('code', 'starter')
                        ->whereHas('prices', fn ($q) => $q->where('active', true))
                        ->first()
                    ?? Plan::query()
                        ->where('is_public', true)
                        ->whereHas('prices', fn ($q) => $q->whereIn('cycle', $cycleCandidates)->where('active', true))
                        ->first()
                    ?? Plan::query()
                        ->where('is_public', true)
                        ->whereHas('prices', fn ($q) => $q->where('active', true))
                        ->first()
                    ?? Plan::query()
                        ->whereHas('prices', fn ($q) => $q->where('active', true))
                        ->first();
            }
            $planCode = $selectedPlan ? (string) $selectedPlan->code : 'starter';
            $cycle = 'monthly';
            if ($selectedPlan) {
                $matchedPrice = PlanPrice::query()
                    ->where('plan_id', $selectedPlan->id)
                    ->whereIn('cycle', $cycleCandidates)
                    ->where('active', true)
                    ->orderByRaw("CASE WHEN cycle = 'annual' THEN 0 ELSE 1 END")
                    ->first();
                if ($matchedPrice) {
                    $cycle = (string) $matchedPrice->cycle;
                } elseif (! PlanPrice::query()->where('plan_id', $selectedPlan->id)->where('cycle', 'monthly')->where('active', true)->exists()) {
                    $fallbackPrice = PlanPrice::query()->where('plan_id', $selectedPlan->id)->where('active', true)->first();
                    if ($fallbackPrice) {
                        $cycle = (string) $fallbackPrice->cycle;
                    }
                }
            }

            /** @var CreateTenant $createTenant */
            $createTenant = app(CreateTenant::class);

            $tenant = $createTenant->handle([
                'owner_name' => $data['owner_name'],
                'email' => strtolower(trim($data['email'])),
                'password' => $data['password'],
                'business_name' => $businessName,
                'legal_name' => $businessName,
                'phone' => $data['phone'] ?? null,
                'slug' => $slug,
                'kind' => 'single_store',
                'plan_code' => $planCode,
                'cycle' => $cycle,
            ], (string) Str::uuid());

            $ownerProfile = StaffProfile::query()
                ->withoutTenancy()
                ->where('tenant_id', $tenant->id)
                ->with('user')
                ->first();

            $primaryStore = Store::withoutGlobalScope(TenantScope::class)
                ->where('tenant_id', $tenant->id)
                ->orderByDesc('is_default')
                ->first();
            $primaryCounter = $primaryStore
                ? DB::table('counters')->where('store_id', $primaryStore->id)->orderBy('code')->first()
                : null;

            $ownerUser = ($ownerProfile && $ownerProfile->user) ? $ownerProfile->user : null;

            if ($ownerUser) {
                // Self-registered owner chose their own password -> do not force password change (matches PosAppController)
                $userUpdates = [
                    'must_change_password' => false,
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('users', 'email_verified_at')) {
                    $userUpdates['email_verified_at'] = $signup['require_email_verification'] ? null : now();
                }
                DB::table('users')->where('id', $ownerUser->id)->update($userUpdates);
                $ownerUser->refresh();
            }

            if ($primaryStore && ! empty($data['store_type'])) {
                $storeType = trim((string) $data['store_type']);
                $normalizedProfile = self::normalizeOperatingProfile($storeType);
                $storeSettings = is_array($primaryStore->settings) ? $primaryStore->settings : [];
                $storeSettings['operating_profile'] = $storeType;
                $storeSettings['store_type'] = $storeType;
                $primaryStore->settings = $storeSettings;
                $primaryStore->save();
                $tenant->update(['operating_profile' => $normalizedProfile]);
            }

            if ($signup['require_admin_approval']) {
                $tenant->update(['status' => 'pending_approval']);
            }

            $tenant->refresh();

            return [
                'tenant' => $tenant,
                'ownerUser' => $ownerUser,
                'primaryStore' => $primaryStore,
                'primaryCounter' => $primaryCounter,
                'planCode' => $planCode,
            ];
        });

        /** @var Tenant $tenant */
        $tenant = $provisioned['tenant'];
        /** @var User|null $ownerUser */
        $ownerUser = $provisioned['ownerUser'];
        /** @var Store|null $primaryStore */
        $primaryStore = $provisioned['primaryStore'];
        $primaryCounter = $provisioned['primaryCounter'];
        $planCode = $provisioned['planCode'];

        $verificationSent = false;
        $consoleBaseUrl = $this->resolveConsoleBaseUrl($request, (string) $tenant->id);
        $adminBaseUrl = $this->resolveAdminBaseUrl($request);

        if ($signup['require_email_verification'] && $ownerUser) {
            $token = Str::random(48);
            Cache::put('store_email_verify:'.$token, (string) $ownerUser->id, now()->addDays(3));
            Cache::put('signup_needs_verify:'.$ownerUser->id, true, now()->addDays(14));
            try {
                $mailer = app(PlatformMailer::class);
                if ($mailer->applyConfig()) {
                    $link = $consoleBaseUrl.'/login?verify='.$token;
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
        }

        $held = $signup['require_admin_approval'] || ($signup['require_email_verification'] && $ownerUser !== null);

        if (! $held && $ownerUser) {
            $remember = $this->wantsRemember($request);
            Auth::login($ownerUser, $remember);
            $request->session()->regenerate();
            $request->session()->put('auth.started_at', now()->toIso8601String());
            $request->session()->put('auth.remembered', $remember);
            $request->session()->put('tenant_id', $tenant->id);
            if ($primaryStore) {
                $request->session()->put('store_id', $primaryStore->id);
                $request->session()->put('active_store_id', $primaryStore->id);
            }
            if ($primaryCounter) {
                $request->session()->put('active_terminal_id', $primaryCounter->id);
            }
            // Bind PG16 FORCE RLS tenant context immediately so LoginUser::profile() runs with valid scope
            $tenantContext->setTenantId((string) $tenant->id);
            $tenantContext->setStoreId($primaryStore ? (string) $primaryStore->id : null);
            $profile = $this->login->profile($ownerUser);
        } else {
            $profile = $ownerUser ? [
                'id' => $ownerUser->id,
                'name' => $ownerUser->name,
                'email' => $ownerUser->email,
                'kind' => $ownerUser->kind,
                'must_change_password' => (bool) $ownerUser->must_change_password,
                'user' => [
                    'id' => $ownerUser->id,
                    'name' => $ownerUser->name,
                    'email' => $ownerUser->email,
                    'phone' => $ownerUser->phone_e164,
                    'kind' => $ownerUser->kind,
                    'must_change_password' => (bool) $ownerUser->must_change_password,
                ],
            ] : [];
        }

        try {
            $mailer = app(PlatformMailer::class);
            $consoleUrl = $consoleBaseUrl.'/login';
            $adminTenantUrl = $adminBaseUrl.'/tenants';

            if (! empty($data['email'])) {
                $mailer->sendTemplate(
                    'tenant_welcome',
                    $data['email'],
                    [
                        'owner_name' => $data['owner_name'],
                        'owner_email' => $data['email'],
                        'tenant_name' => $businessName,
                        'console_url' => $consoleUrl,
                        'platform_name' => 'SelfX Retail Cloud',
                        'action_label' => 'Open Retail Console',
                        'action_url' => $consoleUrl,
                    ],
                    $tenant->id,
                    $tenant->id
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
                            'owner_name' => $data['owner_name'],
                            'owner_email' => $data['email'],
                            'owner_phone' => $data['phone'] ?? 'N/A',
                            'plan_name' => ucfirst($planCode),
                            'registered_at' => now()->format('d M Y, h:i A'),
                            'admin_tenant_url' => $adminTenantUrl,
                            'action_label' => 'View in Super Admin',
                            'action_url' => $adminTenantUrl,
                        ],
                        $tenant->id,
                        $tenant->id
                    );
                }
            }
        } catch (\Throwable) {
            // Non-blocking notification dispatch
        }

        if ($signup['require_email_verification'] && $signup['require_admin_approval']) {
            $message = $verificationSent
                ? 'Store created. Confirm your email, then wait for platform approval before you can sign in.'
                : 'Store created. Email confirmation is required, but the verification message could not be sent. Ask the platform admin to check mail settings.';
        } elseif ($signup['require_email_verification']) {
            $message = $verificationSent
                ? 'Store created. Confirm the email we sent before you can sign in.'
                : 'Store created, but the verification email could not be sent. Ask the platform admin to check mail settings.';
        } elseif ($signup['require_admin_approval']) {
            $message = 'Store created. A platform admin must approve it before you can sign in.';
        } else {
            $message = 'Workspace created successfully! Welcome to your SelfX retail store.';
        }

        return ApiResponse::ok(array_merge($profile, [
            'store_id' => $tenant->id,
            'branch_id' => $primaryStore?->id,
            'terminal_id' => $primaryCounter?->id,
            'verification_required' => $signup['require_email_verification'],
            'requires_email_verification' => $signup['require_email_verification'],
            'approval_required' => $signup['require_admin_approval'],
            'pending_approval' => $signup['require_admin_approval'],
            'verification_sent' => $verificationSent,
            'tenant' => [
                'id' => $tenant->id,
                'store_id' => $tenant->id,
                'name' => $tenant->name,
                'slug' => $tenant->slug,
                'email' => $tenant->email,
                'status' => $tenant->status,
            ],
            'branch' => $primaryStore ? [
                'id' => $primaryStore->id,
                'branch_id' => $primaryStore->id,
                'store_id' => $tenant->id,
                'name' => $primaryStore->name,
                'code' => $primaryStore->code,
            ] : null,
            'message' => $message,
        ]), 201);
    }

    public function verifySignupEmail(Request $request): JsonResponse
    {
        $data = $request->validate([
            'token' => ['required', 'string', 'max:80'],
        ]);

        $userId = Cache::pull('store_email_verify:'.$data['token']);
        if (! is_string($userId) || $userId === '') {
            return ApiResponse::error('auth.invalid_code', 'This verification link has expired. Register again or ask the platform admin to resend it.', 422);
        }

        Cache::forget('signup_needs_verify:'.$userId);
        User::query()->where('id', $userId)->update(['email_verified_at' => now()]);

        return ApiResponse::ok([
            'verified' => true,
            'message' => 'Email confirmed. You can sign in.',
        ]);
    }

    public function platformLogin(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
            'remember_me' => ['nullable', 'boolean'],
            'remember' => ['nullable', 'boolean'],
        ]);

        return $this->login->platform($data['email'], $data['password'], (string) $request->ip(), $this->wantsRemember($request));
    }

    public function staffLogin(Request $request): JsonResponse
    {
        $data = $request->validate([
            'identifier' => ['required_without:email', 'nullable', 'string', 'max:180'],
            'email' => ['required_without:identifier', 'nullable', 'string', 'max:180'],
            'password' => ['required', 'string'],
            'slug' => ['nullable', 'string'],
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'terminal_pin' => ['nullable', 'digits:4'],
            'remember_me' => ['nullable', 'boolean'],
            'remember' => ['nullable', 'boolean'],
        ]);

        $identifier = trim((string) ($data['identifier'] ?? $data['email'] ?? ''));
        if ($identifier === '') {
            return ApiResponse::error('validation.failed', 'Enter your email address or mobile number.', 422);
        }

        $slug = ! empty($data['slug']) ? strtolower($data['slug']) : null;
        $tenantId = null;
        if ($slug) {
            $tenantId = DB::table('tenants')->where('slug', $slug)->value('id');
        }
        if ($supplierBlocked = $this->checkSupplierAuthPolicyByIdentifier($identifier, 'email_password', $tenantId ? (string) $tenantId : null)) {
            return $supplierBlocked;
        }

        // Tenant auth policy (staff_email_password) & per-tenant lockout are enforced uniformly inside LoginUser::attempt()
        // for both slug-scoped and single-login requests (FLOW-04).
        return $this->login->staff(
            $identifier,
            $data['password'],
            (string) $request->ip(),
            $slug,
            $data['store_id'] ?? null,
            $data['branch_id'] ?? null,
            $data['terminal_id'] ?? null,
            $data['terminal_pin'] ?? null,
            $this->wantsRemember($request),
        );
    }

    public function switchStore(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'pin' => ['nullable', 'digits:4'],
        ]);

        $targetId = $data['branch_id'] ?? $data['store_id'] ?? null;
        if (! $targetId) {
            return ApiResponse::error('validation.failed', 'Select a branch.', 422);
        }

        return $this->login->switchStore($targetId, $data['terminal_id'] ?? null, $data['pin'] ?? null);
    }

    public function selectTerminal(Request $request): JsonResponse
    {
        $data = $request->validate([
            'terminal_id' => ['nullable', 'string'],
            'counter_id' => ['nullable', 'string'],
            'pin' => ['nullable', 'digits:4'],
        ]);

        $terminalId = $data['terminal_id'] ?? $data['counter_id'] ?? null;
        if (! $terminalId) {
            return ApiResponse::error('validation.failed', 'Select a terminal.', 422);
        }

        return $this->login->selectTerminal($terminalId, $data['pin'] ?? null);
    }

    public function challenge(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required_without:recovery_code', 'nullable', 'string', 'max:32'],
            'recovery_code' => ['required_without:code', 'nullable', 'string', 'max:32'],
            'remember_me' => ['nullable', 'boolean'],
            'remember' => ['nullable', 'boolean'],
        ]);
        $rememberOverride = ($request->has('remember_me') || $request->has('remember'))
            ? $this->wantsRemember($request)
            : null;
        if (! empty($data['recovery_code'])) {
            return $this->login->challengeRecovery($data['recovery_code'], $rememberOverride);
        }

        return $this->login->challenge((string) $data['code'], $rememberOverride);
    }

    public function logout(Request $request): JsonResponse
    {
        $accessToken = $request->attributes->get('sanctum_token');
        if ($accessToken instanceof PersonalAccessToken) {
            $accessToken->delete();
        }
        $user = Auth::guard('web')->user();
        Auth::guard('web')->logout();
        // Explicitly clear remember_token so any copied remember_web_* cookie can never be replayed.
        if ($user instanceof User) {
            $user->forceFill(['remember_token' => null])->saveQuietly();
        }
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return ApiResponse::ok(['ok' => true]);
    }

    /**
     * Issue a scoped Laravel Sanctum Personal Access Token for mobile apps (Flutter POS/Kiosk/Driver),
     * Print Agent, or API integrations.
     */
    public function issueToken(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        // SEC-24: Block token issuance before forced password change is completed
        if ((bool) ($user->must_change_password ?? false)) {
            return ApiResponse::error(
                'auth.password_change_required',
                'Change your temporary password before issuing API or device tokens.',
                403,
            );
        }

        $data = $request->validate([
            'device_name' => ['required', 'string', 'max:120'],
            'abilities' => ['sometimes', 'array', 'max:25'],
            'abilities.*' => ['string', 'max:80'],
            'store_id' => ['sometimes', 'nullable', 'string', 'max:64'],
            'counter_id' => ['sometimes', 'nullable', 'string', 'max:64'],
            'expires_in_days' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:30'],
            'device_id' => ['sometimes', 'nullable', 'string', 'max:120'],
            'platform' => ['sometimes', 'nullable', 'string', 'in:android,ios,windows,macos,linux,web'],
            'app_version' => ['sometimes', 'nullable', 'string', 'max:40'],
        ]);

        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->attributes->get('token_tenant_id') ?? '');
        $requestedStoreId = isset($data['store_id']) ? trim((string) $data['store_id']) : '';
        $storeId = $requestedStoreId !== '' ? $requestedStoreId : (string) ($request->session()->get('active_store_id') ?? '');
        $counterId = trim((string) ($data['counter_id'] ?? ''));

        // R2-H11: Validate requested store_id belongs to tenant (not soft-deleted) and passes branch AuthZ
        if ($user->kind !== 'platform' && $storeId !== '') {
            if (! Str::isUuid($storeId)) {
                return ApiResponse::error('validation.failed', 'Invalid store_id.', 422);
            }
            if ($tenantId === '') {
                return ApiResponse::error('permission.branch_denied', 'Active tenant context is required for store-scoped tokens.', 403);
            }
            $storeBelongsToTenant = DB::table('stores')
                ->where('id', $storeId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $storeBelongsToTenant) {
                return ApiResponse::error('permission.branch_denied', 'The requested store does not belong to this workspace.', 403);
            }
            $storeDenied = app(PermissionResolver::class)
                ->assertStoreAllowed($request, $storeId, $tenantId);
            if ($storeDenied) {
                return $storeDenied;
            }
        }
        if ($user->kind !== 'platform' && $counterId !== '') {
            if (! Str::isUuid($counterId)) {
                return ApiResponse::error('validation.failed', 'Invalid counter_id.', 422);
            }
            $counterQuery = DB::table('counters')
                ->where('id', $counterId)
                ->where('tenant_id', $tenantId);
            if ($storeId !== '') {
                $counterQuery->where('store_id', $storeId);
            }
            if (! $counterQuery->exists()) {
                return ApiResponse::error('permission.branch_denied', 'The requested counter does not belong to this store.', 403);
            }
        }

        // SEC-24: Intersect requested abilities against the user's resolved RBAC permissions
        $requested = array_values(array_filter(array_map('strval', $data['abilities'] ?? [])));
        $requested = array_values(array_filter(
            $requested,
            static fn (string $a): bool => ! str_starts_with($a, 'tenant:')
                && ! str_starts_with($a, 'store:')
                && ! str_starts_with($a, 'counter:')
                && ! str_starts_with($a, 'device:'),
        ));

        $hasWildcardAuthority = false;
        $resolvedPerms = [];
        if ($user->kind === 'platform') {
            $hasWildcardAuthority = true;
            if (Schema::hasTable('platform_roles')
                && Schema::hasColumn('users', 'platform_role_id')
                && ! empty($user->platform_role_id)) {
                $pRole = DB::table('platform_roles')->where('id', $user->platform_role_id)->first();
                $pPerms = $pRole
                    ? (is_string($pRole->permissions) ? json_decode($pRole->permissions, true) : (array) $pRole->permissions)
                    : [];
                $resolvedPerms = is_array($pPerms) ? array_values(array_map('strval', $pPerms)) : [];
                $hasWildcardAuthority = in_array('*', $resolvedPerms, true);
            }
        } elseif ($tenantId !== '') {
            $resolver = app(PermissionResolver::class);
            $roleName = $resolver->roleForUser((string) $user->id, $tenantId);
            $resolvedPerms = $resolver->permissionsForUser(
                (string) $user->id,
                $tenantId,
                $storeId !== '' ? $storeId : null,
                $request->hasSession() && (bool) $request->session()->get('impersonator_id'),
            );
            $hasWildcardAuthority = $roleName === 'owner' || in_array('*', $resolvedPerms, true);
        }

        if ($hasWildcardAuthority) {
            $grantedAbilities = $requested !== [] ? $requested : ['*'];
        } else {
            if ($requested === [] || in_array('*', $requested, true)) {
                $grantedAbilities = $resolvedPerms;
            } else {
                $grantedAbilities = array_values(array_intersect($requested, $resolvedPerms));
            }
            if ($grantedAbilities === []) {
                return ApiResponse::error(
                    'permission.denied',
                    'None of the requested token abilities are permitted for your role.',
                    403,
                );
            }
        }

        $abilities = $grantedAbilities;
        if ($tenantId !== '') {
            $abilities[] = 'tenant:'.$tenantId;
        }
        if ($storeId !== '') {
            $abilities[] = 'store:'.$storeId;
        }
        if ($counterId !== '') {
            $abilities[] = 'counter:'.$counterId;
        }
        $abilities = array_values(array_unique($abilities));

        $days = min(30, max(1, (int) ($data['expires_in_days'] ?? 30)));
        $expiresAt = now()->addDays($days);

        $newToken = $user->createToken($data['device_name'], $abilities, $expiresAt);

        $auditMeta = array_filter([
            'device_name' => $data['device_name'],
            'device_id' => isset($data['device_id']) && trim((string) $data['device_id']) !== '' ? trim((string) $data['device_id']) : null,
            'platform' => $data['platform'] ?? null,
            'app_version' => isset($data['app_version']) && trim((string) $data['app_version']) !== '' ? trim((string) $data['app_version']) : null,
            'token_id' => (string) $newToken->accessToken->id,
        ], static fn ($value): bool => $value !== null);

        ActivityLogger::record(
            tenantId: ($tenantId !== '' && Str::isUuid($tenantId)) ? $tenantId : null,
            actorId: Str::isUuid((string) $user->id) ? (string) $user->id : null,
            module: 'auth',
            action: 'auth.token_issued',
            entityType: 'personal_access_token',
            entityId: null,
            entityLabel: $data['device_name'],
            metadata: $auditMeta,
            request: $request,
        );

        return ApiResponse::ok([
            'token' => $newToken->plainTextToken,
            'plain_text_token' => $newToken->plainTextToken,
            'token_id' => $newToken->accessToken->id,
            'device_name' => $data['device_name'],
            'abilities' => $abilities,
            'expires_at' => $expiresAt->toIso8601String(),
        ], 201);
    }

    /**
     * Sliding Sanctum Bearer token rotation: issues a fresh token with renewed TTL
     * and atomically revokes the presented token so it cannot be replayed.
     */
    public function refreshToken(Request $request): JsonResponse
    {
        /** @var User|null $user */
        $user = $request->user();
        $oldToken = $request->attributes->get('sanctum_token') ?? $user?->currentAccessToken();

        if (! $oldToken instanceof PersonalAccessToken) {
            return ApiResponse::error(
                'auth.bearer_token_required',
                'A valid Sanctum Bearer token is required to refresh.',
                401,
            );
        }

        if (! $user || ($user->status ?? 'active') !== 'active') {
            return ApiResponse::error(
                'auth.unauthorized',
                'Account is inactive or unauthorized.',
                401,
            );
        }

        if ($oldToken->expires_at !== null && $oldToken->expires_at->isPast()) {
            return ApiResponse::error(
                'auth.token_expired',
                'Access token has expired. Please sign in again.',
                401,
            );
        }

        $abilities = is_array($oldToken->abilities) ? array_values($oldToken->abilities) : ['*'];
        $expiresAt = in_array('auth:pin', $abilities, true)
            ? now()->addHours(12)
            : now()->addDays(30);
        $tokenName = (string) $oldToken->name;

        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?? ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?? app(TenantContext::class)->id()
            ?? ''
        );

        $newToken = DB::transaction(function () use ($user, $oldToken, $tokenName, $abilities, $expiresAt, $tenantId) {
            $locked = PersonalAccessToken::query()
                ->whereKey($oldToken->getKey())
                ->lockForUpdate()
                ->first();

            if (! $locked || ($locked->expires_at !== null && $locked->expires_at->isPast())) {
                return null;
            }

            $issued = $user->createToken($tokenName, $abilities, $expiresAt);
            $locked->delete();

            AuditLog::write(
                $tenantId !== '' ? $tenantId : null,
                (string) $user->id,
                'auth.token_refreshed',
                (string) $issued->accessToken->id,
                [
                    'previous_token_id' => (string) $oldToken->getKey(),
                    'name' => $tokenName,
                    'expires_at' => $expiresAt->toIso8601String(),
                ],
            );

            return $issued;
        });

        if (! $newToken) {
            return ApiResponse::error(
                'auth.unauthorized',
                'Access token is invalid, expired, or already rotated.',
                401,
            );
        }

        return ApiResponse::ok([
            'token' => $newToken->plainTextToken,
            'token_id' => $newToken->accessToken->id,
            'name' => $tokenName,
            'abilities' => $abilities,
            'expires_at' => $expiresAt->toIso8601String(),
        ]);
    }

    public function listTokens(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $tokens = $user->tokens()
            ->orderByDesc('created_at')
            ->get(['id', 'name', 'abilities', 'last_used_at', 'expires_at', 'created_at']);

        return ApiResponse::ok($tokens);
    }

    public function revokeToken(Request $request, string $tokenId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $deleted = $user->tokens()->where('id', $tokenId)->delete();
        if ($deleted === 0) {
            return ApiResponse::error('resource.not_found', 'Access token not found.', 404);
        }

        return ApiResponse::ok(['revoked' => true]);
    }

    /**
     * Revoke ALL Sanctum tokens and ALL active database sessions for the authenticated user.
     * Survives cache:clear because revocation is persisted in PostgreSQL/SQLite.
     */
    public function logoutEverywhere(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->attributes->get('token_tenant_id') ?? '');

        $revokedTokens = 0;
        if (Schema::hasTable('personal_access_tokens')) {
            $revokedTokens = (int) $user->tokens()->delete();
        }
        $revokedSessions = 0;
        if (Schema::hasTable('sessions')) {
            $revokedSessions = (int) DB::table('sessions')->where('user_id', $user->id)->delete();
        }

        AuditLog::write($tenantId ?: null, (string) $user->id, 'auth.logout_everywhere', (string) $user->id);

        Auth::guard('web')->logout();
        // Revoke all persistent "Keep me signed in" cookies across all browsers/devices.
        $user->forceFill(['remember_token' => null])->saveQuietly();
        if ($request->hasSession()) {
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return ApiResponse::ok([
            'ok' => true,
            'revoked_tokens' => $revokedTokens,
            'revoked_sessions' => $revokedSessions,
        ]);
    }

    public function me(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $profile = $this->login->profile($user);
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $user->tenant_id ?? '');
        if (Schema::hasColumn('suppliers', 'user_id')) {
            $supplierRow = DB::table('suppliers')
                ->where('user_id', $user->id)
                ->when($tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
                ->whereNull('deleted_at')
                ->first(['id', 'name', 'supplier_code']);
            if ($supplierRow) {
                $profile['is_supplier'] = true;
                $profile['supplier_id'] = (string) $supplierRow->id;
                $profile['supplier_name'] = (string) $supplierRow->name;
            }
        }

        return ApiResponse::ok($profile);
    }

    private function checkSupplierAuthPolicyByIdentifier(string $identifier, string $method, ?string $tenantId = null): ?JsonResponse
    {
        if (! Schema::hasColumn('suppliers', 'user_id')) {
            return null;
        }
        $trimmed = trim($identifier);
        $userRow = null;
        if (str_contains($trimmed, '@')) {
            $userRow = DB::table('users')
                ->whereRaw('LOWER(email) = ?', [strtolower($trimmed)])
                ->first(['id']);
        } else {
            $digits = PhoneNumber::digits($trimmed);
            if (strlen($digits) >= 7) {
                $e164 = '+91'.substr($digits, -10);
                $userRow = DB::table('users')
                    ->where('phone_e164', $e164)
                    ->orWhere('phone_e164', $digits)
                    ->first(['id']);
            }
        }
        if (! $userRow) {
            return null;
        }

        return $this->checkSupplierAuthPolicyForUserId((string) $userRow->id, $method, $tenantId);
    }

    private function checkSupplierAuthPolicyByEmail(string $email, string $method, ?string $tenantId = null): ?JsonResponse
    {
        return $this->checkSupplierAuthPolicyByIdentifier($email, $method, $tenantId);
    }

    private function checkSupplierAuthPolicyForUserId(string $userId, string $method, ?string $tenantId = null): ?JsonResponse
    {
        if (! Schema::hasColumn('suppliers', 'user_id')) {
            return null;
        }
        $supplier = app(TenantContext::class)->withoutTenantScope(static fn () => DB::table('suppliers')
            ->where('user_id', $userId)
            ->when($tenantId, fn ($q) => $q->where('tenant_id', $tenantId))
            ->whereNull('deleted_at')
            ->first(['id', 'tenant_id']));
        if (! $supplier) {
            return null;
        }

        $allowed = PortalAuthController::isMethodEnabled((string) $supplier->tenant_id, 'supplier', $method);

        if (! $allowed) {
            $label = $method === 'email_password' ? 'Email & Password' : 'Mobile + OTP';

            return ApiResponse::error(
                'auth.method_disabled',
                "Supplier login via {$label} is disabled in tenant security settings.",
                403
            );
        }

        return null;
    }

    public function changePassword(Request $request): JsonResponse
    {
        if ($request->session()->get('impersonator_id')) {
            return ApiResponse::error('impersonation.denied', 'Password changes are blocked while viewing a store.', 403);
        }

        /** @var User $user */
        $user = $request->user();
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->attributes->get('token_tenant_id') ?? '');
        $tenantStrong = $tenantId !== ''
            && ((TenantSettings::forTenant($tenantId)['auth_policy']['enforce_strong_passwords'] ?? false) === true);
        $strong = ((PlatformConfig::all()['security']['require_strong_password'] ?? false) === true) || $tenantStrong;
        $rules = [
            'password' => $strong
                ? ['required', 'confirmed', 'string', 'min:8', 'regex:/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/']
                : ['required', 'confirmed', Password::min(8)],
        ];
        if (! $user->must_change_password) {
            $rules['current_password'] = ['required', 'string'];
        }
        $data = $request->validate($rules);

        if (! $user->must_change_password && ! Hash::check((string) ($data['current_password'] ?? ''), (string) $user->password)) {
            return ApiResponse::error('validation.failed', 'The current password is wrong.', 422, [
                'current_password' => ['The current password is wrong.'],
            ]);
        }

        $wasRemembered = $request->hasSession() && (bool) $request->session()->get('auth.remembered', false);
        $user->update([
            'password' => $data['password'],
            'must_change_password' => false,
        ]);
        // Rotate/clear remember_token so other remembered devices are signed out immediately.
        $user->forceFill(['remember_token' => null])->saveQuietly();
        if ($wasRemembered) {
            Auth::guard('web')->login($user->fresh(), true);
        }
        $request->session()->regenerate();
        $request->session()->put('auth.started_at', now()->toIso8601String());
        $request->session()->put('auth.remembered', $wasRemembered);
        $this->revokeTokensAndOtherSessions($user, $request->hasSession() ? $request->session()->getId() : null);

        return ApiResponse::ok($this->login->profile($user->fresh()));
    }

    public function forgotPassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:190'],
        ]);
        $email = strtolower(trim($data['email']));
        $user = User::query()->whereRaw('LOWER(email) = ?', [$email])->where('status', 'active')->first();

        // Always return generic 200 to prevent account enumeration
        if ($user) {
            $plainToken = Str::random(64);
            DB::table('password_reset_tokens')->updateOrInsert(
                ['email' => $email],
                [
                    'token' => hash('sha256', $plainToken),
                    'created_at' => now(),
                ]
            );
            try {
                // FLOW-01: Apply configured Platform SMTP credentials & link to the Console frontend URL
                app(PlatformMailer::class)->applyConfig();
                $consoleBase = $this->resolveConsoleBaseUrl($request, $this->tenantIdFor($user));
                $resetUrl = $consoleBase.'/reset-password?token='.urlencode($plainToken).'&email='.urlencode($email);
                Mail::raw(
                    "Use this link to reset your password (expires in 30 minutes):\n\n{$resetUrl}",
                    fn ($m) => $m->to($email)->subject('Password Reset Request')
                );
            } catch (\Throwable) {
                // Mail transport errors must not leak account existence
            }
        }

        return ApiResponse::ok([
            'sent' => true,
            'message' => 'If an account matches that email, a password reset link has been sent.',
        ]);
    }

    public function resetPassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:190'],
            'token' => ['required', 'string', 'min:32', 'max:128'],
            'password' => ['required', 'confirmed', Password::min(8)],
        ]);

        $email = strtolower(trim($data['email']));
        $record = DB::table('password_reset_tokens')->where('email', $email)->first();
        $expired = ! $record || Carbon::parse($record->created_at)->addMinutes(30)->isPast();
        if ($expired || ! hash_equals((string) $record->token, hash('sha256', $data['token']))) {
            return ApiResponse::error('auth.invalid_token', 'This password reset link is invalid or has expired.', 422);
        }

        $user = User::query()->whereRaw('LOWER(email) = ?', [$email])->first();
        if (! $user) {
            return ApiResponse::error('auth.invalid_token', 'This password reset link is invalid or has expired.', 422);
        }

        // FLOW-01 / SEC-23: Enforce strong password policy (platform + tenant)
        $tenantId = app(TenantContext::class)->withoutTenantScope(fn () => $this->tenantIdFor($user));
        $tenantStrong = $tenantId !== null
            && ((TenantSettings::forTenant($tenantId)['auth_policy']['enforce_strong_passwords'] ?? false) === true);
        $strong = ((PlatformConfig::all()['security']['require_strong_password'] ?? false) === true) || $tenantStrong;
        if ($strong && ! preg_match('/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/', (string) $data['password'])) {
            return ApiResponse::error(
                'validation.failed',
                'Password must be at least 8 characters and include uppercase, lowercase, and a number.',
                422,
                ['password' => ['Password must include uppercase, lowercase, and a number.']],
            );
        }

        $user->update([
            'password' => $data['password'],
            'must_change_password' => false,
        ]);
        // Invalidate all remembered devices upon password reset.
        $user->forceFill(['remember_token' => null])->saveQuietly();
        DB::table('password_reset_tokens')->where('email', $email)->delete();
        // SEC-23: Revoke ALL active Sanctum tokens and ALL DB sessions on password reset
        $this->revokeTokensAndOtherSessions($user, null);

        return ApiResponse::ok(['reset' => true]);
    }

    public function updatePassword(Request $request): JsonResponse
    {
        if ($request->session()->get('impersonator_id')) {
            return ApiResponse::error('impersonation.denied', 'Password changes are blocked while viewing a store.', 403);
        }
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->attributes->get('token_tenant_id') ?? '');
        $tenantStrong = $tenantId !== ''
            && ((TenantSettings::forTenant($tenantId)['auth_policy']['enforce_strong_passwords'] ?? false) === true);
        $strong = ((PlatformConfig::all()['security']['require_strong_password'] ?? false) === true) || $tenantStrong;
        $data = $request->validate([
            'current_password' => ['required', 'string'],
            'password' => $strong
                ? ['required', 'string', 'min:8', 'regex:/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/']
                : ['required', 'string', 'min:8'],
        ]);

        /** @var User $user */
        $user = $request->user();
        if (! Hash::check($data['current_password'], (string) $user->password)) {
            return ApiResponse::error('validation.failed', 'The current password is wrong.', 422, [
                'current_password' => ['The current password is wrong.'],
            ]);
        }

        $wasRemembered = $request->hasSession() && (bool) $request->session()->get('auth.remembered', false);
        $user->update([
            'password' => $data['password'],
            'must_change_password' => false,
        ]);
        $user->forceFill(['remember_token' => null])->saveQuietly();
        if ($request->hasSession()) {
            if ($wasRemembered) {
                Auth::guard('web')->login($user->fresh(), true);
            }
            $request->session()->regenerate();
            $request->session()->put('auth.started_at', now()->toIso8601String());
            $request->session()->put('auth.remembered', $wasRemembered);
        }
        // SEC-23 / FLOW-01: Revoke all Sanctum tokens and all other active sessions on password update
        $this->revokeTokensAndOtherSessions($user, $request->hasSession() ? $request->session()->getId() : null);

        return ApiResponse::ok($this->login->profile($user->fresh()));
    }

    public function methods(): JsonResponse
    {
        $methods = PlatformConfig::authMethods();
        $signup = PlatformConfig::signup();
        $all = PlatformConfig::all();
        $general = $all['general'] ?? [];
        $googleCfg = is_array($all['google_auth'] ?? null) ? $all['google_auth'] : [];
        $webClientId = trim((string) ($googleCfg['web_client_id'] ?? ''));
        $staffClientId = trim((string) ($googleCfg['staff_web_client_id'] ?? ''));
        $effectiveStaffId = $staffClientId !== '' ? $staffClientId : $webClientId;
        $androidClientId = trim((string) ($googleCfg['android_client_id'] ?? ''));
        $iosClientId = trim((string) ($googleCfg['ios_client_id'] ?? ''));
        $googleCustomersEnabled = (bool) ($googleCfg['enable_customers'] ?? false)
            && ($webClientId !== '' || $androidClientId !== '' || $iosClientId !== '');
        $googleStaffEnabled = (bool) ($googleCfg['enable_staff'] ?? false)
            && ($effectiveStaffId !== '' || $androidClientId !== '' || $iosClientId !== '');
        $googleLoginEnabled = $googleCustomersEnabled || $googleStaffEnabled;
        $allowSelfRegistration = ($general['allow_self_registration'] ?? true) !== false;
        $gateway = app(SmsGateway::class);

        return ApiResponse::ok([
            'email_password' => $methods['email_password'],
            'phone_otp' => $methods['phone_otp'],
            'google_login_enabled' => $googleLoginEnabled,
            'google_staff_enabled' => $googleStaffEnabled,
            'google_customers_enabled' => $googleCustomersEnabled,
            'allow_registration' => $allowSelfRegistration,
            'allow_self_registration' => $allowSelfRegistration,
            'require_email_verification' => $signup['require_email_verification'],
            'require_admin_approval' => $signup['require_admin_approval'],
            'sms_gateway_active' => $gateway->canSendArbitrary(),
            'firebase_phone_auth_enabled' => $gateway->isFirebasePhoneAuthEnabled(),
            'firebase' => $gateway->publicFirebase(),
            'user_app_appearance' => BrandConfig::userAppAppearance(),
        ]);
    }

    public function maps(): JsonResponse
    {
        $browserKey = PlatformConfig::mapsKey();
        $serverKey = PlatformConfig::mapsServerKey();

        return ApiResponse::ok([
            'api_key' => $browserKey,
            'enabled' => $browserKey !== null || $serverKey !== null,
            'places_enabled' => $serverKey !== null,
            'directions_enabled' => $serverKey !== null,
        ]);
    }

    public function requestPhoneOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile sign-in is turned off by the platform.', 403);
        }
        $data = $request->validate([
            'phone' => ['required', 'string', 'max:20'],
            'purpose' => ['required', 'in:staff,platform,register,customer'],
            'slug' => ['nullable', 'string', 'max:80'],
            'supports_firebase_auth' => ['nullable', 'boolean'],
        ]);
        if ($data['purpose'] === 'register' && (PlatformConfig::all()['general']['allow_self_registration'] ?? true) === false) {
            return ApiResponse::error('auth.method_disabled', 'New store registration is turned off.', 403);
        }
        $phone = PhoneNumber::digits($data['phone']);
        if (strlen($phone) !== 10) {
            return ApiResponse::error('validation.failed', 'Enter a 10-digit mobile number.', 422);
        }
        if (RateLimiter::tooManyAttempts('phone-otp:'.$phone, 5)) {
            return ApiResponse::error('auth.locked', 'Too many codes were requested. Wait a few minutes.', 423);
        }
        RateLimiter::hit('phone-otp:'.$phone, 600);

        $gateway = app(SmsGateway::class);
        $user = $this->userByPhone($phone, $data['purpose']);
        if (in_array($data['purpose'], ['staff', 'platform'], true) && ! $user) {
            if (! $gateway->canSendArbitrary() && ! $gateway->isFirebasePhoneAuthEnabled() && ! app()->environment(['local', 'testing'])) {
                return ApiResponse::error(
                    'sms.not_configured',
                    'Mobile OTP sign-in is unavailable because no transactional SMS gateway is configured. Please sign in with Email & Password.',
                    503
                );
            }

            // Uniform 200 prevents phone number account-enumeration oracle (AUTH-05)
            return ApiResponse::ok([
                'status' => 'sent',
                'message' => 'If an account matches this number, a verification code has been sent.',
            ]);
        }
        if ($data['purpose'] === 'staff' && $user) {
            $staffTenantId = $this->tenantIdFor($user);
            if ($staffTenantId) {
                $policy = TenantSettings::forTenant($staffTenantId)['auth_policy'] ?? [];
                if (($policy['staff_phone_otp'] ?? true) === false) {
                    return ApiResponse::error('auth.method_disabled', 'Phone OTP sign-in is disabled by your store security policy.', 403);
                }
            }
            if ($supplierBlocked = $this->checkSupplierAuthPolicyForUserId((string) $user->id, 'phone_email_otp')) {
                return $supplierBlocked;
            }
        }

        // Decoupled Firebase Phone Auth vs Super Admin Transactional SMS (CRIT-21 / D2):
        // - Platform <-> Tenant/Admin OTPs (register, staff, platform) use Super Admin transactional DLT SMS first.
        // - Customer web flows (or web clients when no transactional SMS carrier is active) can use Firebase Phone Auth
        //   when enabled under Super Admin -> Authentication and backed by platform_push_settings.
        $clientAllowsFirebase = ! $request->has('supports_firebase_auth') || (bool) $data['supports_firebase_auth'];
        $shouldUseFirebase = $clientAllowsFirebase
            && $gateway->isFirebasePhoneAuthEnabled()
            && (
                $data['purpose'] === 'customer'
                || ($data['purpose'] !== 'platform' && ! $gateway->canSendArbitrary())
            );
        if ($shouldUseFirebase) {
            return ApiResponse::ok([
                'status' => 'firebase',
                'firebase' => $gateway->publicFirebase(),
            ]);
        }

        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $sent = $gateway->send($phone, 'Your SelfX sign-in code is '.$code.'. It expires in 10 minutes.');

        if ($sent['status'] === 'quota_exceeded') {
            return ApiResponse::error('sms.quota_exceeded', $sent['detail'], 429);
        }
        if ($sent['status'] === 'failed') {
            return ApiResponse::error('sms.failed', $sent['detail'], 502);
        }
        if ($sent['status'] === 'not_configured' && ! app()->environment(['local', 'testing'])) {
            return ApiResponse::error(
                'sms.not_configured',
                'Mobile OTP sign-in is unavailable because no transactional SMS gateway is configured. Configure MSG91, Fast2SMS, Twilio, or Amazon SNS in Super Admin SMS Settings.',
                503
            );
        }

        DB::table('phone_otps')->insert([
            'id' => (string) Str::uuid7(),
            'phone' => $phone,
            'purpose' => $data['purpose'],
            'tenant_id' => $user ? $this->tenantIdFor($user) : null,
            'code_hash' => hash_hmac('sha256', $code, (string) config('app.key')),
            'attempts' => 0,
            'expires_at' => now()->addMinutes(10),
            'created_at' => now(),
        ]);

        $payload = ['status' => $sent['status']];
        if (app()->environment('local', 'testing') && in_array($sent['status'], ['not_configured', 'logged'], true)) {
            $payload['code'] = $code;
        }

        return ApiResponse::ok($payload);
    }

    public function verifyPhoneOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile sign-in is turned off by the platform.', 403);
        }
        $data = $request->validate([
            'phone' => ['required', 'string', 'max:20'],
            'code' => ['required', 'digits:6'],
            'purpose' => ['required', 'in:staff,platform,register,customer'],
            'slug' => ['nullable', 'string', 'max:80'],
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'terminal_pin' => ['nullable', 'digits:4'],
            'remember_me' => ['nullable', 'boolean'],
            'remember' => ['nullable', 'boolean'],
        ]);
        $phone = PhoneNumber::digits($data['phone']);
        $row = $this->latestOtp($phone, $data['purpose']);
        if (! $row || ! $this->otpMatches($row, $data['code'])) {
            return ApiResponse::error('auth.invalid_code', 'That code is not valid.', 422);
        }
        DB::table('phone_otps')->where('id', $row->id)->update(['verified_at' => now()]);
        if ($data['purpose'] === 'register' || $data['purpose'] === 'customer') {
            return ApiResponse::ok(['verified' => true]);
        }
        $user = $this->userByPhone($phone, $data['purpose']);
        if (! $user) {
            return ApiResponse::error('auth.invalid_credentials', 'No account uses that mobile number.', 404);
        }
        if ($data['purpose'] === 'staff') {
            if (PlatformConfig::signup()['require_email_verification'] && $user->kind === 'staff') {
                $hasEmailVerifiedCol = Schema::hasColumn('users', 'email_verified_at');
                $needsVerify = $hasEmailVerifiedCol
                    ? $user->email_verified_at === null
                    : (bool) Cache::get('signup_needs_verify:'.$user->id);
                if ($needsVerify) {
                    return ApiResponse::error('auth.email_unverified', 'Confirm your email before signing in. Open the verification message we sent.', 403);
                }
            }
            $staffTenantId = $this->tenantIdFor($user);
            if ($staffTenantId) {
                $policy = TenantSettings::forTenant($staffTenantId)['auth_policy'] ?? [];
                if (($policy['staff_phone_otp'] ?? true) === false) {
                    return ApiResponse::error('auth.method_disabled', 'Phone OTP sign-in is disabled by your store security policy.', 403);
                }
            }
            if ($supplierBlocked = $this->checkSupplierAuthPolicyForUserId((string) $user->id, 'phone_email_otp')) {
                return $supplierBlocked;
            }
        }

        return $this->login->loginVerified(
            $user,
            (string) $request->ip(),
            $data['slug'] ?? null,
            $data['store_id'] ?? null,
            $data['branch_id'] ?? null,
            $data['terminal_id'] ?? null,
            $data['terminal_pin'] ?? null,
            $this->wantsRemember($request),
        );
    }

    public function firebasePhone(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile sign-in is turned off by the platform.', 403);
        }
        $data = $request->validate([
            'id_token' => ['required', 'string', 'max:4000'],
            'purpose' => ['required', 'in:staff,platform,register,customer'],
            'slug' => ['nullable', 'string', 'max:80'],
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'terminal_pin' => ['nullable', 'digits:4'],
            'remember_me' => ['nullable', 'boolean'],
            'remember' => ['nullable', 'boolean'],
        ]);
        $firebase = app(SmsGateway::class)->publicFirebase();
        if (empty($firebase['active'])) {
            return ApiResponse::error('sms.not_configured', 'Firebase Phone Auth is not enabled or Firebase Web Config is incomplete.', 422);
        }
        // SEC-11: Cache consumed Firebase ID token hash for 1 hour to prevent replay attacks
        $tokenHash = hash('sha256', (string) $data['id_token']);
        if (! Cache::add('firebase_id_token:'.$tokenHash, true, now()->addHour())) {
            return ApiResponse::error('auth.token_replayed', 'This Firebase sign-in token has already been used.', 401);
        }

        $lookup = Http::connectTimeout(3)->timeout(12)->post(
            'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='.urlencode((string) $firebase['api_key']),
            ['idToken' => $data['id_token']],
        );
        $rawPhone = trim((string) $lookup->json('users.0.phoneNumber'));
        $e164Phone = PhoneNumber::normalizeE164($rawPhone);
        $phone = PhoneNumber::digits($rawPhone);
        if (! $lookup->successful() || strlen($phone) !== 10 || $e164Phone === '') {
            Cache::forget('firebase_id_token:'.$tokenHash);

            return ApiResponse::error('auth.invalid_code', 'That Firebase sign-in could not be checked.', 401);
        }
        if ($data['purpose'] === 'register' || $data['purpose'] === 'customer') {
            DB::table('phone_otps')->insert([
                'id' => (string) Str::uuid7(),
                'phone' => $phone,
                'purpose' => $data['purpose'],
                'tenant_id' => null,
                'code_hash' => hash_hmac('sha256', 'firebase_verified', (string) config('app.key')),
                'attempts' => 0,
                'verified_at' => now(),
                'expires_at' => now()->addMinutes(30),
                'created_at' => now(),
            ]);

            return ApiResponse::ok(['verified' => true, 'phone' => $phone, 'phone_e164' => $e164Phone]);
        }
        // SEC-11: Require full E.164 country prefix match (never let +1 match +91 victim via last-10 truncation)
        $user = $this->userByPhone($e164Phone, $data['purpose'], true);
        if (! $user) {
            return ApiResponse::error('auth.invalid_credentials', 'No account uses that mobile number.', 404);
        }
        if ($data['purpose'] === 'staff') {
            if (PlatformConfig::signup()['require_email_verification'] && $user->kind === 'staff') {
                $hasEmailVerifiedCol = Schema::hasColumn('users', 'email_verified_at');
                $needsVerify = $hasEmailVerifiedCol
                    ? $user->email_verified_at === null
                    : (bool) Cache::get('signup_needs_verify:'.$user->id);
                if ($needsVerify) {
                    return ApiResponse::error('auth.email_unverified', 'Confirm your email before signing in. Open the verification message we sent.', 403);
                }
            }
            $staffTenantId = $this->tenantIdFor($user);
            if ($staffTenantId) {
                $policy = TenantSettings::forTenant($staffTenantId)['auth_policy'] ?? [];
                if (($policy['staff_phone_otp'] ?? true) === false) {
                    return ApiResponse::error('auth.method_disabled', 'Phone OTP sign-in is disabled by your store security policy.', 403);
                }
            }
            if ($supplierBlocked = $this->checkSupplierAuthPolicyForUserId((string) $user->id, 'phone_email_otp')) {
                return $supplierBlocked;
            }
        }

        return $this->login->loginVerified(
            $user,
            (string) $request->ip(),
            $data['slug'] ?? null,
            $data['store_id'] ?? null,
            $data['branch_id'] ?? null,
            $data['terminal_id'] ?? null,
            $data['terminal_pin'] ?? null,
            $this->wantsRemember($request),
        );
    }

    private function wantsRemember(Request $request): bool
    {
        return $request->boolean('remember_me') || $request->boolean('remember');
    }

    private function userByPhone(string $phone, string $purpose, bool $strictE164 = false): ?User
    {
        if (! in_array($purpose, ['staff', 'platform'], true)) {
            return null;
        }
        $kinds = $purpose === 'platform' ? ['platform'] : ['staff', 'platform'];
        $trimmed = trim($phone);
        $e164 = PhoneNumber::normalizeE164($trimmed);
        $digits10 = PhoneNumber::digits($trimmed);

        // FLOW-07: Indexed WHERE lookup instead of loading all active users into PHP memory
        $candidates = array_values(array_unique(array_filter([
            $trimmed,
            $e164,
            // Only match bare 10-digit legacy rows when prefix is domestic +91
            str_starts_with($e164, '+91') && strlen($digits10) === 10 ? $digits10 : null,
            str_starts_with($e164, '+91') && strlen($digits10) === 10 ? '91'.$digits10 : null,
            str_starts_with($e164, '+91') && strlen($digits10) === 10 ? '+91'.$digits10 : null,
        ])));

        if ($candidates === []) {
            return null;
        }

        $matched = User::query()
            ->whereIn('kind', $kinds)
            ->where('status', 'active')
            ->whereIn('phone_e164', $candidates)
            ->first();

        if (! $matched) {
            return null;
        }

        if ($strictE164 && ! PhoneNumber::matchesE164($e164, (string) $matched->phone_e164)) {
            return null;
        }

        return $matched;
    }

    private function revokeTokensAndOtherSessions(User $user, ?string $keepSessionId): void
    {
        if (Schema::hasTable('personal_access_tokens')) {
            $user->tokens()->delete();
        }
        if (Schema::hasTable('sessions')) {
            $q = DB::table('sessions')->where('user_id', $user->id);
            if ($keepSessionId !== null && $keepSessionId !== '') {
                $q->where('id', '!=', $keepSessionId);
            }
            $q->delete();
        }
    }

    private function resolveConsoleBaseUrl(Request $request, ?string $tenantId = null): string
    {
        return UrlResolver::consoleUrl('', $tenantId);
    }

    private function resolveAdminBaseUrl(Request $request): string
    {
        return UrlResolver::adminUrl();
    }

    private function tenantIdFor(User $user): ?string
    {
        $tenantId = app(TenantContext::class)->withoutTenantScope(
            static fn () => DB::table('staff_profiles')->where('user_id', $user->id)->value('tenant_id')
        );

        return $tenantId ? (string) $tenantId : null;
    }

    private static function normalizeOperatingProfile(string $raw): string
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

    private function latestOtp(string $phone, string $purpose): ?object
    {
        return DB::table('phone_otps')
            ->where('phone', $phone)
            ->where('purpose', $purpose)
            ->whereNull('verified_at')
            ->orderByDesc('created_at')
            ->first();
    }

    private function otpMatches(object $row, string $code): bool
    {
        if (now()->greaterThan($row->expires_at) || (int) $row->attempts >= 5) {
            return false;
        }
        $expected = hash_hmac('sha256', $code, (string) config('app.key'));
        if (! hash_equals((string) $row->code_hash, $expected)) {
            DB::table('phone_otps')->where('id', $row->id)->increment('attempts');

            return false;
        }

        return true;
    }
}
