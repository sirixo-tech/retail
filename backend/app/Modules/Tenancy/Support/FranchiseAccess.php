<?php

namespace App\Modules\Tenancy\Support;

use Illuminate\Support\Facades\DB;

class FranchiseAccess
{
    public static function isTenantOwner(string $tenantId, ?string $userId): bool
    {
        if ($tenantId === '' || $userId === null || $userId === '') {
            return false;
        }

        return DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.model_id', $userId)
            ->where('model_has_roles.tenant_id', $tenantId)
            ->where('roles.name', 'owner')
            ->exists();
    }

    public static function pinnedFranchise(string $tenantId, ?string $userId): ?object
    {
        if ($tenantId === '' || $userId === null || $userId === '') {
            return null;
        }

        if (self::isTenantOwner($tenantId, $userId)) {
            return null;
        }

        return DB::table('franchises')
            ->where('tenant_id', $tenantId)
            ->where('franchise_user_id', $userId)
            ->first();
    }

    public static function pinnedStoreId(string $tenantId, ?string $userId): ?string
    {
        $franchise = self::pinnedFranchise($tenantId, $userId);

        return $franchise ? (string) $franchise->store_id : null;
    }
}
