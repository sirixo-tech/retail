<?php

namespace App\Modules\Identity\Http\Controllers;

use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class ImpersonationController
{
    public function __construct(private LoginUser $login) {}

    public function start(Tenant $tenant): JsonResponse
    {
        if ($tenant->status === 'suspended') {
            return ApiResponse::error('auth.suspended', 'This store is suspended.', 403);
        }
        $ownerId = DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.tenant_id', $tenant->id)
            ->where('roles.name', 'owner')
            ->value('model_has_roles.model_id');
        $owner = $ownerId ? User::query()->find($ownerId) : null;
        if (! $owner) {
            return ApiResponse::error('resource.not_found', 'This store has no owner.', 404);
        }
        $token = Str::random(48);
        DB::table('impersonation_tickets')->insert([
            'id' => (string) Str::uuid7(),
            'token_hash' => hash('sha256', $token),
            'tenant_id' => $tenant->id,
            'impersonator_id' => request()->user()->id,
            'user_id' => $owner->id,
            'expires_at' => now()->addMinutes(2),
            'used_at' => null,
            'created_at' => now(),
        ]);
        AuditLog::write($tenant->id, request()->user()->id, 'impersonation.started', $owner->id);

        return ApiResponse::ok([
            'ticket' => $token,
            'tenant' => $tenant->name,
        ]);
    }

    public function accept(Request $request): JsonResponse
    {
        $data = $request->validate([
            'ticket' => ['required', 'string'],
        ]);
        $row = DB::table('impersonation_tickets')
            ->where('token_hash', hash('sha256', $data['ticket']))
            ->whereNull('used_at')
            ->first();
        if (! $row || now()->greaterThan($row->expires_at)) {
            return ApiResponse::error('auth.invalid_code', 'That viewing link has expired.', 401);
        }
        // SEC-42: Atomic single-use redemption prevents concurrent replay of impersonation tickets
        $claimed = DB::table('impersonation_tickets')
            ->where('id', $row->id)
            ->whereNull('used_at')
            ->update(['used_at' => now()]);
        if ($claimed !== 1) {
            return ApiResponse::error('auth.invalid_code', 'That viewing link has already been used.', 401);
        }
        $owner = User::query()->find($row->user_id);
        if (! $owner) {
            return ApiResponse::error('resource.not_found', 'Owner not found.', 404);
        }
        $impersonator = User::query()->find($row->impersonator_id);
        $sourceTenantId = $request->session()->get('tenant_id');
        if (! $sourceTenantId && $impersonator && $impersonator->kind === 'staff') {
            $sourceTenantId = app(TenantContext::class)->withoutTenantScope(fn () => DB::table('staff_profiles')
                ->join('tenants', 'tenants.id', '=', 'staff_profiles.tenant_id')
                ->where('staff_profiles.user_id', $impersonator->id)
                ->where('tenants.kind', 'organization')
                ->value('tenants.id'));
        }
        Auth::login($owner);
        $request->session()->regenerate();
        $request->session()->put('auth.started_at', now()->toIso8601String());
        $request->session()->forget('auth.must_setup_2fa');
        $request->session()->put('tenant_id', $row->tenant_id);
        $request->session()->put('impersonator_id', $row->impersonator_id);
        if ($impersonator && $impersonator->kind === 'staff' && $sourceTenantId) {
            $request->session()->put('impersonator_tenant_id', $sourceTenantId);
        }
        app(TenantContext::class)->setTenantId((string) $row->tenant_id);

        return ApiResponse::ok($this->login->profile($owner));
    }

    public function stop(Request $request): JsonResponse
    {
        $impersonatorId = $request->session()->get('impersonator_id');
        if (! $impersonatorId) {
            return ApiResponse::error('conflict.transition', 'You are not viewing a store.', 409);
        }
        $admin = User::query()->find($impersonatorId);
        if (! $admin) {
            return ApiResponse::error('resource.not_found', 'The platform account was not found.', 404);
        }
        // SEC-42: Never restore a platform/org admin who was suspended or deactivated mid-impersonation
        if (($admin->status ?? 'active') !== 'active') {
            Auth::logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return ApiResponse::error('auth.suspended', 'The original administrator account is no longer active.', 403);
        }
        $tenantId = (string) $request->session()->get('tenant_id');
        $impersonatorTenantId = $request->session()->get('impersonator_tenant_id');
        app(TenantContext::class)->withoutTenantScope(function () use ($tenantId, $admin, $request) {
            AuditLog::write($tenantId, $admin->id, 'impersonation.stopped', $request->user()->id);
            $openId = DB::table('impersonation_tickets')
                ->where('impersonator_id', $admin->id)
                ->where('tenant_id', $tenantId)
                ->whereNotNull('used_at')
                ->whereNull('stopped_at')
                ->orderByDesc('created_at')
                ->value('id');
            if ($openId) {
                DB::table('impersonation_tickets')->where('id', $openId)->update(['stopped_at' => now()]);
            }
        });
        Auth::login($admin);
        $request->session()->regenerate();
        $request->session()->put('auth.started_at', now()->toIso8601String());
        $request->session()->forget(['tenant_id', 'impersonator_id', 'impersonator_tenant_id', 'active_store_id', 'auth.must_setup_2fa']);

        $redirectTo = null;
        if ($admin->kind === 'staff') {
            $restoreOrgId = $impersonatorTenantId ?: app(TenantContext::class)->withoutTenantScope(fn () => DB::table('staff_profiles')
                ->join('tenants', 'tenants.id', '=', 'staff_profiles.tenant_id')
                ->where('staff_profiles.user_id', $admin->id)
                ->where('tenants.kind', 'organization')
                ->value('tenants.id'));
            if ($restoreOrgId) {
                $request->session()->put('tenant_id', $restoreOrgId);
                app(TenantContext::class)->setTenantId((string) $restoreOrgId);
            }
            $redirectTo = '/organization/stores';
        } elseif ($admin->kind === 'platform') {
            app(TenantContext::class)->reset();
            $impersonatedKind = $tenantId !== ''
                ? DB::table('tenants')->where('id', $tenantId)->value('kind')
                : null;
            $redirectTo = $impersonatedKind === 'organization'
                ? '/superadmin/organizations'
                : '/superadmin/tenants';
        }

        $profile = $this->login->profile($admin);
        if ($redirectTo) {
            $profile['redirect_to'] = $redirectTo;
        }

        return ApiResponse::ok($profile);
    }
}
