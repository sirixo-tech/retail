<?php

namespace App\Modules\Identity\Actions;

use App\Modules\Catalog\Support\SharedCatalogStatus;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionCatalog;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Identity\Support\Totp;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Http\Controllers\TenantNavigationController;
use App\Support\ApiResponse;
use App\Support\BusinessFeatures;
use App\Support\BusinessModules;
use App\Support\PhoneNumber;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;

class LoginUser
{
    public function platform(string $email, string $password, string $ip, bool $remember = false): JsonResponse
    {
        if (! PlatformConfig::authMethods()['email_password']) {
            return ApiResponse::error('auth.method_disabled', 'Email sign-in is turned off by the platform.', 403);
        }

        return $this->attempt($email, $password, $ip, 'platform', null, null, null, null, null, $remember);
    }

    public function staff(
        string $email,
        string $password,
        string $ip,
        ?string $slug = null,
        ?string $storeId = null,
        ?string $branchId = null,
        ?string $terminalId = null,
        ?string $terminalPin = null,
        bool $remember = false
    ): JsonResponse {
        if (! PlatformConfig::authMethods()['email_password']) {
            return ApiResponse::error('auth.method_disabled', 'Email sign-in is turned off by the platform.', 403);
        }

        return $this->attempt($email, $password, $ip, 'staff', $slug, $storeId, $branchId, $terminalId, $terminalPin, $remember);
    }

    public function loginVerified(
        User $user,
        string $ip,
        ?string $slug = null,
        ?string $storeId = null,
        ?string $branchId = null,
        ?string $terminalId = null,
        ?string $terminalPin = null,
        bool $remember = false
    ): JsonResponse {
        if ($user->status !== 'active') {
            return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
        }

        return $this->establish($user, $ip, (string) $user->kind, $slug, $storeId, $branchId, $terminalId, $terminalPin, $remember);
    }

    private function attempt(
        string $email,
        string $password,
        string $ip,
        string $kind,
        ?string $slug,
        ?string $storeId = null,
        ?string $branchId = null,
        ?string $terminalId = null,
        ?string $terminalPin = null,
        bool $remember = false
    ): JsonResponse {
        $security = PlatformConfig::all()['security'] ?? [];
        $maxAttempts = max(3, (int) ($security['max_login_attempts'] ?? 10));
        $lockMinutes = max(1, (int) ($security['lockout_duration_minutes'] ?? 60));
        $normalizedIdentifier = trim($email);
        $isEmail = str_contains($normalizedIdentifier, '@');
        $lookupKey = $isEmail ? strtolower($normalizedIdentifier) : PhoneNumber::digits($normalizedIdentifier);

        $failures = DB::table('login_attempts')
            ->where('email', $lookupKey !== '' ? $lookupKey : $normalizedIdentifier)
            ->where('succeeded', false)
            ->where('created_at', '>=', now()->subMinutes($lockMinutes))
            ->count();

        if ($failures >= $maxAttempts) {
            return ApiResponse::error('auth.locked', "Too many attempts. Try again in {$lockMinutes} minutes.", 423);
        }

        $user = $this->findUserByIdentifier($normalizedIdentifier, $kind);
        $passwordOk = $user && $user->password && Hash::check($password, $user->password);

        if (! $user || ! $passwordOk) {
            $altKind = $kind === 'staff' ? 'platform' : 'staff';
            $altUser = $this->findUserByIdentifier($normalizedIdentifier, $altKind);
            if ($altUser && $altUser->password && Hash::check($password, $altUser->password)) {
                return $this->attempt($normalizedIdentifier, $password, $ip, $altKind, $slug, $storeId, $branchId, $terminalId, $terminalPin, $remember);
            }
        }

        // FLOW-04 / ARCH-001: Resolve tenant auth policy & lockout even on single-login without slug
        $policyTenantId = null;
        if ($user && $kind === 'staff') {
            $policyTenantId = app(TenantContext::class)->withoutTenantScope(function () use ($user, $slug, $storeId, $branchId): ?string {
                if ($slug) {
                    $bySlug = DB::table('tenants')->whereRaw('LOWER(slug) = ?', [strtolower($slug)])->value('id');
                    if ($bySlug) {
                        return (string) $bySlug;
                    }
                }
                if ($branchId) {
                    $byBranch = DB::table('stores')->where('id', $branchId)->value('tenant_id');
                    if ($byBranch) {
                        return (string) $byBranch;
                    }
                }
                if ($storeId) {
                    $byStore = DB::table('stores')->where('id', $storeId)->value('tenant_id')
                        ?: DB::table('tenants')->where('id', $storeId)->value('id');
                    if ($byStore) {
                        return (string) $byStore;
                    }
                }
                $firstTenant = DB::table('staff_profiles')
                    ->where('user_id', $user->id)
                    ->where('status', 'active')
                    ->orderBy('created_at')
                    ->value('tenant_id');

                return $firstTenant ? (string) $firstTenant : null;
            });

            if ($policyTenantId !== null) {
                $policy = TenantSettings::forTenant($policyTenantId)['auth_policy'] ?? [];
                if (($policy['staff_email_password'] ?? true) === false) {
                    return ApiResponse::error('auth.method_disabled', 'Password sign-in is disabled by store login policy.', 403);
                }
                $lockKey = 'tenant_login_lock:'.$policyTenantId.':'.strtolower($normalizedIdentifier);
                $failKey = 'tenant_login_fail:'.$policyTenantId.':'.strtolower($normalizedIdentifier);
                if (Cache::has($lockKey)) {
                    return ApiResponse::error('auth.locked', 'Account temporarily locked due to too many failed login attempts. Try again later.', 429);
                }
                if (! $passwordOk) {
                    $tenantMaxAttempts = max(3, (int) ($policy['max_failed_login_attempts'] ?? 5));
                    $tenantLockMins = max(1, (int) ($policy['lockout_minutes'] ?? 15));
                    $tenantFails = (int) Cache::get($failKey, 0) + 1;
                    Cache::put($failKey, $tenantFails, now()->addMinutes($tenantLockMins));
                    if ($tenantFails >= $tenantMaxAttempts) {
                        Cache::put($lockKey, true, now()->addMinutes($tenantLockMins));
                    }
                } else {
                    Cache::forget($failKey);
                    Cache::forget($lockKey);
                }
            }
        }

        if (! $passwordOk || ! $user) {
            DB::table('login_attempts')->insert([
                'email' => $lookupKey !== '' ? $lookupKey : $normalizedIdentifier,
                'ip' => $ip,
                'succeeded' => false,
                'created_at' => now(),
            ]);

            return ApiResponse::error('auth.invalid_credentials', 'Those details do not match.', 401);
        }

        if ($user->status !== 'active') {
            return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
        }

        // FLOW-02: Enforce email verification from DB `users.email_verified_at` (not stale Cache-only)
        if (PlatformConfig::signup()['require_email_verification'] && $user->kind === 'staff') {
            $hasEmailVerifiedCol = Schema::hasColumn('users', 'email_verified_at');
            $needsVerify = $hasEmailVerifiedCol
                ? $user->email_verified_at === null
                : (bool) Cache::get('signup_needs_verify:'.$user->id);
            if ($needsVerify) {
                return ApiResponse::error('auth.email_unverified', 'Confirm your email before signing in. Open the verification message we sent.', 403);
            }
        }

        return $this->establish($user, $ip, $kind, $slug, $storeId, $branchId, $terminalId, $terminalPin, $remember);
    }

