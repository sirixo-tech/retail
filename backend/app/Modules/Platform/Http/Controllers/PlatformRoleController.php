<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Http\Middleware\RequirePlatformPermission;
use App\Modules\Identity\Support\PlatformPermissionCatalog;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PlatformRoleController
{
    public function catalog(): JsonResponse
    {
        return ApiResponse::ok([
            'groups' => PlatformPermissionCatalog::groups(),
            'presets' => PlatformPermissionCatalog::presets(),
            'all_keys' => PlatformPermissionCatalog::allKeys(),
        ]);
    }

    public function index(): JsonResponse
    {
        $allKeys = PlatformPermissionCatalog::allKeys();
        $totalKeys = max(1, count($allKeys));

        $staffCounts = DB::table('users')
            ->where('kind', 'platform')
            ->whereNotNull('platform_role_id')
            ->selectRaw('platform_role_id, count(*) as cnt')
            ->groupBy('platform_role_id')
            ->pluck('cnt', 'platform_role_id');

        $roles = DB::table('platform_roles')
            ->orderByDesc('is_system')
            ->orderBy('name')
            ->get()
            ->map(function ($r) use ($allKeys, $totalKeys, $staffCounts) {
                $perms = is_string($r->permissions) ? json_decode($r->permissions, true) : (array) $r->permissions;
                $perms = is_array($perms) ? $perms : [];
                $isWildcard = in_array('*', $perms, true);
                $effective = $isWildcard ? $allKeys : array_values(array_intersect($perms, $allKeys));
                $coveragePct = (int) round((count($effective) / $totalKeys) * 100);

                $areaCounts = [];
                foreach (PlatformPermissionCatalog::groups() as $g) {
                    $gKeys = array_column($g['permissions'], 'key');
                    $matched = count(array_intersect($effective, $gKeys));
                    if ($matched > 0) {
                        $areaCounts[] = ['group' => $g['group'], 'count' => $matched];
                    }
                }

                return [
                    'id' => $r->id,
                    'name' => $r->name,
                    'slug' => $r->slug,
                    'description' => $r->description,
                    'is_system' => (bool) $r->is_system,
                    'permissions' => $isWildcard ? $allKeys : $effective,
                    'is_wildcard' => $isWildcard,
                    'permissions_count' => count($effective),
                    'total_permissions' => $totalKeys,
                    'coverage_pct' => $coveragePct,
                    'areas_count' => count($areaCounts),
                    'area_breakdown' => $areaCounts,
                    'staff_count' => (int) ($staffCounts[$r->id] ?? 0),
                    'created_at' => $r->created_at,
                    'updated_at' => $r->updated_at,
                ];
            })
            ->values();

        return ApiResponse::ok([
            'roles' => $roles,
            'summary' => [
                'total_roles' => $roles->count(),
                'in_use' => $roles->where('staff_count', '>', 0)->count(),
                'unused' => $roles->where('staff_count', 0)->count(),
                'system' => $roles->where('is_system', true)->count(),
                'custom' => $roles->where('is_system', false)->count(),
                'total_staff_assigned' => $roles->sum('staff_count'),
            ],
        ]);
    }

    public function show(string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return ApiResponse::error('resource.not_found', 'Platform role not found.', 404);
        }
        $role = DB::table('platform_roles')->where('id', $id)->first();
        if (! $role) {
            return ApiResponse::error('resource.not_found', 'Platform role not found.', 404);
        }
        $allKeys = PlatformPermissionCatalog::allKeys();
        $perms = is_string($role->permissions) ? json_decode($role->permissions, true) : (array) $role->permissions;
        $isWildcard = is_array($perms) && in_array('*', $perms, true);

        return ApiResponse::ok([
            'id' => $role->id,
            'name' => $role->name,
            'slug' => $role->slug,
            'description' => $role->description,
            'is_system' => (bool) $role->is_system,
            'permissions' => $isWildcard ? $allKeys : (is_array($perms) ? $perms : []),
            'staff_count' => (int) DB::table('users')->where('platform_role_id', $role->id)->count(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $allKeys = PlatformPermissionCatalog::allKeys();
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'slug' => ['nullable', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:500'],
            'permissions' => ['required', 'array'],
            'permissions.*' => ['string'],
        ]);

        $actor = RequirePlatformPermission::resolvePermissions($request->user());
        if (! $actor['has_valid_role']) {
            return ApiResponse::error('auth.forbidden', 'A valid platform role assignment is required.', 403);
        }

        $rawPerms = array_values(array_unique(array_map(
            static fn ($p): string => trim((string) $p),
            $data['permissions']
        )));
        $cleanPerms = array_values(array_unique(array_intersect($rawPerms, $allKeys)));

        if (! $actor['is_wildcard']) {
            if (in_array('*', $rawPerms, true)) {
                return ApiResponse::error('permission.denied', 'Only a root Platform Super Admin can grant wildcard permissions.', 403);
            }
            $excess = array_values(array_diff($cleanPerms, $actor['permissions']));
            if ($excess !== []) {
                return ApiResponse::error(
                    'permission.denied',
                    'You cannot create a platform role with permissions you do not hold.',
                    403,
                    ['disallowed_permissions' => $excess],
                );
            }
        }

        $slug = Str::slug(($data['slug'] ?? '') ?: $data['name']);
        if ($slug === '' || DB::table('platform_roles')->where('slug', $slug)->exists()) {
            return ApiResponse::error('validation.failed', 'A role with this slug already exists.', 422);
        }

        $id = (string) Str::uuid7();
        DB::table('platform_roles')->insert([
            'id' => $id,
            'name' => trim($data['name']),
            'slug' => $slug,
            'description' => isset($data['description']) ? trim((string) $data['description']) : null,
            'is_system' => false,
            'permissions' => json_encode($cleanPerms),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        AuditLog::write(null, $request->user()?->id, 'platform.role_created', $id, ['name' => $data['name'], 'permissions_count' => count($cleanPerms)]);

        return ApiResponse::ok(['id' => $id, 'name' => trim($data['name']), 'slug' => $slug, 'permissions' => $cleanPerms], 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return ApiResponse::error('resource.not_found', 'Platform role not found.', 404);
        }
        $role = DB::table('platform_roles')->where('id', $id)->first();
        if (! $role) {
            return ApiResponse::error('resource.not_found', 'Platform role not found.', 404);
        }

        $allKeys = PlatformPermissionCatalog::allKeys();
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'description' => ['sometimes', 'nullable', 'string', 'max:500'],
            'permissions' => ['sometimes', 'required', 'array'],
            'permissions.*' => ['string'],
        ]);

        $actor = RequirePlatformPermission::resolvePermissions($request->user());
        if (! $actor['has_valid_role']) {
            return ApiResponse::error('auth.forbidden', 'A valid platform role assignment is required.', 403);
        }

        $existingPerms = $this->decodeRolePermissions($role->permissions);
        $existingIsWildcard = in_array('*', $existingPerms, true) || $role->slug === 'platform-admin';

        if (! $actor['is_wildcard']) {
            if ($actor['role_id'] !== null && $actor['role_id'] === (string) $role->id) {
                return ApiResponse::error('permission.denied', 'You cannot modify your own platform role.', 403);
            }
            $existingBeyondActor = array_values(array_diff(array_intersect($existingPerms, $allKeys), $actor['permissions']));
            if ($existingIsWildcard || $existingBeyondActor !== []) {
                return ApiResponse::error(
                    'permission.denied',
                    'You cannot modify a platform role with permissions exceeding your own.',
                    403,
                );
            }
        }

        $patch = ['updated_at' => now()];
        if (isset($data['name'])) {
            $patch['name'] = trim($data['name']);
        }
        if (array_key_exists('description', $data)) {
            $patch['description'] = $data['description'] !== null ? trim((string) $data['description']) : null;
        }
        if (isset($data['permissions']) && $role->slug !== 'platform-admin') {
            $rawPerms = array_values(array_unique(array_map(
                static fn ($p): string => trim((string) $p),
                $data['permissions']
            )));
            $cleanPerms = array_values(array_unique(array_intersect($rawPerms, $allKeys)));

            if (! $actor['is_wildcard']) {
                if (in_array('*', $rawPerms, true)) {
                    return ApiResponse::error('permission.denied', 'Only a root Platform Super Admin can grant wildcard permissions.', 403);
                }
                $excess = array_values(array_diff($cleanPerms, $actor['permissions']));
                if ($excess !== []) {
                    return ApiResponse::error(
                        'permission.denied',
                        'You cannot grant platform permissions that you do not hold.',
                        403,
                        ['disallowed_permissions' => $excess],
                    );
                }
            }

            $patch['permissions'] = json_encode($cleanPerms);
        }

        DB::table('platform_roles')->where('id', $id)->update($patch);
        AuditLog::write(null, $request->user()?->id, 'platform.role_updated', $id);

        return $this->show($id);
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return ApiResponse::error('resource.not_found', 'Platform role not found.', 404);
        }
        $role = DB::table('platform_roles')->where('id', $id)->first();
        if (! $role) {
            return ApiResponse::error('resource.not_found', 'Platform role not found.', 404);
        }
        if ($role->is_system) {
            return ApiResponse::error('validation.failed', 'Built-in system roles cannot be deleted.', 422);
        }

        $actor = RequirePlatformPermission::resolvePermissions($request->user());
        if (! $actor['has_valid_role']) {
            return ApiResponse::error('auth.forbidden', 'A valid platform role assignment is required.', 403);
        }
        if (! $actor['is_wildcard']) {
            if ($actor['role_id'] !== null && $actor['role_id'] === (string) $role->id) {
                return ApiResponse::error('permission.denied', 'You cannot delete your own platform role.', 403);
            }
            $allKeys = PlatformPermissionCatalog::allKeys();
            $existingPerms = $this->decodeRolePermissions($role->permissions);
            if (in_array('*', $existingPerms, true) || array_diff(array_intersect($existingPerms, $allKeys), $actor['permissions']) !== []) {
                return ApiResponse::error('permission.denied', 'You cannot delete a platform role with permissions exceeding your own.', 403);
            }
        }

        $assigned = DB::table('users')->where('platform_role_id', $id)->count();
        if ($assigned > 0) {
            return ApiResponse::error('validation.failed', "Reassign the {$assigned} staff member(s) before deleting this role.", 422);
        }

        DB::table('platform_roles')->where('id', $id)->delete();
        AuditLog::write(null, $request->user()?->id, 'platform.role_deleted', $id, ['name' => $role->name]);

        return ApiResponse::ok(['deleted' => true]);
    }

    /**
     * @return list<string>
     */
    private function decodeRolePermissions(mixed $raw): array
    {
        $decoded = is_string($raw) ? json_decode($raw, true) : (array) $raw;
        if (! is_array($decoded)) {
            return [];
        }

        return array_values(array_unique(array_filter(array_map(
            static fn ($p): string => trim((string) $p),
            $decoded
        ), static fn (string $p): bool => $p !== '')));
    }
}
