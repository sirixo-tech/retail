<?php

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Symfony\Component\HttpFoundation\Response;

class RequirePlatformPermission
{
    public function handle(Request $request, Closure $next, string ...$required): Response
    {
        $user = $request->user();
        if (! $user || $user->kind !== 'platform') {
            return ApiResponse::error('auth.forbidden', 'Platform administrator access required.', 403);
        }

        if ($required === [] || ! Schema::hasTable('platform_roles') || ! Schema::hasColumn('users', 'platform_role_id')) {
            return $next($request);
        }

        $roleId = $user->platform_role_id ?? null;
        if (! $roleId) {
            // Legacy platform admin before role backfill retains root access
            return $next($request);
        }

        $role = DB::table('platform_roles')->where('id', $roleId)->first();
        if (! $role) {
            return ApiResponse::error('auth.forbidden', 'Assigned platform role not found.', 403);
        }

        $granted = is_string($role->permissions) ? json_decode($role->permissions, true) : (array) $role->permissions;
        if (! is_array($granted)) {
            $granted = [];
        }

        if (in_array('*', $granted, true)) {
            return $next($request);
        }

        $needed = [];
        foreach ($required as $arg) {
            foreach (explode(',', $arg) as $k) {
                $k = trim($k);
                if ($k !== '') {
                    $needed[] = $k;
                }
            }
        }

        if (count(array_intersect($needed, $granted)) === 0) {
            return ApiResponse::error(
                'auth.forbidden',
                'Your platform role does not have permission to perform this action.',
                403
            );
        }

        return $next($request);
    }
}
