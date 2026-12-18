<?php

declare(strict_types=1);

namespace App\Modules\Catalog\Http\Controllers;

use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

final class SizeGuideController
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $q = trim((string) $request->query('q', ''));
        $activeOnly = $request->boolean('active_only');

        $rows = DB::table('size_guides')
            ->where('tenant_id', $tenantId)
            ->when($activeOnly, fn ($query) => $query->where('is_active', true))
            ->when($q !== '', fn ($query) => $query->where('name', 'like', "%{$q}%"))
            ->orderByDesc('created_at')
            ->get();

        $counts = Schema::hasColumn('store_items', 'size_guide_id')
            ? DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNotNull('size_guide_id')
                ->groupBy('size_guide_id')
                ->selectRaw('size_guide_id, count(id) as cnt')
                ->pluck('cnt', 'size_guide_id')
            : collect();

        $data = $rows->map(fn ($r) => $this->formatGuide($r, (int) ($counts[$r->id] ?? 0)));

        return ApiResponse::ok($data);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'is_active' => ['nullable', 'boolean'],
            'image_url' => ['nullable', 'string', 'max:3500000'],
            'columns' => ['nullable', 'array'],
            'columns.*' => ['string', 'max:80'],
            'rows' => ['nullable', 'array'],
            'rows.*' => ['array'],
        ]);

        $columns = array_values(array_map('strval', $data['columns'] ?? []));
        $rows = array_values(array_map(fn ($r) => array_values(array_map('strval', (array) $r)), $data['rows'] ?? []));

        $id = (string) Str::uuid7();
        DB::table('size_guides')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'image_url' => $data['image_url'] ?? null,
            'columns_json' => json_encode($columns),
            'rows_json' => json_encode($rows),
            'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $created = DB::table('size_guides')->where('id', $id)->first();

        return ApiResponse::ok($this->formatGuide($created, 0), 201);
    }

    public function update(Request $request, string $guide): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $existing = DB::table('size_guides')->where('id', $guide)->where('tenant_id', $tenantId)->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Size guide not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'is_active' => ['nullable', 'boolean'],
            'image_url' => ['nullable', 'string', 'max:3500000'],
            'columns' => ['nullable', 'array'],
            'columns.*' => ['string', 'max:80'],
            'rows' => ['nullable', 'array'],
            'rows.*' => ['array'],
        ]);

        $columns = array_values(array_map('strval', $data['columns'] ?? []));
        $rows = array_values(array_map(fn ($r) => array_values(array_map('strval', (array) $r)), $data['rows'] ?? []));

        DB::table('size_guides')->where('id', $guide)->update([
            'name' => trim($data['name']),
            'image_url' => array_key_exists('image_url', $data) ? $data['image_url'] : $existing->image_url,
            'columns_json' => json_encode($columns),
            'rows_json' => json_encode($rows),
            'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : (bool) $existing->is_active,
            'updated_at' => now(),
        ]);

        $updated = DB::table('size_guides')->where('id', $guide)->first();
        $cnt = Schema::hasColumn('store_items', 'size_guide_id')
            ? DB::table('store_items')->where('tenant_id', $tenantId)->where('size_guide_id', $guide)->count()
            : 0;

        return ApiResponse::ok($this->formatGuide($updated, $cnt));
    }

    public function destroy(Request $request, string $guide): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        if (Schema::hasColumn('store_items', 'size_guide_id')) {
            $inUseCount = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->where('size_guide_id', $guide)
                ->whereNull('deleted_at')
                ->count();
            if ($inUseCount > 0) {
                return ApiResponse::error(
                    'conflict.in_use',
                    "Cannot delete this size guide while {$inUseCount} product(s) still reference it.",
                    409,
                );
            }
        }

        $deleted = DB::table('size_guides')->where('id', $guide)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Size guide not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    private function formatGuide(object $r, int $productsCount): array
    {
        $columns = json_decode((string) ($r->columns_json ?? '[]'), true) ?: [];
        $rows = json_decode((string) ($r->rows_json ?? '[]'), true) ?: [];

        return [
            'id' => (string) $r->id,
            'name' => (string) $r->name,
            'image_url' => $r->image_url,
            'columns' => array_values($columns),
            'rows' => array_values($rows),
            'rows_count' => count($rows),
            'products_count' => $productsCount,
            'is_active' => (bool) $r->is_active,
            'created_at' => $r->created_at,
            'updated_at' => $r->updated_at,
        ];
    }
}
