<?php

declare(strict_types=1);

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\OrganizationScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Hierarchical Retail Organization Location Tree CRUD + Sibling Reordering.
 * Hierarchy: campus (Retail Park/Complex) -> building -> block (Wing/Block) -> floor -> zone.
 */
class OrganizationLocationController
{
    public const VALID_TYPES = ['campus', 'building', 'block', 'floor', 'zone'];

    /** @var array<string, list<string>> */
    public const ALLOWED_CHILD_TYPES = [
        '' => ['campus', 'building', 'block'],
        'campus' => ['building', 'block', 'floor', 'zone'],
        'building' => ['block', 'floor', 'zone'],
        'block' => ['floor', 'zone'],
        'floor' => ['zone'],
        'zone' => ['zone'],
    ];

    public function index(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        return ApiResponse::ok($this->buildPayload($org));
    }

    public function store(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'type' => ['required', Rule::in(self::VALID_TYPES)],
            'parent_id' => ['nullable', 'uuid'],
            'address_line' => ['nullable', 'string', 'max:255'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
        ]);

        $parentId = ! empty($data['parent_id']) ? (string) $data['parent_id'] : null;
        $parentType = '';
        if ($parentId !== null) {
            $parent = DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->where('id', $parentId)
                ->first();
            if (! $parent) {
                return ApiResponse::error('resource.not_found', 'Selected parent location was not found.', 404);
            }
            $parentType = (string) $parent->type;
        }

        $allowed = self::ALLOWED_CHILD_TYPES[$parentType] ?? self::VALID_TYPES;
        if (! in_array($data['type'], $allowed, true)) {
            return ApiResponse::error(
                'validation.failed',
                "A '{$data['type']}' cannot be nested directly under ".($parentType !== '' ? "a '{$parentType}'" : 'top-level').'.',
                422
            );
        }

        $name = trim($data['name']);
        $slug = $this->uniqueSlug($org->id, $name);
        $maxOrder = (int) DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->when($parentId === null, fn ($q) => $q->whereNull('parent_id'), fn ($q) => $q->where('parent_id', $parentId))
            ->max('sort_order');

