<?php

namespace App\Modules\Identity\Http\Controllers;

use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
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
        if (request()->session()->get('impersonator_id')) {
            return ApiResponse::error(
                'impersonation.nested_blocked',
                'Leave the current impersonation session before opening another store.',
                409
            );
        }

        if ($tenant->status === 'suspended' || $tenant->deleted_at !== null) {
            return ApiResponse::error('auth.suspended', 'This store is suspended.', 403);
        }

        $ownerId = DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.tenant_id', $tenant->id)
            ->whereRaw('LOWER(roles.name) = ?', ['owner'])
            ->value('model_has_roles.model_id');
        $owner = $ownerId ? User::query()->find($ownerId) : null;
        if (! $owner) {
            return ApiResponse::error('resource.not_found', 'This store has no owner.', 404);
        }
        if ($owner->kind === 'platform') {
            return ApiResponse::error('impersonation.denied', 'Platform accounts cannot be impersonated.', 403);
        }
        if (($owner->status ?? 'active') !== 'active') {
            return ApiResponse::error('auth.suspended', 'This store owner account is not active.', 403);
        }

        $token = Str::random(48);
        DB::table('impersonation_tickets')->insert([
            'id' => (string) Str::uuid7(),
            'token_hash' => hash('sha256', $token),
            'tenant_id' => $tenant->id,
            'impersonator_id' => request()->user()->id,
            'user_id' => $owner->id,
            'expires_at' => now()->addSeconds(60),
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
        // CRIT-01: Impersonation redemption MUST be performed by the active authenticated administrator who issued the ticket.
        /** @var User|null $caller */
        $caller = $request->user();
        if (! $caller) {
            return ApiResponse::error(
                'auth.unauthorized',
                'Sign in as the originating administrator before opening this viewing session.',
                401
            );
        }

        $data = $request->validate([
            'ticket' => ['required', 'string'],
        ]);

        $row = app(TenantContext::class)->withoutTenantScope(fn () => DB::table('impersonation_tickets')
            ->where('token_hash', hash('sha256', $data['ticket']))
            ->whereNull('used_at')
            ->first());

        if (! $row || now()->greaterThan($row->expires_at)) {
            return ApiResponse::error('auth.invalid_code', 'That viewing link has expired.', 401);
        }

        if ((string) $caller->id !== (string) $row->impersonator_id) {
            return ApiResponse::error(
                'impersonation.denied',
                'This impersonation ticket belongs to a different administrator session.',
                403
            );
        }

        if (($caller->status ?? 'active') !== 'active') {
            return ApiResponse::error('auth.suspended', 'Your administrator account is no longer active.', 403);
        }

        $tenant = app(TenantContext::class)->withoutTenantScope(fn () => DB::table('tenants')
            ->where('id', $row->tenant_id)
            ->whereNull('deleted_at')
            ->first());
        if (! $tenant || ($tenant->status ?? 'active') === 'suspended') {
            return ApiResponse::error('auth.suspended', 'This store is suspended or unavailable.', 403);
        }

        $owner = User::query()->find($row->user_id);
        if (! $owner) {
            return ApiResponse::error('resource.not_found', 'Owner not found.', 404);
        }
        if ($owner->kind === 'platform') {
            return ApiResponse::error('impersonation.denied', 'Platform accounts cannot be impersonated.', 403);
        }
        if (($owner->status ?? 'active') !== 'active') {
            return ApiResponse::error('auth.suspended', 'This store owner account is not active.', 403);
        }

        // SEC-42: Atomic single-use redemption prevents concurrent replay of impersonation tickets
        $claimed = app(TenantContext::class)->withoutTenantScope(fn () => DB::table('impersonation_tickets')
            ->where('id', $row->id)
            ->whereNull('used_at')
            ->update(['used_at' => now()]));
        if ($claimed !== 1) {
            return ApiResponse::error('auth.invalid_code', 'That viewing link has already been used.', 401);
        }

        $impersonator = $caller;
        $impersonatorMustSetup2fa = (bool) $request->session()->get('auth.must_setup_2fa', false);
        $sourceTenantId = $request->session()->get('tenant_id');
        if (! $sourceTenantId && $impersonator->kind === 'staff') {
            $sourceTenantId = app(TenantContext::class)->withoutTenantScope(fn () => DB::table('staff_profiles')
                ->join('tenants', 'tenants.id', '=', 'staff_profiles.tenant_id')
                ->where('staff_profiles.user_id', $impersonator->id)
                ->where('tenants.kind', 'organization')
                ->value('tenants.id'));
        }

        $verifiedSig = $this->impersonationSessionSignature(
            (string) $impersonator->id,
            (string) $row->id,
            (string) $row->tenant_id,
        );

        Auth::login($owner);
        $request->session()->regenerate();
        $request->session()->put('auth.started_at', now()->toIso8601String());
        $request->session()->forget('auth.must_setup_2fa');
        $request->session()->put('tenant_id', $row->tenant_id);
        $request->session()->put('impersonator_id', $row->impersonator_id);
        $request->session()->put('impersonation_ticket_id', (string) $row->id);
        $request->session()->put('impersonator_verified_session', true);
        $request->session()->put('impersonator_verified_sig', $verifiedSig);
        $request->session()->put('impersonator_must_setup_2fa', $impersonatorMustSetup2fa);
        $request->session()->put('impersonation_expires_at', now()->addMinutes(30)->toIso8601String());
        if ($impersonator->kind === 'staff' && $sourceTenantId) {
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

        $tenantId = (string) $request->session()->get('tenant_id');
        $ticketId = (string) ($request->session()->get('impersonation_ticket_id') ?? '');
        $verifiedSession = (bool) $request->session()->get('impersonator_verified_session', false);
        $sessionSig = (string) ($request->session()->get('impersonator_verified_sig') ?? '');
        $expectedSig = $ticketId !== ''
            ? $this->impersonationSessionSignature((string) $impersonatorId, $ticketId, $tenantId)
            : '';

        // CRIT-01: Never escalate into the impersonator account unless the session holds a cryptographically verified proof
        if (! $verifiedSession || $ticketId === '' || $sessionSig === '' || ! hash_equals($expectedSig, $sessionSig)) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return ApiResponse::error(
                'impersonation.session_unverified',
                'Your support session could not be verified. Please sign in again.',
                401
            );
        }

        $admin = User::query()->find($impersonatorId);
        if (! $admin) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return ApiResponse::error('resource.not_found', 'The platform account was not found.', 404);
        }

        // SEC-42: Never restore a platform/org admin who was suspended or deactivated mid-impersonation
        if (($admin->status ?? 'active') !== 'active') {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return ApiResponse::error('auth.suspended', 'The original administrator account is no longer active.', 403);
        }

        $impersonatorTenantId = $request->session()->get('impersonator_tenant_id');
        $impersonatorMustSetup2fa = (bool) $request->session()->get('impersonator_must_setup_2fa', false);

        $validTicket = app(TenantContext::class)->withoutTenantScope(function () use ($ticketId, $tenantId, $admin, $request): bool {
            $ticket = DB::table('impersonation_tickets')
                ->where('id', $ticketId)
                ->where('impersonator_id', $admin->id)
                ->where('tenant_id', $tenantId)
                ->whereNotNull('used_at')
                ->whereNull('stopped_at')
                ->first();

            if (! $ticket) {
                return false;
            }

            AuditLog::write($tenantId, $admin->id, 'impersonation.stopped', $request->user()?->id);
            DB::table('impersonation_tickets')->where('id', $ticket->id)->update(['stopped_at' => now()]);

            return true;
        });

        if (! $validTicket) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return ApiResponse::error(
                'impersonation.session_unverified',
                'This impersonation session has already ended. Please sign in again.',
                401
            );
        }

        Auth::login($admin);
        $request->session()->regenerate();
        $request->session()->put('auth.started_at', now()->toIso8601String());
        $request->session()->forget([
            'tenant_id',
            'impersonator_id',
            'impersonator_tenant_id',
            'impersonation_ticket_id',
            'impersonator_verified_session',
            'impersonator_verified_sig',
            'impersonator_must_setup_2fa',
            'impersonation_expires_at',
            'active_store_id',
        ]);

        $redirectTo = null;
        $restoreOrgId = null;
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

        // CRIT-01: Never clear mandatory 2FA setup requirement on stop(); preserve & re-evaluate policy!
        $mustSetup2fa = false;
        if (! $admin->two_factor_confirmed_at) {
            if ($impersonatorMustSetup2fa) {
                $mustSetup2fa = true;
            } elseif ($admin->kind === 'staff' && $restoreOrgId) {
                $policy = TenantSettings::forTenant((string) $restoreOrgId)['auth_policy'] ?? [];
                if (($policy['require_two_factor'] ?? false) === true) {
                    $mustSetup2fa = true;
                }
            }
        }
        if ($mustSetup2fa) {
            $request->session()->put('auth.must_setup_2fa', true);
        } else {
            $request->session()->forget('auth.must_setup_2fa');
        }

        $profile = $this->login->profile($admin);
        if ($mustSetup2fa) {
            $profile['require_two_factor_setup'] = true;
        }
        if ($redirectTo) {
            $profile['redirect_to'] = $redirectTo;
        }

        return ApiResponse::ok($profile);
    }

    private function impersonationSessionSignature(string $impersonatorId, string $ticketId, string $tenantId): string
    {
        return hash_hmac(
            'sha256',
            implode('|', ['impersonation', $impersonatorId, $ticketId, $tenantId]),
            (string) config('app.key'),
        );
    }
}
