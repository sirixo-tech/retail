<?php

namespace App\Modules\Identity\Http\Controllers;

use App\Modules\Billing\Http\Controllers\BillingController;
use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Identity\Support\Totp;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use BaconQrCode\Renderer\Image\SvgImageBackEnd;
use BaconQrCode\Renderer\ImageRenderer;
use BaconQrCode\Renderer\RendererStyle\RendererStyle;
use BaconQrCode\Writer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AccountController
{
    public function __construct(private LoginUser $login) {}

    public function update(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180', Rule::unique('users', 'email')->ignore($user->id)],
            'phone' => ['nullable', 'string', 'max:20'],
        ]);
        $user->update([
            'name' => $data['name'],
            'email' => strtolower($data['email']),
            'phone_e164' => trim((string) ($data['phone'] ?? '')) ?: null,
        ]);

        return ApiResponse::ok($this->login->profile($user->fresh()));
    }

    public function beginTwoFactor(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        if ($user->two_factor_confirmed_at) {
            return ApiResponse::error('validation.failed', 'Two-factor authentication is already on. Turn it off before setting it up again.', 422);
        }
        $secret = Totp::generateSecret();
        $request->session()->put('two_factor.setup_secret', $secret);
        $uri = Totp::provisioningUri((string) $user->email, $secret, 'SelfX');
        $renderer = new ImageRenderer(new RendererStyle(168, 1), new SvgImageBackEnd);
        $svg = (new Writer($renderer))->writeString($uri);

        return ApiResponse::ok([
            'secret' => $secret,
            'otpauth_url' => $uri,
            'qr_svg' => $svg,
        ]);
    }

    public function confirmTwoFactor(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $data = $request->validate(['code' => ['required', 'digits:6']]);
        $secret = (string) $request->session()->get('two_factor.setup_secret');
        if ($secret === '' || ! Totp::verify($secret, $data['code'])) {
            return ApiResponse::error('auth.invalid_code', 'That code does not match the authenticator app.', 422);
        }
        $user->update([
            'two_factor_secret' => Crypt::encryptString($secret),
            'two_factor_confirmed_at' => now(),
        ]);
        // CRIT-27 / CRIT-28: Clear mandatory 2FA setup gate once 2FA is confirmed so user exits 403 trap immediately
        $request->session()->forget(['two_factor.setup_secret', 'auth.must_setup_2fa']);
        DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->delete();
        $plain = [];
        foreach (range(1, 8) as $ignored) {
            $code = strtoupper(Str::random(10));
            $plain[] = $code;
            DB::table('two_factor_recovery_codes')->insert([
                'id' => (string) Str::uuid7(),
                'user_id' => $user->id,
                'code_hash' => Hash::make($code),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return ApiResponse::ok([
            'enabled' => true,
            'recovery_codes' => $plain,
            'profile' => $this->login->profile($user->fresh()),
        ]);
    }

    public function disableTwoFactor(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        if ($user->kind !== 'platform') {
            $activeTenantId = (string) ($request->session()->get('tenant_id') ?? '');
            if ($activeTenantId !== '') {
                $policy = TenantSettings::forTenant($activeTenantId)['auth_policy'] ?? [];
                if (($policy['require_two_factor'] ?? false) === true) {
                    return ApiResponse::error(
                        'auth.two_factor_required',
                        'Your store security policy requires two-factor authentication and it cannot be disabled.',
                        403
                    );
                }
            }
        }
        $data = $request->validate([
            'current_password' => ['required', 'string'],
            'code' => ['required', 'digits:6'],
        ]);
        if (! Hash::check($data['current_password'], (string) $user->password)) {
            return ApiResponse::error('validation.failed', 'The current password is wrong.', 422);
        }
        if (! $user->two_factor_secret) {
            return ApiResponse::error('auth.invalid_code', 'That authenticator code is not valid.', 422);
        }
        $secret = (string) $user->two_factor_secret;
        try {
            $secret = Crypt::decryptString($secret);
        } catch (\Throwable) {
            // Legacy unencrypted secret fallback
        }
        if (! Totp::verify($secret, $data['code'])) {
            return ApiResponse::error('auth.invalid_code', 'That authenticator code is not valid.', 422);
        }
        $user->update([
            'two_factor_secret' => null,
            'two_factor_confirmed_at' => null,
        ]);
        DB::table('two_factor_recovery_codes')->where('user_id', $user->id)->delete();

        return ApiResponse::ok($this->login->profile($user->fresh()));
    }

    public function destroy(Request $request): JsonResponse
    {
        if ($request->session()->get('impersonator_id')) {
            return ApiResponse::error('impersonation.denied', 'Leave the support session before changing this account.', 403);
        }
        /** @var User $user */
        $user = $request->user();
        $data = $request->validate(['current_password' => ['required', 'string']]);
        if (! Hash::check($data['current_password'], (string) $user->password)) {
            return ApiResponse::error('validation.failed', 'The current password is wrong.', 422);
        }
        if ($user->kind === 'platform') {
            $others = User::query()->where('kind', 'platform')->where('status', 'active')->where('id', '!=', $user->id)->count();
            if ($others < 1) {
                return ApiResponse::error('validation.failed', 'Create another platform administrator before disabling this login.', 422);
            }
        } else {
            // CRIT-28: Block sole active tenant owner from self-disabling and permanently orphaning any active workspace
            $isSoleOwner = app(TenantContext::class)->withoutTenantScope(function () use ($user): bool {
                $ownedTenantIds = DB::table('model_has_roles')
                    ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                    ->join('tenants', 'tenants.id', '=', 'model_has_roles.tenant_id')
                    ->where('model_has_roles.model_id', (string) $user->id)
                    ->whereRaw('LOWER(roles.name) = ?', ['owner'])
                    ->whereNull('tenants.deleted_at')
                    ->where('tenants.status', '!=', 'deleted')
                    ->distinct()
                    ->pluck('model_has_roles.tenant_id');

                foreach ($ownedTenantIds as $ownedTenantId) {
                    $otherActiveOwners = DB::table('model_has_roles')
                        ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                        ->join('users', 'users.id', '=', 'model_has_roles.model_id')
                        ->leftJoin('staff_profiles', function ($join) use ($ownedTenantId): void {
                            $join->on('staff_profiles.user_id', '=', 'users.id')
                                ->where('staff_profiles.tenant_id', '=', $ownedTenantId);
                        })
                        ->where('model_has_roles.tenant_id', $ownedTenantId)
                        ->whereRaw('LOWER(roles.name) = ?', ['owner'])
                        ->where('users.id', '!=', (string) $user->id)
                        ->where('users.status', 'active')
                        ->where(function ($q): void {
                            $q->whereNull('staff_profiles.id')
                                ->orWhere('staff_profiles.status', 'active');
                        })
                        ->distinct()
                        ->count('users.id');

                    if ($otherActiveOwners < 1) {
                        return true;
                    }
                }

                return false;
            });

            if ($isSoleOwner) {
                return ApiResponse::error(
                    'owner.cannot_disable_sole_owner',
                    'Assign another active store owner before disabling this account.',
                    422
                );
            }
        }

        $activeTenantId = (string) ($request->session()->get('tenant_id') ?? '');
        app(TenantContext::class)->withoutTenantScope(function () use ($user, $activeTenantId): void {
            DB::transaction(function () use ($user, $activeTenantId): void {
                $user->update(['status' => 'disabled']);

                if (Schema::hasTable('staff_profiles')) {
                    DB::table('staff_profiles')
                        ->where('user_id', (string) $user->id)
                        ->update([
                            'status' => 'disabled',
                            'updated_at' => now(),
                        ]);
                }

                if (Schema::hasTable('personal_access_tokens')) {
                    DB::table('personal_access_tokens')
                        ->where('tokenable_id', (string) $user->id)
                        ->whereIn('tokenable_type', [User::class, $user->getMorphClass()])
                        ->delete();
                }

                if (Schema::hasTable('sessions')) {
                    DB::table('sessions')
                        ->where('user_id', (string) $user->id)
                        ->delete();
                }

                AuditLog::write(
                    $activeTenantId !== '' ? $activeTenantId : null,
                    (string) $user->id,
                    'account.disabled',
                    (string) $user->id,
                );
            });
        });

        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return ApiResponse::ok(['disabled' => true]);
    }

    public function uploadLogo(Request $request): JsonResponse
    {
        $request->validate([
            'logo' => ['nullable', 'file', 'mimes:png,jpg,jpeg,webp,ico', 'max:2048'],
            'slot' => ['nullable', 'string', 'in:light,dark,storefront_light,storefront_dark,favicon'],
            'clear' => ['nullable', 'boolean'],
        ]);
        /** @var User $user */
        $user = $request->user();
        $slot = (string) ($request->input('slot') ?: 'light');
        $clear = $request->boolean('clear');

        if (! $clear && ! $request->hasFile('logo')) {
            return ApiResponse::error('validation.failed', 'Select a logo image file to upload.', 422);
        }

        if ($user->kind === 'platform') {
            // SEC-28: Platform branding upload requires platform.perm:settings.manage (or '*' super admin)
            if (Schema::hasTable('platform_roles')
                && Schema::hasColumn('users', 'platform_role_id')
                && ! empty($user->platform_role_id)) {
                $role = DB::table('platform_roles')->where('id', $user->platform_role_id)->first();
                $granted = $role
                    ? (is_string($role->permissions) ? json_decode($role->permissions, true) : (array) $role->permissions)
                    : [];
                if (! is_array($granted) || (! in_array('*', $granted, true) && ! in_array('settings.manage', $granted, true))) {
                    return ApiResponse::error('auth.forbidden', 'Your platform role does not have permission to update platform branding.', 403);
                }
            }
            if (! $clear) {
                $request->files->set('file', $request->file('logo'));
                $request->merge(['type' => 'logo']);

                return app(BillingController::class)->uploadBrandingAsset($request);
            }
        }

        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No store is selected for this login.', 422);
        }

        // SEC-28: Require settings.manage permission to overwrite tenant/storefront branding logos
        $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');
        if ($user->kind !== 'platform' && ! app(PermissionResolver::class)->hasAny(
            (string) $user->id,
            $tenantId,
            ['settings.manage'],
            null,
            $isImpersonating,
        )) {
            return ApiResponse::error('permission.denied', 'You do not have permission to update store branding.', 403);
        }

        $url = null;
        if (! $clear) {
            $file = $request->file('logo');
            // SEC-34: Derive file extension strictly from server-side MIME inspection (finfo), never client filename
            $realPath = $file->getRealPath();
            $detectedMime = null;
            if ($realPath && function_exists('finfo_open')) {
                $finfo = finfo_open(FILEINFO_MIME_TYPE);
                if ($finfo !== false) {
                    $detectedMime = finfo_file($finfo, $realPath) ?: null;
                    finfo_close($finfo);
                }
            }
            $detectedMime = strtolower((string) ($detectedMime ?: $file->getMimeType() ?: ''));
            $mimeToExt = [
                'image/png' => 'png',
                'image/jpeg' => 'jpg',
                'image/webp' => 'webp',
                'image/x-icon' => 'ico',
                'image/vnd.microsoft.icon' => 'ico',
            ];
            $ext = $mimeToExt[$detectedMime] ?? null;
            if ($ext === null) {
                return ApiResponse::error('validation.failed', 'Only PNG, JPEG, WebP, or ICO logo files are allowed.', 422);
            }
            $diskName = (string) config('filesystems.media_disk', config('filesystems.default', 'public'));
            if ($diskName === '' || $diskName === 'local') {
                $diskName = 'public';
            }
            $disk = Storage::disk($diskName);
            $suffix = $slot === 'light' ? '' : '-'.$slot;
            $filename = $tenantId.$suffix.'.'.$ext;
            $storedPath = $disk->putFileAs('branding/tenants', $file, $filename, ['visibility' => 'public']);
            $baseUrl = $diskName === 'public'
                ? '/storage/'.ltrim((string) $storedPath, '/')
                : $disk->url((string) $storedPath);
            $url = $baseUrl.'?v='.time();
        }

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $settings = json_decode((string) ($tenant->settings ?? ''), true);
        if (! is_array($settings)) {
            $settings = [];
        }

        if ($slot === 'light') {
            $settings['logo_url'] = $url;
        } elseif ($slot === 'dark') {
            $settings['logo_dark_url'] = $url;
        }
        DB::table('tenants')->where('id', $tenantId)->update(['settings' => json_encode($settings), 'updated_at' => now()]);

        $stores = DB::table('stores')->where('tenant_id', $tenantId)->get();
        foreach ($stores as $store) {
            $storeSettings = json_decode((string) ($store->settings ?? ''), true);
            if (! is_array($storeSettings)) {
                $storeSettings = [];
            }
            if ($slot === 'light') {
                $storeSettings['logo_url'] = $url;
                $storeSettings['tenant'] = array_merge(is_array($storeSettings['tenant'] ?? null) ? $storeSettings['tenant'] : [], ['logoUrl' => $url ?? '']);
            } elseif ($slot === 'dark') {
                $storeSettings['logo_dark_url'] = $url;
                $storeSettings['tenant'] = array_merge(is_array($storeSettings['tenant'] ?? null) ? $storeSettings['tenant'] : [], ['darkLogoUrl' => $url ?? '']);
            } elseif ($slot === 'storefront_light') {
                $storeSettings['online_store']['branding']['logoUrl'] = $url ?? '';
            } elseif ($slot === 'storefront_dark') {
                $storeSettings['online_store']['branding']['darkLogoUrl'] = $url ?? '';
            } elseif ($slot === 'favicon') {
                $storeSettings['online_store']['branding']['faviconUrl'] = $url ?? '';
            }
            DB::table('stores')->where('id', $store->id)->update(['settings' => json_encode($storeSettings), 'updated_at' => now()]);
        }

        return ApiResponse::ok(['url' => $url, 'slot' => $slot, 'profile' => $this->login->profile($user)]);
    }
}