    private function establish(
        User $user,
        string $ip,
        string $kind,
        ?string $slug,
        ?string $storeId = null,
        ?string $branchId = null,
        ?string $terminalId = null,
        ?string $terminalPin = null,
        bool $remember = false
    ): JsonResponse {
        $email = (string) $user->email;

        if ($kind === 'staff') {
            $tenantContext = app(TenantContext::class);

            // ARCH-001: Wrap pre-tenant staff_profiles/stores/franchises lookups in withoutTenantScope()
            $preAuth = $tenantContext->withoutTenantScope(function () use ($user, $branchId, $storeId, $slug, $terminalId, $terminalPin) {
                $allProfiles = DB::table('staff_profiles')
                    ->join('tenants', 'tenants.id', '=', 'staff_profiles.tenant_id')
                    ->where('staff_profiles.user_id', $user->id)
                    ->whereNull('tenants.deleted_at')
                    ->where('tenants.status', '!=', 'suspended')
                    ->select([
                        'staff_profiles.tenant_id',
                        'staff_profiles.status as staff_status',
                        'tenants.name as tenant_name',
                        'tenants.slug as tenant_slug',
                        'tenants.kind as tenant_kind',
                    ])
                    ->get();

                if ($allProfiles->isEmpty()) {
                    return ApiResponse::error('auth.invalid_credentials', 'No active store associated with this account.', 401);
                }

                $profiles = $allProfiles
                    ->filter(static fn ($p): bool => (string) ($p->staff_status ?? 'active') === 'active')
                    ->values();

                if ($profiles->isEmpty()) {
                    return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
                }

                $selectedTenantId = null;
                $selectedStoreId = null;

                // 1. Check explicit branch_id first
                if ($branchId) {
                    $branchRow = DB::table('stores')
                        ->where(fn ($q) => $q->where('id', $branchId)->orWhere('code', strtoupper($branchId)))
                        ->whereIn('tenant_id', $allProfiles->pluck('tenant_id'))
                        ->first();
                    if ($branchRow) {
                        if (! $profiles->contains('tenant_id', $branchRow->tenant_id)) {
                            return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
                        }
                        $selectedTenantId = $branchRow->tenant_id;
                        $selectedStoreId = $branchRow->id;
                    }
                }

                // 2. Check store_id (can be either a branch UUID in `stores` OR a tenant UUID in `tenants`)
                if (! $selectedTenantId && $storeId) {
                    $store = DB::table('stores')->where('id', $storeId)->first();
                    if ($store && $allProfiles->contains('tenant_id', $store->tenant_id)) {
                        if (! $profiles->contains('tenant_id', $store->tenant_id)) {
                            return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
                        }
                        $selectedTenantId = $store->tenant_id;
                        $selectedStoreId = $store->id;
                    } elseif ($allProfiles->contains('tenant_id', $storeId)) {
                        if (! $profiles->contains('tenant_id', $storeId)) {
                            return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
                        }
                        $selectedTenantId = $storeId;
                    }
                }

                // 3. Fallback to slug if provided
                if (! $selectedTenantId && $slug) {
                    $matchedAll = $allProfiles->firstWhere('tenant_slug', strtolower($slug));
                    if ($matchedAll) {
                        if ((string) ($matchedAll->staff_status ?? 'active') !== 'active') {
                            return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
                        }
                        $selectedTenantId = $matchedAll->tenant_id;
                    } else {
                        $st = DB::table('stores')
                            ->where('public_slug', strtolower($slug))
                            ->whereIn('tenant_id', $allProfiles->pluck('tenant_id'))
                            ->first();
                        if ($st) {
                            if (! $profiles->contains('tenant_id', $st->tenant_id)) {
                                return ApiResponse::error('auth.disabled', 'This account is not active.', 403);
                            }
                            $selectedTenantId = $st->tenant_id;
                            $selectedStoreId = $st->id;
                        }
                    }
                }

                // Franchise partner accounts belong strictly to the Franchise Portal, never Tenant Console login
                $pinnedFranchise = $this->resolvePinnedFranchise($user->id, $selectedTenantId);
                if ($pinnedFranchise) {
                    return ApiResponse::error(
                        'auth.franchise_portal_only',
                        'Franchise partner accounts are separate from the Tenant Console. Please sign in at /franchise-portal.',
                        403
                    );
                }

                // Decision #16: Block Console/POS login for staff pending role assignment (0 model_has_roles rows)
                $resolver = app(PermissionResolver::class);
                if ($selectedTenantId) {
                    if ($resolver->roleForUser((string) $user->id, (string) $selectedTenantId) === null) {
                        return ApiResponse::error(
                            'auth.pending_role_assignment',
                            'Your staff account is pending role assignment by your Store Admin.',
                            403
                        );
                    }
                } else {
                    $profilesWithRole = $profiles
                        ->filter(static fn ($p): bool => $resolver->roleForUser((string) $user->id, (string) $p->tenant_id) !== null)
                        ->values();
                    if ($profilesWithRole->isEmpty()) {
                        return ApiResponse::error(
                            'auth.pending_role_assignment',
                            'Your staff account is pending role assignment by your Store Admin.',
                            403
                        );
                    }
                    $profiles = $profilesWithRole;
                }

                $franchiseStoreIds = DB::table('franchises')
                    ->whereIn('tenant_id', $profiles->pluck('tenant_id'))
                    ->whereNotNull('store_id')
                    ->pluck('store_id')
                    ->map(fn ($id) => (string) $id)
                    ->all();

                if ($selectedStoreId && in_array((string) $selectedStoreId, $franchiseStoreIds, true)) {
                    $selectedStoreId = null;
                }

                $assignedByTenant = [];
                foreach ($profiles->pluck('tenant_id')->unique() as $profileTenantId) {
                    $assignedByTenant[(string) $profileTenantId] = $resolver->assignedStoreIds(
                        (string) $user->id,
                        (string) $profileTenantId,
                        false,
                    );
                }

                $stores = DB::table('stores')
                    ->whereIn('tenant_id', $profiles->pluck('tenant_id'))
                    ->when(! empty($franchiseStoreIds), fn ($q) => $q->whereNotIn('id', $franchiseStoreIds))
                    ->whereNull('deleted_at')
                    ->where('status', 'active')
                    ->orderByDesc('is_default')
                    ->orderBy('name')
                    ->get(['id', 'tenant_id', 'name', 'code', 'public_slug', 'city', 'address_line', 'is_default', 'location_role'])
                    ->filter(static function ($s) use ($assignedByTenant): bool {
                        $allowed = $assignedByTenant[(string) $s->tenant_id] ?? null;

                        return $allowed === null || in_array((string) $s->id, $allowed, true);
                    })
                    ->values();

                if ($selectedTenantId) {
                    $allowedForSelected = $assignedByTenant[(string) $selectedTenantId] ?? null;
                    if ($allowedForSelected !== null && $selectedStoreId && ! in_array((string) $selectedStoreId, $allowedForSelected, true)) {
                        $selectedStoreId = null;
                    }
                }

                if ($stores->isEmpty()) {
                    return ApiResponse::error('permission.branch_denied', 'No active assigned branch or warehouse found for this account.', 403);
                }

                if ($selectedTenantId && ! $selectedStoreId) {
                    $tenantBranches = $stores->where('tenant_id', $selectedTenantId)->values();
                    $allowedForSelected = $assignedByTenant[(string) $selectedTenantId] ?? null;
                    if ($allowedForSelected !== null && $allowedForSelected !== []) {
                        $firstAssigned = $tenantBranches->firstWhere('id', $allowedForSelected[0]) ?? $tenantBranches->first();
                        $selectedStoreId = $firstAssigned?->id;
                    } elseif ($allowedForSelected === null) {
                        $defaultBranch = $tenantBranches->firstWhere('is_default', 1) ?? $tenantBranches->first();
                        $selectedStoreId = $defaultBranch?->id;
                    }
                }

                $explicitBranchChosen = (bool) ($pinnedFranchise || $branchId || ($storeId && DB::table('stores')->where('id', $storeId)->exists()));

                if (! $selectedTenantId) {
                    if ($stores->count() === 1) {
                        $first = $stores->first();
                        $selectedTenantId = $first->tenant_id;
                        $selectedStoreId = $first->id;
                    } else {
                        $firstBranch = $stores->first();
                        $allowedForFirst = $assignedByTenant[(string) $firstBranch->tenant_id] ?? null;
                        if ($allowedForFirst !== null && $allowedForFirst !== []) {
                            $picked = $stores->firstWhere('id', $allowedForFirst[0]) ?? $firstBranch;
                            $selectedTenantId = $picked->tenant_id;
                            $selectedStoreId = $picked->id;
                        } else {
                            $defaultBranch = $stores->firstWhere('is_default', 1) ?? $firstBranch;
                            $selectedTenantId = $defaultBranch->tenant_id;
                            $selectedStoreId = $defaultBranch->id;
                        }
                    }
                }

                if (! $selectedTenantId) {
                    return ApiResponse::error('auth.invalid_credentials', 'Those details do not match.', 401);
                }

                if ($resolver->roleForUser((string) $user->id, (string) $selectedTenantId) === null) {
                    return ApiResponse::error(
                        'auth.pending_role_assignment',
                        'Your staff account is pending role assignment by your Store Admin.',
                        403
                    );
                }

                $selectedTenantStatus = DB::table('tenants')->where('id', $selectedTenantId)->value('status');
                if ($selectedTenantStatus === 'pending_approval' || Cache::get("signup_needs_approval:{$selectedTenantId}")) {
                    return ApiResponse::error('auth.pending_approval', 'This store is waiting for platform approval.', 403);
                }

                $selectedTerminalId = null;
                if ($terminalId && $selectedStoreId) {
                    $counter = DB::table('counters')
                        ->where('store_id', $selectedStoreId)
                        ->where(fn ($q) => $q->where('id', $terminalId)->orWhere('code', strtoupper($terminalId)))
                        ->first();
                    if (! $counter) {
                        return ApiResponse::error('resource.not_found', 'Terminal not found for this branch.', 404);
                    }
                    if (! empty($counter->pin_hash)) {
                        if (! $terminalPin || ! Hash::check($terminalPin, (string) $counter->pin_hash)) {
                            return ApiResponse::error('auth.invalid_pin', 'Valid terminal PIN required for this device.', 401);
                        }
                    }
                    $selectedTerminalId = $counter->id;
                }

                return [
                    'selectedTenantId' => (string) $selectedTenantId,
                    'selectedStoreId' => $selectedStoreId ? (string) $selectedStoreId : null,
                    'selectedTerminalId' => $selectedTerminalId ? (string) $selectedTerminalId : null,
                    'explicitBranchChosen' => $explicitBranchChosen,
                    'storesCount' => $stores->count(),
                ];
            });

            if ($preAuth instanceof JsonResponse) {
                return $preAuth;
            }

            $selectedTenantId = $preAuth['selectedTenantId'];
            $selectedStoreId = $preAuth['selectedStoreId'];
            $selectedTerminalId = $preAuth['selectedTerminalId'];
            $explicitBranchChosen = $preAuth['explicitBranchChosen'];
            $storesCount = $preAuth['storesCount'];

            $tenantContext->setTenantId($selectedTenantId);

            session()->forget('impersonating_franchise_id');
            session([
                'tenant_id' => $selectedTenantId,
                'store_id' => $selectedStoreId,
                'active_store_id' => $selectedStoreId,
                'active_terminal_id' => $selectedTerminalId,
            ]);

            if (! $explicitBranchChosen && $storesCount > 1 && ! $user->two_factor_confirmed_at) {
                Auth::login($user, $remember);
                session()->regenerate();
                // FLOW-04 / SEC-25: Complete auth.started_at, auth.remembered, enforceSingleSession, and require_two_factor on multi-branch logins too
                session([
                    'auth.started_at' => now()->toIso8601String(),
                    'auth.remembered' => $remember,
                ]);
                $this->enforceSingleSession($user);
                DB::table('login_attempts')->insert([
                    'email' => $email,
                    'ip' => $ip,
                    'succeeded' => true,
                    'created_at' => now(),
                ]);

                $profileData = $this->profile($user);
                $policy = TenantSettings::forTenant($selectedTenantId)['auth_policy'] ?? [];
                if (($policy['require_two_factor'] ?? false) === true) {
                    session(['auth.must_setup_2fa' => true]);
                    $profileData['require_two_factor_setup'] = true;
                }

                return ApiResponse::ok(array_merge($profileData, [
                    'require_branch_selection' => true,
                    'branches' => $profileData['branches'],
                    'profile' => $profileData,
                ]));
            }
        }

        if ($kind === 'platform' && ! session('tenant_id')) {
            $firstTenant = DB::table('tenants')->whereNull('deleted_at')->where('status', '!=', 'suspended')->first();
            if ($firstTenant) {
                $firstStore = DB::table('stores')->where('tenant_id', $firstTenant->id)->where('is_default', true)->first()
                    ?? DB::table('stores')->where('tenant_id', $firstTenant->id)->first();
                session([
                    'tenant_id' => $firstTenant->id,
                    'active_store_id' => $firstStore?->id,
                ]);
            }
        }

        if ($user->two_factor_confirmed_at) {
            session([
                'two_factor.pending_user_id' => $user->id,
                'two_factor.pending_ip' => $ip,
                'two_factor.pending_expires_at' => now()->addMinutes(5)->timestamp,
                'two_factor.pending_attempts' => 0,
                'two_factor.pending_remember' => $remember,
            ]);

            return ApiResponse::ok(['two_factor' => true]);
        }

        Auth::login($user, $remember);
        session()->regenerate();
        session([
            'auth.started_at' => now()->toIso8601String(),
            'auth.remembered' => $remember,
        ]);
        $this->enforceSingleSession($user);
        DB::table('login_attempts')->insert([
            'email' => $email,
            'ip' => $ip,
            'succeeded' => true,
            'created_at' => now(),
        ]);

        $profile = $this->profile($user);
        if ($kind === 'staff' && ! $user->two_factor_confirmed_at) {
            $activeTenantId = (string) (session('tenant_id') ?? '');
            if ($activeTenantId !== '') {
                $policy = TenantSettings::forTenant($activeTenantId)['auth_policy'] ?? [];
                if (($policy['require_two_factor'] ?? false) === true) {
                    session(['auth.must_setup_2fa' => true]);
                    $profile['require_two_factor_setup'] = true;
                }
            }
        }

        return ApiResponse::ok($profile);
    }