        $id = (string) Str::uuid7();
        DB::table('organization_locations')->insert([
            'id' => $id,
            'tenant_id' => $org->id,
            'parent_id' => $parentId,
            'name' => $name,
            'slug' => $slug,
            'type' => $data['type'],
            'sort_order' => $maxOrder + 1,
            'address_line' => isset($data['address_line']) ? trim((string) $data['address_line']) ?: null : null,
            'lat' => $data['lat'] ?? null,
            'lng' => $data['lng'] ?? null,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->syncLegacyAreasJson($org);
        AuditLog::write($org->id, $request->user()?->id, 'organization.location_created', $id, ['name' => $name, 'type' => $data['type']]);

        $payload = $this->buildPayload($org);
        $payload['created_id'] = $id;

        return ApiResponse::ok($payload, 201);
    }

    public function update(Request $request, string $locationId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $existing = DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->where('id', $locationId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Location not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'type' => ['sometimes', 'required', Rule::in(self::VALID_TYPES)],
            'parent_id' => ['nullable', 'uuid'],
            'address_line' => ['nullable', 'string', 'max:255'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        $nextParentId = array_key_exists('parent_id', $data)
            ? (! empty($data['parent_id']) ? (string) $data['parent_id'] : null)
            : ($existing->parent_id ? (string) $existing->parent_id : null);

        if ($nextParentId === $locationId) {
            return ApiResponse::error('validation.failed', 'A location cannot be its own parent.', 422);
        }

        // Prevent cycles when re-parenting
        if ($nextParentId !== null) {
            $cursor = $nextParentId;
            $guard = 0;
            while ($cursor !== null && $guard < 25) {
                if ($cursor === $locationId) {
                    return ApiResponse::error('validation.failed', 'Cannot move a location inside one of its own sub-areas.', 422);
                }
                $parentRow = DB::table('organization_locations')
                    ->where('tenant_id', $org->id)
                    ->where('id', $cursor)
                    ->first(['id', 'parent_id', 'type']);
                if (! $parentRow) {
                    return ApiResponse::error('resource.not_found', 'Selected parent location was not found.', 404);
                }
                $cursor = $parentRow->parent_id ? (string) $parentRow->parent_id : null;
                $guard++;
            }
        }

        $nextType = (string) ($data['type'] ?? $existing->type);
        $nextName = array_key_exists('name', $data) ? trim((string) $data['name']) : (string) $existing->name;
        $nextSlug = $nextName !== $existing->name ? $this->uniqueSlug($org->id, $nextName, $locationId) : (string) $existing->slug;

        DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->where('id', $locationId)
            ->update([
                'name' => $nextName,
                'slug' => $nextSlug,
                'type' => $nextType,
                'parent_id' => $nextParentId,
                'address_line' => array_key_exists('address_line', $data)
                    ? (trim((string) ($data['address_line'] ?? '')) ?: null)
                    : $existing->address_line,
                'lat' => array_key_exists('lat', $data) ? $data['lat'] : $existing->lat,
                'lng' => array_key_exists('lng', $data) ? $data['lng'] : $existing->lng,
                'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : (bool) $existing->is_active,
                'updated_at' => now(),
            ]);

        // If renamed, sync member_placements referencing this location_id or old venue_area name
        if ($nextName !== $existing->name) {
            $settings = is_array($org->settings) ? $org->settings : [];
            $placements = is_array($settings['member_placements'] ?? null) ? $settings['member_placements'] : [];
            $changed = false;
            foreach ($placements as $mid => $pl) {
                if (! is_array($pl)) {
                    continue;
                }
                if (($pl['location_id'] ?? '') === $locationId || ($pl['venue_area'] ?? '') === $existing->name) {
                    $placements[$mid]['venue_area'] = $nextName;
                    $changed = true;
                }
            }
            if ($changed) {
                $settings['member_placements'] = $placements;
                $org->settings = $settings;
                $org->save();
            }
        }

        $this->syncLegacyAreasJson($org);
        AuditLog::write($org->id, $request->user()?->id, 'organization.location_updated', $locationId, ['name' => $nextName]);

        return ApiResponse::ok($this->buildPayload($org->fresh()));
    }

    public function destroy(Request $request, string $locationId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $existing = DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->where('id', $locationId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Location not found.', 404);
        }

        // Re-parent immediate children to the deleted node's parent so nothing is orphaned
        DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->where('parent_id', $locationId)
            ->update(['parent_id' => $existing->parent_id, 'updated_at' => now()]);

        DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->where('id', $locationId)
            ->delete();

        // Clear location_id references in member_placements
        $settings = is_array($org->settings) ? $org->settings : [];
        $placements = is_array($settings['member_placements'] ?? null) ? $settings['member_placements'] : [];
        $changed = false;
        foreach ($placements as $mid => $pl) {
            if (is_array($pl) && ($pl['location_id'] ?? '') === $locationId) {
                unset($placements[$mid]['location_id']);
                $changed = true;
            }
        }
        if ($changed) {
            $settings['member_placements'] = $placements;
            $org->settings = $settings;
            $org->save();
        }

        $this->syncLegacyAreasJson($org);
        AuditLog::write($org->id, $request->user()?->id, 'organization.location_deleted', $locationId, ['name' => $existing->name]);

        return ApiResponse::ok($this->buildPayload($org->fresh()));
    }

    public function reorder(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'parent_id' => ['nullable', 'uuid'],
            'ordered_ids' => ['required', 'array', 'min:1'],
            'ordered_ids.*' => ['uuid'],
        ]);

        $parentId = ! empty($data['parent_id']) ? (string) $data['parent_id'] : null;
        foreach (array_values($data['ordered_ids']) as $idx => $id) {
            DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->where('id', $id)
                ->when($parentId === null, fn ($q) => $q->whereNull('parent_id'), fn ($q) => $q->where('parent_id', $parentId))
                ->update(['sort_order' => $idx, 'updated_at' => now()]);
        }

        $this->syncLegacyAreasJson($org);

        return ApiResponse::ok($this->buildPayload($org->fresh()));
    }

    /**
     * Build both flat list (with depth & ancestor path) and nested tree + live store counts.
     *
     * @return array<string, mixed>
     */
    public function buildPayload(Tenant $org): array
    {
        $rows = DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get();

        $settings = is_array($org->settings) ? $org->settings : [];
        $placements = is_array($settings['member_placements'] ?? null) ? $settings['member_placements'] : [];

        $memberIds = OrganizationScope::run($org, fn (array $ids) => $ids);
        $validSet = array_flip($memberIds);

        // Count member stores assigned directly to each location (by location_id or matching venue_area/block name)
        $directCounts = [];
        $byId = [];
        $nameToId = [];
        foreach ($rows as $r) {
            $byId[(string) $r->id] = $r;
            $nameToId[strtolower(trim((string) $r->name))] = (string) $r->id;
            $directCounts[(string) $r->id] = 0;
        }

        foreach ($placements as $mid => $pl) {
            if (! isset($validSet[(string) $mid]) || ! is_array($pl)) {
                continue;
            }
            $locId = trim((string) ($pl['location_id'] ?? ''));
            if ($locId !== '' && isset($byId[$locId])) {
                $directCounts[$locId]++;

                continue;
            }
            $fallbackName = strtolower(trim((string) (($pl['venue_area'] ?? '') ?: ($pl['block'] ?? ''))));
            if ($fallbackName !== '' && isset($nameToId[$fallbackName])) {
                $directCounts[$nameToId[$fallbackName]]++;
            }
        }

        // Build children adjacency map
        $childrenByParent = [];
        foreach ($rows as $r) {
            $pKey = $r->parent_id ? (string) $r->parent_id : '';
            $childrenByParent[$pKey][] = $r;
        }

        $flat = [];
        $buildNode = function (object $row, int $depth, array $ancestors) use (&$buildNode, &$flat, $childrenByParent, $directCounts): array {
            $id = (string) $row->id;
            $pathNames = array_merge($ancestors, [(string) $row->name]);
            $childRows = $childrenByParent[$id] ?? [];
            $children = [];
            $descendantStores = 0;
            foreach ($childRows as $child) {
                $builtChild = $buildNode($child, $depth + 1, $pathNames);
                $children[] = $builtChild;
                $descendantStores += (int) $builtChild['total_stores_count'];
            }

            $direct = (int) ($directCounts[$id] ?? 0);
            $node = [
                'id' => $id,
                'parent_id' => $row->parent_id ? (string) $row->parent_id : null,
                'name' => (string) $row->name,
                'slug' => (string) $row->slug,
                'type' => (string) $row->type,
                'sort_order' => (int) $row->sort_order,
                'address_line' => $row->address_line,
                'lat' => $row->lat !== null ? (float) $row->lat : null,
                'lng' => $row->lng !== null ? (float) $row->lng : null,
                'is_active' => (bool) $row->is_active,
                'depth' => $depth,
                'path_label' => implode(' › ', $pathNames),
                'direct_stores_count' => $direct,
                'total_stores_count' => $direct + $descendantStores,
                'children' => $children,
            ];

            $flat[] = array_diff_key($node, ['children' => true]);

            return $node;
        };

        $tree = [];
        foreach ($childrenByParent[''] ?? [] as $root) {
            $tree[] = $buildNode($root, 0, []);
        }

        $topLevelCount = count($childrenByParent[''] ?? []);
        $totalCount = $rows->count();
        $nestedCount = max(0, $totalCount - $topLevelCount);
        $typesInUse = $rows->pluck('type')->unique()->values()->all();

        return [
            'stats' => [
                'total' => $totalCount,
                'top_level' => $topLevelCount,
                'nested' => $nestedCount,
                'types_in_use' => count($typesInUse),
                'types' => $typesInUse,
            ],
            'allowed_child_types' => self::ALLOWED_CHILD_TYPES,
            'tree' => $tree,
            'locations' => $flat,
        ];
    }

    private function syncLegacyAreasJson(Tenant $org): void
    {
        $rows = DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'name', 'type', 'parent_id']);

        $settings = is_array($org->settings) ? $org->settings : [];
        $settings['areas'] = $rows->map(fn ($r) => [
            'id' => (string) $r->id,
            'name' => (string) $r->name,
            'type' => ucfirst((string) $r->type),
            'parent_id' => $r->parent_id ? (string) $r->parent_id : null,
        ])->values()->all();
        $org->settings = $settings;
        $org->save();
    }

    private function uniqueSlug(string $orgId, string $name, ?string $ignoreId = null): string
    {
        $base = Str::slug($name) ?: ('area-'.strtolower(Str::random(5)));
        $slug = $base;
        $i = 1;
        while (
            DB::table('organization_locations')
                ->where('tenant_id', $orgId)
                ->where('slug', $slug)
                ->when($ignoreId, fn ($q) => $q->where('id', '!=', $ignoreId))
                ->exists()
        ) {
            $slug = $base.'-'.($i++);
        }

        return $slug;
    }

    private function resolveOrg(Request $request): Tenant|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active organization found.', 401);
        }
        $org = Tenant::query()->find($tenantId);
        if (! $org || $org->kind !== 'organization') {
            return ApiResponse::error('auth.forbidden', 'This endpoint is only available inside an organization workspace.', 403);
        }

        return $org;
    }
}
