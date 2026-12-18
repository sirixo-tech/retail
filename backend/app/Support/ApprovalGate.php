<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class ApprovalGate
{
    public const MANAGER_ROLES = ['owner', 'manager', 'admin', 'store_manager', 'super_admin'];

    public static function isManagerOrOwner(Request $request, string $tenantId): bool
    {
        $user = $request->user();
        if (! $user) {
            return false;
        }
        if (($user->kind ?? null) === 'platform') {
            return true;
        }

        if (Schema::hasTable('model_has_roles') && Schema::hasTable('roles')) {
            $roleNames = DB::table('model_has_roles')
                ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                ->where('model_has_roles.model_id', $user->id)
                ->where(function ($q) use ($tenantId) {
                    $q->where('model_has_roles.tenant_id', $tenantId)
                        ->orWhere('roles.tenant_id', $tenantId);
                })
                ->pluck('roles.name');

            foreach ($roleNames as $roleName) {
                if (is_string($roleName) && in_array(strtolower($roleName), self::MANAGER_ROLES, true)) {
                    return true;
                }
            }
        }

        return false;
    }

    public static function isFamilyEnabled(string $tenantId, string $family): bool
    {
        $profile = TenantSettings::forTenant($tenantId);
        $approvals = is_array($profile['approvals'] ?? null) ? $profile['approvals'] : [];
        if (($approvals['enabled'] ?? true) !== true) {
            return false;
        }
        $families = is_array($approvals['families'] ?? null) ? $approvals['families'] : [];
        if (array_key_exists($family, $families)) {
            return (bool) $families[$family];
        }

        return true;
    }

    public static function popupEnabled(string $tenantId): bool
    {
        $profile = TenantSettings::forTenant($tenantId);
        $approvals = is_array($profile['approvals'] ?? null) ? $profile['approvals'] : [];

        return ($approvals['enabled'] ?? true) === true && ($approvals['popup_enabled'] ?? true) === true;
    }
}