    public function challenge(string $code, ?bool $rememberOverride = null): JsonResponse
    {
        $userId = session('two_factor.pending_user_id');
        $expiresAt = (int) (session('two_factor.pending_expires_at') ?? 0);
        $attempts = (int) (session('two_factor.pending_attempts') ?? 0);
        $pendingRemember = (bool) session('two_factor.pending_remember', false);

        if (! $userId || ($expiresAt > 0 && time() > $expiresAt)) {
            session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember']);

            return ApiResponse::error('auth.expired', 'Two-factor challenge expired. Sign in again.', 401);
        }
        if ($attempts >= 5) {
            session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember']);

            return ApiResponse::error('auth.locked', 'Too many failed two-factor attempts. Sign in again.', 429);
        }

        $user = User::query()->find($userId);
        $rawSecret = null;
        if ($user && $user->two_factor_secret) {
            try {
                $rawSecret = Crypt::decryptString((string) $user->two_factor_secret);
            } catch (\Throwable) {
                // Legacy plaintext fallback
                $rawSecret = (string) $user->two_factor_secret;
            }
        }
        if (! $user || ! $rawSecret || ! Totp::verify($rawSecret, $code, (string) $user->id)) {
            $nextAttempts = $attempts + 1;
            session(['two_factor.pending_attempts' => $nextAttempts]);
            if ($nextAttempts >= 5) {
                session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember']);

                return ApiResponse::error('auth.locked', 'Too many failed two-factor attempts. Sign in again.', 429);
            }

            return ApiResponse::error('auth.invalid_code', 'That code is not valid.', 401);
        }

        $remember = $rememberOverride ?? $pendingRemember;
        session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember', 'auth.must_setup_2fa']);
        Auth::login($user, $remember);
        session()->regenerate();
        session([
            'auth.started_at' => now()->toIso8601String(),
            'auth.remembered' => $remember,
        ]);
        $this->enforceSingleSession($user);

        return ApiResponse::ok($this->profile($user));
    }

