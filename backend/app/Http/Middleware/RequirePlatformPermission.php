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

        $resolved = self::resolvePermissions($user);
        if (! $resolved['has_valid_role']) {
            return ApiResponse::error('auth.forbidden', 'A valid platform role assignment is required.', 403);
        }

        if ($resolved['is_wildcard']) {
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

        if (count(array_intersect($needed, $resolved['permissions'])) === 0) {
            return ApiResponse::error(
                'auth.forbidden',
                'Your platform role does not have permission to perform this action.',
                403
            );
        }

        return $next($request);
    }

    /**
     * Determine whether a platform user with `platform_role_id === null` is the single
     * legacy/bootstrap root Super Admin (never a subsequent unassigned sub-admin).
     */
    public static function isLegacyBootstrapRoot(object $user): bool
    {
        if (($user->kind ?? null) !== 'platform') {
            return false;
        }

        if (! Schema::hasTable('platform_roles') || ! Schema::hasColumn('users', 'platform_role_id')) {
            return true;
        }

        if (! empty($user->platform_role_id)) {
            return false;
        }

        $email = strtolower(trim((string) ($user->email ?? '')));
        $configuredRootEmail = strtolower(trim((string) env('PLATFORM_ADMIN_EMAIL', '')));
        if ($configuredRootEmail !== '' && $email === $configuredRootEmail) {
            return true;
        }

        if (! app()->isProduction() && $email === 'admin@selfx.test') {
            return true;
        }

        // Only allow an unassigned platform user when it is the sole platform account
        // (e.g. fresh bootstrap/test fixture before any sub-admins exist).
        return DB::table('users')->where('kind', 'platform')->count() === 1;
    }

    /**
     * Resolve effective platform permissions for an authenticated platform user.
     * Fails closed (`has_valid_role: false`) for any non-root platform user whose
     * `platform_role_id` is null or references a nonexistent role.
     *
     * @return array{is_wildcard: bool, permissions: list<string>, role_id: ?string, has_valid_role: bool}
     */
    public static function resolvePermissions(?object $user): array
    {
        if (! $user || ($user->kind ?? null) !== 'platform') {
            return [
                'is_wildcard' => false,
                'permissions' => [],
                'role_id' => null,
                'has_valid_role' => false,
            ];
        }

        if (! Schema::hasTable('platform_roles') || ! Schema::hasColumn('users', 'platform_role_id')) {
            return [
                'is_wildcard' => true,
                'permissions' => ['*'],
                'role_id' => null,
                'has_valid_role' => true,
            ];
        }

        $roleId = $user->platform_role_id ?? null;
        if (! is_string($roleId) || trim($roleId) === '') {
            if (self::isLegacyBootstrapRoot($user)) {
                return [
                    'is_wildcard' => true,
                    'permissions' => ['*'],
                    'role_id' => null,
                    'has_valid_role' => true,
                ];
            }

            return [
                'is_wildcard' => false,
                'permissions' => [],
                'role_id' => null,
                'has_valid_role' => false,
            ];
        }

        $role = DB::table('platform_roles')->where('id', $roleId)->first();
        if (! $role) {
            return [
                'is_wildcard' => false,
                'permissions' => [],
                'role_id' => $roleId,
                'has_valid_role' => false,
            ];
        }

        $granted = is_string($role->permissions) ? json_decode($role->permissions, true) : (array) $role->permissions;
        if (! is_array($granted)) {
            $granted = [];
        }
        $normalized = array_values(array_unique(array_filter(array_map(
            static fn ($p): string => trim((string) $p),
            $granted
        ), static fn (string $p): bool => $p !== '')));

        return [
            'is_wildcard' => in_array('*', $normalized, true),
            'permissions' => $normalized,
            'role_id' => $roleId,
            'has_valid_role' => true,
        ];
    }
}