    public function challengeRecovery(string $code, ?bool $rememberOverride = null): JsonResponse
    {
        $userId = session('two_factor.pending_user_id');
        $expiresAt = (int) (session('two_factor.pending_expires_at') ?? 0);
        $attempts = (int) (session('two_factor.pending_attempts') ?? 0);
        $pendingRemember = (bool) session('two_factor.pending_remember', false);

        if (! $userId || ($expiresAt > 0 && time() > $expiresAt)) {
            session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember']);

            return ApiResponse::error('auth.expired', 'Two-factor challenge expired. Sign in again.', 401);
        }
        if ($attempts >= 5) {
            session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember']);

            return ApiResponse::error('auth.locked', 'Too many failed two-factor attempts. Sign in again.', 429);
        }

        $user = User::query()->find($userId);
        $normalized = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $code) ?? '');
        if (! $user || strlen($normalized) < 8) {
            session(['two_factor.pending_attempts' => $attempts + 1]);

            return ApiResponse::error('auth.invalid_code', 'That recovery code is not valid.', 401);
        }
        $rows = DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->whereNull('used_at')->get();
        $match = $rows->first(fn ($row) => Hash::check($normalized, (string) $row->code_hash));
        if (! $match) {
            $nextAttempts = $attempts + 1;
            session(['two_factor.pending_attempts' => $nextAttempts]);
            if ($nextAttempts >= 5) {
                session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember']);

                return ApiResponse::error('auth.locked', 'Too many failed two-factor attempts. Sign in again.', 429);
            }

            return ApiResponse::error('auth.invalid_code', 'That recovery code is not valid.', 401);
        }
        DB::table('two_factor_recovery_codes')->where('id', $match->id)->update(['used_at' => now(), 'updated_at' => now()]);
        $remember = $rememberOverride ?? $pendingRemember;
        session()->forget(['two_factor.pending_user_id', 'two_factor.pending_ip', 'two_factor.pending_expires_at', 'two_factor.pending_attempts', 'two_factor.pending_remember', 'auth.must_setup_2fa']);
        Auth::login($user, $remember);
        session()->regenerate();
        session([
            'auth.started_at' => now()->toIso8601String(),
            'auth.remembered' => $remember,
        ]);
        $this->enforceSingleSession($user);

        return ApiResponse::ok($this->profile($user));
    }

    private function enforceSingleSession(User $user): void
    {
        $forceSingle = ! empty(PlatformConfig::all()['security']['force_single_session']);
        $tenantId = (string) (session('tenant_id') ?? '');
        if (! $forceSingle && $tenantId !== '') {
            $policy = TenantSettings::forTenant($tenantId)['auth_policy'] ?? [];
            if (($policy['allow_concurrent_sessions'] ?? true) === false) {
                $forceSingle = true;
            }
        }
        if (! $forceSingle) {
            return;
        }
        if (Schema::hasTable('sessions')) {
            DB::table('sessions')->where('user_id', $user->id)->where('id', '!=', session()->getId())->delete();
        }
        if (Schema::hasTable('personal_access_tokens')) {
            DB::table('personal_access_tokens')
                ->where('tokenable_id', (string) $user->id)
                ->where('tokenable_type', User::class)
                ->delete();
        }
    }

    public function switchStore(string $branchOrStoreId, ?string $terminalId = null, ?string $pin = null): JsonResponse
    {
        /** @var User|null $user */
        $user = Auth::user();

        $store = DB::table('stores')->where('id', $branchOrStoreId)->first();
        if (! $store) {
            $store = DB::table('stores')
                ->where('tenant_id', $branchOrStoreId)
                ->orderByDesc('is_default')
                ->first();
        }
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Branch not found.', 404);
        }

        if ($user?->kind !== 'platform') {
            $allowedTenants = DB::table('staff_profiles')
                ->where('user_id', $user?->id)
                ->where('status', 'active')
                ->pluck('tenant_id');
            $tenantId = session('tenant_id');
            if ($store->tenant_id !== $tenantId && ! $allowedTenants->contains($store->tenant_id)) {
                return ApiResponse::error('auth.forbidden', 'Branch does not belong to this store account.', 403);
            }
            $pinnedFranchise = $user ? $this->resolvePinnedFranchise($user->id, $store->tenant_id) : null;
            if ($pinnedFranchise && $store->id !== $pinnedFranchise->store_id) {
                return ApiResponse::error('auth.forbidden', 'Franchise partners can only operate their assigned franchise branch.', 403);
            }
            if (! $pinnedFranchise && DB::table('franchises')->where('store_id', $store->id)->exists()) {
                return ApiResponse::error('auth.forbidden', 'Franchise outlets are separate partner portals and cannot be selected as a tenant branch.', 403);
            }
            $isImpersonating = (bool) session('impersonator_id');
            if ($user && ! app(PermissionResolver::class)->canAccessStore((string) $user->id, (string) $store->tenant_id, (string) $store->id, $isImpersonating)) {
                return ApiResponse::error(
                    'permission.branch_denied',
                    'You do not have permission to switch to this branch or warehouse.',
                    403,
                    ['store_id' => (string) $store->id],
                );
            }
        }

        $selectedTerminalId = null;
        if ($terminalId) {
            $counter = DB::table('counters')
                ->where('store_id', $store->id)
                ->where(fn ($q) => $q->where('id', $terminalId)->orWhere('code', strtoupper($terminalId)))
                ->first();
            if (! $counter) {
                return ApiResponse::error('resource.not_found', 'Terminal not found on this branch.', 404);
            }
            if (! empty($counter->pin_hash) && (! $pin || ! Hash::check($pin, (string) $counter->pin_hash))) {
                return ApiResponse::error('auth.invalid_pin', 'That terminal PIN is not valid.', 401);
            }
            $selectedTerminalId = $counter->id;
        }

        session([
            'tenant_id' => $store->tenant_id,
            'store_id' => $store->id,
            'active_store_id' => $store->id,
            'active_terminal_id' => $selectedTerminalId,
        ]);

        return ApiResponse::ok($this->profile($user));
    }

    public function selectTerminal(string $terminalId, ?string $pin = null): JsonResponse
    {
        /** @var User|null $user */
        $user = Auth::user();
        $tenantId = session('tenant_id');

        $query = DB::table('counters')->where(fn ($q) => $q->where('id', $terminalId)->orWhere('code', strtoupper($terminalId)));
        if ($tenantId && $user?->kind !== 'platform') {
            $query->where('tenant_id', $tenantId);
        }
        $counter = $query->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        if ($user && $user->kind !== 'platform') {
            $isImpersonating = (bool) session('impersonator_id');
            if (! app(PermissionResolver::class)->canAccessStore((string) $user->id, (string) $counter->tenant_id, (string) $counter->store_id, $isImpersonating)) {
                return ApiResponse::error(
                    'permission.branch_denied',
                    'You do not have permission to access terminals on this branch.',
                    403,
                    ['store_id' => (string) $counter->store_id],
                );
            }
        }

        if (! empty($counter->pin_hash)) {
            if (! $pin || ! Hash::check($pin, (string) $counter->pin_hash)) {
                return ApiResponse::error('auth.invalid_pin', 'That terminal PIN is not valid.', 401);
            }
        }

        session([
            'tenant_id' => $counter->tenant_id,
            'store_id' => $counter->store_id,
            'active_store_id' => $counter->store_id,
            'active_terminal_id' => $counter->id,
        ]);

        return ApiResponse::ok($this->profile($user));
    }

    /**
     * @return array<string, mixed>
     */
    public function profile(User $user): array
    {
        $tenantId = session('tenant_id');
        $activeStoreId = session('active_store_id') ?: session('store_id');
        $activeTerminalId = session('active_terminal_id');

        if (! $tenantId && $user->kind === 'platform') {
            $firstTenant = DB::table('tenants')->whereNull('deleted_at')->where('status', '!=', 'suspended')->first();
            if ($firstTenant) {
                $tenantId = $firstTenant->id;
                session(['tenant_id' => $tenantId]);
            }
        }

        $pinnedFranchise = $user->kind === 'staff'
            ? $this->resolvePinnedFranchise($user->id, $tenantId)
            : null;
        if ($pinnedFranchise) {
            $tenantId = $pinnedFranchise->tenant_id;
            $activeStoreId = $pinnedFranchise->store_id;
            session([
                'tenant_id' => $tenantId,
                'store_id' => $activeStoreId,
                'active_store_id' => $activeStoreId,
            ]);
        }

        $tenant = null;
        if ($tenantId) {
            $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        }

        $franchiseStoreIds = [];
        if ($tenantId) {
            $franchiseStoreIds = DB::table('franchises')
                ->where('tenant_id', $tenantId)
                ->whereNotNull('store_id')
                ->pluck('store_id')
                ->map(fn ($id) => (string) $id)
                ->all();
        }

        $resolver = app(PermissionResolver::class);
        $isImpersonating = (bool) session('impersonator_id');
        $assignedStoreIds = ($tenantId && $user->kind !== 'platform')
            ? $resolver->assignedStoreIds((string) $user->id, (string) $tenantId, $isImpersonating)
            : null;

        if ($assignedStoreIds !== null && $activeStoreId && ! in_array((string) $activeStoreId, $assignedStoreIds, true)) {
            $activeStoreId = null;
        }

        $store = null;
        if ($tenantId) {
            if ($activeStoreId && ($pinnedFranchise || ! in_array((string) $activeStoreId, $franchiseStoreIds, true))) {
                $store = DB::table('stores')
                    ->where('id', $activeStoreId)
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->first();
            }
            if (! $store) {
                $baseStoreQ = DB::table('stores')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->when(! $pinnedFranchise && ! empty($franchiseStoreIds), fn ($q) => $q->whereNotIn('id', $franchiseStoreIds))
                    ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('id', $assignedStoreIds));

                if ($assignedStoreIds !== null) {
                    $store = $assignedStoreIds !== []
                        ? ((clone $baseStoreQ)->where('id', $assignedStoreIds[0])->first()
                            ?? (clone $baseStoreQ)->orderBy('name')->first())
                        : null;
                } else {
                    $store = (clone $baseStoreQ)->where('is_default', true)->first()
                        ?? (clone $baseStoreQ)->first();
                }
            }
            if ($store && $assignedStoreIds !== null && (string) session('active_store_id') !== (string) $store->id) {
                session([
                    'store_id' => $store->id,
                    'active_store_id' => $store->id,
                ]);
            }
        }

        if (! $store && $user->kind === 'platform') {
            $store = DB::table('stores')->whereNull('deleted_at')->where('status', 'active')->first();
            if ($store) {
                $tenantId = $store->tenant_id;
                $activeStoreId = $store->id;
                session(['tenant_id' => $tenantId, 'store_id' => $activeStoreId, 'active_store_id' => $activeStoreId]);
                $tenant = DB::table('tenants')->where('id', $tenantId)->first();
            }
        }

        $storeRowsQuery = DB::table('stores')
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->orderByDesc('is_default')
            ->orderBy('name');

        if ($tenantId && $user->kind !== 'platform') {
            $storeRowsQuery->where('tenant_id', $tenantId);
        }
        if ($pinnedFranchise) {
            $storeRowsQuery->where('id', $pinnedFranchise->store_id);
        } elseif (! empty($franchiseStoreIds)) {
            $storeRowsQuery->whereNotIn('id', $franchiseStoreIds);
        }
        if ($assignedStoreIds !== null) {
            $storeRowsQuery->whereIn('id', $assignedStoreIds);
        }

        $storeRows = $storeRowsQuery->get(['id', 'tenant_id', 'name', 'code', 'public_slug', 'city', 'address_line', 'is_default', 'location_role', 'warehouse_type']);
        $countersByStore = DB::table('counters')
            ->whereIn('store_id', $storeRows->pluck('id'))
            ->orderBy('code')
            ->get()
            ->groupBy('store_id');

        $allStores = $storeRows->map(function ($s) use ($countersByStore) {
            $branchTerminals = ($countersByStore->get($s->id) ?? collect())->map(fn ($c) => [
                'id' => $c->id,
                'terminal_id' => $c->id,
                'branch_id' => $s->id,
                'store_id' => $s->tenant_id,
                'name' => $c->name,
                'code' => $c->code,
                'kind' => $c->kind ?? 'pos',
                'status' => $c->status,
                'is_paired' => ! empty($c->paired_at),
                'has_pin' => ! empty($c->pin_hash),
            ])->values()->all();

            return [
                'id' => $s->id,
                'branch_id' => $s->id,
                'store_id' => $s->tenant_id,
                'name' => $s->name,
                'code' => $s->code,
                'public_slug' => $s->public_slug,
                'city' => $s->city,
                'address' => $s->address_line,
                'is_default' => (bool) $s->is_default,
                'location_role' => $s->location_role ?? 'store',
                'warehouse_type' => $s->warehouse_type ?? null,
                'terminals' => $branchTerminals,
            ];
        })->all();

        $activeBranchTerminals = [];
        $currentTerminal = null;
        if ($store) {
            $branchMatch = collect($allStores)->firstWhere('id', $store->id);
            $activeBranchTerminals = $branchMatch['terminals'] ?? [];
            if ($activeTerminalId) {
                $currentTerminal = collect($activeBranchTerminals)->firstWhere('id', $activeTerminalId);
            }
            if (! $currentTerminal && count($activeBranchTerminals) > 0) {
                $currentTerminal = collect($activeBranchTerminals)->firstWhere('kind', 'pos') ?? $activeBranchTerminals[0];
            }
        }

        $role = null;
        $hasPosPin = false;
        $resolver = app(PermissionResolver::class);
        if ($tenantId) {
            $role = $resolver->roleForUser((string) $user->id, (string) $tenantId);

            $staffPin = DB::table('staff_profiles')
                ->where('user_id', $user->id)
                ->where('tenant_id', $tenantId)
                ->value('pin_hash');
            $hasPosPin = ! empty($staffPin);

            $permissions = $resolver->permissionsForUser(
                (string) $user->id,
                (string) $tenantId,
                $store?->id ? (string) $store->id : null,
                (bool) session('impersonator_id'),
            );
        } elseif ($user->kind === 'platform') {
            $role = 'platform';
            $permissions = PermissionCatalog::expandAliases(array_merge(['*'], PermissionCatalog::allKeys()));
        } else {
            $permissions = [];
        }

        $planFeatures = [];
        if ($tenantId) {
            $entitlement = app(Entitlement::class);
            $billingCtx = $entitlement->billingContext((string) $tenantId);
            $planFeatures = app(TenantContext::class)->withoutTenantScope(function () use ($tenantId, $entitlement, $billingCtx) {
                $features = [];
                $vendorPlanId = $entitlement->activePlanId((string) $tenantId);
                if ($vendorPlanId) {
                    $features = DB::table('plan_features')
                        ->join('features', 'features.id', '=', 'plan_features.feature_id')
                        ->where('plan_features.plan_id', $vendorPlanId)
                        ->pluck('plan_features.value', 'features.key')
                        ->map(fn ($v) => (int) $v)
                        ->all();
                }

                if (! empty($billingCtx['organization_id']) && $billingCtx['tenant_kind'] !== 'organization') {
                    $orgPlanId = $entitlement->activePlanId((string) $billingCtx['organization_id']);
                    if ($orgPlanId) {
                        $orgFeatures = DB::table('plan_features')
                            ->join('features', 'features.id', '=', 'plan_features.feature_id')
                            ->where('plan_features.plan_id', $orgPlanId)
                            ->pluck('plan_features.value', 'features.key')
                            ->map(fn ($v) => (int) $v)
                            ->all();

                        if ($billingCtx['effective_mode'] === 'organization_pays') {
                            $features = $orgFeatures;
                            $features['limit.stores'] = $entitlement->value((string) $tenantId, 'limit.stores');
                        } elseif ($billingCtx['effective_mode'] === 'hybrid' && $billingCtx['is_tenant_covered']) {
                            $covered = $billingCtx['covered_features'];
                            foreach ($orgFeatures as $k => $v) {
                                if (empty($covered) || in_array($k, $covered, true)) {
                                    $cur = (int) ($features[$k] ?? 0);
                                    $features[$k] = ($v < 0 || $cur < 0) ? -1 : max($cur, (int) $v);
                                }
                            }
                        }
                    }
                }

                $overrides = DB::table('tenant_feature_overrides')
                    ->join('features', 'features.id', '=', 'tenant_feature_overrides.feature_id')
                    ->where('tenant_feature_overrides.tenant_id', $tenantId)
                    ->pluck('tenant_feature_overrides.value', 'features.key')
                    ->map(fn ($v) => (int) $v)
                    ->all();

                return array_merge($features, $overrides);
            });
        }

        $supplierRow = null;
        if ($user->kind !== 'platform' && Schema::hasColumn('suppliers', 'user_id')) {
            $supplierRow = DB::table('suppliers')
                ->where('user_id', $user->id)
                ->when($tenantId, fn ($q) => $q->where('tenant_id', $tenantId))
                ->whereNull('deleted_at')
                ->first(['id', 'name', 'supplier_code']);
        }

        $sidebarLayout = $this->sidebarLayoutFor($tenant);

        return [
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'kind' => $user->kind,
            'must_change_password' => $user->must_change_password,
            'phone' => $user->phone_e164,
            'is_supplier' => $supplierRow !== null,
            'supplier_id' => $supplierRow ? (string) $supplierRow->id : null,
            'supplier_name' => $supplierRow ? (string) $supplierRow->name : null,
            'supplier_code' => $supplierRow ? (string) ($supplierRow->supplier_code ?? '') : null,
            'two_factor_enabled' => $user->two_factor_confirmed_at !== null,
            'must_enable_two_factor' => ! empty((PlatformConfig::all()['security']['enforce_2fa'] ?? false)) && $user->two_factor_confirmed_at === null,
            'logo_url' => $this->logoFor($user, $tenant),
            'logo_dark_url' => $this->darkLogoFor($user, $tenant),
            'logo_width_px' => $this->logoWidthFor($user, $tenant),
            'show_store_name_with_logo' => $this->showStoreNameFor($user, $tenant),
            'locale' => $user->locale,
            'theme' => $user->theme,
            'role' => $role,
            'is_super_admin' => $user->kind === 'platform',
            'remembered' => (bool) session('auth.remembered', false),
            'store_id' => $tenant?->id,
            'branch_id' => $store?->id,
            'active_store_id' => $store?->id,
            'assigned_store_ids' => $assignedStoreIds,
            'is_location_scoped' => $assignedStoreIds !== null,
            'terminal_id' => $currentTerminal['id'] ?? null,
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
                'phone' => $user->phone_e164,
                'kind' => $user->kind,
                'role' => $role,
                'has_pos_pin' => $hasPosPin,
                'must_change_password' => (bool) $user->must_change_password,
            ],
            'impersonation' => session('impersonator_id') ? [
                'impersonator_id' => session('impersonator_id'),
                'tenant_name' => $tenant->name ?? null,
            ] : null,
            'tenant' => $tenant ? [
                'id' => $tenant->id,
                'store_id' => $tenant->id,
                'name' => $tenant->name,
                'slug' => $tenant->slug,
                'status' => $tenant->status,
                'kind' => $tenant->kind ?? 'single_store',
                'sidebar_layout' => $sidebarLayout,
            ] : null,
            'current_store' => $tenant ? [
                'id' => $tenant->id,
                'store_id' => $tenant->id,
                'name' => $tenant->name,
                'slug' => $tenant->slug,
                'status' => $tenant->status,
                'kind' => $tenant->kind ?? 'single_store',
            ] : null,
            'store' => $store ? [
                'id' => $store->id,
                'branch_id' => $store->id,
                'store_id' => $store->tenant_id,
                'name' => $store->name,
                'code' => $store->code,
                'slug' => $store->public_slug ?? ($tenant->slug ?? null),
                'city' => $store->city,
                'address' => $store->address_line,
                'is_default' => (bool) $store->is_default,
                'location_role' => ($store->location_role ?? 'store') === 'dark_store' ? 'warehouse' : ($store->location_role ?: 'store'),
                'warehouse_type' => $store->warehouse_type ?? null,
            ] : null,
            'current_branch' => $store ? [
                'id' => $store->id,
                'branch_id' => $store->id,
                'store_id' => $store->tenant_id,
                'name' => $store->name,
                'code' => $store->code,
                'slug' => $store->public_slug ?? ($tenant->slug ?? null),
                'city' => $store->city,
                'address' => $store->address_line,
                'is_default' => (bool) $store->is_default,
                'location_role' => ($store->location_role ?? 'store') === 'dark_store' ? 'warehouse' : ($store->location_role ?: 'store'),
                'warehouse_type' => $store->warehouse_type ?? null,
            ] : null,
            'current_terminal' => $currentTerminal,
            'stores' => $allStores,
            'allStores' => $allStores,
            'branches' => $allStores,
            'terminals' => $activeBranchTerminals,
            'permissions' => $permissions,
            'plan_features' => $planFeatures,
            'business_modules' => $tenantId
                ? BusinessModules::effectiveForTenant((string) $tenantId)
                : BusinessModules::globalStates(),
            'business_features' => $tenantId
                ? BusinessFeatures::effectiveForTenant((string) $tenantId)
                : BusinessFeatures::effectiveForTenant(null),
            'sidebar_layout' => $sidebarLayout,
            'shared_catalog_enabled' => SharedCatalogStatus::isEnabled(),
            'is_franchisee' => $pinnedFranchise !== null,
            'franchise' => $pinnedFranchise ? [
                'id' => $pinnedFranchise->id,
                'franchise_code' => $pinnedFranchise->franchise_code,
                'store_id' => $pinnedFranchise->store_id,
                'status' => $pinnedFranchise->status,
                'owner_name' => $pinnedFranchise->owner_name,
                'owner_email' => $pinnedFranchise->owner_email,
                'territory_name' => $pinnedFranchise->territory_name,
            ] : null,
            'franchise_access_policy' => $this->resolveFranchiseAccessPolicy($tenant),
        ];
    }

    /**
     * Franchise takers are strictly scoped to the dedicated Franchise Taker Portal (/franchise-portal).
     *
     * @return array{portal_mandatory: bool, store_console_enabled: bool, pos_enabled: bool, online_store_enabled: bool}
     */
    public function resolveFranchiseAccessPolicy(?object $tenant): array
    {
        return [
            'portal_mandatory' => true,
            'store_console_enabled' => false,
            'pos_enabled' => false,
            'online_store_enabled' => false,
        ];
    }

    private function logoFor(User $user, ?object $tenant): ?string
    {
        if ($user->kind === 'platform') {
            $url = PlatformConfig::all()['branding']['logo_url'] ?? null;

            return is_string($url) && $url !== '' ? $url : null;
        }
        $raw = $tenant->settings ?? null;
        $settings = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : []);

        return is_array($settings) && is_string($settings['logo_url'] ?? null) && $settings['logo_url'] !== ''
            ? $settings['logo_url']
            : null;
    }

    private function darkLogoFor(User $user, ?object $tenant): ?string
    {
        if ($user->kind === 'platform') {
            return null;
        }
        $raw = $tenant->settings ?? null;
        $settings = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : []);

        return is_array($settings) && is_string($settings['logo_dark_url'] ?? null) && $settings['logo_dark_url'] !== ''
            ? $settings['logo_dark_url']
            : null;
    }

    private function logoWidthFor(User $user, ?object $tenant): int
    {
        if ($user->kind === 'platform') {
            return 40;
        }
        $raw = $tenant->settings ?? null;
        $settings = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : []);
        $w = (int) ($settings['logo_width_px'] ?? 40);

        return max(24, min(360, $w));
    }

    private function showStoreNameFor(User $user, ?object $tenant): bool
    {
        if ($user->kind === 'platform') {
            return true;
        }
        $raw = $tenant->settings ?? null;
        $settings = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : []);

        return ($settings['show_store_name_with_logo'] ?? true) !== false;
    }

    /**
     * @return array{
     *     show_headings: bool,
     *     groups: list<array{id: string, label: string, items: list<string>}>,
     *     hidden_items: list<string>
     * }|null
     */
    private function sidebarLayoutFor(?object $tenant): ?array
    {
        if (! $tenant) {
            return null;
        }
        $raw = $tenant->settings ?? null;
        $settings = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : []);
        $saved = is_array($settings) && is_array($settings['sidebar_layout'] ?? null)
            ? $settings['sidebar_layout']
            : null;

        if (class_exists(TenantNavigationController::class)) {
            return TenantNavigationController::normalizeLayout($saved);
        }

        return $saved;
    }

    private function findUserByIdentifier(string $identifier, string $kind): ?User
    {
        $trimmed = trim($identifier);
        if ($trimmed === '') {
            return null;
        }
        if (str_contains($trimmed, '@')) {
            return User::query()
                ->whereRaw('LOWER(email) = ?', [strtolower($trimmed)])
                ->where('kind', $kind)
                ->first();
        }

        $digits = PhoneNumber::digits($trimmed);
        if (strlen($digits) < 7) {
            return null;
        }
        $e164 = '+91'.substr($digits, -10);

        $direct = User::query()
            ->where('kind', $kind)
            ->where(function ($q) use ($trimmed, $digits, $e164): void {
                $q->where('phone_e164', $e164)
                    ->orWhere('phone_e164', $digits)
                    ->orWhere('phone_e164', $trimmed);
            })
            ->first();
        if ($direct) {
            return $direct;
        }

        return User::query()
            ->where('kind', $kind)
            ->whereNotNull('phone_e164')
            ->get()
            ->first(fn (User $u) => PhoneNumber::digits((string) $u->phone_e164) === $digits);
    }

    private function resolvePinnedFranchise(string $userId, ?string $tenantId = null): ?object
    {
        $franchise = DB::table('franchises')
            ->where('franchise_user_id', $userId)
            ->where('status', '!=', 'suspended')
            ->when($tenantId, fn ($q) => $q->where('tenant_id', $tenantId))
            ->first();

        if (! $franchise) {
            return null;
        }

        // Main tenant owners must never be pinned or redirected into the franchisee portal
        $isTenantOwner = DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.model_id', $userId)
            ->where('model_has_roles.tenant_id', $franchise->tenant_id)
            ->where('roles.name', 'owner')
            ->exists();

        return $isTenantOwner ? null : $franchise;
    }
}
